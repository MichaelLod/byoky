import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getManifestLocations,
  getRegistrationStatusAt,
  registerHostAt,
  unregisterHostAt,
  wrapperTarget,
  PUBLISHED_EXTENSION_ID,
} from '../src/native-manifest.js';
import { ensureRegistered, registerHost } from '../src/installer.js';

/** The bridge's own bin script, which the wrapper must run. */
const BRIDGE_BIN = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/byoky-bridge.js');

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'byoky-home-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const browserNames = (os: string) => getManifestLocations(home, os).map((l) => l.browser);
const location = (os: string, browser: string) => getManifestLocations(home, os).find((l) => l.browser === browser)!;

describe('manifest locations', () => {
  it('include Brave, Edge and Vivaldi on Linux, in their own directories', () => {
    expect(browserNames('linux')).toEqual(['Chrome', 'Chromium', 'Brave', 'Edge', 'Vivaldi', 'Firefox']);
    expect(location('linux', 'Brave').path)
      .toBe(`${home}/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.byoky.bridge.json`);
    expect(location('linux', 'Edge').path).toBe(`${home}/.config/microsoft-edge/NativeMessagingHosts/com.byoky.bridge.json`);
    expect(location('linux', 'Firefox').path).toBe(`${home}/.mozilla/native-messaging-hosts/com.byoky.bridge.json`);
  });

  it('cover the same browsers on macOS', () => {
    expect(browserNames('darwin')).toEqual(['Chrome', 'Chromium', 'Brave', 'Edge', 'Vivaldi', 'Firefox']);
    expect(location('darwin', 'Vivaldi').path)
      .toBe(`${home}/Library/Application Support/Vivaldi/NativeMessagingHosts/com.byoky.bridge.json`);
  });

  it('are in the bridge\'s folder on Windows, with a registry key for each browser', () => {
    expect(browserNames('win32')).toEqual(['Chrome', 'Chromium', 'Brave', 'Edge', 'Vivaldi', 'Firefox']);
    expect(location('win32', 'Edge')).toMatchObject({
      path: `${home}/.byoky-bridge/hosts/chrome/com.byoky.bridge.json`,
      registryKeys: ['HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.byoky.bridge'],
    });
    expect(location('win32', 'Firefox').registryKeys).toEqual(['HKCU\\Software\\Mozilla\\NativeMessagingHosts\\com.byoky.bridge']);
  });
});

