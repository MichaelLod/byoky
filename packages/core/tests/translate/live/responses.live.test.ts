import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import {
  buildHeaders, createStreamTranslator, createTranslationContext, rewriteProxyUrl, translateErrorResponse, translateRequest, translateResponse,
} from '../../../src/index.js';

/**
 * OpenAI's Responses API, on both sides, against the real providers: a whole
 * tool loop, whose second request holds what the first one answered, the
 * model's own reasoning included.
 *
 * Costs about a cent per run. A provider that is overloaded or out of quota
 * (429, 5xx) skips the case: it says nothing about the translation.
 */

const KEYS: Record<string, string | undefined> = {
  anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, gemini: process.env.GEMINI_API_KEY, cohere: process.env.COHERE_API_KEY,
};
const URLS: Record<string, string> = {
  responses: 'https://api.openai.com/v1/responses', chat: 'https://api.openai.com/v1/chat/completions', claude: 'https://api.anthropic.com/v1/messages',
};

const QUESTION = 'What is the weather in Vienna? Use the tool, then answer in one sentence with the temperature.';
const RESULT = '12 degrees, light rain';
const schema = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] };

type Json = Record<string, any>;
interface Skippable { skip: (note?: string) => void }

/** The wallet's fetch for an app of `src` whose group routes to `provider`/`model`. */
function wallet(t: Skippable, src: string, provider: string, model: string): (url: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return async (_url, init) => {
    const body = String(init!.body);
    const app = JSON.parse(body) as Json;
    const ctx = createTranslationContext({
      srcProviderId: src === 'claude' ? 'anthropic' : 'openai', dstProviderId: provider, dstModel: model, url: URLS[src], body,
      srcModel: app.model, isStreaming: app.stream === true, requestId: 'live',
    })!;
    const res = await fetch(rewriteProxyUrl(provider, model, app.stream === true, undefined, ctx.dstDialect)!, {
      method: 'POST', headers: buildHeaders(provider, { 'content-type': 'application/json' }, KEYS[provider]!, 'api_key'), body: translateRequest(ctx, body),
    });
    const text = await res.text();
    if (res.status === 429 || res.status >= 500) t.skip(`${provider}: ${res.status} ${text.slice(0, 120)}`);
    if (!res.ok) return new Response(translateErrorResponse(ctx, text, res.status) ?? text, { status: res.status, headers: { 'content-type': 'application/json' } });
    if (!app.stream) return new Response(translateResponse(ctx, text), { headers: { 'content-type': 'application/json' } });
    const stream = createStreamTranslator(ctx);
    return new Response(stream.process(text) + stream.flush(), { headers: { 'content-type': 'text/event-stream' } });
  };
}

const sdk = (fetch: ReturnType<typeof wallet>) => new OpenAI({ apiKey: 'x', maxRetries: 0, fetch });

describe.concurrent('a Responses app, routed', () => {
  const DESTINATIONS = [
    ['anthropic', 'claude-haiku-5-5'], ['anthropic', 'claude-sonnet-5-6'], ['anthropic', 'claude-haiku-4-5-20251001'],
    ['gemini', 'gemini-3.6-flash'], ['cohere', 'command-a-03-2025'],
  ];
  const tools = [
    { type: 'function' as const, name: 'get_weather', description: 'The weather in a city', parameters: schema, strict: false },
    { type: 'custom' as const, name: 'note', description: 'Writes a note, as plain text' },
  ];

  it.for(DESTINATIONS)('to %s %s: a streamed tool loop', { timeout: 60_000 }, async ([provider, model], t) => {
    if (!KEYS[provider]) t.skip();
    const client = sdk(wallet(t, 'responses', provider, model));
    const input: OpenAI.Responses.ResponseInput = [{ role: 'user', content: QUESTION }];
    const first = await client.responses.stream({ model: 'gpt-5.5', instructions: 'You are a weather assistant.', input, tools, store: false }).finalResponse();
    const call = first.output.find((o) => o.type === 'function_call');
    expect(call).toMatchObject({ name: 'get_weather' });
    expect(JSON.parse(call!.arguments).city).toMatch(/vienna/i);

    const next = [...input, ...(first.output as OpenAI.Responses.ResponseInput), { type: 'function_call_output' as const, call_id: call!.call_id, output: RESULT }];
    const second = await client.responses.create({ model: 'gpt-5.5', input: next, tools, store: false });
    expect(second.status).toBe('completed');
    expect(second.output_text).toContain('12');
    expect(second.usage!.input_tokens).toBeGreaterThan(20);
  });

  it.for(DESTINATIONS.slice(0, 2))('to %s %s: a free-form tool', { timeout: 60_000 }, async ([provider, model], t) => {
    if (!KEYS[provider]) t.skip();
    const client = sdk(wallet(t, 'responses', provider, model));
    const reply = await client.responses.create({ model: 'gpt-5.5', input: 'Write the note "Buy milk" with the note tool. Nothing else.', tools, store: false });
    expect(reply.output.find((o) => o.type === 'custom_tool_call')).toMatchObject({ name: 'note', input: expect.stringContaining('Buy milk') });
  });
});

