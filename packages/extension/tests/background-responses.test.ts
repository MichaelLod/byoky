import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  startBackground,
  walletStorage,
  jsonResponse,
  connectApproved,
  requestLog,
  senderFor,
  type FakeNativeConnection,
  type Harness,
} from './helpers/background-harness';

// OpenAI's Responses API: apps that speak it can be routed like any other,
// and OpenAI models that take tools only there are reached through it.

const APP = 'http://localhost:3000';
const RESPONSES = 'https://api.openai.com/v1/responses';
const CHAT = 'https://api.openai.com/v1/chat/completions';
const fixture = (name: string) => readFileSync(new URL(`../../core/tests/fixtures/openai-responses/${name}`, import.meta.url), 'utf8');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function appInGroup(requested: string, providerId?: string, model?: string): Promise<{ h: Harness; sessionKey: string }> {
  const h = await startBackground({
    local: await walletStorage([
      { id: 'a1', providerId: 'anthropic', key: 'sk-ant-A' },
      { id: 'o1', providerId: 'openai', key: 'sk-O' },
      { id: 'g1', providerId: 'groq', key: 'gsk-G' },
      { id: 'z1', providerId: 'azure_openai', key: 'az-key', baseUrl: 'https://mine.openai.azure.com' },
    ], providerId === undefined ? {} : {
      groups: [
        { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
        { id: 'g', name: 'g', providerId, model, createdAt: 1 },
      ],
      appGroups: { [APP]: 'g' },
    }),
  });
  await h.unlock();
  const { payload } = await connectApproved(h, APP, { providers: [{ id: requested }] });
  return { h, sessionKey: payload.sessionKey };
}

function upstream(h: Harness) {
  const [url, init] = h.fetch.mock.calls.at(-1) as [string, RequestInit];
  return { url, body: String(init.body), headers: init.headers as Record<string, string> };
}

const sse = (text: string) => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const TOOL = { type: 'function', name: 'get_weather', parameters: { type: 'object', properties: {} } };
const CHAT_TOOL = { type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } };
const ASK = { model: 'gpt-5.5', input: 'Weather in Vienna?' };
const CLAUDE_REPLY = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', stop_reason: 'end_turn', content: [{ type: 'text', text: '18 degrees' }], usage: { input_tokens: 5, output_tokens: 3 } };

describe('background: an app on OpenAI\'s Responses API that nothing routes', () => {
  // The wallet added stream_options.include_usage to every streamed OpenAI
  // request; the Responses API refuses it (400, live 2026-12-23), so no app
  // could stream from it.
  it('has its request sent byte for byte, streamed or not', async () => {
    const { h, sessionKey } = await appInGroup('openai');
    h.fetch.mockImplementation(async () => sse(fixture('text.sse')));
    const body = '{ "model":"gpt-6-luna", "stream": true, "previous_response_id":"resp_1","tools":[{"type":"web_search"}], "input":"hi" }';
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: RESPONSES, body }).result;
    expect(upstream(h)).toMatchObject({ url: RESPONSES, body });
    expect(r.text).toBe(fixture('text.sse'));
    expect(requestLog(h)[0].outputTokens).toBeGreaterThan(0);
  });

  it('still gets usage from a streamed Chat Completions request', async () => {
    const { h, sessionKey } = await appInGroup('openai');
    h.fetch.mockImplementation(async () => sse('data: [DONE]\n\n'));
    await h.proxy(APP, { sessionKey, providerId: 'openai', url: CHAT, body: JSON.stringify({ model: 'gpt-5.5', stream: true, messages: [] }) }).result;
    expect(JSON.parse(upstream(h).body).stream_options).toEqual({ include_usage: true });
  });
});

