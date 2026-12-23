/**
 * `byoky-bridge connect` — loopback handshake that kicks the extension
 * into starting the HTTP proxy on 127.0.0.1:<port>.
 *
 * Flow:
 *   1. CLI spins up an HTTP server on 127.0.0.1:19281. The port is fixed:
 *      the page's origin is the app the wallet knows, so its spending cap
 *      and routing group carry over from one run to the next.
 *   2. Serves /, /auth-sdk.js, POST /done.
 *   3. Opens the URL in the default browser.
 *   4. The page runs ByokySDK.connect() → user approves in the wallet popup.
 *   5. Page posts {action:'startBridgeProxy', sessionKey, port} via
 *      window.postMessage. The extension's content script (content.ts)
 *      already trusts 127.0.0.1 for this action, so it forwards to the
 *      background script, which opens the native-messaging port and tells
 *      the bridge to `server.listen(port)`.
 *   6. Page POSTs /done — CLI resolves, polls /health with the bridge
 *      token, exits. Only the page itself can do that: /done wants JSON
 *      from the page's own origin and a nonce that is only in the page.
 *
 * The loopback server only lives for this handshake. The bridge proxy on
 * :19280 is held alive by the extension's service worker afterwards.
 */

import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { platform } from 'node:os';
import { loadOrCreateToken } from './token.js';
import { cleanPageMessage, createPageNonce, isFromPage, isPageHost, sameSecret } from './loopback-page.js';

export interface ConnectOptions {
  /** Port the bridge proxy is asked to listen on. */
  port: number;
  providers: string[];
  /** Port the approval page is served on; see DEFAULT_HANDSHAKE_PORT. */
  handshakePort?: number;
  /** Who asks, on the approval page. */
  appName?: string;
  /** Whether every provider has to be there; false takes those the wallet has. */
  required?: boolean;
  /** A model to propose in the wallet: `provider/model`, or its name. */
  suggestedModel?: string;
  /** Tells the user where the page is. Defaults to printing it. */
  announce?: (url: string) => void;
  /** What the page advises after an error. */
  onRetryCommand?: string;
  /** Opens the approval page. Defaults to the system browser. */
  openBrowser?: (url: string) => void;
  /** For tests. */
  handshakeTimeoutMs?: number;
}

export interface ConnectResult {
  providers: string[];
  port: number;
  /** Whether the proposed model answers now. Wallets before 1.3.0 don't say. */
  usesSuggestedModel?: boolean;
}

/**
 * The approval page's port. The wallet keys spending caps and routing
 * groups by the page's origin, so it must not change between runs.
 */
export const DEFAULT_HANDSHAKE_PORT = 19281;

/** The approval page's port is taken, most likely by another one that is open. */
export class PageOpenError extends Error {}

const DEFAULT_APP_NAME = 'your command-line tool';

/**
 * What `byoky-bridge connect` prints once the bridge listens: set up by the
 * providers the wallet granted, which can be fewer than those requested.
 */
export function formatConnectSummary(requested: string[], result: ConnectResult, os: string = platform()): string {
  const granted = result.providers;
  const missing = requested.filter((p) => !granted.includes(p));
  const lines = [
    `\n✓ Bridge listening on http://127.0.0.1:${result.port}`,
    `  Providers: ${granted.join(', ')}`,
  ];
  if (missing.length > 0) {
    lines.push(`  Not available in your wallet: ${missing.join(', ')} (add a key, or route it with a group, then run connect again)`);
  }
  if (granted.includes('anthropic')) {
    lines.push(
      '\nRun Claude Code (or let `byoky-bridge run claude` do all of this):',
      ...(os === 'win32'
        ? [`  $env:ANTHROPIC_BASE_URL = "http://127.0.0.1:${result.port}/anthropic"`, '  $env:ANTHROPIC_API_KEY = byoky-bridge token']
        : [`  export ANTHROPIC_BASE_URL=http://127.0.0.1:${result.port}/anthropic`, '  export ANTHROPIC_API_KEY=$(byoky-bridge token)']),
      '  claude',
      '\nNote: use ANTHROPIC_API_KEY (not AUTH_TOKEN) — Claude Code\'s first-run',
      'wizard checks API_KEY to skip the OAuth login prompt. The bridge checks',
      'the token, strips it and the extension injects the real credential.',
    );
  } else {
    if (missing.includes('anthropic')) lines.push('\nClaude Code needs anthropic, which this bridge doesn\'t have.');
    lines.push('\nClients send the bridge token as their API key: `byoky-bridge token` prints it.');
  }
  return lines.join('\n');
}

