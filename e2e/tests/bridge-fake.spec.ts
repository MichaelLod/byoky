import { test, expect, type Page } from '@playwright/test';
import { LIVE, cleanupWallet, launchWallet, loadApiKeys, startServer, type ApiKeys, type Wallet } from '../fixtures';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// The CLI/desktop path against the fakes: a local client → the real
// byoky-bridge host (started by the browser over native messaging) → the
// extension → the provider, and back.
//
// The extension makes the upstream call from its service worker, so
// fake-providers.ts answers it, as on the page path.
//
// The bridge host gets a HOME of its own, so its token is not the user's.
// Clients send the requests the Anthropic and OpenAI SDKs send.

declare const chrome: {
  runtime: { sendMessage: (message: unknown) => Promise<unknown> };
  storage: { local: { get: (key: string) => Promise<Record<string, unknown>>; set: (items: Record<string, unknown>) => Promise<void> } };
};

const PASSWORD = 'Bridge-Fake-e2e-1';

interface Bridge {
  wallet: Wallet;
  home: string;
  /** http://127.0.0.1:<port> */
  base: string;
  token: string;
  sessionKey: string;
  origin: string;
}

async function createWallet(w: Wallet) {
  await w.popup.bringToFront();
  await expect(w.popup.locator('button:has-text("Get Started")')).toBeVisible({ timeout: 15_000 });
  await w.popup.click('button:has-text("Get Started")');
  await w.popup.fill('#password', PASSWORD);
  await w.popup.click('button:has-text("Continue")');
  await w.popup.fill('#confirm', PASSWORD);
  await w.popup.click('button:has-text("Create wallet")');
  await expect(w.popup.locator('text=No API keys yet')).toBeVisible({ timeout: 30_000 });
}

function internal<T = Record<string, unknown>>(popup: Page, action: string, payload?: Record<string, unknown>): Promise<T> {
  return popup.evaluate(
    async ({ action: a, payload: p }) => (await chrome.runtime.sendMessage({ type: 'BYOKY_INTERNAL', action: a, payload: p })) as T,
    { action, payload },
  );
}

async function addCredential(w: Wallet, providerId: string, value: string) {
  const result = await internal<{ success?: boolean; error?: string }>(w.popup, 'addCredential', {
    providerId, label: `Bridge ${providerId}`, value,
  });
  expect(result.error ?? null).toBeNull();
}

/** Connects the test page (the app the bridge session belongs to), approving in the popup. */
async function connectPage(w: Wallet, providers: string[]): Promise<string> {
  await w.page.bringToFront();
  await w.page.evaluate((p) => {
    void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(p);
  }, providers);
  await w.popup.bringToFront();
  await expect(w.popup.locator('text=wants to connect')).toBeVisible({ timeout: 15_000 });
  await w.popup.click('button:has-text("Approve")');
  await w.page.waitForFunction(
    () => {
      const s = (window as unknown as { _testState: { connected: boolean; error: string | null } })._testState;
      return s?.connected === true || s?.error != null;
    },
    { timeout: 20_000 },
  );
  const state = await w.page.evaluate(
    () => (window as unknown as { _testState: { session: { sessionKey: string } | null; error: string | null } })._testState,
  );
  if (!state.session) throw new Error(`connect failed: ${state.error}`);
  return state.session.sessionKey;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** What `byoky-bridge connect`'s page does once the wallet approved it. */
async function startBridgeProxy(page: Page, sessionKey: string, port: number): Promise<{ success: boolean; error?: string }> {
  return page.evaluate(({ sessionKey: key, port: p }) => new Promise<{ success: boolean; error?: string }>((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const onReply = (event: Event) => {
      const msg = (event as CustomEvent<{ requestId?: string; payload?: { success: boolean; error?: string } }>).detail;
      if (msg?.requestId !== requestId) return;
      document.removeEventListener('byoky-message', onReply);
      resolve(msg.payload ?? { success: false, error: 'no reply' });
    };
    document.addEventListener('byoky-message', onReply);
    window.postMessage({
      type: 'BYOKY_INTERNAL_FROM_PAGE', requestId, action: 'startBridgeProxy', payload: { sessionKey: key, port: p },
    }, window.location.origin);
    setTimeout(() => reject(new Error('startBridgeProxy timed out')), 20_000);
  }), { sessionKey, port });
}

async function openBridge(label: string, credentials: Array<[string, string]>): Promise<Bridge> {
  // byoky-e2e-*: the stale-dir sweep and CI's leftover check cover it.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'byoky-e2e-bridge-home-'));
  const wallet = await launchWallet(label, await startServer(), { bridgeEnv: { HOME: home } });
  await createWallet(wallet);
  for (const [providerId, value] of credentials) await addCredential(wallet, providerId, value);
  const sessionKey = await connectPage(wallet, [...new Set(credentials.map(([id]) => id))]);
  const port = await freePort();
  expect(await startBridgeProxy(wallet.page, sessionKey, port)).toEqual({ success: true, port });
  const token = fs.readFileSync(path.join(home, '.byoky-bridge', 'token'), 'utf8').trim();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const origin = await wallet.page.evaluate(() => window.location.origin);
  return { wallet, home, base: `http://127.0.0.1:${port}`, token, sessionKey, origin };
}

async function closeBridge(bridge: Bridge | undefined) {
  if (!bridge) return;
  await cleanupWallet(bridge.wallet);
  fs.rmSync(bridge.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Headers the Anthropic SDK sends with the bridge token as its API key. */
const anthropicHeaders = (token: string, extra: Record<string, string> = {}) => ({
  'content-type': 'application/json',
  'anthropic-version': '2023-06-01',
  'x-api-key': token,
  ...extra,
});

const ask = (extra: Record<string, unknown> = {}) => JSON.stringify({
  model: 'claude-haiku-4-5-20251001',
  max_tokens: 32,
  messages: [{ role: 'user', content: 'Reply with OK.' }],
  ...extra,
});

/** Concatenated text deltas of an Anthropic SSE transcript. */
function sseText(raw: string): string {
  return raw.split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)) as { type?: string; delta?: { type?: string; text?: string } })
    .filter((e) => e.type === 'content_block_delta' && e.delta?.type === 'text_delta')
    .map((e) => e.delta!.text)
    .join('');
}