describe('registerHostAt', () => {
  it('registers no browser in an empty home and creates nothing', () => {
    expect(registerHostAt(home, 'linux', '/opt/bridge.js')).toEqual({ browsers: [] });
    expect(existsSync(join(home, '.config'))).toBe(false);
  });

  it('can\'t register on Windows without its registry, as in the OpenClaw plugin', () => {
    mkdirSync(join(home, 'AppData/Local/Google/Chrome/User Data'), { recursive: true });
    expect(registerHostAt(home, 'win32', '/opt/bridge.js')).toEqual({ browsers: [], unsupported: true });
    expect(existsSync(join(home, '.byoky-bridge'))).toBe(false);
  });

  it('registers only the browser that is installed', () => {
    mkdirSync(join(home, '.config/BraveSoftware/Brave-Browser'), { recursive: true });
    expect(registerHostAt(home, 'linux', '/opt/bridge.js')).toEqual({ browsers: ['Brave'] });

    const brave = location('linux', 'Brave');
    const manifest = JSON.parse(readFileSync(brave.path, 'utf8'));
    expect(manifest.allowed_origins).toEqual([`chrome-extension://${PUBLISHED_EXTENSION_ID}/`]);
    expect(manifest.path).toBe(join(home, '.config/BraveSoftware/Brave-Browser/NativeMessagingHosts/byoky-bridge-host'));
    if (platform() !== 'win32') expect(statSync(manifest.path).mode & 0o111).not.toBe(0);
    expect(existsSync(join(home, '.config/google-chrome'))).toBe(false);
  });

  it.skipIf(platform() === 'win32')('writes a wrapper that survives quotes and spaces in the path', () => {
    mkdirSync(join(home, '.config/chromium'), { recursive: true });
    const hostDir = join(home, "it's a dir");
    mkdirSync(hostDir);
    const hostPath = join(hostDir, 'host.mjs');
    writeFileSync(hostPath, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
    registerHostAt(home, 'linux', hostPath);

    const wrapper = JSON.parse(readFileSync(location('linux', 'Chromium').path, 'utf8')).path;
    const out = execFileSync(wrapper, ['chrome-extension://x/'], { encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual(['host', 'chrome-extension://x/']);
  });
});

describe('status and uninstall', () => {
  it('lists only installed browsers', () => {
    mkdirSync(join(home, '.config/BraveSoftware/Brave-Browser'), { recursive: true });
    registerHostAt(home, 'linux', BRIDGE_BIN);
    mkdirSync(join(home, '.config/google-chrome'), { recursive: true });
    expect(getRegistrationStatusAt(home, 'linux')).toEqual({ registered: ['Brave'], missing: ['Chrome'], broken: [] });
  });

  // F019: status only checked that the manifest was there, so a host the
  // browser can't start was reported as registered.
  it.each<[string, (dir: string) => string]>([
    ['a host script that is gone', (dir) => join(dir, 'gone.js')],
    ['a pnpm shim', (dir) => {
      const shim = join(dir, 'byoky-bridge');
      writeFileSync(shim, '#!/bin/sh\nbasedir=$(dirname "$0")\nexec node "$basedir/../@byoky/bridge/bin/byoky-bridge.js" "$@"\n');
      chmodSync(shim, 0o755);
      return shim;
    }],
    ['a native shim', (dir) => {
      const shim = join(dir, 'byoky-bridge');
      symlinkSync(process.execPath, shim);
      return shim;
    }],
  ])('reports a registration with %s as broken', (_what, hostPath) => {
    mkdirSync(join(home, '.config/BraveSoftware/Brave-Browser'), { recursive: true });
    mkdirSync(join(home, '.mozilla'), { recursive: true });
    registerHostAt(home, 'linux', hostPath(home));
    expect(getRegistrationStatusAt(home, 'linux')).toEqual({ registered: [], missing: [], broken: ['Brave', 'Firefox'] });
  });

  it('reads the node and host paths back out of a wrapper, old or new', () => {
    expect(wrapperTarget("#!/bin/bash\nexec '/opt/no'\\''de' '/a b/host.js' host \"$@\"\n"))
      .toEqual({ node: "/opt/no'de", host: '/a b/host.js' });
    expect(wrapperTarget('#!/bin/bash\nexport PATH="/x"\nexec "/opt/node" "/a b/host.js" host "$@"\n'))
      .toEqual({ node: '/opt/node', host: '/a b/host.js' });
    expect(wrapperTarget('#!/bin/bash\necho hi\n')).toBeNull();
  });

  it('removes the manifests and the wrapper scripts', () => {
    mkdirSync(join(home, '.config/BraveSoftware/Brave-Browser'), { recursive: true });
    mkdirSync(join(home, '.mozilla'), { recursive: true });
    registerHostAt(home, 'linux', '/opt/bridge.js');
    const dirs = ['Brave', 'Firefox'].map((b) => location('linux', b).path.replace(/[^/]+$/, ''));

    expect(unregisterHostAt(home, 'linux')).toEqual(['Brave', 'Firefox']);
    for (const dir of dirs) {
      expect(existsSync(join(dir, 'com.byoky.bridge.json'))).toBe(false);
      expect(existsSync(join(dir, 'byoky-bridge-host'))).toBe(false);
    }
    expect(getRegistrationStatusAt(home, 'linux')).toEqual({ registered: [], missing: ['Brave', 'Firefox'], broken: [] });
  });
});

// F019: `byoky-bridge install` took the host from `which byoky-bridge`,
// which under pnpm or Volta is a shim node can't run, so the browser could
// never start the host.
// Not on Windows, where it would change the user's registry; the Windows job
// runs the command itself.
describe.skipIf(platform() === 'win32')('byoky-bridge install', () => {
  let savedHome: string | undefined;
  let savedPath: string | undefined;

  beforeEach(() => {
    savedHome = process.env.HOME;
    savedPath = process.env.PATH;
    process.env.HOME = home;
  });

  afterEach(() => {
    process.env.HOME = savedHome;
    process.env.PATH = savedPath;
  });

  it('registers its own bin script, not the shim first on PATH', () => {
    const shims = join(home, 'pnpm-global');
    mkdirSync(shims);
    writeFileSync(join(shims, 'byoky-bridge'), '#!/bin/sh\nexec node "$(dirname "$0")/elsewhere.js" "$@"\n');
    chmodSync(join(shims, 'byoky-bridge'), 0o755);
    process.env.PATH = `${shims}:${savedPath}`;
    const chrome = getManifestLocations(home, platform()).find((l) => l.browser === 'Chrome')!;
    mkdirSync(chrome.profileDirs[0], { recursive: true });

    expect(registerHost().browsers).toEqual(['Chrome']);
    const wrapper = JSON.parse(readFileSync(chrome.path, 'utf8')).path;
    expect(wrapperTarget(readFileSync(wrapper, 'utf8'))?.host).toBe(BRIDGE_BIN);
    expect(getRegistrationStatusAt(home, platform())).toEqual({ registered: ['Chrome'], missing: [], broken: [] });
  });
});

describe.skipIf(platform() === 'win32')('ensureRegistered', () => {
  beforeEach(() => { vi.stubEnv('HOME', home); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('says what to do when there is no browser to register with', () => {
    expect(() => ensureRegistered()).toThrow('Start your browser once, then try again.');
    expect(existsSync(join(home, 'Library'))).toBe(false);
  });

  it('registers once, and leaves a working registration alone', () => {
    const chrome = location(platform(), 'Chrome').path;
    mkdirSync(dirname(dirname(chrome)), { recursive: true });
    expect(ensureRegistered()).toEqual(['Chrome']);
    const written = readFileSync(chrome, 'utf8');
    expect(ensureRegistered()).toEqual([]);
    expect(readFileSync(chrome, 'utf8')).toBe(written);
    // The unpacked build's id is only allowed when asked for.
    expect(ensureRegistered({ dev: true })).toEqual(['Chrome']);
    expect(JSON.parse(readFileSync(chrome, 'utf8')).allowed_origins.length).toBeGreaterThan(JSON.parse(written).allowed_origins.length);
  });
});

describe('on Windows', () => {
  const CHROME = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.byoky.bridge';
  const EDGE = 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.byoky.bridge';
  const manifest = () => resolve(home, '.byoky-bridge/hosts/chrome/com.byoky.bridge.json');
  const wrapper = () => resolve(home, '.byoky-bridge/hosts/chrome/byoky-bridge-host.bat');

  function fakeRegistry() {
    const keys = new Map<string, string>();
    return { keys, set: (k: string, v: string) => { keys.set(k, v); }, has: (k: string) => keys.has(k), remove: (k: string) => { keys.delete(k); } };
  }
  const has = (...dirs: string[]) => { for (const d of dirs) mkdirSync(join(home, 'AppData', d), { recursive: true }); };

  it('registers the installed browsers, each by its key, and removes them again', () => {
    has('Local/Microsoft/Edge/User Data', 'Local/BraveSoftware/Brave-Browser/User Data', 'Roaming/Mozilla/Firefox');
    const registry = fakeRegistry();
    expect(registerHostAt(home, 'win32', BRIDGE_BIN, {}, registry)).toEqual({ browsers: ['Brave', 'Edge', 'Firefox'] });
    expect(registry.keys.get(EDGE)).toBe(manifest());
    // Brave documents no key of its own.
    expect(registry.keys.get(CHROME)).toBe(manifest());
    expect(registry.keys.size).toBe(4);
    expect(JSON.parse(readFileSync(manifest(), 'utf8'))).toMatchObject({ path: wrapper(), allowed_origins: [`chrome-extension://${PUBLISHED_EXTENSION_ID}/`] });
    expect(getRegistrationStatusAt(home, 'win32', registry)).toEqual({ registered: ['Brave', 'Edge', 'Firefox'], missing: [], broken: [] });

    expect(unregisterHostAt(home, 'win32', registry)).toEqual(['Brave', 'Edge', 'Firefox']);
    expect(registry.keys.size).toBe(0);
    expect(existsSync(manifest()) || existsSync(wrapper())).toBe(false);
    expect(getRegistrationStatusAt(home, 'win32', registry).missing).toEqual(['Brave', 'Edge', 'Firefox']);
  });

  it('starts node by its full path, in UTF-8, with percent signs as they are', () => {
    has('Local/Google/Chrome/User Data');
    registerHostAt(home, 'win32', '/users/Jürgen 100%/byoky-bridge.js', {}, fakeRegistry());
    const lines = readFileSync(wrapper(), 'utf8').split('\r\n');
    expect(lines).toEqual(['@echo off', 'chcp 65001 >nul <nul', `"${process.execPath}" "/users/Jürgen 100%%/byoky-bridge.js" host %*`, '']);
    expect(wrapperTarget(lines.join('\r\n'))).toEqual({ node: process.execPath, host: '/users/Jürgen 100%/byoky-bridge.js' });
  });

  it('knows a browser that isn\'t registered from one whose host is gone', () => {
    has('Local/Google/Chrome/User Data', 'Local/Microsoft/Edge/User Data');
    const registry = fakeRegistry();
    registerHostAt(home, 'win32', join(home, 'gone.js'), {}, registry);
    registry.remove(EDGE);
    expect(getRegistrationStatusAt(home, 'win32', registry)).toEqual({ registered: [], missing: ['Edge'], broken: ['Chrome'] });
  });
});