const HANDSHAKE_TIMEOUT_MS = 180_000;
const HEALTH_POLL_TIMEOUT_MS = 15_000;
const HEALTH_POLL_INTERVAL_MS = 250;

export async function runConnect(opts: ConnectOptions): Promise<ConnectResult> {
  const { usesSuggestedModel } = await runHandshake(opts);
  // The bridge was asked to listen on opts.port; whatever port the page
  // might claim is not trusted.
  const providers = await pollHealth(opts.port);
  return { providers, port: opts.port, ...(usesSuggestedModel === undefined ? {} : { usesSuggestedModel }) };
}

/** Serves the approval page; resolves once the page reports success. */
export function runHandshake(opts: ConnectOptions): Promise<Pick<ConnectResult, 'usesSuggestedModel'>> {
  const handshakePort = opts.handshakePort ?? DEFAULT_HANDSHAKE_PORT;
  const timeoutMs = opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
  const openBrowser = opts.openBrowser ?? openInBrowser;
  // Only the served page knows this, so only it can finish the handshake.
  const nonce = createPageNonce();

  return new Promise((resolvePromise, rejectPromise) => {
    let resolved = false;
    let finalize: ((result: Pick<ConnectResult, 'usesSuggestedModel'>) => void) | null = null;
    let fail: ((err: Error) => void) | null = null;

    const server: Server = createServer((req, res) => {
      res.setHeader('Cache-Control', 'no-store');

      // A page on another site that rebinds its hostname to 127.0.0.1
      // would reach this server under its own Host name.
      if (!isPageHost(req, handshakePort)) {
        res.writeHead(403);
        res.end();
        return;
      }

      if (req.method === 'POST' && req.url === '/done') {
        if (!isFromPage(req, handshakePort)) {
          res.writeHead(403);
          res.end();
          return;
        }
        const MAX_BODY = 64_000;
        let body = '';
        let oversized = false;
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString();
          if (body.length > MAX_BODY) {
            oversized = true;
            req.destroy();
          }
        });
        req.on('end', () => {
          if (oversized) {
            res.writeHead(413);
            res.end();
            return;
          }
          let data: { nonce?: unknown; error?: unknown; usesSuggestedModel?: unknown } = {};
          try { data = JSON.parse(body || '{}'); } catch { /* ignore */ }
          if (typeof data.nonce !== 'string' || !sameSecret(data.nonce, nonce)) {
            res.writeHead(403);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          if (resolved) return;
          resolved = true;
          if (typeof data.error === 'string' && data.error) {
            fail?.(new Error(cleanPageMessage(data.error) || 'The browser page reported an error'));
            return;
          }
          finalize?.(typeof data.usesSuggestedModel === 'boolean' ? { usesSuggestedModel: data.usesSuggestedModel } : {});
        });
        return;
      }

      if (req.method === 'GET' && req.url === '/auth-sdk.js') {
        try {
          const js = readAuthSdkBundle();
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(js);
        } catch {
          res.writeHead(500);
          res.end('SDK bundle missing');
        }
        return;
      }

      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildConnectPage(opts, nonce));
        return;
      }

      res.writeHead(req.method === 'POST' ? 404 : 405, { Allow: 'GET, POST' });
      res.end();
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    // close() waits for every open connection, and the browser keeps the
    // tab's sockets alive, so drop them or the CLI never gets past here.
    finalize = (result) => {
      clearTimeout(timer);
      server.close(() => resolvePromise(result));
      server.closeAllConnections();
    };
    fail = (err) => {
      clearTimeout(timer);
      server.close(() => rejectPromise(err));
      server.closeAllConnections();
    };

    server.once('error', (err: NodeJS.ErrnoException) => {
      resolved = true;
      clearTimeout(timer);
      rejectPromise(err.code === 'EADDRINUSE'
        ? new PageOpenError(`Port ${handshakePort} is already in use — another \`byoky-bridge connect\` may be running. Finish or close it and try again.`)
        : err);
    });

    server.listen(handshakePort, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${handshakePort}`;
      if (opts.announce) opts.announce(url);
      else process.stderr.write(`Open this URL to approve ${opts.appName ?? DEFAULT_APP_NAME} in your Byoky wallet:\n  ${url}\n`);
      openBrowser(url);
      timer = setTimeout(() => {
        if (resolved) return;
        resolved = true;
        fail?.(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s — the browser tab never confirmed the session.`));
      }, timeoutMs);
    });
  });
}

