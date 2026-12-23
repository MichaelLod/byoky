import { test, expect } from '@playwright/test';
import { LIVE, cleanupWallet, launchWallet, loadApiKeys, startServer, type Wallet } from '../fixtures';

// A group's backup (openspec request-routing), set in the group editor and
// used by an app: Anthropic is over its limit, OpenAI answers, and the app
// sees an ordinary Anthropic reply.

declare const chrome: { runtime: { sendMessage: (message: unknown) => Promise<unknown> } };

const PASSWORD = 'MyStr0ng!P@ssw0rd';
let wallet: Wallet;

test.describe.configure({ mode: 'serial' });
test.skip(LIVE, 'needs providers that fail on demand');

test.beforeAll(async () => {
  if (LIVE) return;
  wallet = await launchWallet('backup', await startServer());
  const { popup } = wallet;
  await popup.click('button:has-text("Get Started")');
  await popup.fill('#password', PASSWORD);
  await popup.click('button:has-text("Continue")');
  await popup.fill('#confirm', PASSWORD);
  await popup.click('button:has-text("Create wallet")');
  await expect(popup.locator('text=No API keys or tokens yet')).toBeVisible({ timeout: 30_000 });
  const keys = loadApiKeys();
  for (const provider of ['anthropic', 'openai'] as const) {
    await popup.click('button.fab-button');
    await popup.selectOption('#provider', provider);
    await popup.fill('#label', `My ${provider} key`);
    await popup.fill('#apiKey', keys[provider]);
    await popup.click('button:has-text("Save")');
    await expect(popup.locator(`text=My ${provider} key`).first()).toBeVisible({ timeout: 15_000 });
  }
});

test.afterAll(async () => {
  if (wallet) await cleanupWallet(wallet);
});

/** Asks Claude through the wallet, as an app does. */
const ask = () => wallet.page.evaluate(async () => {
  const w = window as unknown as { _byoky: { sendAnthropic: () => Promise<void> }; _testState: { response: unknown; proxyError: unknown } };
  await w._byoky.sendAnthropic();
  return { reply: w._testState.response, error: w._testState.proxyError };
});
const called = (from: number) => wallet.fakes!.requests.slice(from).filter((r) => r.method === 'POST').map((r) => r.provider);

/** For a look at the wallet: BYOKY_E2E_SHOTS=<folder>. */
async function shot(name: string, selector: string) {
  if (!process.env.BYOKY_E2E_SHOTS) return;
  await wallet.popup.waitForTimeout(1_000);
  await wallet.popup.locator(selector).first().screenshot({ path: `${process.env.BYOKY_E2E_SHOTS}/${name}.png`, animations: 'disabled' });
}

test('is set in the group editor', async () => {
  const { popup, page } = wallet;
  await page.bringToFront();
  await page.evaluate(() => { void (window as unknown as { _byoky: { connect: (p: string[]) => Promise<void> } })._byoky.connect(['anthropic']); });
  await popup.bringToFront();
  await expect(popup.locator('text=wants to connect')).toBeVisible({ timeout: 15_000 });
  await popup.click('button:has-text("Approve")');
  await page.waitForFunction(() => (window as unknown as { _testState: { connected: boolean } })._testState?.connected, { timeout: 20_000 });

  await popup.click('button[title="Connect"]');
  await popup.click('button:has-text("+ New group")');
  await popup.getByLabel('Group name').fill('Claude with a backup');
  await popup.getByLabel('Provider').selectOption('anthropic');
  await popup.getByLabel('Backup key (optional)').selectOption({ label: 'My openai key · OpenAI' });
  await popup.getByLabel('Backup model (optional)').fill('gpt-5.4-mini');
  await shot('backup-editor', '.card:has(input[placeholder="e.g. Engineering"])');
  await popup.click('button:has-text("Save")');
  await expect(popup.locator('text=Backup: My openai key (gpt-5.4-mini)')).toBeVisible();

  const moved = await popup.evaluate(async (origin) => {
    const send = (action: string, payload?: unknown) => chrome.runtime.sendMessage({ type: 'BYOKY_INTERNAL', action, payload }) as Promise<{ groups: Array<{ id: string; name: string }>; error?: string }>;
    const group = (await send('getGroups')).groups.find((g) => g.name === 'Claude with a backup')!;
    return (await send('setAppGroup', { origin, groupId: group.id })).error ?? null;
  }, await page.evaluate(() => location.origin));
  expect(moved).toBeNull();
});

test('answers while the group\'s own key is over its limit', async () => {
  const { fakes, popup } = wallet;
  fakes!.fail('anthropic', { status: 429, headers: { 'retry-after': '3' } });
  let from = fakes!.requests.length;
  const first = await ask();
  expect(first).toMatchObject({ error: null, reply: { type: 'message', content: [{ type: 'text', text: 'OK' }] } });
  expect(called(from)).toEqual(['anthropic', 'openai']);

  // The limit is known now: straight to the backup.
  from = fakes!.requests.length;
  expect((await ask()).error).toBeNull();
  expect(called(from)).toEqual(['openai']);

  // Its time is up, and Anthropic works again.
  fakes!.fail('anthropic', null);
  await new Promise((r) => setTimeout(r, 3_100));
  from = fakes!.requests.length;
  expect((await ask()).error).toBeNull();
  expect(called(from)).toEqual(['anthropic']);

  const { log } = await popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'BYOKY_INTERNAL', action: 'getRequestLog' })) as { log: Array<{ status: number; backupFor?: { status: number } }> });
  expect(log.slice(0, 3).map((e) => [e.status, e.backupFor?.status])).toEqual([[200, undefined], [200, 429], [200, 429]]);
});

test('an app that has spent its monthly cap is refused before any provider is asked', async () => {
  const { fakes, popup } = wallet;
  await popup.click('button[title="Connect"]');
  await popup.getByRole('tab', { name: 'Sessions' }).click();
  await popup.click('button:has-text("Set limit")');
  await popup.getByLabel('Monthly cap in US dollars').fill('0.50');
  await shot('cap-form', '.connected-app-card');
  await popup.locator('.allowance-form button:has-text("Save")').click();
  await expect(popup.locator('.allowance-section')).toContainText('/ $0.50');

  // Claude Haiku 4.5: 100,000 new tokens and 80,000 written are 50 cents.
  fakes!.setUsage({ input: 100_000, output: 80_000 });
  expect((await ask()).error).toBeNull();
  await expect(popup.locator('.allowance-section')).toContainText('≈ $0.50 this month');
  const from = fakes!.requests.length;
  expect((await ask()).error).toMatchObject({ status: 429, code: 'QUOTA_EXCEEDED', message: expect.stringContaining('has reached its cap of $0.50 for this month') });
  expect(called(from)).toEqual([]);
  await shot('cap-reached', '.connected-app-card');
});

test('the history says so', async () => {
  const { popup } = wallet;
  await popup.click('button[title="Connect"]');
  await popup.getByRole('tab', { name: 'History' }).click();
  await expect(popup.locator('text=Answered by the backup (My openai key): My anthropic key was over its limit').first()).toBeVisible();
  await shot('backup-history', '.log-block');
});
