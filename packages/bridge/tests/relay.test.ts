import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, request, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import { startRelay, type Relay, type RelayOptions } from '../src/relay.js';

const TOKEN = 'bridge-token';
const KEY = 'byoky-tool-key';
const closers: Array<() => void> = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

/** A stand-in for the bridge on `port` (any free one when 0). */
function bridge(handler: RequestListener, port = 0): Promise<{ port: number; server: Server; requests: Array<{ req: IncomingMessage; body: string }> }> {
  const requests: Array<{ req: IncomingMessage; body: string }> = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => { requests.push({ req, body }); handler(req, res); });
  });
  closers.push(() => { server.close(); server.closeAllConnections(); });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ port: (server.address() as { port: number }).port, server, requests })));
}

async function relay(opts: Partial<RelayOptions> & { bridgePort: number }): Promise<Relay> {
  const r = await startRelay({ token: TOKEN, key: KEY, reconnect: async () => { throw new Error('not expected'); }, ...opts });
  closers.push(r.close);
  return r;
}

const post = (port: number, headers: Record<string, string> = { authorization: `Bearer ${KEY}` }, body = '{"model":"m"}') =>
  fetch(`http://127.0.0.1:${port}/openai/v1/responses?a=b`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

const EXPIRED: RequestListener = (_req, res) => {
  res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'expired', code: 'bridge_session_expired' }));
};

describe('relay', () => {
  it('passes a request on with the bridge token in place of the tool\'s key', async () => {
    const b = await bridge((_req, res) => res.writeHead(201, { 'x-request-id': 'r1', 'content-type': 'text/plain' }).end('hi'));
    const { port } = await relay({ bridgePort: b.port });
    const res = await post(port, { authorization: `Bearer ${KEY}`, 'openai-beta': 'x' });
    expect([res.status, res.headers.get('x-request-id'), await res.text()]).toEqual([201, 'r1', 'hi']);
    const { req, body } = b.requests[0];
    expect([req.method, req.url, body]).toEqual(['POST', '/openai/v1/responses?a=b', '{"model":"m"}']);
    expect(req.headers).toMatchObject({ 'x-api-key': TOKEN, 'openai-beta': 'x' });
    expect(req.headers).not.toHaveProperty('authorization');
  });

  it.each([['x-api-key', KEY], ['x-goog-api-key', KEY], ['authorization', `Bearer ${KEY}`]])('takes the key from %s', async (name, value) => {
    const b = await bridge((_req, res) => res.end('ok'));
    const { port } = await relay({ bridgePort: b.port });
    expect((await post(port, { [name]: value })).status).toBe(200);
  });

  it('refuses everyone else: no key, the bridge token, a web page', async () => {
    const b = await bridge((_req, res) => res.end('ok'));
    const { port } = await relay({ bridgePort: b.port });
    expect((await post(port, {})).status).toBe(401);
    expect((await post(port, { 'x-api-key': TOKEN })).status).toBe(401);
    expect((await post(port, { 'x-api-key': KEY, origin: 'https://evil.example' })).status).toBe(403);
    expect(b.requests).toHaveLength(0);
  });

  it('streams a reply as it comes, however long', async () => {
    let write: (text: string) => void = () => {};
    let end = () => {};
    const b = await bridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      write = (text) => { res.write(text); };
      end = () => { res.end(); };
      res.write('first');
    });
    const { port } = await relay({ bridgePort: b.port });
    const reader = (await post(port)).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first');
    const big = 'x'.repeat(3_000_000);
    write(big);
    end();
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
    }
    expect(length).toBe(big.length);
  });

  it('breaks a reply off when the bridge does, and never sends its request again', async () => {
    const reconnect = vi.fn(async () => {});
    const b = await bridge((_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('half'); setTimeout(() => res.destroy(), 20); });
    const { port } = await relay({ bridgePort: b.port, reconnect });
    const res = await post(port);
    await expect(res.text()).rejects.toThrow();
    expect(b.requests).toHaveLength(1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('hangs up on the bridge when the tool does', async () => {
    let gone = false;
    const b = await bridge((_req, res) => { res.on('close', () => { gone = true; }); });
    const { port } = await relay({ bridgePort: b.port });
    const req = request({ host: '127.0.0.1', port, path: '/openai/v1/responses', method: 'POST', headers: { 'x-api-key': KEY } });
    req.on('error', () => {});
    req.end('{}');
    await expect.poll(() => b.requests.length).toBe(1);
    req.destroy();
    await expect.poll(() => gone).toBe(true);
  });

  it('passes on the wallet\'s and the provider\'s own errors', async () => {
    const b = await bridge((_req, res) => res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"bad key","code":"invalid_api_key"}}'));
    const { port } = await relay({ bridgePort: b.port });
    const res = await post(port);
    expect([res.status, await res.text()]).toEqual([401, '{"error":{"message":"bad key","code":"invalid_api_key"}}']);
  });
});

describe('relay: the wallet locked while the tool runs', () => {
  it('asks once for all waiting requests, then sends each again', async () => {
    let open = false;
    let release = () => {};
    const reconnect = vi.fn(() => new Promise<void>((resolve) => { release = () => { open = true; resolve(); }; }));
    const b = await bridge((req, res) => (open ? res.end('answered') : EXPIRED(req, res)));
    const { port } = await relay({ bridgePort: b.port, reconnect });
    const replies = [post(port), post(port, undefined, '{"n":2}'), post(port)];
    await expect.poll(() => b.requests.length).toBe(3);
    await new Promise((r) => setTimeout(r, 30));
    release();
    expect(await Promise.all(replies.map(async (r) => (await r).text()))).toEqual(['answered', 'answered', 'answered']);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(reconnect).toHaveBeenCalledWith(false);
    expect(b.requests.slice(3).map((r) => r.body).sort()).toEqual(['{"model":"m"}', '{"model":"m"}', '{"n":2}']);
  });

  it('comes back after the browser was closed', async () => {
    const first = await bridge((_req, res) => res.end('x'));
    first.server.close();
    first.server.closeAllConnections();
    const reconnect = vi.fn(async () => { await bridge((_req, res) => res.end('back'), first.port); });
    const { port } = await relay({ bridgePort: first.port, reconnect });
    expect(await (await post(port)).text()).toBe('back');
    expect(reconnect).toHaveBeenCalledWith(true);
  });

  it('tells the tool when the user declines, and asks again next time', async () => {
    const reconnect = vi.fn(async () => { throw new Error('User rejected the connection.'); });
    const b = await bridge(EXPIRED);
    const { port } = await relay({ bridgePort: b.port, reconnect });
    const res = await post(port);
    expect(res.status).toBe(401);
    expect(res.headers.get('x-should-retry')).toBe('false');
    expect((await res.json() as { error: { message: string } }).error.message).toBe('Byoky couldn\'t reach your wallet: User rejected the connection. Send the request again to be asked again.');
    await post(port);
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  it('doesn\'t call a broken connection a login problem, nor send the request again', async () => {
    const b = await bridge((req) => { req.socket.destroy(); });
    const { port } = await relay({ bridgePort: b.port });
    const res = await post(port);
    expect([res.status, res.headers.get('x-should-retry')]).toEqual([502, 'false']);
    expect((await res.json() as { error: { code: string } }).error.code).toBe('bridge_interrupted');
    expect(b.requests).toHaveLength(1);
  });

  it('gives up on a session that ends again at once', async () => {
    const b = await bridge(EXPIRED);
    const { port } = await relay({ bridgePort: b.port, reconnect: async () => {} });
    expect((await post(port)).status).toBe(401);
    expect(b.requests).toHaveLength(2);
  });
});
