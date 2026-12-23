/**
 * What the native messaging host does with each message, without the
 * stdin/stdout wiring (that is host.ts), so tests can drive it.
 *
 * It runs a local gateway through which any CLI, desktop or server app makes
 * LLM calls with the user's wallet. The bridge only relays: the extension
 * makes every call to a provider, and no key ever reaches the bridge.
 */

import type { Server } from 'node:http';
import {
  startProxyServer,
  handleProxyResponse,
  isValidProxyPort,
  type ProxyResponseMessage,
} from './proxy-server.js';
import type { OversizedMessage } from './native-messaging.js';

interface BridgePong {
  type: 'pong';
  version: string;
}

interface StartProxyRequest {
  type: 'start-proxy';
  port: number;
  sessionKey: string;
  providers: string[];
  /** All the app asked for, with a key or without. Extensions from before 1.3.0 don't say. */
  requested?: string[];
}

interface StartProxyResponse {
  type: 'proxy-started';
  port: number;
}

/** What an extension from before 1.3.0 is told, which still hands the bridge a Claude setup token's calls. */
const SETUP_TOKEN_REFUSED = 'Byoky no longer supports Claude subscriptions. Update the Byoky extension, then add an Anthropic API key to your wallet';

const isStringList = (list: unknown): boolean => Array.isArray(list) && list.every((p) => typeof p === 'string');

export interface HostOptions {
  /** Sends one native message to the extension. */
  writeMessage: (msg: unknown) => void;
  /** Returns the bridge token clients must present to the HTTP proxy. */
  loadToken: () => string;
}

export interface Host {
  handleMessage(msg: unknown): Promise<void>;
  /**
   * A message too large to read: ends the reply it was part of, whose
   * client would otherwise wait for the rest, or take what it has as whole.
   */
  handleOversized(msg: OversizedMessage): void;
  /** Stops the HTTP proxy, if one is running. */
  close(): void;
}

export function createHost(opts: HostOptions): Host {
  const { writeMessage, loadToken } = opts;
  interface RunningProxy {
    server: Server;
    sessionKey: string;
    port: number;
    providers: string[];
  }
  let runningProxy: RunningProxy | null = null;

  async function handleMessage(msg: unknown): Promise<void> {
    if (!msg || typeof msg !== 'object') return;

    const message = msg as { type: string };

    if (message.type === 'ping') {
      writeMessage({ type: 'pong', version: '0.3.0' } satisfies BridgePong);
      return;
    }

    if (message.type === 'proxy' || message.type === 'proxy_direct_fetch') {
      refuseSetupToken(message.type, (msg as { requestId: string }).requestId);
      return;
    }

    // Start HTTP proxy server for CLI tools (OpenClaw)
    if (message.type === 'start-proxy') {
      await handleStartProxy(msg as StartProxyRequest);
      return;
    }

    // Streaming response from extension for an HTTP proxy request
    if (
      message.type === 'proxy_http_response_meta' ||
      message.type === 'proxy_http_response_chunk' ||
      message.type === 'proxy_http_response_done' ||
      message.type === 'proxy_http_error'
    ) {
      handleProxyResponse(msg as ProxyResponseMessage);
      return;
    }
  }

  /** 'proxy' came from a web page, by way of the extension; 'proxy_direct_fetch' from a client of this bridge. */
  function refuseSetupToken(type: 'proxy' | 'proxy_direct_fetch', requestId: string): void {
    if (type === 'proxy') writeMessage({ type: 'proxy_error', requestId, error: SETUP_TOKEN_REFUSED });
    else handleProxyResponse({ type: 'proxy_http_error', requestId, status: 403, error: SETUP_TOKEN_REFUSED });
  }

  async function handleStartProxy(req: StartProxyRequest): Promise<void> {
    // Validate before touching a running proxy, so a bad request can't take
    // down a working one.
    if (
      !isValidProxyPort(req.port) ||
      typeof req.sessionKey !== 'string' || !req.sessionKey ||
      !isStringList(req.providers) || (req.requested !== undefined && !isStringList(req.requested))
    ) {
      writeMessage({ type: 'proxy_error', requestId: 'start-proxy', error: 'Invalid start-proxy request' });
      return;
    }

    // Same session already running → ack and exit. This is the steady-state
    // case (browser tab refreshes, extension service worker reconnect, etc.).
    if (runningProxy && runningProxy.sessionKey === req.sessionKey && runningProxy.port === req.port) {
      writeMessage({ type: 'proxy-started', port: req.port } satisfies StartProxyResponse);
      return;
    }

    // Different session/port → tear down the old listener so we don't keep
    // forwarding requests with a stale (likely revoked) sessionKey.
    if (runningProxy) {
      try { runningProxy.server.close(); } catch { /* best-effort */ }
      runningProxy = null;
    }

    try {
      const server = await startProxyServer({
        port: req.port,
        sessionKey: req.sessionKey,
        providers: req.providers,
        requested: req.requested,
        token: loadToken(),
        sendToExtension: writeMessage,
      });
      runningProxy = { server, sessionKey: req.sessionKey, port: req.port, providers: req.providers };
      writeMessage({ type: 'proxy-started', port: req.port } satisfies StartProxyResponse);
    } catch (e) {
      const inUse = (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
      writeMessage({
        type: 'proxy_error',
        requestId: 'start-proxy',
        error: inUse ? `Port ${req.port} is already in use` : 'Failed to start proxy server',
      });
    }
  }

  function handleOversized({ type, requestId, bytes }: OversizedMessage): void {
    if (!requestId) return;
    if (type === 'proxy' || type === 'proxy_direct_fetch') {
      refuseSetupToken(type, requestId);
    } else if (type?.startsWith('proxy_http_')) {
      handleProxyResponse({ type: 'proxy_http_error', requestId, error: `Reply too large for Byoky Bridge (${Math.round(bytes / (1024 * 1024))} MB)` });
    }
  }

  function close(): void {
    runningProxy?.server.close();
    runningProxy = null;
  }

  return { handleMessage, handleOversized, close };
}
