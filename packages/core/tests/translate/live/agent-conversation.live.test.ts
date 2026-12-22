import { describe, expect, it } from 'vitest';
import { buildHeaders, createStreamTranslator, rewriteProxyUrl, translateRequest, translateResponse } from '../../../src/index.js';
import type { ModelFamily, TranslationContext } from '../../../src/translate/types.js';

/**
 * A whole agent conversation, translated to every destination family and sent
 * to the real provider: the assistant says something and calls a tool in one
 * message, earlier thinking comes along, the tool's result follows, and a
 * tool is forced. Single-message tests missed what Cohere refuses here
 * (text next to a tool call, thinking in the history, a thinking budget).
 *
 * Costs a fraction of a cent per run. A provider that is overloaded or out
 * of quota (429, 5xx) skips the case: it says nothing about the translation.
 */

const DESTINATIONS: Array<{ provider: string; family: ModelFamily; env: string; models: string[] }> = [
  { provider: 'anthropic', family: 'anthropic', env: 'ANTHROPIC_API_KEY', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-6'] },
  { provider: 'openai', family: 'openai', env: 'OPENAI_API_KEY', models: ['gpt-5.4-nano', 'gpt-5.5', 'gpt-6-luna', 'gpt-6.1-terra'] },
  { provider: 'gemini', family: 'gemini', env: 'GEMINI_API_KEY', models: ['gemini-3.6-flash'] },
  { provider: 'cohere', family: 'cohere', env: 'COHERE_API_KEY', models: ['command-a-03-2025', 'command-a-plus-05-2026', 'command-a-reasoning-08-2025'] },
];

const schema = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] };
const anthropicTools = [{ name: 'get_weather', description: 'The weather in a city', input_schema: schema }];

// As a Claude agent with extended thinking sends it.
const ANTHROPIC_APP = {
  model: 'claude-sonnet-4-6',
  max_tokens: 3000,
  thinking: { type: 'enabled', budget_tokens: 1024 },
  system: 'You are a weather assistant. Answer in one short sentence.',
  tools: anthropicTools,
  messages: [
    { role: 'user', content: 'What is the weather in Vienna?' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'I need the weather tool.', signature: 'not-a-real-signature' },
      { type: 'text', text: 'Let me look that up.' },
      { type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: { city: 'Vienna' } },
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '12 degrees, light rain' }] },
  ],
};

// As an OpenAI agent sends it.
const OPENAI_APP = {
  model: 'gpt-5.5',
  max_tokens: 3000,
  tools: [{ type: 'function', function: { name: 'get_weather', description: 'The weather in a city', parameters: schema } }],
  messages: [
    { role: 'system', content: 'You are a weather assistant. Answer in one short sentence.' },
    { role: 'user', content: 'What is the weather in Vienna?' },
    { role: 'assistant', content: 'Let me look that up.', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Vienna"}' } }] },
    { role: 'tool', tool_call_id: 'call_1', content: '12 degrees, light rain' },
  ],
};

interface Skippable { skip: (note?: string) => void }

async function send(t: Skippable, context: TranslationContext, key: string, app: object): Promise<string> {
  const provider = context.dstProviderId!;
  // No answer in time is the provider's trouble too.
  const response = await fetch(rewriteProxyUrl(provider, context.dstModel, context.isStreaming)!, {
    method: 'POST',
    headers: buildHeaders(provider, { 'content-type': 'application/json' }, key),
    body: translateRequest(context, JSON.stringify(app)),
    signal: AbortSignal.timeout(25_000),
  }).catch((e: Error) => (e.name === 'TimeoutError' ? t.skip(`${provider} didn't answer`) : Promise.reject(e))) as Response;
  const body = await response.text();
  if (response.status === 429 || response.status >= 500) t.skip(`${provider} answered ${response.status}`);
  expect(response.status, body.slice(0, 500)).toBe(200);
  return body;
}

for (const { provider, family, env, models } of DESTINATIONS) {
  const key = process.env[env]?.trim();
  describe.skipIf(!key).each(models)(`live agent conversation → ${provider} %s`, (dstModel) => {
    const context = (srcFamily: ModelFamily, isStreaming = false): TranslationContext =>
      ({ srcFamily, dstFamily: family, srcModel: 'app-model', dstModel, dstProviderId: provider, isStreaming, requestId: 'live' });

    it('goes on after text, thinking and a tool call (Claude app)', async (t) => {
      if (family === 'anthropic') t.skip('its own dialect');
      const c = context('anthropic');
      const reply = JSON.parse(translateResponse(c, await send(t, c, key!, ANTHROPIC_APP))) as { content: Array<{ type: string; text?: string }> };
      expect(reply.content.filter((b) => b.type === 'text').map((b) => b.text).join('')).toMatch(/12|rain/i);
    });

    it('goes on after text and a tool call, streamed (OpenAI app)', async (t) => {
      if (family === 'openai') t.skip('its own dialect');
      const c = context('openai', true);
      const raw = await send(t, c, key!, { ...OPENAI_APP, stream: true });
      const translator = createStreamTranslator(c);
      const text = (translator.process(raw) + translator.flush()).split('\n')
        .filter((l) => l.startsWith('data: {'))
        .map((l) => (JSON.parse(l.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? '')
        .join('');
      expect(text).toMatch(/12|rain/i);
    });

    it('calls a tool the app forces', async (t) => {
      const [src, app] = family === 'openai'
        ? ['anthropic' as const, { model: 'claude-sonnet-4-6', max_tokens: 1500, tools: anthropicTools, tool_choice: { type: 'tool', name: 'get_weather' }, messages: [{ role: 'user', content: 'Good morning from Graz!' }] }]
        : ['openai' as const, { model: 'gpt-5.5', max_tokens: 1500, tools: OPENAI_APP.tools, tool_choice: { type: 'function', function: { name: 'get_weather' } }, messages: [{ role: 'user', content: 'Good morning from Graz!' }] }];
      const c = context(src);
      expect(translateResponse(c, await send(t, c, key!, app))).toContain('get_weather');
    });
  });
}
