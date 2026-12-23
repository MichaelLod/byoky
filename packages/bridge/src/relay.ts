/**
 * The relay `byoky-bridge run` puts between a tool and the bridge.
 *
 * The bridge's own port comes and goes: the browser starts it, and its
 * session ends when the wallet locks, after 24 hours, or with the browser.
 * The relay lives as long as the tool. It holds each request until its reply
 * begins, so one that finds the session gone can be sent again once the user
 * has let the tool back in.
 *
 * The tool gets a key that only this relay takes. The relay puts the bridge
 * token in its place, so nothing the tool logs or hands to its children
 * reaches the wallet once the run is over (see toolKey in run-mode.ts).
 */

import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { hasValidToken, isBrowserCrossSiteRequest, MAX_BODY_SIZE, readBody, TOKEN_HEADERS } from './proxy-server.js';

export interface RelayOptions {
  /** Where the bridge listens. */
  bridgePort: number;
  /** The bridge token (token.ts). */
  token: string;
  /** What the tool sends as its API key. */
  key: string;
  /**
   * Asks the wallet to let the tool back in; rejects when that fails. `down`:
   * nothing listens on the bridge's port, which may only be restarting.
   */
  reconnect: (down: boolean) => Promise<void>;
}

export interface Relay {
  port: number;
  close(): void;
}

/** Not passed on: they belong to one connection, or carry the tool's key. */
const OWN_HEADERS = new Set(['host', 'connection', 'keep-alive', 'content-length', 'transfer-encoding', 'authorization', ...TOKEN_HEADERS]);

/** The bridge's answers that mean "the wallet has to let the tool back in". */
const SESSION_GONE = new Set(['bridge_session_expired', 'WALLET_LOCKED']);

/** The session was gone, and nothing has been sent to a provider. */
class SessionGone extends Error {
  constructor(readonly down: boolean) {
    super(down ? 'the bridge isn\'t running' : 'the wallet ended the session');
  }
}

/** The wallet didn't let the tool back in. */
class NoWallet extends Error {
  constructor(reason: unknown) {
    super(reason instanceof Error ? reason.message : 'unknown error');
  }
}

export function startRelay(opts: RelayOptions): Promise<Relay> {
  // One page for every request that waits, however many a tool sends at once.
  let reconnecting: Promise<void> | undefined;
  const reconnect = (down: boolean) => (reconnecting ??= opts.reconnect(down).finally(() => { reconnecting = undefined; }));

  /** Sends the request to the bridge and its reply to the tool. */
  function pass(req: IncomingMessage, res: ServerResponse, body: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      const headers: Record<string, string | string[]> = { 'x-api-key': opts.token, 'content-length': String(body.length) };
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined && !OWN_HEADERS.has(name)) headers[name] = value;
      }
      const upstream = request({ host: '127.0.0.1', port: opts.bridgePort, path: req.url, method: req.method, headers }, (reply) => {
        const status = reply.statusCode ?? 502;
        const start = () => {
          const { connection: _connection, 'keep-alive': _keepAlive, 'transfer-encoding': _encoding, ...rest } = reply.headers;
          res.writeHead(status, rest);
        };
        if (status !== 401 && status !== 423) {
          start();
          reply.pipe(res);
          reply.on('end', resolve);
          // The bridge broke the reply off: so does the relay, rather than
          // pass half of it off as whole.
          reply.on('error', () => { res.destroy(); resolve(); });
          return;
        }
        const chunks: Buffer[] = [];
        reply.on('data', (chunk: Buffer) => chunks.push(chunk));
        reply.on('error', reject);
        reply.on('end', () => {
          const text = Buffer.concat(chunks);
          if (SESSION_GONE.has(codeOf(text))) return reject(new SessionGone(false));
          start();
          res.end(text);
          resolve();
        });
      });
      // Only a connection that never came about is sure to have sent nothing.
      upstream.on('error', (err: NodeJS.ErrnoException) => reject(err.code === 'ECONNREFUSED' ? new SessionGone(true) : err));
      // The tool hung up (Ctrl-C): the bridge stops the provider's call.
      res.on('close', () => { if (!res.writableFinished) { upstream.destroy(); resolve(); } });
      upstream.end(body);
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (isBrowserCrossSiteRequest(req)) return refuse(res, 403, 'relay_forbidden', 'Web pages can\'t use this address.');
    if (!hasValidToken(req, opts.key)) return refuse(res, 401, 'relay_key_invalid', 'This address only answers the tool that `byoky-bridge run` started.');
    let body: Buffer;
    try {
      body = await readBody(req);
    } catch {
      return refuse(res, 413, 'payload_too_large', `The request is over the ${MAX_BODY_SIZE / 1024 / 1024} MB the bridge takes.`);
    }
    try {
      try {
        await pass(req, res, body);
      } catch (err) {
        if (!(err instanceof SessionGone)) throw err;
        await reconnect(err.down).catch((reason: unknown) => { throw new NoWallet(reason); });
        if (!res.destroyed) await pass(req, res, body);
      }
    } catch (err) {
      const message = (err instanceof Error ? err.message : 'unknown error').replace(/\.$/, '');
      if (err instanceof NoWallet || err instanceof SessionGone) {
        refuse(res, 401, 'wallet_unavailable', `Byoky couldn't reach your wallet: ${message}. Send the request again to be asked again.`);
      } else {
        // Not the tool's login. The provider may have the request already.
        refuse(res, 502, 'bridge_interrupted', `The connection to your wallet broke off: ${message}. Send the request again.`);
      }
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => res.destroy());
  });
  // An agent's request can wait for the user, and for a slow model.
  server.requestTimeout = 0;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') return reject(new Error('No port'));
      resolve({
        port: address.port,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

function codeOf(body: Buffer): string {
  try {
    const { code } = JSON.parse(body.toString('utf8')) as { code?: unknown };
    return typeof code === 'string' ? code : '';
  } catch {
    return '';
  }
}

/** An error every SDK can read, and none of them repeats by itself. */
function refuse(res: ServerResponse, status: number, code: string, message: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
  res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', code, message } }));
}
