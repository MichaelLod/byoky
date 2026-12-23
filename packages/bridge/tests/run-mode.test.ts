import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageOpenError, type ConnectOptions } from '../src/connect-mode.js';
import { anyProgram, runTool, toolKey, TOOLS, type Tool } from '../src/run-mode.js';
import { LOCAL_TOOLS } from '../../extension/lib/local-tools.js';

// The token file is the user's own; these tests must not make one.
const used: Record<string, string> = {};
vi.mock('../src/token.js', () => ({
  loadOrCreateToken: () => 'bridge-token',
  readUsedModels: () => ({ ...used }),
  rememberUsedModel: (tool: string, model: string | undefined) => { if (model) used[tool] = model; else delete used[tool]; },
}));

let dir: string;
let bridge: Server | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'byoky-run-'));
  for (const id of Object.keys(used)) delete used[id];
});
afterEach(() => {
  bridge?.close();
  bridge?.closeAllConnections();
  bridge = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** A program that writes what it was given, asks its address something, and exits with 7. */
function program(name = 'tool'): string {
  const path = join(dir, name);
  const script = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /BYOKY|OPENAI|ANTHROPIC|GEMINI|GOOGLE|OPENCODE/.test(k)));
const url = process.env.OPENAI_BASE_URL ?? process.env.ANTHROPIC_BASE_URL ?? /base_url="([^"]+)"/.exec(process.argv.join(' '))?.[1];
const key = process.env.OPENAI_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? process.env.BYOKY_API_KEY;
fetch(url + '/ask', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: '{}' }).then(async (r) => {
  writeFileSync(${JSON.stringify(join(dir, 'seen.json'))}, JSON.stringify({ args: process.argv.slice(2), env, status: r.status, answer: await r.text() }));
  process.exit(7);
});
`;
  // As npm puts one on Windows.
  if (process.platform === 'win32') {
    writeFileSync(`${path}.js`, script);
    writeFileSync(`${path}.cmd`, `@"node" "%~dp0\\${name}.js" %*\r\n`);
    return path;
  }
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}
const seen = () => JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8')) as { args: string[]; env: Record<string, string>; status: number; answer: string };

function startBridge(port: number, providers: string[]): Promise<void> {
  bridge = createServer((req, res) => {
    if (req.url === '/health') return void res.end(JSON.stringify({ status: 'ok', providers }));
    res.end(JSON.stringify({ path: req.url, token: req.headers['x-api-key'] }));
  });
  return new Promise((resolve) => bridge!.listen(port, '127.0.0.1', resolve));
}

/** `tool` on a port of its own, so a bridge running on this computer isn't touched. */
const isolated = (tool: Tool, port: number): Tool => ({ ...tool, command: program(tool.command.split('/').at(-1)), port, handshakePort: port + 1 });
const tool = (id: string) => TOOLS.find((t) => t.id === id)!;

describe('run', () => {
  it('starts Codex on a provider of its own, with the user\'s arguments after', async () => {
    const connect = vi.fn(async (opts: ConnectOptions) => { await startBridge(opts.port, opts.providers); return { providers: opts.providers }; });
    const say = vi.fn();
    const code = await runTool({ tool: isolated(tool('codex'), 29384), args: ['exec', '--json', 'fix "it"'], connect, say, stdio: 'ignore' });
    expect(code).toBe(7);
    const { args, env, answer } = seen();
    expect(args.slice(0, 2)).toEqual(['-c', 'model_provider="byoky"']);
    expect(args[3]).toMatch(/^model_providers\.byoky=\{name="Byoky",base_url="http:\/\/127\.0\.0\.1:\d+\/openai\/v1",env_key="BYOKY_API_KEY",wire_api="responses"\}$/);
    expect(args.slice(4)).toEqual(['exec', '--json', 'fix "it"']);
    expect(args.join(' ')).not.toContain(env.BYOKY_API_KEY);
    expect(JSON.parse(answer)).toEqual({ path: '/openai/v1/ask', token: 'bridge-token' });
    expect(connect.mock.calls[0][0]).toMatchObject({ port: 29384, handshakePort: 29385, providers: ['openai'], required: true, appName: 'Codex' });
    expect(say.mock.calls.flat().join(' ')).toContain('Approve Codex in your Byoky wallet');
  });

  it('gives the tool neither the bridge token nor a key of another tool', async () => {
    await startBridge(29484, ['anthropic']);
    await runTool({ tool: isolated(tool('claude'), 29484), args: [], connect: vi.fn(), stdio: 'ignore' });
    const { env } = seen();
    expect(JSON.stringify(env)).not.toContain('bridge-token');
    expect(env.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/anthropic$/);
    // It asks the user about every key it hasn't seen.
    expect(env.ANTHROPIC_API_KEY).toBe(toolKey('bridge-token', tool('claude')));
  });

  it('gives every other tool a new key on each run', async () => {
    await startBridge(29474, ['openai']);
    const keys: string[] = [];
    for (let i = 0; i < 2; i++) {
      await runTool({ tool: isolated(tool('codex'), 29474), args: [], connect: vi.fn(), stdio: 'ignore' });
      expect(seen().status).toBe(200);
      keys.push(seen().env.BYOKY_API_KEY);
    }
    expect(keys[0]).toMatch(/^byoky-[\w-]{43}$/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('waits for the approval another terminal is asking for already', async () => {
    let approved = false;
    let asked = 0;
    // The bridge's session ended; the other terminal's page gets it back.
    bridge = createServer((req, res) => {
      if (req.url === '/health') return void res.end(JSON.stringify({ status: 'ok', providers: ['openai'] }));
      if (approved) return void res.end('answered');
      asked++;
      res.writeHead(401).end(JSON.stringify({ code: 'bridge_session_expired' }));
    });
    await new Promise<void>((resolve) => bridge!.listen(29464, '127.0.0.1', resolve));
    const page = createServer((_req, res) => res.end('approve me'));
    await new Promise<void>((resolve) => page.listen(29465, '127.0.0.1', resolve));
    const connect = vi.fn(async () => { throw new PageOpenError('Port 29465 is already in use'); });
    const run = runTool({ tool: isolated(tool('codex'), 29464), args: [], connect, stdio: 'ignore' });
    await vi.waitFor(() => expect(connect).toHaveBeenCalled(), 10_000);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(asked).toBe(1);
    approved = true;
    page.close();
    page.closeAllConnections();
    expect(await run).toBe(7);
    expect(seen()).toMatchObject({ status: 200, answer: 'answered' });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('doesn\'t ask again while the bridge still runs for the tool', async () => {
    await startBridge(29494, ['anthropic']);
    const connect = vi.fn();
    await runTool({ tool: isolated(tool('claude'), 29494), args: [], connect, stdio: 'ignore' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('starts any program with what the SDKs read, whatever keys the user has set', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-the-users-own');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'the-users-own');
    try {
      await startBridge(29584, ['openai', 'anthropic']);
      await runTool({ tool: isolated(anyProgram('agent'), 29584), args: ['--x'], connect: vi.fn(), stdio: 'ignore' });
    } finally {
      vi.unstubAllEnvs();
    }
    const { env, args } = seen();
    expect(args).toEqual(['--x']);
    expect(Object.keys(env).sort()).toEqual(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'GEMINI_API_KEY', 'GOOGLE_GEMINI_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']);
    expect(JSON.stringify(env)).not.toContain('the-users-own');
  });

  it('sets OpenCode up for every provider without touching its files', () => {
    const { env } = tool('opencode').launch('http://127.0.0.1:1', 'k');
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT!).provider).toEqual({
      openai: { options: { baseURL: 'http://127.0.0.1:1/openai/v1', apiKey: 'k' } },
      anthropic: { options: { baseURL: 'http://127.0.0.1:1/anthropic/v1', apiKey: 'k' } },
      google: { options: { baseURL: 'http://127.0.0.1:1/gemini/v1beta', apiKey: 'k' } },
    });
  });

  it('says how to get a tool that isn\'t installed', async () => {
    await startBridge(29684, ['openai']);
    await expect(runTool({ tool: { ...tool('codex'), command: 'byoky-no-such-program', port: 29684 }, args: [], connect: vi.fn(), stdio: 'ignore' }))
      .rejects.toThrow('npm install -g @openai/codex');
  });

  it('stops before starting the tool when the user declines', async () => {
    const connect = vi.fn(async () => { throw new Error('User rejected'); });
    await expect(runTool({ tool: isolated(tool('codex'), 29784), args: [], connect, stdio: 'ignore' })).rejects.toThrow('User rejected');
    expect(() => seen()).toThrow();
  });
});

// openspec tool-setup: a tool can be started on a model of the user's choice.
describe('run --use', () => {
  const GPT = 'gpt-6-luna';
  /** Runs Claude Code with `use`; the wallet's page ends with `answered`. */
  async function run(port: number, use: string | undefined, answered: { usesSuggestedModel?: boolean }) {
    const connect = vi.fn(async (opts: ConnectOptions) => {
      if (!bridge) await startBridge(opts.port, opts.providers);
      return { providers: opts.providers, ...answered };
    });
    const say = vi.fn();
    const code = await runTool({ tool: isolated(tool('claude'), port), args: [], use, connect, say, stdio: 'ignore' });
    return { code, connect, said: say.mock.calls.flat().join('\n') };
  }

  it('proposes the model in the wallet, and starts at once the next time', async () => {
    const first = await run(29804, GPT, { usesSuggestedModel: true });
    expect(first.connect.mock.calls[0][0].suggestedModel).toBe(GPT);
    expect(first.said).toContain(`Approve Claude Code with ${GPT} in your Byoky wallet`);
    expect(first.code).toBe(7);
    expect((await run(29804, GPT, {})).connect).not.toHaveBeenCalled();
    // Without --use it stays on what the wallet has for it.
    expect((await run(29804, undefined, {})).connect).not.toHaveBeenCalled();
  });

  it('asks again for another model, though the tool is connected', async () => {
    await run(29814, GPT, { usesSuggestedModel: true });
    const second = await run(29814, 'openai/gpt-5.5', { usesSuggestedModel: true });
    expect(second.connect.mock.calls[0][0].suggestedModel).toBe('openai/gpt-5.5');
    expect((await run(29814, GPT, { usesSuggestedModel: true })).connect).toHaveBeenCalled();
  });

  it('says so before the tool starts when the user chose something else', async () => {
    const { said, code } = await run(29824, GPT, { usesSuggestedModel: false });
    expect(said).toContain(`Your wallet answers Claude Code with your choice there, not with ${GPT}.`);
    expect(code).toBe(7);
    expect(used).toEqual({});
  });

  it('asks again once the user has chosen something else, and says what a running connection has', async () => {
    await run(29864, GPT, { usesSuggestedModel: true });
    expect((await run(29864, GPT, {})).said).toContain(`with ${GPT} unless you have changed that in your wallet since`);
    await run(29864, 'openai/gpt-5.5', { usesSuggestedModel: false });
    expect((await run(29864, GPT, { usesSuggestedModel: false })).connect).toHaveBeenCalled();
  });

  it('asks again after an approval without a proposal', async () => {
    used.claude = GPT;
    await run(29874, undefined, {});
    expect((await run(29874, GPT, { usesSuggestedModel: true })).connect).toHaveBeenCalled();
  });

  it('doesn\'t start the tool when the wallet is too old to say', async () => {
    await expect(run(29834, GPT, {})).rejects.toThrow('--use needs Byoky 1.3.0');
    expect(() => seen()).toThrow();
    expect(used).toEqual({});
  });

  it('doesn\'t propose it again when the wallet locks later: the user may have changed it', async () => {
    let up = false;
    bridge = createServer((req, res) => {
      if (req.url === '/health') return void (up ? res.end(JSON.stringify({ status: 'ok', providers: ['anthropic'] })) : res.destroy());
      if (up) return void res.end('{}');
      res.writeHead(401);
      res.end(JSON.stringify({ code: 'bridge_session_expired' }));
    });
    await new Promise<void>((resolve) => bridge!.listen(29844, '127.0.0.1', resolve));
    const asked: Array<string | undefined> = [];
    const connect = async (opts: ConnectOptions) => {
      asked.push(opts.suggestedModel);
      up = asked.length > 1;
      return { providers: ['anthropic'], usesSuggestedModel: true };
    };
    await runTool({ tool: isolated(tool('claude'), 29844), args: [], use: GPT, connect, stdio: 'ignore' });
    expect(asked).toEqual([GPT, undefined]);
  });

  it.each(['', 'two words', '"x"'])('refuses what isn\'t a model\'s name: %o', async (use) => {
    await expect(run(29854, use, {})).rejects.toThrow('isn\'t a model\'s name');
  });
});

describe('the tools\' ports', () => {
  it('are all different, and the wallet knows them by the same numbers', () => {
    const all = [...TOOLS, anyProgram('x')];
    const ports = all.flatMap((t) => [t.port, t.handshakePort]);
    expect(new Set([...ports, 19282, 19283]).size).toBe(ports.length + 2);
    expect(Object.fromEntries(all.map((t) => [t.handshakePort, t.name]))).toEqual(
      Object.fromEntries(Object.entries(LOCAL_TOOLS).filter(([, name]) => name !== 'OpenClaw')),
    );
  });
});