describe('background: a Responses app routed to another provider', () => {
  it('reaches Claude, and reads its answer as a response', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'anthropic', 'claude-sonnet-5-6');
    h.fetch.mockImplementation(async () => jsonResponse(CLAUDE_REPLY));
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: RESPONSES, body: JSON.stringify(ASK) }).result;
    expect(upstream(h).url).toBe('https://api.anthropic.com/v1/messages');
    expect(upstream(h).headers['x-api-key']).toBe('sk-ant-A');
    expect(JSON.parse(r.text)).toMatchObject({ object: 'response', status: 'completed', model: 'gpt-5.5', output: [{ type: 'message', content: [{ type: 'output_text', text: '18 degrees' }] }], usage: { input_tokens: 5, output_tokens: 3 } });
    expect(requestLog(h)[0]).toMatchObject({ actualProviderId: 'anthropic', actualModel: 'claude-sonnet-5-6', inputTokens: 5, outputTokens: 3 });
  });

  it('reaches a provider of the same family that has only Chat Completions', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'groq', 'llama-3.3-70b-versatile');
    h.fetch.mockImplementation(async () => jsonResponse({ id: 'c', choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: RESPONSES, body: JSON.stringify(ASK) }).result;
    expect(upstream(h).url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(upstream(h).body)).toMatchObject({ model: 'llama-3.3-70b-versatile', messages: [{ role: 'user', content: 'Weather in Vienna?' }] });
    expect(JSON.parse(r.text).output[0].content[0].text).toBe('Hi');
  });

  it('stays on Responses at Azure, under its path', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'azure_openai', 'my-deployment');
    h.fetch.mockImplementation(async () => jsonResponse(JSON.parse(fixture('text.json'))));
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: RESPONSES, body: JSON.stringify(ASK) }).result;
    expect(upstream(h).url).toBe('https://mine.openai.azure.com/openai/v1/responses');
    expect(JSON.parse(upstream(h).body)).toEqual({ ...ASK, model: 'my-deployment' });
    expect(r.text).toBe(JSON.stringify(JSON.parse(fixture('text.json'))));
  });

  it('is refused by name for what exists only at OpenAI, before any provider is asked', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'anthropic', 'claude-sonnet-5-6');
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: RESPONSES, body: JSON.stringify({ ...ASK, previous_response_id: 'resp_1' }) }).result;
    expect(r.error).toMatchObject({ status: 400, error: { code: 'UNSUPPORTED_FEATURE', message: expect.stringContaining('previous_response_id') } });
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe('background: an OpenAI model that takes tools only on Responses', () => {
  const chat = { model: 'gpt-5.5', messages: [{ role: 'user', content: 'Weather?' }], tools: [CHAT_TOOL] };

  it('serves a Chat Completions app whose group pins it', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'openai', 'gpt-6.3-astra');
    h.fetch.mockImplementation(async () => jsonResponse(JSON.parse(fixture('reasoning.json'))));
    const r = await h.proxy(APP, { sessionKey, providerId: 'openai', url: CHAT, body: JSON.stringify(chat) }).result;
    expect(upstream(h).url).toBe(RESPONSES);
    expect(JSON.parse(upstream(h).body)).toMatchObject({ model: 'gpt-6.3-astra', store: false, tools: [{ type: 'function', name: 'get_weather' }] });
    expect(JSON.parse(upstream(h).body)).not.toHaveProperty('reasoning');
    expect(JSON.parse(r.text)).toMatchObject({ object: 'chat.completion', choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { name: 'get_weather' } }] } }] });
    expect(requestLog(h)[0]).toMatchObject({ actualModel: 'gpt-6.3-astra', outputTokens: JSON.parse(fixture('reasoning.json')).usage.output_tokens });
  });

  it('is asked on Chat Completions when the request has no tools', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'openai', 'gpt-6.3-astra');
    h.fetch.mockImplementation(async () => jsonResponse({ choices: [], usage: {} }));
    await h.proxy(APP, { sessionKey, providerId: 'openai', url: CHAT, body: JSON.stringify({ ...chat, tools: undefined }) }).result;
    expect(upstream(h).url).toBe(CHAT);
  });

  it('serves a Claude app\'s stream', async () => {
    const { h, sessionKey } = await appInGroup('anthropic', 'openai', 'gpt-6-luna');
    h.fetch.mockImplementation(async () => sse(fixture('reasoning.sse')));
    const r = await h.proxy(APP, {
      sessionKey, providerId: 'anthropic', url: 'https://api.anthropic.com/v1/messages',
      body: JSON.stringify({ model: 'claude-sonnet-5-6', max_tokens: 900, stream: true, messages: chat.messages, tools: [{ name: 'get_weather', input_schema: { type: 'object' } }] }),
    }).result;
    expect(upstream(h).url).toBe(RESPONSES);
    expect(JSON.parse(upstream(h).body)).not.toHaveProperty('stream_options');
    expect(r.text).toContain('"type":"signature_delta"');
    expect(r.text).toContain('"stop_reason":"tool_use"');
    expect(r.text.trimEnd().endsWith('{"type":"message_stop"}')).toBe(true);
  });
});

describe('background: local tools on the Responses API, through the bridge', () => {
  async function throughBridge(h: Harness, sessionKey: string, body: object): Promise<any[]> {
    h.nativeHost = (msg: any, conn: FakeNativeConnection) => {
      if (msg.type === 'ping') conn.reply({ type: 'pong' });
      if (msg.type === 'start-proxy') conn.reply({ type: 'proxy-started' });
    };
    await h.internal('startBridgeProxy', { sessionKey, port: 19280 }, senderFor(APP));
    const bridge = h.nativeConnections.find((c) => c.fromExtension.some((m) => m.type === 'start-proxy'))!;
    bridge.reply({ type: 'proxy_http', requestId: 'r1', sessionKey, method: 'POST', headers: {}, providerId: 'openai', url: RESPONSES, body: JSON.stringify(body) });
    await h.until(() => bridge.fromExtension.some((m) => m.requestId === 'r1' && /done|error/.test(m.type)), 5_000, 'the end of the reply');
    return bridge.fromExtension.filter((m) => m.requestId === 'r1');
  }

  it('are routed like an app in the browser', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'anthropic', 'claude-sonnet-5-6');
    h.fetch.mockImplementation(async () => jsonResponse(CLAUDE_REPLY));
    const replies = await throughBridge(h, sessionKey, { ...ASK, tools: [TOOL] });
    expect(upstream(h).url).toBe('https://api.anthropic.com/v1/messages');
    expect(JSON.parse(replies.map((m) => m.chunk ?? '').join(''))).toMatchObject({ object: 'response', status: 'completed' });
  });

  it('are told by name what can\'t be routed', async () => {
    const { h, sessionKey } = await appInGroup('openai', 'anthropic', 'claude-sonnet-5-6');
    const [reply] = await throughBridge(h, sessionKey, { ...ASK, tools: [{ type: 'file_search', vector_store_ids: ['vs_1'] }] });
    expect(reply).toMatchObject({ type: 'proxy_http_error', status: 400, code: 'UNSUPPORTED_FEATURE', error: expect.stringContaining('file_search') });
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('go out byte for byte when nothing routes them', async () => {
    const { h, sessionKey } = await appInGroup('openai');
    h.fetch.mockImplementation(async () => sse(fixture('text.sse')));
    const body = { ...ASK, stream: true, tools: [{ type: 'web_search' }] };
    await throughBridge(h, sessionKey, body);
    expect(upstream(h).body).toBe(JSON.stringify(body));
  });
});