describe.concurrent('OpenAI models served on the Responses API', () => {
  // gpt-5.3-codex takes no request on Chat Completions at all.
  const MODELS = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-5.3-codex'];

  it.for(MODELS)('%s: a Claude app\'s streamed tool loop, with the reasoning handed back', { timeout: 60_000 }, async (model, t) => {
    if (!KEYS.openai) t.skip();
    const fetch = wallet(t, 'claude', 'openai', model);
    const messages: Json[] = [{ role: 'user', content: QUESTION }];
    const send = async () => {
      const res = await fetch('', { body: JSON.stringify({
        model: 'claude-sonnet-5-6', max_tokens: 4000, stream: true, system: 'You are a weather assistant.', messages,
        tools: [{ name: 'get_weather', description: 'The weather in a city', input_schema: schema }],
      }) });
      const text = await res.text();
      expect(res.status, text).toBe(200);
      const content: Json[] = [];
      let stop = '';
      for (const frame of text.split('\n\n').filter(Boolean)) {
        const e = JSON.parse(frame.slice(frame.indexOf('data:') + 5)) as Json;
        if (e.type === 'content_block_start') content[e.index] = { ...e.content_block, json: '' };
        const block = content[e.index];
        if (e.delta?.type === 'text_delta') block.text += e.delta.text;
        if (e.delta?.type === 'thinking_delta') block.thinking += e.delta.thinking;
        if (e.delta?.type === 'signature_delta') block.signature = e.delta.signature;
        if (e.delta?.type === 'input_json_delta') block.json += e.delta.partial_json;
        if (e.type === 'message_delta') stop = e.delta.stop_reason;
      }
      return { stop, content: content.map(({ json, ...b }) => (b.type === 'tool_use' ? { ...b, input: JSON.parse(json || '{}') } : b)) as Json[] };
    };
    const first = await send();
    expect(first.stop).toBe('tool_use');
    const call = first.content.find((b) => b.type === 'tool_use')!;
    messages.push({ role: 'assistant', content: first.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: RESULT }] });
    const second = await send();
    expect(second.stop).toBe('end_turn');
    expect(second.content.map((b) => b.text ?? '').join('')).toContain('12');
  });

  it.for(['gpt-6.3-astra', 'gpt-6-luna'])('%s: a Chat Completions app\'s tool loop and schema', { timeout: 60_000 }, async (model, t) => {
    if (!KEYS.openai) t.skip();
    const client = sdk(wallet(t, 'chat', 'openai', model));
    const tools = [{ type: 'function' as const, function: { name: 'get_weather', description: 'The weather in a city', parameters: schema } }];
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: 'user', content: QUESTION }];
    const first = await client.chat.completions.stream({ model: 'gpt-5.5', messages, tools, reasoning_effort: 'low' }).finalChatCompletion();
    const { message, finish_reason } = first.choices[0];
    expect(finish_reason).toBe('tool_calls');
    messages.push({ role: 'assistant', content: message.content, tool_calls: message.tool_calls }, { role: 'tool', tool_call_id: message.tool_calls![0].id, content: RESULT });
    const second = await client.chat.completions.create({
      model: 'gpt-5.5', messages, tools,
      response_format: { type: 'json_schema', json_schema: { name: 'weather', strict: true, schema: { type: 'object', properties: { degrees: { type: 'number' } }, required: ['degrees'], additionalProperties: false } } },
    });
    expect(JSON.parse(second.choices[0].message.content!)).toEqual({ degrees: 12 });
  });
});
