import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { createHost, type Host } from '../src/host-core.js';

const TOKEN = 'k3Yh8vW2n0QpLr5sT7uX9zA1bC3dE5fG7hJ9kM1nP3q';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

type Msg = Record<string, unknown> & { type: string };

// Starts like an MP3 frame; 0xff never occurs in UTF-8.
const AUDIO = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0xc3, 0x28, 0xa0, 0xa1, 0xe2, 0x28, 0xa1, 0xf0]);

let messages: Msg[];
let host: Host;

beforeEach(() => {
  messages = [];
  host = createHost({
    writeMessage: (m) => messages.push(m as Msg),
    loadToken: () => TOKEN,
  });
});

afterEach(() => {
  host.close();
});

const ofType = (type: string) => messages.filter((m) => m.type === type);

/** Sends a request to a started bridge; `sent()` waits until the extension has it and returns its id. */
function ask(port: number, path = '/anthropic/v1/messages') {
  const reply = new Promise<{ status: number; retry: unknown; body: Buffer }>((resolve, reject) => {
    const client = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'x-api-key': TOKEN } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, retry: res.headers['x-should-retry'], body: Buffer.concat(parts) }));
      res.on('error', reject);
    });
    client.on('error', reject);
    client.end('{}');
  });
  const sent = async () => {
    await expect.poll(() => ofType('proxy_http').length).toBe(1);
    return ofType('proxy_http')[0].requestId as string;
  };
  return { reply, sent };
}

async function started(): Promise<number> {
  const port = await freePort();
  await host.handleMessage({ type: 'start-proxy', port, sessionKey: 's', providers: ['anthropic'] });
  return port;
}

// F038: the host dropped a message over its limit without a word.
describe('a message too large to read', () => {
  it('ends the reply it was part of with an error', async () => {
    const { reply, sent } = ask(await started());
    host.handleOversized({ bytes: 22_020_442, type: 'proxy_http_response_chunk', requestId: await sent() });
    const { status, body } = await reply;
    expect(status).toBe(502);
    expect(body.toString()).toBe(JSON.stringify({ error: 'Reply too large for Byoky Bridge (21 MB)' }));
  });

  it('breaks off a reply that has begun, instead of passing it off as whole', async () => {
    const { reply, sent } = ask(await started());
    const requestId = await sent();
    await host.handleMessage({ type: 'proxy_http_response_meta', requestId, status: 200, headers: { 'content-type': 'application/json' } });
    await host.handleMessage({ type: 'proxy_http_response_chunk', requestId, chunk: '{"half":' });
    host.handleOversized({ bytes: 22_020_442, type: 'proxy_http_response_chunk', requestId });
    await expect(reply).rejects.toThrow();
  });

  it('is ignored when it can\'t be told what it was part of', () => {
    host.handleOversized({ bytes: 22_020_442 });
    expect(messages).toEqual([]);
  });
});

// openspec credential-management: an extension from before 1.3.0 hands the
// bridge a Claude setup token and has it call Anthropic.
describe('a setup token\'s call from an older extension', () => {
  const CALL = { url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: { authorization: 'Bearer sk-ant-oat01-SECRET' }, body: '{}' };
  let fetched: ReturnType<typeof vi.spyOn>;
  let stderr: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));
    stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });
  afterEach(() => {
    expect(fetched).not.toHaveBeenCalled();
    expect(JSON.stringify([messages, stderr.mock.calls])).not.toContain('SECRET');
    vi.restoreAllMocks();
  });

  it('is refused for a web page', async () => {
    await host.handleMessage({ type: 'proxy', requestId: 'p1', ...CALL });
    host.handleOversized({ bytes: 22_020_442, type: 'proxy', requestId: 'p2' });
    expect(messages).toEqual(['p1', 'p2'].map((requestId) => ({ type: 'proxy_error', requestId, error: expect.stringContaining('Update the Byoky extension') })));
  });

  it.each(['read', 'too large to read'])('is refused for a local tool, which isn\'t to try again (%s)', async (how) => {
    const { reply, sent } = ask(await started());
    const requestId = await sent();
    if (how === 'read') await host.handleMessage({ type: 'proxy_direct_fetch', requestId, ...CALL });
    else host.handleOversized({ bytes: 22_020_442, type: 'proxy_direct_fetch', requestId });
    const { status, retry, body } = await reply;
    expect([status, retry]).toEqual([403, 'false']);
    expect(body.toString()).toContain('Update the Byoky extension');
  });
});

describe('start-proxy', () => {
  it.each([
    { port: 80, sessionKey: 's', providers: ['anthropic'] },
    { port: '19280', sessionKey: 's', providers: ['anthropic'] },
    { port: 19280, sessionKey: '', providers: ['anthropic'] },
    { port: 19280, sessionKey: 's', providers: 'anthropic' },
    { port: 19280, sessionKey: 's', providers: [1] },
  ])('rejects %o', async (req) => {
    await host.handleMessage({ type: 'start-proxy', ...req });
    expect(messages).toEqual([{ type: 'proxy_error', requestId: 'start-proxy', error: 'Invalid start-proxy request' }]);
  });

  it('starts once and acks a repeat for the same session', async () => {
    const port = await freePort();
    await host.handleMessage({ type: 'start-proxy', port, sessionKey: 's', providers: ['anthropic'] });
    await host.handleMessage({ type: 'start-proxy', port, sessionKey: 's', providers: ['anthropic'] });
    expect(messages).toEqual([{ type: 'proxy-started', port }, { type: 'proxy-started', port }]);
  });

  it('passes a binary reply through byte for byte', async () => {
    const { reply, sent } = ask(await started(), '/anthropic/v1/files/f1/content');
    const requestId = await sent();
    await host.handleMessage({ type: 'proxy_http_response_meta', requestId, status: 200, headers: { 'content-type': 'audio/mpeg' } });
    for (const part of [AUDIO.subarray(0, 3), AUDIO.subarray(3)]) {
      await host.handleMessage({ type: 'proxy_http_response_chunk', requestId, chunk: part.toString('base64'), chunkEncoding: 'base64' });
    }
    await host.handleMessage({ type: 'proxy_http_response_done', requestId });
    expect((await reply).body.equals(AUDIO)).toBe(true);
  });

  it('tells the extension when a client hangs up', async () => {
    const port = await started();
    const client = request({ host: '127.0.0.1', port, path: '/anthropic/v1/messages', method: 'POST', headers: { 'x-api-key': TOKEN } });
    client.on('error', () => {});
    client.end('{}');
    await expect.poll(() => ofType('proxy_http').length).toBe(1);
    client.destroy();
    await expect.poll(() => ofType('proxy_http_cancel')).toEqual([{ type: 'proxy_http_cancel', requestId: ofType('proxy_http')[0].requestId }]);
  });
});
