import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNativeWrapper } from '../src/native-manifest.js';
import { registry, shimTarget, windowsCommand } from '../src/windows.js';

const onWindows = process.platform === 'win32';
const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/byoky-bridge.js');

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'byoky-win-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const put = (path: string, text = '') => {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (!onWindows) chmodSync(file, 0o755);
  return file;
};
const env = (...folders: string[]) => ({ PATH: folders.map((f) => join(dir, f)).join(delimiter), PATHEXT: '.EXE;.CMD' });

/** As npm writes it for a package's program (cmd-shim). */
const npmShim = (script: string) => [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script}" %*`, '',
].join('\r\n');
/** As npm writes it for a package whose program is an .exe. */
const npmExeShim = (exe: string) => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', `"%dp0%\\${exe}"   %*`, ''].join('\r\n');
/** As pnpm does. */
const pnpmShim = (script: string) => [
  '@SETLOCAL', '@IF EXIST "%~dp0\\node.exe" (', `  "%~dp0\\node.exe"  "%~dp0\\${script}" %*`, ') ELSE (', '  @SET PATHEXT=%PATHEXT:;.JS;=;%', `  node  "%~dp0\\${script}" %*`, ')', '',
].join('\r\n');

describe('how a tool is started on Windows', () => {
  it('a program directly, the first on the PATH', () => {
    put('b/claude.EXE');
    const first = put('a/claude.EXE');
    expect(windowsCommand('claude', ['-p', 'x'], env('a', 'b'))).toEqual({ file: first, args: ['-p', 'x'] });
  });

  it.each([['npm', npmShim], ['pnpm', pnpmShim]])('what %s installed with node, past its .cmd', (_name, shim) => {
    const script = put('npm/node_modules/@openai/codex/bin/codex.js');
    put('npm/codex', '#!/bin/sh');
    put('npm/codex.CMD', shim('node_modules\\@openai\\codex\\bin\\codex.js'));
    expect(windowsCommand('codex', ['-c', 'a="b"'], env('npm'))).toEqual({ file: process.execPath, args: [script, '-c', 'a="b"'] });
  });

  it('a program in a package directly', () => {
    const program = put('npm/node_modules/opencode/bin/opencode.exe');
    put('npm/opencode.CMD', npmExeShim('node_modules\\opencode\\bin\\opencode.exe'));
    expect(windowsCommand('opencode', [], env('npm'))).toEqual({ file: program, args: [] });
  });

  it('any other .cmd through cmd, with nothing left for it to act on', () => {
    put('x/tool.CMD', '@echo hello');
    const { file, args, verbatim } = windowsCommand('tool', ['a & calc', '%PATH%'], env('x'))!;
    expect(file).toMatch(/cmd\.exe$/);
    expect(verbatim).toBe(true);
    expect(args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    // Every & and % has its own escapes: three ^, for two readings.
    expect(args[3].match(/(\^*)[&%]/g)).toEqual(['^^^&', '^^^%', '^^^%']);
  });

  it('not from the current folder, nor from a relative one on the PATH', () => {
    const cwd = process.cwd();
    put('repo/claude.CMD', '@echo mine');
    try {
      process.chdir(join(dir, 'repo'));
      expect(windowsCommand('claude', [], { PATH: ['', '.', 'x'].join(delimiter), PATHEXT: '.EXE;.CMD' })).toBeNull();
    } finally {
      process.chdir(cwd);
    }
  });

  it('finds what is there under an odd name for PATH, and nothing else', () => {
    const file = put('a/claude.EXE');
    expect(windowsCommand('claude', [], { Path: join(dir, 'a'), PATHEXT: '.EXE' })?.file).toBe(file);
    expect(windowsCommand('codex', [], env('a'))).toBeNull();
  });

  it.each<[string, (shim: string) => string]>([
    ['runs its script with another program', (s) => s.replace(/node"/g, 'bun"').replace(/node\.exe/g, 'bun.exe')],
    ['gives node options', (s) => s.replace('"%_prog%"  ', '"%_prog%" --no-warnings ')],
    ['sets a variable of its own', (s) => `@SET NODE_OPTIONS=--max-old-space-size=4096\r\n${s}`],
  ])('leaves a .cmd to itself that %s', (_name, change) => {
    put('t.js');
    expect(shimTarget(put('plain.cmd', npmShim('t.js')))).toBe(join(dir, 't.js'));
    const changed = change(npmShim('t.js'));
    expect(changed).not.toBe(npmShim('t.js'));
    expect(shimTarget(put('t.cmd', changed))).toBeNull();
  });

  it('doesn\'t guess when a .cmd starts several things, or something gone', () => {
    put('a.js'); put('b.js');
    expect(shimTarget(put('two.cmd', 'node "%~dp0\\a.js" %*\r\nnode "%~dp0\\b.js" %*'))).toBeNull();
    expect(shimTarget(put('gone.cmd', 'node "%~dp0\\gone.js" %*'))).toBeNull();
    expect(shimTarget(join(dir, 'none.cmd'))).toBeNull();
  });
});

describe.runIf(onWindows)('on a real Windows', () => {
  const HARD = ['fix the "failing" test', 'a & echo pwned', '100% sure %PATH%', 'x^y', '(a) <b> |c|', 'back\\slash\\', '"', '', 'model={name="Byoky",url="http://127.0.0.1:1/v1"}', 'Größe!'];
  const PRINT = 'process.stdout.write(JSON.stringify(process.argv.slice(2)));';
  const run = (command: string, folder: string) => {
    const { file, args, verbatim } = windowsCommand(command, HARD, { ...process.env, PATH: join(dir, folder) })!;
    const { stdout, stderr } = spawnSync(file, args, { encoding: 'utf8', windowsVerbatimArguments: verbatim });
    if (!stdout) throw new Error(stderr);
    return JSON.parse(stdout) as string[];
  };

  it('a tool npm installed gets every argument as written', () => {
    put('npm/node_modules/t/t.js', PRINT);
    put('npm/t.cmd', npmShim('node_modules\\t\\t.js'));
    expect(run('t', 'npm')).toEqual(HARD);
  });

  it('so does one behind any other batch file', () => {
    put('other/print.js', PRINT);
    put('other/t.cmd', `@echo off\r\nset SCRIPT=%~dp0print.js\r\n"${process.execPath}" "%SCRIPT%" %*\r\n`);
    expect(run('t', 'other')).toEqual(HARD);
  });

  it('so does one whose .cmd gives node options', () => {
    put('opts/t.js', PRINT);
    put('opts/t.cmd', npmShim('t.js').replace('"%_prog%"  ', '"%_prog%" --no-warnings '));
    expect(run('t', 'opts')).toEqual(HARD);
  });

  // CI's Windows job installs them with npm.
  it.runIf(process.env.REAL_TOOLS === '1').each(['claude', 'codex', 'opencode'])('%s, as npm installs it, starts without cmd', (name) => {
    const { file, args, verbatim } = windowsCommand(name, ['--version'])!;
    console.log(`${name}: ${file} ${args.join(' ')}`);
    expect(verbatim).toBeUndefined();
    expect(execFileSync(file, args, { encoding: 'utf8' })).toMatch(/\d+\.\d+/);
  }, 60_000);

  it('the registry takes, shows and drops a key', () => {
    const key = `HKCU\\Software\\ByokyTest\\${Date.now()}`;
    expect(registry.has(key)).toBe(false);
    registry.set(key, 'C:\\Users\\Jürgen\\x.json');
    expect(registry.has(key)).toBe(true);
    const value = execFileSync('powershell.exe', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Item 'Registry::${key.replace('HKCU', 'HKEY_CURRENT_USER')}').GetValue('')`], { encoding: 'utf8' });
    expect(value.trim()).toBe('C:\\Users\\Jürgen\\x.json');
    registry.remove(key);
    expect(registry.has(key)).toBe(false);
  }, 60_000); // PowerShell can take a while to start.

  // The browser starts the wrapper as cmd /c "<path>" <origin>.
  it.runIf(existsSync(resolve(BIN, '../../dist/host.js')))('the wrapper starts the host from a folder with umlauts, spaces and a percent sign', async () => {
    const folder = join(dir, 'Jürgen Müller 100%', 'hosts');
    mkdirSync(folder, { recursive: true });
    const host = put(join('Jürgen Müller 100%', 'start.mjs'), `process.argv[2] = 'host'; await import(${JSON.stringify(new URL(`file:///${BIN.replace(/\\/g, '/')}`).href)});`);
    const wrapper = createNativeWrapper(host, folder, 'win32');
    expect(readFileSync(wrapper, 'utf8')).toContain('Jürgen');
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `""${wrapper.replace(/%/g, '%')}" chrome-extension://x/"`], { windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
    const reply = new Promise<Buffer>((done, fail) => {
      const parts: Buffer[] = [];
      child.stdout.on('data', (c: Buffer) => { parts.push(c); if (Buffer.concat(parts).length > 4) done(Buffer.concat(parts)); });
      child.on('exit', (code) => fail(new Error(`exited (${code}): ${stderr}`)));
    });
    const ping = Buffer.from('{"type":"ping"}');
    const length = Buffer.alloc(4);
    length.writeUInt32LE(ping.length);
    child.stdin.write(Buffer.concat([length, ping]));
    // Exactly the frame: chcp has printed nothing into it.
    const bytes = await reply;
    expect(JSON.parse(bytes.subarray(4, 4 + bytes.readUInt32LE(0)).toString('utf8'))).toMatchObject({ type: 'pong' });
    const exited = new Promise((done) => child.once('exit', done));
    child.stdin.end();
    await exited;
  }, 30_000);
});
