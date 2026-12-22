import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  CHAT_ENDPOINTS,
  cohereErrorMessage,
  claudeResponseText,
  cohereResponseText,
  cohereStreamText,
  offeredModelPicks,
  openAICompatErrorMessage,
  outputCapField,
  pickModel,
} from '../app/components/chat-providers';
import { isAllowedProxyRequest, validateProxyUrl } from '../../core/src/proxy-utils';
import { createStreamTranslator, translateResponse } from '../../core/src/translate/index';

/** The `data:` payloads of an SSE stream, parsed the way /chat and /demo parse them. */
function sseEvents(stream: string): unknown[] {
  return stream
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice(6).trim())
    .filter((data) => data !== '[DONE]')
    .map((data) => JSON.parse(data));
}

const COHERE_CTX = {
  srcFamily: 'cohere' as const,
  dstFamily: 'openai' as const,
  dstModel: 'gpt-5.5',
  srcModel: 'command-a-03-2025',
  isStreaming: true,
  requestId: 'req-1',
};

describe('CHAT_ENDPOINTS', () => {
  it('covers every provider in the Backend Relay dropdown', () => {
    const source = readFileSync(resolve(__dirname, '../app/demo/components/BackendRelay.tsx'), 'utf8');
    const block = source.slice(source.indexOf('const PROVIDER_NAMES'), source.indexOf('};', source.indexOf('const PROVIDER_NAMES')));
    const ids = [...block.matchAll(/(\w+): '/g)].map((m) => m[1]);
    expect(ids.length).toBe(9);
    for (const id of ids) expect(CHAT_ENDPOINTS[id], id).toBeTruthy();
  });

  it('only holds URLs the wallet forwards', () => {
    for (const [id, base] of Object.entries(CHAT_ENDPOINTS)) {
      const url = id === 'gemini' ? `${base}/gemini-2.5-flash:generateContent` : base;
      expect(validateProxyUrl(id, url), `${id} origin`).toBe(true);
      expect(isAllowedProxyRequest('POST', url), `${id} path`).toBe(true);
    }
  });
});

describe('Cohere v2 helpers', () => {
  it('extract the text of a Cohere stream', () => {
    // An upstream OpenAI stream, translated into what Cohere sends.
    const translator = createStreamTranslator(COHERE_CTX);
    const openaiStream = [
      { id: 'c1', object: 'chat.completion.chunk', model: 'gpt-5.5', choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello' }, finish_reason: null }] },
      { id: 'c1', object: 'chat.completion.chunk', model: 'gpt-5.5', choices: [{ index: 0, delta: { content: ' world' }, finish_reason: null }] },
      { id: 'c1', object: 'chat.completion.chunk', model: 'gpt-5.5', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ].map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
    const cohereStream = translator.process(openaiStream) + translator.flush();

    const events = sseEvents(cohereStream);
    expect(events.some((e) => (e as { type?: string }).type === 'content-delta')).toBe(true);
    expect(events.map(cohereStreamText).filter(Boolean).join('')).toBe('Hello world');
    // The OpenAI-shaped extractor the pages used before finds nothing.
    const openaiShaped = events
      .map((e) => (e as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content)
      .filter(Boolean);
    expect(openaiShaped).toEqual([]);
  });

  it('extract the text of a non-streamed Cohere reply', () => {
    const openaiReply = JSON.stringify({
      id: 'c1', object: 'chat.completion', model: 'gpt-5.5',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hello world' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    });
    const cohereReply = JSON.parse(translateResponse({ ...COHERE_CTX, isStreaming: false }, openaiReply));
    expect(cohereResponseText(cohereReply)).toBe('Hello world');
    expect(cohereResponseText({ message: { content: [] } })).toBeUndefined();
    expect(cohereResponseText(null)).toBeUndefined();
  });

  it('ignore stream events without text', () => {
    expect(cohereStreamText({ type: 'message-start', delta: { message: { role: 'assistant' } } })).toBeUndefined();
    expect(cohereStreamText({ type: 'content-delta', delta: { message: { content: { thinking: 'x' } } } })).toBeUndefined();
    expect(cohereStreamText('nope')).toBeUndefined();
  });

  it('read Cohere and wallet error bodies', () => {
    expect(cohereErrorMessage({ message: 'invalid api token' })).toBe('invalid api token');
    expect(cohereErrorMessage({ error: { code: 'QUOTA_EXCEEDED', message: 'Token allowance used up' } })).toBe('Token allowance used up');
    expect(cohereErrorMessage(null)).toBeUndefined();
  });
});

describe('claudeResponseText', () => {
  it('finds the answer behind a thinking block', () => {
    // Claude Sonnet 5.5 decides per request whether to think first.
    expect(claudeResponseText({ content: [{ type: 'thinking', thinking: 'Hm.', signature: 's' }, { type: 'text', text: 'Rain.' }] })).toBe('Rain.');
    expect(claudeResponseText({ content: [{ type: 'text', text: 'Rain.' }] })).toBe('Rain.');
    expect(claudeResponseText({ content: [{ type: 'thinking', thinking: 'Hm.' }] })).toBeUndefined();
    expect(claudeResponseText({ error: {} })).toBeUndefined();
  });

  it('no demo, template or README reads only the first block of a reply', () => {
    const root = resolve(__dirname, '../../..');
    const files = [
      'packages/web/app/demo/components/BackendRelay.tsx', 'packages/web/app/demo/components/StructuredOutput.tsx',
      'packages/web/app/demo/components/Chat.tsx', 'packages/web/app/demo/components/CodeExample.tsx', 'packages/web/app/chat/ChatApp.tsx',
      'packages/web/app/docs/page.tsx', 'README.md', 'packages/sdk/README.md', 'packages/bridge/README.md',
      'packages/create-byoky-app/templates/backend-relay/server/index.ts.tpl', 'packages/create-byoky-app/templates/multi-provider/src/main.ts.tpl',
      'packages/create-byoky-app/templates/chat/src/app/page.tsx.tpl',
    ];
    const hits = files.filter((file) => /\bcontent(?:\?\.)?\[0\](?:\?)?\.text/.test(readFileSync(resolve(root, file), 'utf-8')));
    expect(hits).toEqual([]);
  });
});

describe('outputCapField', () => {
  // The same rule as core's translator: max_completion_tokens is OpenAI's
  // field; Mistral answers 422 to it, and the other hosts document max_tokens.
  it('is max_completion_tokens on OpenAI and max_tokens on every other host of the dialect', () => {
    expect(outputCapField('openai')).toBe('max_completion_tokens');
    for (const id of ['groq', 'deepseek', 'xai', 'mistral', 'together', 'fireworks', 'perplexity', 'openrouter']) {
      expect(outputCapField(id), id).toBe('max_tokens');
    }
  });
});

describe('openAICompatErrorMessage', () => {
  it('reads the error shapes of the OpenAI-dialect hosts and the wallet', () => {
    expect(openAICompatErrorMessage({ error: { message: 'Incorrect API key', type: 'invalid_request_error' } })).toBe('Incorrect API key');
    expect(openAICompatErrorMessage({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'No mistral API key found.' } })).toBe('No mistral API key found.');
    expect(openAICompatErrorMessage({ error: 'model not found' })).toBe('model not found');
    expect(openAICompatErrorMessage({ object: 'error', message: 'Unauthorized', type: 'unauthorized' })).toBe('Unauthorized');
    // Mistral's 422 for a field it doesn't take.
    expect(openAICompatErrorMessage({
      object: 'error',
      message: { detail: [{ type: 'extra_forbidden', loc: ['body', 'max_completion_tokens'], msg: 'Extra inputs are not permitted', input: 4096 }] },
      type: 'invalid_request_error',
      param: null,
      code: null,
    })).toBe('Extra inputs are not permitted');
    expect(openAICompatErrorMessage({ detail: [{ msg: 'field required' }, { msg: 'value is not a valid integer' }] })).toBe('field required; value is not a valid integer');
    expect(openAICompatErrorMessage({ detail: 'Not Found' })).toBe('Not Found');
  });

  it('gives nothing for a body without a message', () => {
    expect(openAICompatErrorMessage(null)).toBeUndefined();
    expect(openAICompatErrorMessage('Bad Gateway')).toBeUndefined();
    expect(openAICompatErrorMessage({ error: {} })).toBeUndefined();
    expect(openAICompatErrorMessage({ message: { detail: [] } })).toBeUndefined();
  });
});

describe('saved model picks', () => {
  const catalog = { openai: { models: ['gpt-a', 'gpt-b'] }, cohere: { models: ['command-a'] } };

  it('pickModel keeps a pick the list offers and falls back to its first model otherwise', () => {
    expect(pickModel(catalog.openai.models, 'gpt-b')).toBe('gpt-b');
    expect(pickModel(catalog.openai.models, 'retired-model')).toBe('gpt-a');
    expect(pickModel(catalog.openai.models, undefined)).toBe('gpt-a');
    expect(pickModel([], 'gpt-b')).toBe('');
  });

  it('offeredModelPicks drops retired ids, unknown providers and junk', () => {
    expect(offeredModelPicks({ openai: 'gpt-b', cohere: 'retired-model', gone: 'x', groq: 7 }, catalog)).toEqual({ openai: 'gpt-b' });
    expect(offeredModelPicks({ constructor: 'x', __proto__: 'y', toString: 'gpt-a' }, catalog)).toEqual({});
    expect(offeredModelPicks(null, catalog)).toEqual({});
    expect(offeredModelPicks(['gpt-a'], catalog)).toEqual({});
    expect(offeredModelPicks('gpt-a', catalog)).toEqual({});
  });
});
