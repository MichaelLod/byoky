import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/byoky-bridge.js');
const built = existsSync(resolve(BIN, '../../dist/run-mode.js'));

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'byoky-cli-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function bridge(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, ...args], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
    timeout: 20_000,
  });
  return { status, stdout, stderr };
}

describe('asking for help', () => {
  it.each(['install', 'uninstall', 'status', 'token', 'connect', 'hermes-setup'])('%s --help shows the commands and does nothing', (command) => {
    // What `hermes-setup` would patch.
    mkdirSync(join(home, '.hermes'));
    writeFileSync(join(home, '.hermes', 'config.yaml'), 'model: x\n');
    for (const help of ['--help', '-h']) {
      const r = bridge(command, help);
      expect(r).toMatchObject({ status: 0, stderr: '' });
      expect(r.stdout).toMatch(/^Usage: byoky-bridge <command>/);
    }
    expect(readdirSync(home)).toEqual(['.hermes']);
    expect(readdirSync(join(home, '.hermes'))).toEqual(['config.yaml']);
    expect(readFileSync(join(home, '.hermes', 'config.yaml'), 'utf8')).toBe('model: x\n');
  });

  it.runIf(built)('run --help lists the tools; an unknown tool is an error', () => {
    const help = bridge('run', '--help');
    expect(help).toMatchObject({ status: 0, stderr: '' });
    expect(help.stdout).toMatch(/^Usage: byoky-bridge run [\s\S]*opencode {3}OpenCode/);

    const unknown = bridge('run', 'nonesuch');
    expect(unknown).toMatchObject({ status: 1, stdout: '' });
    expect(unknown.stderr).toContain('doesn\'t know the tool "nonesuch"');
  });
});