async function pollHealth(port: number): Promise<string[]> {
  const deadline = Date.now() + HEALTH_POLL_TIMEOUT_MS;
  const token = loadOrCreateToken();
  let lastErr: Error | null = null;
  // /health only lists providers to a caller with the right token.
  let tokenRejected = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { 'x-api-key': token },
      });
      if (res.ok) {
        const json = await res.json() as { status?: string; providers?: unknown };
        if (json.status === 'ok' && Array.isArray(json.providers)) {
          return (json.providers as unknown[]).filter((v) => typeof v === 'string') as string[];
        }
        tokenRejected = json.status === 'ok';
      }
    } catch (e) {
      lastErr = e as Error;
    }
    await new Promise((r) => setTimeout(r, HEALTH_POLL_INTERVAL_MS));
  }
  if (tokenRejected) {
    throw new Error(`The bridge on 127.0.0.1:${port} uses a different token than ~/.byoky-bridge/token. Restart your browser and run \`byoky-bridge connect\` again.`);
  }
  throw new Error(`Bridge didn't come up on 127.0.0.1:${port} within ${Math.round(HEALTH_POLL_TIMEOUT_MS / 1000)}s${lastErr ? ` (${lastErr.message})` : ''}.`);
}

function openInBrowser(url: string): void {
  const os = platform();
  try {
    if (os === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    } else if (os === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  } catch {
    // Caller already printed the URL — user can click it manually.
  }
}

let authSdkCache: string | null = null;

function readAuthSdkBundle(): string {
  if (authSdkCache !== null) return authSdkCache;
  const here = dirname(fileURLToPath(import.meta.url));
  const bundlePath = resolve(here, 'auth-sdk.js');
  authSdkCache = readFileSync(bundlePath, 'utf8');
  return authSdkCache;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function buildConnectPage(opts: ConnectOptions, nonce: string): string {
  const providersJson = JSON.stringify(
    opts.providers.map((id) => ({ id, required: opts.required ?? true })),
  );
  // `undefined` in the page without one, which leaves it out of the request.
  const suggestedJson = String(JSON.stringify(opts.suggestedModel)).replace(/</g, '\\u003c');
  const portJson = JSON.stringify(opts.port);
  const nonceJson = JSON.stringify(nonce);
  const app = escapeHtml(opts.appName ?? DEFAULT_APP_NAME);
  const retryJson = JSON.stringify(opts.onRetryCommand ?? 'Run byoky-bridge connect again in your terminal.').replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Byoky — Connect ${app}</title>
  <style>
    /* Byoky's brand (docs/brand/README.md): dark, violet, square. */
    :root {
      --bg: #07060A;
      --bg-card: #100D16;
      --bg-elevated: #17121F;
      --border: #2A2236;
      --border-strong: #3B2D55;
      --text: #ECE8F4;
      --text-secondary: #A79FB8;
      --text-muted: #857C95;
      --teal: #7C3AED;
      --teal-dark: #8B5CF6;
      --phosphor: #A78BFA;
      --green: #4ADE80;
      --red: #F87171;
      --display: system-ui, -apple-system, sans-serif;
    }
    *, *::before, *::after { margin: 0; padding: 0; box-sizing: border-box; }
    html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      line-height: 1.6;
    }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      padding: 40px 36px 32px;
      max-width: 440px;
      width: 100%;
      text-align: center;
    }
    .eyebrow {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--phosphor);
      background: rgba(124, 58, 237, 0.18);
      border: 1px solid var(--border-strong);
      padding: 5px 11px;
      margin-bottom: 18px;
    }
    h1 {
      font-family: var(--display);
      font-size: 26px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.15;
      margin-bottom: 8px;
    }
    h1 .grad {
      background: linear-gradient(90deg, var(--phosphor), #C4B5FD);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }
    .subtitle {
      color: var(--text-secondary);
      font-size: 15px;
      margin-bottom: 24px;
    }
    .status {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      font-size: 13px;
      font-weight: 500;
      color: var(--text-secondary);
      background: var(--bg-elevated);
      border: 1px solid var(--border);
      padding: 8px 14px;
      margin-bottom: 20px;
    }
    .status .dot { width: 7px; height: 7px; background: var(--teal); animation: pulse 1.4s ease-in-out infinite; }
    .status.success { color: var(--green); }
    .status.success .dot { background: var(--green); animation: none; }
    .status.error { color: var(--red); }
    .status.error .dot { background: var(--red); animation: none; }
    @keyframes pulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(124, 58, 237, 0.45); }
      50% { box-shadow: 0 0 0 6px rgba(124, 58, 237, 0); }
    }
    .connect-btn {
      display: block;
      width: 100%;
      padding: 13px 20px;
      border: none;
      background: var(--teal);
      color: #fff;
      font-family: var(--display);
      font-size: 15px;
      font-weight: 600;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    .connect-btn:hover { background: var(--teal-dark); }
    .connect-btn:disabled { opacity: 0.6; cursor: default; transform: none; }
    .info {
      color: var(--text-muted);
      font-size: 12px;
      line-height: 1.55;
      margin-top: 16px;
      text-align: left;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="eyebrow">On this computer</div>
    <h1>Connect <span class="grad">${app}</span></h1>
    <p class="subtitle">Approve the session in your Byoky wallet. Your keys stay local.</p>
    <div id="status" class="status">
      <span class="dot"></span>
      <span id="status-text">Click connect to link your wallet.</span>
    </div>
    <button id="connect-btn" class="connect-btn" type="button">Connect wallet</button>
    <p class="info">
      The Byoky extension must be installed in this browser. Opened in another one? Copy this page&apos;s address there. Your API keys stay in the wallet: ${app} talks to Byoky&apos;s bridge on this computer, and the wallet makes the calls.
    </p>
  </div>
  <script src="/auth-sdk.js"></script>
  <script>
    (() => {
      const statusEl = document.getElementById('status');
      const statusText = document.getElementById('status-text');
      const btn = document.getElementById('connect-btn');
      function setStatus(text, kind) {
        statusText.textContent = text;
        statusEl.className = 'status' + (kind ? ' ' + kind : '');
      }
      async function reportDone(body) {
        try {
          await fetch('/done', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ nonce: ${nonceJson} }, body)),
          });
        } catch {}
      }
      async function startBridge(sessionKey) {
        return new Promise((resolve, reject) => {
          const requestId = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);
          function handler(event) {
            const msg = event.detail;
            if (!msg || msg.requestId !== requestId) return;
            document.removeEventListener('byoky-message', handler);
            resolve(msg.payload);
          }
          document.addEventListener('byoky-message', handler);
          window.postMessage({
            type: 'BYOKY_INTERNAL_FROM_PAGE',
            requestId: requestId,
            action: 'startBridgeProxy',
            payload: { sessionKey: sessionKey, port: ${portJson} },
          }, window.location.origin);
          setTimeout(() => {
            document.removeEventListener('byoky-message', handler);
            reject(new Error('Bridge proxy start timed out'));
          }, 15000);
        });
      }
      async function run() {
        btn.disabled = true;
        btn.textContent = 'Connecting…';
        setStatus('Opening wallet…');
        try {
          if (!window.ByokySDK || !window.ByokySDK.Byoky || !window.ByokySDK.connectCovering) {
            throw new Error('SDK failed to load');
          }
          const byoky = new window.ByokySDK.Byoky({ timeout: 120000 });
          // An older wallet can hand back this page's session from an earlier
          // run with other providers; connectCovering then asks it again.
          const session = await window.ByokySDK.connectCovering(byoky, {
            providers: ${providersJson},
            suggestedModel: ${suggestedJson},
            modal: true,
          }, {
            onRetry: (missing) => setStatus('Your wallet’s earlier session for this page lacks ' + missing.join(', ') + '. Approve the new request in your wallet…'),
          });
          const providers = session.providers || {};
          const available = Object.entries(providers)
            .filter(([, v]) => v && v.available)
            .map(([id]) => id);
          const sessionKey = session.sessionKey || '';
          if (available.length === 0) {
            // The wallet knows why, and won't start the bridge for nothing.
            const refused = await startBridge(sessionKey);
            throw new Error((refused && refused.error) || 'No matching providers in your wallet');
          }
          setStatus('Wallet connected — starting bridge proxy…');
          const bridgeResult = await startBridge(sessionKey);
          if (!bridgeResult || !bridgeResult.success) {
            throw new Error((bridgeResult && bridgeResult.error) || 'Bridge proxy failed to start');
          }
          const port = bridgeResult.port || ${portJson};
          setStatus('Bridge active on port ' + port + '. Connected ' + available.length + ' provider(s): ' + available.join(', '), 'success');
          btn.style.display = 'none';
          await reportDone({ usesSuggestedModel: session.usesSuggestedModel });
          setTimeout(() => setStatus('Done — you can close this tab.', 'success'), 1200);
        } catch (err) {
          const msg = (err && err.message) ? err.message : String(err);
          if (msg === 'User cancelled') {
            // The CLI is still waiting, so this tab can try again.
            setStatus('Cancelled. Click connect to try again.');
            btn.disabled = false;
            btn.textContent = 'Try again';
          } else {
            // The CLI stops on this error; a retry here would reach nobody.
            await reportDone({ error: msg });
            setStatus('Error: ' + msg.replace(/\\.$/, '') + '. ' + ${retryJson}, 'error');
            btn.style.display = 'none';
          }
        }
      }
      btn.addEventListener('click', run);
    })();
  </script>
</body>
</html>`;
}