interface LogEntry {
  appOrigin: string;
  providerId: string;
  actualProviderId?: string;
  status: number;
  inputTokens?: number;
  outputTokens?: number;
}

test.describe.configure({ mode: 'serial' });

test.describe('bridge: API keys, fake providers', () => {
  test.skip(LIVE, 'runs against the fakes; the live bridge is openclaw-flow');

  let keys: ApiKeys;
  let bridge: Bridge;

  test.beforeAll(async () => {
    keys = loadApiKeys();
    bridge = await openBridge('bridge', [
      ['anthropic', keys.anthropic],
      ['openai', keys.openai],
    ]);
  });

  test.afterAll(async () => {
    await closeBridge(bridge);
  });

  test('an Anthropic JSON call goes out with the wallet key, never the bridge token', async () => {
    const res = await fetch(`${bridge.base}/anthropic/v1/messages`, {
      method: 'POST', headers: anthropicHeaders(bridge.token), body: ask(),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { content: Array<{ text: string }> };
    expect(body.content[0].text).toBe('OK');

    const seen = bridge.wallet.fakes!.requests.filter((r) => r.provider === 'anthropic');
    expect(seen).toHaveLength(1);
    expect(seen[0].headers['x-api-key']).toBe(keys.anthropic);
    expect((seen[0].body as { model: string }).model).toBe('claude-haiku-4-5-20251001');
  });

  test('a client without the bridge token is refused before anything reaches the wallet', async () => {
    const before = bridge.wallet.fakes!.requests.length;
    const res = await fetch(`${bridge.base}/anthropic/v1/messages`, {
      method: 'POST', headers: anthropicHeaders('not-the-token'), body: ask(),
    });
    expect(res.status).toBe(401);
    expect((await res.json() as { code: string }).code).toBe('bridge_token_invalid');
    expect(bridge.wallet.fakes!.requests.length).toBe(before);
  });

  test('an Anthropic stream comes back as SSE', async () => {
    const res = await fetch(`${bridge.base}/anthropic/v1/messages`, {
      method: 'POST', headers: anthropicHeaders(bridge.token), body: ask({ stream: true }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const raw = await res.text();
    expect(sseText(raw)).toBe('OK');
    expect(raw).toContain('event: message_stop');
  });

  test('an OpenAI call goes out with the wallet key', async () => {
    const res = await fetch(`${bridge.base}/openai/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bridge.token}` },
      body: JSON.stringify({ model: 'gpt-5.4-mini', max_completion_tokens: 32, messages: [{ role: 'user', content: 'Reply with OK.' }] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { choices: Array<{ message: { content: string } }> };
    expect(body.choices[0].message.content).toBe('OK');
    const seen = bridge.wallet.fakes!.requests.filter((r) => r.provider === 'openai');
    expect(seen.at(-1)!.headers['authorization']).toBe(`Bearer ${keys.openai}`);
  });

  test('a group routing Anthropic to OpenAI translates the call both ways', async () => {
    const { group } = await internal<{ group: { id: string } }>(bridge.wallet.popup, 'createGroup', {
      name: 'Bridge to OpenAI', providerId: 'openai', model: 'gpt-5.4-mini',
    });
    expect((await internal(bridge.wallet.popup, 'setAppGroup', { origin: bridge.origin, groupId: group.id })).error ?? null).toBeNull();
    try {
      const openaiBefore = bridge.wallet.fakes!.requests.filter((r) => r.provider === 'openai').length;
      const res = await fetch(`${bridge.base}/anthropic/v1/messages`, {
        method: 'POST', headers: anthropicHeaders(bridge.token), body: ask(),
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { type: string; role: string; content: Array<{ type: string; text: string }> };
      expect(body).toMatchObject({ type: 'message', role: 'assistant' });
      expect(body.content[0]).toEqual({ type: 'text', text: 'OK' });

      const openai = bridge.wallet.fakes!.requests.filter((r) => r.provider === 'openai');
      expect(openai).toHaveLength(openaiBefore + 1);
      expect((openai.at(-1)!.body as { model: string }).model).toBe('gpt-5.4-mini');
    } finally {
      await internal(bridge.wallet.popup, 'setAppGroup', { origin: bridge.origin, groupId: 'default' });
    }
  });

  test('a client that hangs up stops the upstream call', async () => {
    const held = bridge.wallet.fakes!.holdNext('anthropic');
    const aborted = bridge.wallet.ctx.waitForEvent('requestfailed', {
      predicate: (req) => req.url().startsWith('https://api.anthropic.com/'),
      timeout: 15_000,
    });
    const client = new AbortController();
    const call = fetch(`${bridge.base}/anthropic/v1/messages`, {
      method: 'POST', headers: anthropicHeaders(bridge.token), body: ask(), signal: client.signal,
    }).catch((e: unknown) => e);
    await held.seen;
    client.abort();
    expect(await call).toBeInstanceOf(Error);
    // The bridge sends proxy_http_cancel; the extension aborts its fetch.
    const failed = await aborted;
    held.release();
    expect(failed.failure()?.errorText).toMatch(/ABORTED|cancel/i);
  });

  test('the wallet logs the bridge calls under the app, with the translated one', async () => {
    const { log } = await internal<{ log: LogEntry[] }>(bridge.wallet.popup, 'getRequestLog');
    const mine = log.filter((e) => e.appOrigin === bridge.origin);
    expect(mine.filter((e) => e.providerId === 'anthropic' && !e.actualProviderId && e.status === 200).length).toBeGreaterThanOrEqual(2);
    expect(mine.some((e) => e.providerId === 'openai' && e.status === 200)).toBe(true);
    expect(mine.some((e) => e.providerId === 'anthropic' && e.actualProviderId === 'openai' && e.status === 200)).toBe(true);
  });

  test('nothing the providers saw holds the bridge token or the session key', async () => {
    for (const r of bridge.wallet.fakes!.requests) {
      const sent = JSON.stringify({ headers: r.headers, body: r.body });
      expect(sent, `${r.method} ${r.url}`).not.toContain(bridge.token);
      expect(sent, `${r.method} ${r.url}`).not.toContain(bridge.sessionKey);
    }
  });
});

// ── An update from 1.2.0, which still used Claude setup tokens ──

test.describe('a wallet that held a Claude setup token', () => {
  test.skip(LIVE, 'runs against the fakes');

  let keys: ApiKeys;
  let bridge: Bridge;
  const TOKEN_ENTRY = {
    id: 'claude-max', providerId: 'anthropic', label: 'Claude Max', authMethod: 'oauth', createdAt: 1_760_000_000_000,
    encryptedAccessToken: 'v2:as-1.2.0-stored-it',
  };
  const stored = () => bridge.wallet.popup.evaluate(async () =>
    (await chrome.storage.local.get('credentials')).credentials as Array<Record<string, unknown>>);
  const anthropicCalls = () => bridge.wallet.fakes!.requests.filter((r) => r.provider === 'anthropic');
  const answerToPage = async () => {
    const { page } = bridge.wallet;
    await page.evaluate(async () => {
      const w = window as unknown as { _testState: { response: unknown; proxyError: unknown }; _byoky: { sendAnthropic: () => Promise<void> } };
      w._testState.response = null;
      w._testState.proxyError = null;
      await w._byoky.sendAnthropic();
    });
    return page.evaluate(() => {
      const s = (window as unknown as { _testState: { response: unknown; proxyError: { status?: number; code?: string; message?: string } | null } })._testState;
      return { response: s.response, proxyError: s.proxyError };
    });
  };

  test.beforeAll(async () => {
    keys = loadApiKeys();
    bridge = await openBridge('bridge-oat', [['openai', keys.openai]]);
    await bridge.wallet.popup.evaluate(async (entry) => {
      const { credentials } = await chrome.storage.local.get('credentials') as { credentials: unknown[] };
      await chrome.storage.local.set({ credentials: [entry, ...credentials] });
    }, TOKEN_ENTRY);
  });

  test.afterAll(async () => {
    await closeBridge(bridge);
  });

  test('the update deletes the token and says so in the wallet', async () => {
    // The browser starts again with the same profile.
    const { ctx, page, userDataDir } = bridge.wallet;
    const port = Number(new URL(page.url()).port);
    await ctx.close();
    bridge.wallet = await launchWallet('bridge-oat', port, { bridgeEnv: { HOME: bridge.home }, userDataDir });
    await expect.poll(async () => JSON.stringify(await stored())).not.toContain('encryptedAccessToken');
    const { popup } = bridge.wallet;
    await popup.fill('#password', PASSWORD);
    await popup.click('button:has-text("Unlock")');
    const card = popup.locator('.credential-card', { hasText: 'Claude Max' });
    await expect(card).toContainText('No longer supported', { timeout: 15_000 });
    await expect(card).toContainText('Add an Anthropic API key to go on');
  });

  test('its app hears why it gets nothing, and the OpenAI key isn\'t used instead', async () => {
    await connectPage(bridge.wallet, ['anthropic', 'openai']);
    const before = bridge.wallet.fakes!.requests.length;
    const { proxyError } = await answerToPage();
    expect(proxyError?.message).toContain('Byoky no longer supports Claude subscriptions');
    expect(bridge.wallet.fakes!.requests).toHaveLength(before);
  });

  test('an API key added from there takes its place, for the app and for a local agent', async () => {
    const { popup } = bridge.wallet;
    await popup.bringToFront();
    await popup.locator('.credential-card', { hasText: 'Claude Max' }).getByRole('button', { name: 'Add API key' }).click();
    await expect(popup.locator('#provider')).toHaveValue('anthropic');
    await popup.fill('#label', 'Claude API');
    await popup.fill('#apiKey', 'sk-ant-oat01-another-token');
    await popup.click('button:has-text("Save")');
    await expect(popup.locator('.error')).toContainText('This is a Claude setup token');
    await popup.fill('#apiKey', keys.anthropic);
    await popup.click('button:has-text("Save")');
    await expect(popup.locator('.credential-card', { hasText: 'Claude API' })).toBeVisible({ timeout: 15_000 });
    await expect(popup.locator('.credential-card', { hasText: 'Claude Max' })).toHaveCount(0);

    expect(await answerToPage()).toMatchObject({ proxyError: null, response: { content: [{ text: 'OK' }] } });
    expect(anthropicCalls().at(-1)!.headers['x-api-key']).toBe(keys.anthropic);

    // What OpenClaw sends: its own tool names and system prompt. They reach
    // Anthropic as they are, under the client's own name.
    const sessionKey = await bridge.wallet.page.evaluate(() =>
      (window as unknown as { _testState: { session: { sessionKey: string } } })._testState.session.sessionKey);
    const port = await freePort();
    expect(await startBridgeProxy(bridge.wallet.page, sessionKey, port)).toEqual({ success: true, port });
    const tools = [{ name: 'read', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }];
    const res = await fetch(`http://127.0.0.1:${port}/anthropic/v1/messages`, {
      method: 'POST', headers: anthropicHeaders(bridge.token), body: ask({ system: 'You are a helpful agent.', tools }),
    });
    expect(res.status).toBe(200);
    const sent = anthropicCalls().at(-1)!;
    expect(sent.body).toMatchObject({ system: 'You are a helpful agent.', tools });
    expect(JSON.stringify(sent.headers)).not.toMatch(/claude-cli|claude-code|oauth/);
  });
});
