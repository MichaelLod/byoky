/**
 * `byoky-bridge run <tool>`: starts a coding tool, or any program, with the
 * user's wallet behind it.
 *
 * Nothing of the tool's is changed on disk. It learns the address and a key
 * from its environment and flags, so ending it leaves nothing to undo.
 */

import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { constants, platform } from 'node:os';
import { PageOpenError, runConnect, type ConnectOptions, type ConnectResult } from './connect-mode.js';
import { startRelay } from './relay.js';
import { loadOrCreateToken, readUsedModels, rememberUsedModel } from './token.js';
import { windowsCommand } from './windows.js';

export interface Launch {
  /** `undefined` takes a variable away. */
  env: Record<string, string | undefined>;
  /** Put before the user's own arguments. */
  args: string[];
}

export interface Tool {
  id: string;
  /** As the approval page and the wallet call it. */
  name: string;
  command: string;
  /** How to get it, when it isn't there. */
  install?: string;
  providers: string[];
  /** The bridge's port for this tool. */
  port: number;
  /** The approval page's port. The wallet knows the tool by it. */
  handshakePort: number;
  /** It asks the user about every key it hasn't seen (see toolKey). */
  keepsKey?: true;
  launch(url: string, key: string): Launch;
}

/** What OpenAI's, Anthropic's and Google's SDKs read. */
function sdkEnvironment(url: string, key: string): Record<string, string | undefined> {
  return {
    OPENAI_BASE_URL: `${url}/openai/v1`,
    OPENAI_API_KEY: key,
    ANTHROPIC_BASE_URL: `${url}/anthropic`,
    ANTHROPIC_API_KEY: key,
    // Would be used instead of the key.
    ANTHROPIC_AUTH_TOKEN: undefined,
    GOOGLE_GEMINI_BASE_URL: `${url}/gemini`,
    GEMINI_API_KEY: key,
    GOOGLE_API_KEY: undefined,
  };
}

/**
 * The tools by name. Their ports are fixed, or the wallet would take a tool
 * for a new app on every run; the extension names them by the same numbers
 * (lib/local-tools.ts). The OpenClaw plugin has 19282 and 19283.
 *
 * Gemini CLI isn't here: with GOOGLE_GEMINI_BASE_URL set it chooses a login
 * type that its own check refuses (0.74.1), and only its system settings
 * file, which can hold a company's policy, gets around that.
 */
export const TOOLS: readonly Tool[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    command: 'claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    providers: ['anthropic'],
    // The ones `connect` has always used, so a cap or group set up there stays.
    port: 19280,
    handshakePort: 19281,
    keepsKey: true,
    launch: (url, key) => {
      const { ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN } = sdkEnvironment(url, key);
      return { env: { ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN }, args: [] };
    },
  },
  {
    id: 'codex',
    name: 'Codex',
    command: 'codex',
    install: 'npm install -g @openai/codex',
    providers: ['openai'],
    port: 19284,
    handshakePort: 19285,
    // A provider of its own: the built-in one would use Codex's own login.
    launch: (url, key) => ({
      env: { BYOKY_API_KEY: key },
      args: [
        '-c', 'model_provider="byoky"',
        '-c', `model_providers.byoky={name="Byoky",base_url="${url}/openai/v1",env_key="BYOKY_API_KEY",wire_api="responses"}`,
      ],
    }),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    command: 'opencode',
    install: 'npm install -g opencode-ai',
    providers: ['openai', 'anthropic', 'gemini'],
    port: 19286,
    handshakePort: 19287,
    launch: (url, key) => ({
      env: {
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          provider: {
            openai: { options: { baseURL: `${url}/openai/v1`, apiKey: key } },
            anthropic: { options: { baseURL: `${url}/anthropic/v1`, apiKey: key } },
            google: { options: { baseURL: `${url}/gemini/v1beta`, apiKey: key } },
          },
        }),
      },
      args: [],
    }),
  },
];

/** `run -- <command>`: any program, through the variables the SDKs read. */
export function anyProgram(command: string): Tool {
  return {
    id: 'other',
    name: 'Local program',
    command,
    providers: ['openai', 'anthropic', 'gemini'],
    port: 19290,
    handshakePort: 19291,
    launch: (url, key) => ({ env: sdkEnvironment(url, key), args: [] }),
  };
}

/**
 * The key a run gives its tool; only that run's relay takes it. A new one
 * each time, except for a tool that asks the user about every key it hasn't
 * seen: that gets the same one again.
 */
export function toolKey(token: string, tool: Pick<Tool, 'id' | 'keepsKey'>): string {
  const secret = tool.keepsKey ? createHmac('sha256', token).update(`run:${tool.id}`).digest() : randomBytes(32);
  return `byoky-${secret.toString('base64url')}`;
}

export interface RunOptions {
  tool: Tool;
  /** The user's arguments, as written. */
  args: string[];
  /** The model to answer the tool, as `provider/model` or its name; the user confirms it in the wallet. */
  use?: string;
  /** Tells the user something before the tool starts. */
  say?: (message: string) => void;
  /** For tests. */
  connect?: (opts: ConnectOptions) => Promise<Omit<ConnectResult, 'port'>>;
  stdio?: 'inherit' | 'ignore';
}

/** What the wallet takes as a proposed model. */
const MODEL_NAME = /^[\w./:@+-]{1,200}$/;

