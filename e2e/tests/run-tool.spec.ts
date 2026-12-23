import { test, expect, type Page } from '@playwright/test';
import { LIVE, WINDOWS, bridgeBin, cleanupWallet, launchWallet, loadApiKeys, startServer, type Wallet } from '../fixtures';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// `byoky-bridge run codex` for real: the command → its approval page in the
// browser → the wallet → the bridge host → the (fake) provider, and what
// happens when the wallet locks while the tool runs.
//
// The command and the bridge host share a HOME of their own. `codex` is a
// stand-in that takes its settings from the same flags, and `open` one that
// notes the page's address for this spec to open in the wallet's browser.
// (On Windows the command opens the page in the system's browser too, which
// doesn't have the wallet; and it registers the bridge the browser uses.)

declare const chrome: {
  runtime: { sendMessage: (message: unknown) => Promise<unknown> };
};

const PASSWORD = 'Run-Tool-e2e-1';

const CODEX = `#!/usr/bin/env node
const fs = require('node:fs');
const dir = process.env.BYOKY_E2E_DIR;
const url = /base_url="([^"]+)"/.exec(process.argv.join(' '))[1];
const ask = async (n) => {
  const res = await fetch(url + '/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.BYOKY_API_KEY },
    body: JSON.stringify({ model: 'gpt-5.4-mini', input: 'Reply with OK.', store: false }),
  });
  fs.writeFileSync(dir + '/answer-' + n + '.tmp', JSON.stringify({ status: res.status, body: await res.json(), key: process.env.BYOKY_API_KEY }));
  fs.renameSync(dir + '/answer-' + n + '.tmp', dir + '/answer-' + n);
};
const waitFor = async (name) => { while (!fs.existsSync(dir + '/' + name)) await new Promise((r) => setTimeout(r, 50)); };
(async () => { await ask(1); await waitFor('go'); await ask(2); process.exit(3); })();
`;

