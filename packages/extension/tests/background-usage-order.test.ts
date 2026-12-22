import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  startBackground,
  walletStorage,
  connectApproved,
  jsonResponse,
  requestLog,
  type FakeNativeConnection,
  type FakePort,
  type Harness,
} from './helpers/background-harness';

// openspec usage-accounting: a reply's tokens are counted before the app
// hears that it is complete. The background sent DONE first and counted
// afterwards, so session.getUsage() right after a reply could miss it.

const APP = 'https://app.example';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const BODY = JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
const REPLY = { type: 'message', role: 'assistant', content: [{ type: 'text', text: 'hello' }], usage: { input_tokens: 12, output_tokens: 30 } };

const API_KEY = [{ id: 'a1', providerId: 'anthropic', key: 'sk-ant-test' }];
const SETUP_TOKEN = [{ id: 'oat', providerId: 'anthropic', key: 'sk-ant-oat01-test', authMethod: 'oauth' as const }];

afterEach(() => {
  vi.unstubAllGlobals();
});

async function connectedApp(creds: typeof API_KEY | typeof SETUP_TOKEN): Promise<{ h: Harness; sessionKey: string }> {
  const h = await startBackground({ local: await walletStorage(creds) });
  await h.unlock();
  const { payload } = await connectApproved(h, APP, { providers: [{ id: 'anthropic' }] });
  return { h, sessionKey: payload.sessionKey };
}

/** A bridge host that answers a request with REPLY; `onDone` runs right after its last message. */
function bridgeWithReply(onDone: (conn: FakeNativeConnection) => void = () => {}) {
  return (msg: any, conn: FakeNativeConnection) => {
    if (msg.type === 'ping') conn.reply({ type: 'pong' });
    if (msg.type !== 'proxy') return;
    conn.reply({ type: 'proxy_response_meta', requestId: msg.requestId, status: 200, headers: { 'content-type': 'application/json' } });
    conn.reply({ type: 'proxy_response_chunk', requestId: msg.requestId, chunk: JSON.stringify(REPLY) });
    conn.reply({ type: 'proxy_response_done', requestId: msg.requestId });
    onDone(conn);
  };
}

/** Runs `then` in the same turn in which the background sends `port` a message of `type`. */
function onSent(port: FakePort, type: string, then: () => void) {
  const post = port.postMessage.bind(port);
  port.postMessage = (msg: unknown) => {
    post(msg);
    if ((msg as { type?: string }).type === type) then();
  };
}

/** Sends a request and asks for the session's usage the moment the reply is complete. */
async function usageOnDone(h: Harness, sessionKey: string) {
  // Slow enough that nothing written after DONE is there when it is read.
  h.local.latency = () => 5;
  const usagePort = h.openPort('byoky-message', APP);
  const { port, result } = h.proxy(APP, { sessionKey, providerId: 'anthropic', url: ANTHROPIC_URL, body: BODY });
  onSent(port, 'BYOKY_PROXY_RESPONSE_DONE', () => {
    usagePort.send({ type: 'BYOKY_SESSION_USAGE', id: 'u1', requestId: 'u1', payload: { sessionKey } });
  });
  expect((await result).error).toBeUndefined();
  return (await usagePort.waitFor((m) => m.type === 'BYOKY_SESSION_USAGE_RESPONSE')).payload;
}

const usageTotal = (h: Harness) =>
  (h.local.data.usageTotals as Record<string, Record<string, number>> | undefined)?.[APP]?.anthropic ?? 0;

const COUNTED = { requests: 1, inputTokens: 12, outputTokens: 30 };

describe('background: usage is counted before a reply is complete', () => {
  it('for a request with an API key', async () => {
    const { h, sessionKey } = await connectedApp(API_KEY);
    h.fetch.mockResolvedValue(jsonResponse(REPLY));
    expect(await usageOnDone(h, sessionKey)).toMatchObject(COUNTED);
  });

  it('for a request that goes through the bridge with a setup token', async () => {
    const { h, sessionKey } = await connectedApp(SETUP_TOKEN);
    h.nativeHost = bridgeWithReply();
    expect(await usageOnDone(h, sessionKey)).toMatchObject(COUNTED);
  });

  it.each([
    ['an API key', API_KEY],
    ['a setup token', SETUP_TOKEN],
  ])('but a write that never ends doesn\'t hold the reply back (%s)', async (_name, creds) => {
    const { h, sessionKey } = await connectedApp(creds);
    h.nativeHost = bridgeWithReply();
    h.fetch.mockResolvedValue(jsonResponse(REPLY));
    const { port, result } = h.proxy(APP, { sessionKey, providerId: 'anthropic', url: ANTHROPIC_URL, body: BODY });
    // The entry is there; from the last piece of the reply on, storage hangs.
    onSent(port, 'BYOKY_PROXY_RESPONSE_CHUNK', () => { h.local.set = () => new Promise(() => {}); });
    const reply = await result;
    expect(reply.done).toBe(true);
    expect(reply.error).toBeUndefined();
    expect(JSON.parse(reply.text)).toEqual(REPLY);
  });

  it.each([
    ['an API key', API_KEY],
    ['a setup token', SETUP_TOKEN],
  ])('and only once when the app goes away while it is counted (%s)', async (_name, creds) => {
    const { h, sessionKey } = await connectedApp(creds);
    h.nativeHost = bridgeWithReply();
    h.fetch.mockResolvedValue(jsonResponse(REPLY));
    h.local.latency = () => 5;
    const { port } = h.proxy(APP, { sessionKey, providerId: 'anthropic', url: ANTHROPIC_URL, body: BODY });
    onSent(port, 'BYOKY_PROXY_RESPONSE_CHUNK', () => { setTimeout(() => port.close(), 2); });
    await h.until(() => usageTotal(h) > 0, 5_000, 'the usage counted');
    await new Promise((r) => setTimeout(r, 150));
    expect(usageTotal(h)).toBe(42);
    expect(requestLog(h)).toEqual([expect.objectContaining({ status: 200, inputTokens: 12, outputTokens: 30 })]);
  });

  it('and a bridge that quits after its last message doesn\'t turn the reply into an error', async () => {
    const { h, sessionKey } = await connectedApp(SETUP_TOKEN);
    h.nativeHost = bridgeWithReply((conn) => conn.crash());
    h.local.latency = () => 5;
    const reply = await h.proxy(APP, { sessionKey, providerId: 'anthropic', url: ANTHROPIC_URL, body: BODY }).result;
    expect(reply.error).toBeUndefined();
    expect(reply.done).toBe(true);
    await h.until(() => usageTotal(h) === 42, 5_000, 'the usage counted');
  });
});
