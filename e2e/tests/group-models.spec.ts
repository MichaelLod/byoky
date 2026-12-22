import { test, expect } from '@playwright/test';
import { LIVE, cleanupWallet, launchWallet, loadApiKeys, startServer, type Wallet } from '../fixtures';

// The group editor offers the models the provider lists for the user's key,
// so a model that came out after this version of Byoky can be picked
// (openspec model-catalog). Asked by the real extension, in both modes.

const PASSWORD = 'MyStr0ng!P@ssw0rd';
let wallet: Wallet;

test.beforeAll(async () => {
  wallet = await launchWallet('models', await startServer());
  const { popup } = wallet;
  await popup.click('button:has-text("Get Started")');
  await popup.fill('#password', PASSWORD);
  await popup.click('button:has-text("Continue")');
  await popup.fill('#confirm', PASSWORD);
  await popup.click('button:has-text("Create wallet")');
  await expect(popup.locator('text=No API keys or tokens yet')).toBeVisible({ timeout: 30_000 });
  const keys = loadApiKeys();
  for (const provider of LIVE ? (['openai', 'anthropic', 'gemini'] as const) : (['openai'] as const)) {
    await popup.click('button.fab-button');
    await popup.selectOption('#provider', provider);
    await popup.fill('#label', `My ${provider} key`);
    await popup.fill('#apiKey', keys[provider]);
    await popup.click('button:has-text("Save")');
    await expect(popup.locator(`text=My ${provider} key`).first()).toBeVisible({ timeout: 15_000 });
  }
});

test.afterAll(async () => {
  await cleanupWallet(wallet);
});

const offered = () => wallet.popup.locator('datalist option').evaluateAll((o) => o.map((e) => (e as HTMLOptionElement).value));

test('offers a model Byoky does not know, and saves it', async () => {
  test.skip(LIVE, 'the fake lists the unknown model');
  const { popup, fakes } = wallet;
  await popup.click('button[title="Connect"]');
  await popup.click('button:has-text("+ New group")');
  await popup.getByLabel('Provider').selectOption('openai');
  await expect.poll(offered).toEqual(['gpt-5.5', 'gpt-9-nova']);

  const asked = fakes!.requests.filter((r) => r.method === 'GET');
  expect(asked.map((r) => r.url)).toEqual(['https://api.openai.com/v1/models']);

  await popup.getByLabel('Group name').fill('Newest');
  await popup.getByLabel('Default model (optional)').fill('gpt-9-nova');
  await expect(popup.locator('text=Byoky doesn’t know this model yet')).toBeVisible();
  await popup.click('button:has-text("Save")');
  await expect(popup.locator('.badge:has-text("gpt-9-nova")')).toBeVisible();
});

test('the real providers answer the extension', async () => {
  test.skip(!LIVE, 'needs real keys');
  const { popup } = wallet;
  await popup.click('button[title="Connect"]');
  await popup.click('button:has-text("+ New group")');
  // Models Byoky's own list doesn't have, so the answer came from the key.
  for (const [provider, unlisted] of [['openai', 'gpt-5.1'], ['anthropic', 'claude-opus-4-8'], ['gemini', 'gemini-flash-latest']]) {
    await popup.getByLabel('Provider').selectOption(provider);
    await expect.poll(offered, { message: provider }).toContain(unlisted);
  }
});
