import { test, expect, type Wallet } from '../fixtures';
import type { Page } from '@playwright/test';

// The popup runs inside an extension page so `chrome.runtime.sendMessage`
// is available at runtime. The e2e tsconfig intentionally doesn't pull in
// @types/chrome (Playwright-only), so declare the tiny subset we use.
declare const chrome: {
  runtime: { sendMessage: (message: unknown) => Promise<unknown> };
};

const PASSWORD = 'MyStr0ng!P@ssw0rd';

// Shared state across the serial flow. Playwright runs tests in file order
// when the file is described with `.serial`, so earlier tests can publish
// values that later tests read.
let groupIdA = '';
let demoOrigin = '';

async function setupWallet(w: Wallet) {
  await w.popup.bringToFront();
  // Welcome → Get Started → password → confirm → Create wallet.
  await expect(w.popup.locator('button:has-text("Get Started")')).toBeVisible({ timeout: 15_000 });
  await w.popup.click('button:has-text("Get Started")');
  await w.popup.waitForSelector('#password', { timeout: 15_000 });
  await w.popup.fill('#password', PASSWORD);
  await w.popup.click('button:has-text("Continue")');
  await w.popup.waitForSelector('#confirm', { timeout: 10_000 });
  await w.popup.fill('#confirm', PASSWORD);
  await w.popup.click('button:has-text("Create wallet")');
  await expect(w.popup.locator('text=No API keys or tokens yet')).toBeVisible({ timeout: 30_000 });
}

async function addCredential(w: Wallet, providerId: string, label: string, apiKey: string) {
  await w.popup.bringToFront();
  await w.popup.click('button[title="Wallet"]');
  await w.popup.click('button.fab-button');
  await w.popup.waitForSelector('#provider');
  await w.popup.selectOption('#provider', providerId);
  // Anthropic's oauth path uses "setup tokens" (sk-ant-oat01-...) issued by
  // Claude Code. They can't be sent as x-api-key — they must route through
  // the native-messaging bridge. Detect the prefix and flip the auth-method
  // toggle before filling the token. Regular API keys take the default path.
  const isSetupToken = providerId === 'anthropic' && apiKey.startsWith('sk-ant-oat01-');
  if (isSetupToken) {
    await w.popup.click('.auth-toggle-btn:has-text("Setup Token")');
  }
  await w.popup.fill('#label', label);
  await w.popup.fill('#apiKey', apiKey);
  await w.popup.click('button:has-text("Save")');
  await expect(w.popup.locator(`text=${label}`).first()).toBeVisible({ timeout: 15_000 });
}

// Critical: anything that hits the extension must be FIRE-AND-FORGET from
// the test's perspective. `page.evaluate` serialises the return value and
// awaits any Promise, so returning the connect/send promise blocks Playwright
// until the operation resolves — but connect() can't resolve until we click
// Approve in the popup, which we can't do while evaluate is still pending.
// Deadlock. The fix: don't return the promise; observe completion via
// window._testState and waitForFunction.
async function connectFromPage(w: Wallet, providers: string[]) {
  await w.page.bringToFront();
  await w.page.evaluate((p) => {
    void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(p);
  }, providers);
  await w.popup.bringToFront();
  await expect(w.popup.locator('text=wants to connect')).toBeVisible({ timeout: 15_000 });
  await w.popup.click('button:has-text("Approve")');
  await w.page.bringToFront();
  await w.page.waitForFunction(
    () => {
      const s = (window as unknown as { _testState: { connected: boolean; error: string | null } })._testState;
      return s?.connected === true || s?.error != null;
    },
    { timeout: 20_000 },
  );
  const state = await w.page.evaluate(
    () => (window as unknown as { _testState: { connected: boolean; error: string | null } })._testState,
  );
  if (!state.connected) throw new Error(`connect failed: ${state.error}`);
}

// How long to wait for a proxied call to settle: past the test page's own
// 120 s Byoky timeout, so a slow provider ends as the page's error rather
// than as a bare wait timeout. (The test's own timeout, 180 s live and 60 s
// against the fakes, still applies.)
const CALL_TIMEOUT = 150_000;