const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
(async () => {
  const res = await fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': process.env.ANTHROPIC_API_KEY },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 64, messages: [{ role: 'user', content: 'Reply with OK.' }] }),
  });
  fs.writeFileSync(process.env.BYOKY_E2E_DIR + '/claude-answer', JSON.stringify({ status: res.status, body: await res.json() }));
})();
`;

const internal = <T = Record<string, unknown>>(popup: Page, action: string, payload?: Record<string, unknown>) => popup.evaluate(
  async ({ action: a, payload: p }) => (await chrome.runtime.sendMessage({ type: 'BYOKY_INTERNAL', action: a, payload: p })) as T,
  { action, payload },
);

test.describe.configure({ mode: 'serial' });

test.describe('byoky-bridge run', () => {
  test.skip(LIVE, 'runs against the fakes');

  let dir: string;
  let wallet: Wallet;
  let command: ChildProcess;
  let exit: Promise<number | null>;
  let said = '';

  const answer = (n: number) => path.join(dir, `answer-${n}`);
  const run = ['run', ...(WINDOWS ? ['--dev'] : [])];
  const toolEnv = () => ({
    HOME: dir,
    BYOKY_E2E_DIR: dir,
    ...(WINDOWS
      ? {
        USERPROFILE: dir, SystemRoot: process.env.SystemRoot!, TEMP: process.env.TEMP!,
        PATH: [path.join(dir, 'bin'), path.dirname(process.execPath), path.join(process.env.SystemRoot!, 'System32')].join(';'),
      }
      : { PATH: `${dir}/bin:${path.dirname(process.execPath)}:/usr/bin:/bin` }),
  });
  const opened = () => (fs.existsSync(path.join(dir, 'opened')) ? fs.readFileSync(path.join(dir, 'opened'), 'utf8').trim().split('\n') : []);

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'byoky-e2e-run-'));
    // A browser to register the bridge with, by its folder.
    fs.mkdirSync(path.join(dir, { darwin: 'Library/Application Support/Google/Chrome', win32: 'AppData/Local/Chromium/User Data' }[process.platform as string] ?? '.config/google-chrome'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'bin'));
    const program = (name: string, text: string) => {
      fs.writeFileSync(path.join(dir, 'bin', name), text, { mode: 0o755 });
      // As npm puts it there.
      if (WINDOWS) {
        fs.writeFileSync(path.join(dir, 'bin', `${name}.js`), text);
        fs.writeFileSync(path.join(dir, 'bin', `${name}.cmd`), `@ECHO off\r\nSET dp0=%~dp0\r\n"node"  "%dp0%\\${name}.js" %*\r\n`);
      }
    };
    program('codex', CODEX);
    program('claude', CLAUDE);
    for (const name of ['open', 'xdg-open']) program(name, `#!/bin/sh\necho "$1" >> '${dir}/opened'\n`);

    wallet = await launchWallet('run-tool', await startServer(), { bridgeEnv: { HOME: dir } });
    const { popup } = wallet;
    await popup.bringToFront();
    await popup.click('button:has-text("Get Started")');
    await popup.fill('#password', PASSWORD);
    await popup.click('button:has-text("Continue")');
    await popup.fill('#confirm', PASSWORD);
    await popup.click('button:has-text("Create wallet")');
    await expect(popup.locator('text=No API keys yet')).toBeVisible({ timeout: 30_000 });
    const added = await internal<{ error?: string }>(popup, 'addCredential', {
      providerId: 'openai', label: 'OpenAI', value: loadApiKeys().openai,
    });
    expect(added.error ?? null).toBeNull();

    command = spawn(process.execPath, [bridgeBin(), ...run, 'codex', 'exec', 'hello'], {
      env: toolEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [command.stdout!, command.stderr!]) stream.on('data', (c: Buffer) => { said += c.toString(); });
    exit = new Promise((resolve) => command.once('exit', resolve));
  });

  test.afterAll(async () => {
    command?.kill('SIGKILL');
    if (wallet) await cleanupWallet(wallet);
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  /** Opens the page the command asked for, and presses its button. */
  async function openPage(n: number, port = 19285): Promise<{ page: Page; hosts: Set<string> }> {
    const address = `http://127.0.0.1:${port}`;
    if (WINDOWS) await expect.poll(() => fetch(address).then((r) => r.ok, () => false), { timeout: 30_000, message: said }).toBe(true);
    else await expect.poll(() => opened().length, { timeout: 15_000, message: said }).toBe(n);
    const page = await wallet.ctx.newPage();
    const hosts = new Set<string>();
    page.on('request', (r) => hosts.add(new URL(r.url()).host));
    await page.goto(WINDOWS ? address : opened()[n - 1]);
    await page.click('#connect-btn');
    return { page, hosts };
  }

  test('starts the tool once the user approved it by name', async () => {
    const { page, hosts } = await openPage(1);
    await expect(page).toHaveTitle('Byoky — Connect Codex');
    await wallet.popup.bringToFront();
    await expect(wallet.popup.locator('text=Codex · 127.0.0.1:19285').first()).toBeVisible({ timeout: 15_000 });
    await wallet.popup.click('button:has-text("Approve")');

    await expect.poll(() => fs.existsSync(answer(1)), { timeout: 20_000, message: said }).toBe(true);
    const { status, body, key } = JSON.parse(fs.readFileSync(answer(1), 'utf8'));
    expect(status, JSON.stringify(body)).toBe(200);
    expect(JSON.stringify(body)).toContain('OK');
    expect(key).not.toBe(fs.readFileSync(path.join(dir, '.byoky-bridge', 'token'), 'utf8').trim());
    expect([...hosts]).toEqual(['127.0.0.1:19285']);
    expect(said).toContain(`Registered Byoky's bridge with ${WINDOWS ? 'Chromium' : 'Chrome'}`);
    await page.close();
  });

  test('a wallet that locks holds the next request until it is unlocked', async () => {
    const { popup, fakes } = wallet;
    await internal(popup, 'lock');
    const before = fakes!.requests.length;
    fs.writeFileSync(path.join(dir, 'go'), '');

    const { page } = await openPage(2);
    await popup.bringToFront();
    await popup.reload();
    await popup.fill('input[type="password"]', PASSWORD);
    await popup.click('button:has-text("Unlock")');
    expect(fs.existsSync(answer(2))).toBe(false);
    await popup.click('button:has-text("Approve")', { timeout: 15_000 });

    await expect.poll(() => fs.existsSync(answer(2)), { timeout: 20_000, message: said }).toBe(true);
    expect(JSON.parse(fs.readFileSync(answer(2), 'utf8')).status).toBe(200);
    // Sent once, not again for having waited.
    expect(fakes!.requests.length).toBe(before + 1);
    await page.close();
  });

  test('the command ends with the tool, with its exit code', async () => {
    expect(await exit).toBe(3);
    const { sessions } = await internal<{ sessions: Array<{ appOrigin: string }> }>(wallet.popup, 'getSessions');
    expect(sessions.map((s) => s.appOrigin)).toEqual(['http://127.0.0.1:19285']);
  });

  // openspec tool-setup: Claude Code answered by another provider's model.
  test('run --use has another provider\'s model answer Claude Code, chosen in the wallet', async () => {
    const { popup, fakes } = wallet;
    const runClaude = (...args: string[]) => {
      const child = spawn(process.execPath, [bridgeBin(), ...run, ...args], {
        env: toolEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (c: Buffer) => { output += c.toString(); });
      return new Promise<string>((resolve) => child.once('exit', (code) => resolve(`${output}exit ${code}`)));
    };
    const first = runClaude('--use', 'openai/gpt-5.4-mini', 'claude');
    const { page } = await openPage(3, 19281);
    await popup.bringToFront();
    await expect(popup.locator('text=It asks to be answered by gpt-5.4-mini from OpenAI')).toBeVisible({ timeout: 15_000 });
    await expect(popup.locator('.approval-provider-row')).toContainText('Uses your OpenAI key (translated)');
    await popup.click('button:has-text("Approve")');
    expect(await first).toContain('exit 0');
    await page.close();

    const seen = fakes!.requests.at(-1)!;
    expect([seen.provider, (seen.body as { model: string }).model]).toEqual(['openai', 'gpt-5.4-mini']);
    const answer = JSON.parse(fs.readFileSync(path.join(dir, 'claude-answer'), 'utf8'));
    expect(answer).toMatchObject({ status: 200, body: { type: 'message', content: [{ type: 'text', text: 'OK' }] } });
    const { groups } = await internal<{ groups: Array<{ name: string; model?: string }> }>(popup, 'getGroups');
    expect(groups.map((g) => [g.name, g.model])).toContainEqual(['Claude Code', 'gpt-5.4-mini']);

    // The same again starts at once: no page, no question.
    const again = await runClaude('--use', 'openai/gpt-5.4-mini', 'claude');
    expect(again).not.toContain('Approve');
    expect(again).toContain('exit 0');
    if (!WINDOWS) expect(opened()).toHaveLength(3);
  });
});
