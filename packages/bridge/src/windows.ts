/**
 * What Windows does differently: browsers find the host in the registry, and
 * tools installed by npm are .cmd files, which node can't start itself.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import type { Registry } from './native-manifest.js';

/** A program of the system's own, by its full path: Windows looks in the current folder first. */
const system32 = (name: string) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

const reg = (...args: string[]) => { execFileSync(system32('reg.exe'), args, { stdio: 'ignore', windowsHide: true }); };

/** The current user's registry, through reg.exe. */
export const registry: Registry = {
  set: (key, value) => reg('add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'),
  has(key) {
    try {
      reg('query', key, '/ve');
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    if (this.has(key)) reg('delete', key, '/f');
  },
};

export interface Command {
  file: string;
  args: string[];
  /** `args` is one line for cmd, escaped already. */
  verbatim?: true;
}

/**
 * How to start `command` with `args`, or null when it isn't on the PATH. The
 * current folder isn't searched, as cmd would: it can be anyone's repository.
 */
export function windowsCommand(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Command | null {
  const file = findProgram(command, env);
  if (!file) return null;
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args };
  const target = shimTarget(file);
  if (target) return /\.exe$/i.test(target) ? { file: target, args } : { file: process.execPath, args: [target, ...args] };
  return { file: system32('cmd.exe'), args: ['/d', '/s', '/c', `"${[escapeOnce(file), ...args.map(escapeForBatch)].join(' ')}"`], verbatim: true };
}

function findProgram(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const extensions = (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  // As written only when it has an extension: npm puts a shell script without one beside its .cmd.
  const names = extname(command) && extensions.some((e) => e.toLowerCase() === extname(command).toLowerCase())
    ? [command]
    : extensions.map((e) => command + e);
  // process.env finds PATH however it is written there; a copy of it doesn't.
  const path = env.PATH ?? Object.entries(env).find(([name]) => name.toLowerCase() === 'path')?.[1] ?? '';
  const folders = /[\\/]/.test(command) ? [''] : path.split(delimiter).map((d) => d.replace(/^"|"$/g, '')).filter((d) => isAbsolute(d));
  for (const folder of folders) {
    for (const name of names) {
      const file = folder ? join(folder, name) : resolve(name);
      if (existsSync(file) && statSync(file).isFile()) return file;
    }
  }
  return undefined;
}

/** How such a file names its own folder, and what it runs a script with when that is node. */
const HERE = String.raw`%(?:~dp0|dp0%)\\?`;
const NODE = String.raw`(?:"%_prog%"|"${HERE}node\.exe"|"?\bnode(?:\.exe)?"?)`;
const SCRIPT = new RegExp(String.raw`${NODE}\s+"${HERE}([^"%]+\.[cm]?js)"\s+%\*`, 'gi');
const PROGRAM = new RegExp(String.raw`(?:^|&)\s*@?"${HERE}([^"%]+\.exe)"\s+%\*`, 'gim');
/** What such a file sets for its own use. */
const OWN_VARIABLES = new Set(['dp0', '_prog', 'pathext', 'node_path']);

/**
 * What a .cmd that npm, pnpm or yarn wrote for a package starts: a script
 * for node, or a program. Null for any that does more: runs the script with
 * something else than node, gives node options, or sets variables.
 */
export function shimTarget(file: string): string | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  for (const [, name, value] of text.matchAll(/^\s*@?SET\s+"?(\w+)=([^"\r\n]*)/gim)) {
    if (!OWN_VARIABLES.has(name.toLowerCase())) return null;
    if (name.toLowerCase() === '_prog' && !/^(?:.*\\)?node(?:\.exe)?$/i.test(value)) return null;
  }
  const lines = text.split('\n').filter((line) => line.includes('%*')).length;
  const found = [...text.matchAll(SCRIPT), ...text.matchAll(PROGRAM)].map((m) => resolve(dirname(file), m[1].replace(/\\/g, '/')));
  const targets = [...new Set(found)];
  return found.length === lines && targets.length === 1 && existsSync(targets[0]) ? targets[0] : null;
}

/** Every character cmd acts on, escaped for one reading. */
const escapeOnce = (s: string) => s.replace(/[()\][%!^"`<>&|;, *?]/g, '^$&');

/**
 * An argument for a batch file on a cmd line: quoted for the program that
 * gets it in the end, and escaped twice, because cmd reads the line once and
 * the batch file's own `%*` again.
 */
function escapeForBatch(word: string): string {
  return escapeOnce(escapeOnce(`"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`));
}