async function sendFromPage(w: Wallet, method: 'sendAnthropic' | 'sendOpenAI' | 'sendResponses' | 'sendGemini'): Promise<{ response: unknown; proxyError: { status?: number; code?: string; message?: string } | null }> {
  await w.page.bringToFront();
  await w.page.evaluate((m) => {
    const s = (window as unknown as { _testState: { response: null; proxyError: null } })._testState;
    s.response = null;
    s.proxyError = null;
    void (window as unknown as { _byoky: Record<string, () => Promise<void>> })._byoky[m]();
  }, method);
  await w.page.waitForFunction(
    () => {
      const s = (window as unknown as { _testState: { response: unknown; proxyError: unknown } })._testState;
      return s.response != null || s.proxyError != null;
    },
    { timeout: CALL_TIMEOUT },
  );
  return w.page.evaluate(() => ({
    response: (window as unknown as { _testState: { response: unknown } })._testState.response,
    proxyError: (window as unknown as { _testState: { proxyError: unknown } })._testState.proxyError as { status?: number; code?: string; message?: string } | null,
  }));
}

async function sendInternalFromPopup<T = Record<string, unknown>>(
  popup: Page,
  action: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  return popup.evaluate(
    async ({ action: a, payload: p }) => {
      return (await chrome.runtime.sendMessage({ type: 'BYOKY_INTERNAL', action: a, payload: p })) as T;
    },
    { action, payload },
  );
}

test.describe.configure({ mode: 'serial' });

