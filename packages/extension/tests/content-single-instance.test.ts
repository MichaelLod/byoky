// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Safari on the Mac ran the content script twice in one frame. Each copy
// relayed every page message to the background: the wallet sent and counted
// every request twice, and the app got the two answers interleaved. Seen in
// the background page's console: two byoky-notify ports per page load, and
// two byoky-proxy ports carrying one request id.

class FakeEvent {
  listeners: Array<(...args: unknown[]) => void> = [];
  addListener(fn: (...args: unknown[]) => void) { this.listeners.push(fn); }
  removeListener(fn: (...args: unknown[]) => void) { this.listeners = this.listeners.filter((l) => l !== fn); }
}

class FakePort {
  onMessage = new FakeEvent();
  onDisconnect = new FakeEvent();
  posted: any[] = [];
  constructor(readonly name: string) {}
  postMessage(msg: unknown) { this.posted.push(msg); }
  disconnect() {}
}

let ports: FakePort[];
let runtime: { id?: string; connect: (o: { name: string }) => FakePort; sendMessage: () => Promise<undefined> };
let added: Array<[string, EventListenerOrEventListenerObject]>;

async function loadContentScript(): Promise<{ main: () => void }> {
  vi.resetModules();
  const mod = (await import('../entrypoints/content')) as unknown as { default: { main: () => void } };
  return mod.default;
}

function proxyRequest(requestId: string) {
  window.dispatchEvent(new MessageEvent('message', {
    source: window,
    data: {
      type: 'BYOKY_PROXY_REQUEST', requestId, sessionKey: 'byk_test', providerId: 'anthropic',
      url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: {}, body: '{}',
    },
  }));
}

const named = (name: string) => ports.filter((p) => p.name === name);

beforeEach(() => {
  ports = [];
  added = [];
  runtime = {
    id: 'byoky-test-extension',
    connect: ({ name }) => {
      const p = new FakePort(name);
      ports.push(p);
      return p;
    },
    sendMessage: async () => undefined,
  };
  vi.stubGlobal('browser', { runtime });
  vi.stubGlobal('defineContentScript', (def: unknown) => def);
  delete (globalThis as Record<string, unknown>).__byokyContentScript;
  // Each copy adds window listeners; take them off again after the test.
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
    added.push([type, fn]);
    add(type, fn, opts as AddEventListenerOptions);
  });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const [type, fn] of added) window.removeEventListener(type, fn);
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>).__byokyContentScript;
});

describe('content script: one copy per frame', () => {
  it('sends a page request to the background once when the script is run twice', async () => {
    (await loadContentScript()).main();
    (await loadContentScript()).main();

    expect(named('byoky-notify')).toHaveLength(1);
    proxyRequest('req-1');
    expect(named('byoky-proxy')).toHaveLength(1);
    expect(named('byoky-proxy')[0].posted.filter((m) => m.type === 'BYOKY_PROXY_REQUEST')).toHaveLength(1);
  });

  it('runs twice without the guard: the failure it is there for', async () => {
    (await loadContentScript()).main();
    delete (globalThis as Record<string, unknown>).__byokyContentScript;
    (await loadContentScript()).main();

    proxyRequest('req-2');
    expect(named('byoky-proxy')).toHaveLength(2);
  });

  it('lets a new copy take over from one the extension has cut off', async () => {
    (await loadContentScript()).main();
    expect(named('byoky-notify')).toHaveLength(1);

    // The extension was updated: the old copy's runtime is gone.
    const old = runtime;
    delete old.id;
    old.connect = () => { throw new Error('Extension context invalidated.'); };
    runtime = { id: 'byoky-test-extension', connect: ({ name }) => { const p = new FakePort(name); ports.push(p); return p; }, sendMessage: async () => undefined };
    // The mark the old copy left still reads the old runtime; the new copy has its own.
    const mark = (globalThis as unknown as Record<string, () => boolean>).__byokyContentScript;
    expect(mark()).toBe(false);
    vi.stubGlobal('browser', { runtime });
    (await loadContentScript()).main();

    expect(named('byoky-notify')).toHaveLength(2);
    expect((globalThis as unknown as Record<string, () => boolean>).__byokyContentScript()).toBe(true);
  });

  it('is not stopped by a mark that is not a function or that throws', async () => {
    (globalThis as Record<string, unknown>).__byokyContentScript = true;
    (await loadContentScript()).main();
    expect(named('byoky-notify')).toHaveLength(1);

    ports = [];
    (globalThis as Record<string, unknown>).__byokyContentScript = () => { throw new Error('dead object'); };
    (await loadContentScript()).main();
    expect(named('byoky-notify')).toHaveLength(1);
  });
});

describe('page script: one copy per frame', () => {
  it('defines window.__byoky__ once and does not throw when run again', async () => {
    delete (window as unknown as Record<string, unknown>).__byoky__;
    const load = async () => {
      vi.resetModules();
      return ((await import('../entrypoints/provider.content')) as unknown as { default: { main: () => void } }).default;
    };
    (await load()).main();
    const first = (window as unknown as Record<string, unknown>).__byoky__;
    expect(first).toMatchObject({ isByoky: true });
    expect(() => load().then((d) => d.main())).not.toThrow();
    await (await load()).main();
    expect((window as unknown as Record<string, unknown>).__byoky__).toBe(first);
  });
});