/** While the tool waits for the user, who may be away from the computer. */
const AWAY_TIMEOUT_MS = 9 * 60_000;

/** Runs the tool; resolves with the exit code for this command. */
export async function runTool({ tool, args, use, say = () => {}, connect = runConnect, stdio = 'inherit' }: RunOptions): Promise<number> {
  if (use !== undefined && !MODEL_NAME.test(use)) throw new Error(`"${use}" isn't a model's name. Examples: --use gpt-6-luna, --use openrouter/qwen/qwen3-coder`);
  const token = loadOrCreateToken();
  const wallet: ConnectOptions = {
    port: tool.port,
    handshakePort: tool.handshakePort,
    providers: tool.providers,
    // A tool with several takes whatever the wallet has.
    required: tool.providers.length === 1,
    appName: tool.name,
    onRetryCommand: 'Send the request again in the tool to be asked again.',
  };

  // Connected and approved with this model: nothing to ask. If the user has
  // changed the tool's model in the wallet since, that stands.
  const settled = use === undefined || readUsedModels()[tool.id] === use;
  if (!settled || !(await isConnected(tool, token))) {
    say(`Approve ${tool.name}${use ? ` with ${use}` : ''} in your Byoky wallet: a page has opened in your browser (http://127.0.0.1:${tool.handshakePort}).`);
    const { providers, usesSuggestedModel } = await connect({ ...wallet, ...(use ? { suggestedModel: use } : {}), announce: () => {} });
    if (use && usesSuggestedModel === undefined) {
      throw new Error('--use needs Byoky 1.3.0 in your browser. Update the extension, or choose the model in the wallet, under Connected Apps, and leave --use out.');
    }
    rememberUsedModel(tool.id, usesSuggestedModel ? use : undefined);
    say(`Connected: ${providers.join(', ')}.`);
    if (use && !usesSuggestedModel) say(`Your wallet answers ${tool.name} with your choice there, not with ${use}. You can change it under Connected Apps.`);
  } else if (use) {
    say(`Still connected from before, with ${use} unless you have changed that in your wallet since.`);
  }

  const key = toolKey(token, tool);
  const relay = await startRelay({
    bridgePort: tool.port,
    token,
    key,
    // The tool has the terminal now, so nothing is printed.
    reconnect: async (down) => {
      for (let i = 0; down && i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (await isConnected(tool, token)) return;
      }
      const deadline = Date.now() + AWAY_TIMEOUT_MS;
      for (;;) {
        try {
          await connect({ ...wallet, announce: () => {}, handshakeTimeoutMs: AWAY_TIMEOUT_MS });
          return;
        } catch (err) {
          // The same tool in another terminal is asking already, and its
          // approval counts for this one too.
          if (!(err instanceof PageOpenError) || Date.now() > deadline) throw err;
        }
        do await new Promise((resolve) => setTimeout(resolve, 500));
        while (Date.now() < deadline && await isPageOpen(tool));
        if (await isConnected(tool, token)) return;
      }
    },
  });
  try {
    return await launch(tool, relay.port, key, args, stdio);
  } finally {
    relay.close();
  }
}

/** The bridge is up for this tool, with a provider it can use. */
async function isConnected(tool: Tool, token: string): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${tool.port}/health`, { headers: { 'x-api-key': token }, signal: AbortSignal.timeout(2_000) });
    const { providers } = await res.json() as { providers?: unknown };
    return Array.isArray(providers) && tool.providers.some((p) => providers.includes(p));
  } catch {
    return false;
  }
}

async function isPageOpen(tool: Tool): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${tool.handshakePort}/`, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

function launch(tool: Tool, relayPort: number, key: string, args: string[], stdio: 'inherit' | 'ignore'): Promise<number> {
  const { env, args: own } = tool.launch(`http://127.0.0.1:${relayPort}`, key);
  const environment: NodeJS.ProcessEnv = { ...process.env };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete environment[name];
    else environment[name] = value;
  }
  const given = [...own, ...args];
  const command = platform() === 'win32' ? windowsCommand(tool.command, given) : { file: tool.command, args: given };
  const missing = () => new Error(`${tool.command} isn't installed${tool.install ? `. Get it with: ${tool.install}` : ', or not on your PATH.'}`);
  if (!command) return Promise.reject(missing());
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, { stdio, env: environment, windowsVerbatimArguments: 'verbatim' in command });
    // The terminal sends Ctrl-C to both: it is the tool's to handle, and this
    // process stays until the tool ends. Others reach only this one.
    const ignore = () => {};
    const pass = (signal: NodeJS.Signals) => { child.kill(signal); };
    process.on('SIGINT', ignore);
    process.on('SIGQUIT', ignore);
    process.on('SIGTERM', pass);
    process.on('SIGHUP', pass);
    const done = () => {
      process.off('SIGINT', ignore);
      process.off('SIGQUIT', ignore);
      process.off('SIGTERM', pass);
      process.off('SIGHUP', pass);
    };
    child.once('error', (err: NodeJS.ErrnoException) => {
      done();
      reject(err.code === 'ENOENT' ? missing() : err);
    });
    child.once('exit', (code, signal) => {
      done();
      resolve(code ?? 128 + (signal ? constants.signals[signal] ?? 0 : 0));
    });
  });
}