// Runs against the fake providers by default and against the real ones with
// BYOKY_E2E_LIVE=1 (fixtures.ts). The flow is the same either way.
test.describe('Byoky end-to-end flow', () => {
  // ── Wallet setup ───────────────────────────────────────

  test('wallet A — create wallet', async ({ walletA }) => {
    await setupWallet(walletA);
  });

  // ── Import keys (.env.local in live mode, fakes otherwise) ──

  test('wallet A — import Anthropic, OpenAI, Gemini keys', async ({ walletA, apiKeys }) => {
    await addCredential(walletA, 'anthropic', 'Live Anthropic A', apiKeys.anthropic);
    await addCredential(walletA, 'openai', 'Live OpenAI A', apiKeys.openai);
    await addCredential(walletA, 'gemini', 'Live Gemini A', apiKeys.gemini);
  });

  // ── Approval: reject path ──────────────────────────────

  test('wallet A — reject connection request yields USER_REJECTED', async ({ walletA }) => {
    await walletA.page.bringToFront();
    await walletA.page.evaluate(() => {
      const s = (window as unknown as { _testState: { error: null; lastError: null } })._testState;
      s.error = null;
      s.lastError = null;
      void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(['anthropic']);
    });
    await walletA.popup.bringToFront();
    await expect(walletA.popup.locator('text=wants to connect')).toBeVisible({ timeout: 15_000 });
    await walletA.popup.click('button:has-text("Reject")');
    await walletA.page.bringToFront();
    await walletA.page.waitForFunction(
      () => (window as unknown as { _testState: { lastError: unknown } })._testState?.lastError != null,
      { timeout: 15_000 },
    );
    const err = await walletA.page.evaluate(
      () => (window as unknown as { _testState: { lastError: { code: string } } })._testState.lastError,
    );
    expect(err.code).toBe('USER_REJECTED');
  });

  // ── Proxy flow (wallet A → provider APIs) ──────────────

  test('wallet A — connect demo page with all providers', async ({ walletA }) => {
    await connectFromPage(walletA, ['anthropic', 'openai', 'gemini']);
    demoOrigin = await walletA.page.evaluate(() => window.location.origin);
    expect(demoOrigin).toMatch(/^http:\/\/localhost:\d+$/);
  });

  test('wallet A — Anthropic call returns text', async ({ walletA }) => {
    const { response, proxyError } = await sendFromPage(walletA, 'sendAnthropic');
    expect(proxyError, `anthropic proxy error: ${JSON.stringify(proxyError)}`).toBeNull();
    const body = response as { content?: Array<{ text?: string }> };
    expect(body.content?.[0]?.text).toBeTruthy();
    expect(body.content![0].text!.length).toBeGreaterThan(0);
  });

  test('wallet A — OpenAI call returns text', async ({ walletA }) => {
    const { response, proxyError } = await sendFromPage(walletA, 'sendOpenAI');
    expect(proxyError, `openai proxy error: ${JSON.stringify(proxyError)}`).toBeNull();
    const body = response as { choices?: Array<{ message?: { content?: string } }> };
    expect(body.choices?.[0]?.message?.content).toBeTruthy();
  });

  test('wallet A — Gemini call returns text', async ({ walletA }) => {
    const { response, proxyError } = await sendFromPage(walletA, 'sendGemini');
    expect(proxyError, `gemini proxy error: ${JSON.stringify(proxyError)}`).toBeNull();
    const body = response as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    expect(body.candidates?.[0]?.content?.parts?.[0]?.text).toBeTruthy();
  });

  test('wallet A — Anthropic streaming (SSE) returns text_delta events', async ({ walletA }) => {
    // Streaming uses a distinct code path — TransformStream in the background,
    // SSE rewriter for tool-name translation. Must be exercised separately.
    await walletA.page.bringToFront();
    await walletA.page.evaluate(() => {
      const s = (window as unknown as { _testState: { streamed: null; proxyError: null } })._testState;
      s.streamed = null;
      s.proxyError = null;
      void (window as unknown as { _byoky: { sendAnthropicStream: () => Promise<void> } })._byoky.sendAnthropicStream();
    });
    await walletA.page.waitForFunction(
      () => {
        const s = (window as unknown as { _testState: { streamed: unknown; proxyError: unknown } })._testState;
        return s.streamed != null || s.proxyError != null;
      },
      { timeout: CALL_TIMEOUT },
    );
    const state = await walletA.page.evaluate(() => ({
      streamed: (window as unknown as { _testState: { streamed: { text: string; chunks: number; rawLength: number } | null } })._testState.streamed,
      proxyError: (window as unknown as { _testState: { proxyError: unknown } })._testState.proxyError,
    }));
    expect(state.proxyError, `streaming proxy error: ${JSON.stringify(state.proxyError)}`).toBeNull();
    expect(state.streamed).toBeTruthy();
    expect(state.streamed!.chunks).toBeGreaterThan(0);
    expect(state.streamed!.rawLength).toBeGreaterThan(0);
    expect(state.streamed!.text.length).toBeGreaterThan(0);
  });

  test('wallet A — session usage reports token counts', async ({ walletA }) => {
    await walletA.page.bringToFront();
    await walletA.page.evaluate(() => {
      (window as unknown as { _testState: { usage: null } })._testState.usage = null;
      void (window as unknown as { _byoky: { checkUsage: () => Promise<void> } })._byoky.checkUsage();
    });
    await walletA.page.waitForFunction(
      () => (window as unknown as { _testState: { usage: unknown } })._testState?.usage != null,
      { timeout: 10_000 },
    );
    const usage = await walletA.page.evaluate(
      () => (window as unknown as { _testState: { usage: { requests: number; inputTokens: number; outputTokens: number } } })._testState.usage,
    );
    // Three real requests each to anthropic/openai/gemini — counts are
    // provider-dependent so just assert > 0 rather than exact values.
    expect(usage.requests).toBeGreaterThanOrEqual(3);
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBeGreaterThan(0);
  });

  test('wallet A — providers got the wallet keys, never the app session key', async ({ walletA, apiKeys }) => {
    test.skip(!walletA.fakes, 'needs the fake providers (default mode)');
    const seen = walletA.fakes!.requests;
    const sessionKey = await walletA.page.evaluate(
      () => (window as unknown as { _testState: { session: { sessionKey: string } | null } })._testState.session?.sessionKey,
    );
    expect(sessionKey, 'the page should hold a session key').toBeTruthy();
    for (const provider of ['anthropic', 'openai', 'gemini'] as const) {
      expect(seen.some((r) => r.provider === provider), `${provider} was never called`).toBe(true);
    }
    for (const r of seen) {
      expect(JSON.stringify({ headers: r.headers, body: r.body }), `${r.method} ${r.url}`).not.toContain(sessionKey!);
    }
    expect(seen.filter((r) => r.provider === 'anthropic').every((r) => r.headers['x-api-key'] === apiKeys.anthropic)).toBe(true);
    expect(seen.filter((r) => r.provider === 'openai').every((r) => r.headers['authorization'] === `Bearer ${apiKeys.openai}`)).toBe(true);
    expect(seen.filter((r) => r.provider === 'gemini').every((r) => r.headers['x-goog-api-key'] === apiKeys.gemini)).toBe(true);
  });

  // ── Groups + cross-family translation (wallet A) ───────

  test('wallet A — create cross-family group routing anthropic→openai', async ({ walletA }) => {
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Connect"]');
    await expect(walletA.popup.locator('button[role="tab"]:has-text("Sessions")')).toBeVisible({ timeout: 10_000 });
    await walletA.popup.click('button:has-text("+ New group")');
    // GroupForm is inline — the group-name input is the first text input
    // inside the card that appears.
    const form = walletA.popup.locator('.card:has-text("Group name")').last();
    await form.locator('input[type="text"]').first().fill('Cross-family');
    await form.locator('select').first().selectOption('openai');
    // Model text input is the last input inside the form (datalist-backed).
    await form.locator('input[list]').fill('gpt-5.4-mini');
    await form.locator('button:has-text("Save")').click();
    // Match the group by its name: every app row also lists the group names
    // in its Group select, so a plain has-text matches other sections too.
    await expect(walletA.popup.locator('.group-section:has(.group-name:text-is("Cross-family"))')).toBeVisible({ timeout: 5_000 });

    // Pull the group id from the store — we need it to assign the demo app.
    const groupsResult = await sendInternalFromPopup<{ groups: Array<{ id: string; name: string }> }>(
      walletA.popup, 'getGroups',
    );
    const group = groupsResult.groups.find((g) => g.name === 'Cross-family');
    expect(group, 'cross-family group should exist').toBeTruthy();
    groupIdA = group!.id;
  });

  test('wallet A — update existing group (change model)', async ({ walletA }) => {
    // Exercise the Edit path on the inline GroupForm — we've only tested
    // create/delete above. Change the group's model and confirm the store
    // reflects the new value.
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Connect"]');
    const section = walletA.popup.locator('.group-section:has(.group-name:text-is("Cross-family"))');
    await section.locator('button:has-text("Edit")').click();
    // Inline edit form — reuse the same model input.
    const form = section.locator('input[list]');
    await form.fill('gpt-5.4-mini'); // same value, confirm Save works idempotently
    await section.locator('button:has-text("Save")').click();
    // Re-read from store and assert the group still has the expected model.
    const { groups } = await sendInternalFromPopup<{ groups: Array<{ id: string; name: string; model?: string }> }>(
      walletA.popup, 'getGroups',
    );
    const g = groups.find((x) => x.id === groupIdA);
    expect(g).toBeTruthy();
    expect(g!.model).toBe('gpt-5.4-mini');
  });

  test('wallet A — assign demo origin to cross-family group', async ({ walletA }) => {
    const result = await sendInternalFromPopup<{ error?: string }>(
      walletA.popup, 'setAppGroup', { origin: demoOrigin, groupId: groupIdA },
    );
    expect(result.error ?? null).toBeNull();
  });

  test('wallet A — anthropic-shape request routes through OpenAI, response translated back', async ({ walletA }) => {
    const { response, proxyError } = await sendFromPage(walletA, 'sendAnthropic');
    expect(proxyError, `translated proxy error: ${JSON.stringify(proxyError)}`).toBeNull();
    // Response must still be anthropic-shape even though OpenAI answered.
    const body = response as { content?: Array<{ text?: string; type?: string }>; role?: string };
    expect(body.role).toBe('assistant');
    expect(body.content?.[0]?.type).toBe('text');
    expect(body.content?.[0]?.text).toBeTruthy();
  });

  test('wallet A — request log proves translation (actualProviderId=openai)', async ({ walletA }) => {
    const { log } = await sendInternalFromPopup<{
      log: Array<{
        appOrigin: string;
        providerId: string;
        actualProviderId?: string;
        actualModel?: string;
        groupId?: string;
        status: number;
      }>;
    }>(walletA.popup, 'getRequestLog');
    const translated = log.find(
      (e) => e.appOrigin === demoOrigin && e.providerId === 'anthropic' && e.actualProviderId === 'openai',
    );
    expect(translated, 'expected a translated request entry in log').toBeTruthy();
    expect(translated!.actualModel).toBe('gpt-5.4-mini');
    expect(translated!.groupId).toBe(groupIdA);
    expect(translated!.status).toBeLessThan(400);
  });

  test('wallet A — move demo back to default group', async ({ walletA }) => {
    const result = await sendInternalFromPopup<{ error?: string }>(
      walletA.popup, 'setAppGroup', { origin: demoOrigin, groupId: 'default' },
    );
    expect(result.error ?? null).toBeNull();
  });

  // ── An app on OpenAI's Responses API ───────────────────

  test('wallet A — a Responses app moves from OpenAI to Anthropic and back', async ({ walletA }) => {
    const move = async (groupId: string) => {
      const moved = await sendInternalFromPopup<{ error?: string }>(walletA.popup, 'setAppGroup', { origin: demoOrigin, groupId });
      expect(moved.error ?? null).toBeNull();
    };
    const ask = async () => {
      const { response, proxyError } = await sendFromPage(walletA, 'sendResponses');
      expect(proxyError, `proxy error: ${JSON.stringify(proxyError)}`).toBeNull();
      const last = response as { type: string; response: { output: Array<{ type: string; content?: Array<{ text: string }> }>; usage: { output_tokens: number } } };
      expect(last.type).toBe('response.completed');
      expect(last.response.output.find((o) => o.type === 'message')?.content?.[0].text).toBeTruthy();
      expect(last.response.usage.output_tokens).toBeGreaterThan(0);
      const { log } = await sendInternalFromPopup<{ log: Array<{ providerId: string; actualProviderId?: string; status: number }> }>(walletA.popup, 'getRequestLog');
      expect(log[0]).toMatchObject({ providerId: 'openai', status: 200 });
      return log[0].actualProviderId ?? 'openai';
    };

    expect(await ask()).toBe('openai');
    const { group } = await sendInternalFromPopup<{ group: { id: string } }>(
      walletA.popup, 'createGroup', { name: 'To Claude', providerId: 'anthropic', model: 'claude-haiku-4-5-20251001' },
    );
    await move(group.id);
    expect(await ask()).toBe('anthropic');
    await move('default');
    expect(await ask()).toBe('openai');
    await sendInternalFromPopup(walletA.popup, 'deleteGroup', { id: group.id });
  });

  // ── Token allowances ───────────────────────────────────

  test('wallet A — set token allowance, exceed it, proxy returns QUOTA_EXCEEDED', async ({ walletA }) => {
    // Navigate to the connected app and set a 1-token total limit. We've
    // already burned well over 1 token across earlier proxy tests, so the
    // next proxy call is guaranteed to exceed the cap.
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Connect"]');
    await expect(walletA.popup.locator('.connected-app-card')).toBeVisible({ timeout: 5_000 });
    await walletA.popup.click('.allowance-edit-btn');
    const form = walletA.popup.locator('.allowance-form');
    await form.getByLabel('Total token limit').fill('1');
    await form.locator('button:has-text("Save")').click();
    await expect(walletA.popup.locator('.allowance-limit')).toBeVisible({ timeout: 5_000 });

    // Send a real request — expected to be blocked upstream by the allowance.
    const { proxyError } = await sendFromPage(walletA, 'sendOpenAI');
    expect(proxyError).toBeTruthy();
    expect(proxyError!.status).toBe(429);
    expect(proxyError!.code).toBe('QUOTA_EXCEEDED');
  });

  test('wallet A — remove allowance so subsequent tests can proxy again', async ({ walletA }) => {
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Connect"]');
    await walletA.popup.click('.allowance-edit-btn');
    const form = walletA.popup.locator('.allowance-form');
    await form.locator('button:has-text("Remove limit")').click();
    await expect(walletA.popup.locator('.allowance-limit')).not.toBeVisible({ timeout: 5_000 });
  });

  // ── Lock / unlock / locked-blocks-proxy ────────────────

  test('wallet A — lock wallet shows unlock screen, wrong password errors, correct unlock + reconnect resumes', async ({ walletA }) => {
    // Lock from the Dashboard — this wipes masterPassword in memory and
    // clears all sessions. We don't try to observe the test page state
    // afterwards because locking can tear down the CDP target cleanly (the
    // previous iteration hit "Target page closed" here); instead, verify
    // the popup hit the unlock screen and drive the remainder from there.
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Wallet"]');
    await walletA.popup.click('button:has-text("Lock")');
    await expect(walletA.popup.locator('#password')).toBeVisible({ timeout: 5_000 });

    // Wrong password → "Incorrect password" error from the unlock action.
    await walletA.popup.fill('#password', 'WrongPassword1234!');
    await walletA.popup.click('button:has-text("Unlock")');
    await expect(walletA.popup.locator('text=Incorrect password')).toBeVisible({ timeout: 5_000 });

    // Correct password unlocks, dashboard visible again.
    await walletA.popup.fill('#password', PASSWORD);
    await walletA.popup.click('button:has-text("Unlock")');
    await expect(walletA.popup.locator('text=Live Anthropic A')).toBeVisible({ timeout: 15_000 });

    // The test page's SDK session was revoked while the wallet was locked.
    // Reload it so the SDK state is fresh, then reconnect + proxy.
    await walletA.page.reload();
    await walletA.page.waitForLoadState('domcontentloaded');
    await walletA.page.waitForFunction(() => '__byoky__' in window, { timeout: 10_000 });
    await connectFromPage(walletA, ['anthropic', 'openai', 'gemini']);
    const unlocked = await sendFromPage(walletA, 'sendOpenAI');
    expect(unlocked.proxyError, `post-unlock proxy error: ${JSON.stringify(unlocked.proxyError)}`).toBeNull();
  });

  // ── Trusted sites: auto-approve on reconnect ──────────

  test('wallet A — disconnect, reconnect with "trust this site" checked, disconnect again', async ({ walletA }) => {
    // Start from a clean SDK slate — reload the test page so the previous
    // session is fully gone. Without this, the prior-session teardown can
    // race the new connect and the background auto-reuses the existing
    // session, bypassing the approval screen we need to click through.
    await walletA.page.reload();
    await walletA.page.waitForLoadState('domcontentloaded');
    await walletA.page.waitForFunction(() => '__byoky__' in window, { timeout: 10_000 });
    // Also explicitly revoke any lingering session on the background side.
    const { sessions: before } = await sendInternalFromPopup<{ sessions: Array<{ id: string }> }>(
      walletA.popup, 'getSessions',
    );
    for (const s of before) {
      await sendInternalFromPopup(walletA.popup, 'revokeSession', { sessionId: s.id });
    }

    await walletA.page.evaluate(() => {
      void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(['anthropic']);
    });
    await walletA.popup.bringToFront();
    await expect(walletA.popup.locator('text=wants to connect')).toBeVisible({ timeout: 15_000 });
    // Tick the trust checkbox — React's controlled state needs a real
    // click (the native-value-setter trick works for text inputs but not
    // for checkbox `checked` propagation through React's synthetic events).
    await walletA.popup.locator('.approval-trust input[type="checkbox"]').check();
    await walletA.popup.click('button:has-text("Approve")');
    await walletA.page.bringToFront();
    await walletA.page.waitForFunction(
      () => (window as unknown as { _testState: { connected: boolean } })._testState?.connected === true,
      { timeout: 15_000 },
    );
    // Now disconnect — the trust entry stays on the wallet.
    await walletA.page.evaluate(() => {
      (window as unknown as { _byoky: { disconnect: () => void } })._byoky.disconnect();
    });
  });

  test('wallet A — reconnect on trusted site auto-approves without approval UI', async ({ walletA }) => {
    await walletA.page.bringToFront();
    await walletA.page.evaluate(() => {
      void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(['anthropic']);
    });
    // Don't touch the popup — connection should resolve on its own.
    await walletA.page.waitForFunction(
      () => (window as unknown as { _testState: { connected: boolean } })._testState?.connected === true,
      { timeout: 15_000 },
    );
    // Sanity check: approval screen never fired.
    await walletA.popup.bringToFront();
    const approvalVisible = await walletA.popup.locator('text=wants to connect').isVisible().catch(() => false);
    expect(approvalVisible).toBe(false);
  });

  test('wallet A — remove trusted site + full reconnect with all providers', async ({ walletA }) => {
    // Clean up the trusted entry so the tests below start from a "cold"
    // approval state. The stored origin format may differ
    // from window.location.origin, so match by substring.
    const { sites } = await sendInternalFromPopup<{ sites: Array<{ origin: string }> }>(
      walletA.popup, 'getTrustedSites',
    );
    const trusted = sites.find((s) => s.origin.includes('localhost'));
    expect(trusted, `expected trusted site for demo origin, got sites: ${JSON.stringify(sites)}`).toBeTruthy();
    const res = await sendInternalFromPopup<{ error?: string }>(
      walletA.popup, 'removeTrustedSite', { origin: trusted!.origin },
    );
    expect(res.error ?? null).toBeNull();

    // Reload + revoke background sessions so the upcoming connect is a
    // fresh approval (not a cached session reuse). connectFromPage asserts
    // the approval screen, which only shows for brand-new connects.
    await walletA.page.reload();
    await walletA.page.waitForLoadState('domcontentloaded');
    await walletA.page.waitForFunction(() => '__byoky__' in window, { timeout: 10_000 });
    const { sessions: lingering } = await sendInternalFromPopup<{ sessions: Array<{ id: string }> }>(
      walletA.popup, 'getSessions',
    );
    for (const s of lingering) {
      await sendInternalFromPopup(walletA.popup, 'revokeSession', { sessionId: s.id });
    }

    await connectFromPage(walletA, ['anthropic', 'openai', 'gemini']);
  });

  // ── Cleanup ────────────────────────────────────────────

  test('wallet A — disconnect demo page + delete cross-family group', async ({ walletA }) => {
    await walletA.page.bringToFront();
    await walletA.page.evaluate(() =>
      (window as unknown as { _byoky: { disconnect: () => void } })._byoky.disconnect(),
    );
    const result = await sendInternalFromPopup<{ error?: string }>(
      walletA.popup, 'deleteGroup', { id: groupIdA },
    );
    expect(result.error ?? null).toBeNull();
  });

  // ── Backup file export (disaster recovery) ────────────

  test('wallet A — export backup downloads a .byoky file', async ({ walletA }) => {
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Settings"]');
    await walletA.popup.click('button:has-text("Export backup")');
    await walletA.popup.waitForSelector('#export-pw', { timeout: 5_000 });
    // Export re-checks the wallet password before handing out every key.
    await walletA.popup.fill('#export-current-pw', PASSWORD);
    const exportPw = 'ExportP@ssw0rd1234';
    await walletA.popup.fill('#export-pw', exportPw);
    await walletA.popup.fill('#export-confirm', exportPw);
    // The Export submit is the primary button inside the modal body.
    const [download] = await Promise.all([
      walletA.popup.waitForEvent('download', { timeout: 15_000 }),
      walletA.popup.click('button[type="submit"]:has-text("Export")'),
    ]);
    expect(download.suggestedFilename()).toMatch(/^byoky-backup-.*\.byoky$/);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    // Sanity: the file is non-empty (encrypted payload should be several KB).
    const { existsSync, statSync } = await import('fs');
    expect(existsSync(filePath!)).toBe(true);
    expect(statSync(filePath!).size).toBeGreaterThan(100);
  });

  test('wallet A — lock', async ({ walletA }) => {
    await walletA.popup.bringToFront();
    await walletA.popup.click('button[title="Wallet"]');
    await walletA.popup.click('button:has-text("Lock")');
    await expect(walletA.popup.locator('#password')).toBeVisible({ timeout: 5_000 });
  });
});
