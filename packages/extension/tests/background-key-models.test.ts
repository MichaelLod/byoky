import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, requestLog, startBackground, walletStorage, type CredentialSpec, type Harness } from './helpers/background-harness';

// openspec model-catalog: "The group editor offers the key's own models".

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const KEYS: CredentialSpec[] = [
  { id: 'o1', providerId: 'openai', key: 'sk-first' },
  { id: 'o2', providerId: 'openai', key: 'sk-second' },
  { id: 'c1', providerId: 'anthropic', key: 'sk-ant-1' },
  { id: 'l1', providerId: 'lm_studio', key: '', baseUrl: 'http://localhost:1300/v1' },
  { id: 'z1', providerId: 'azure_openai', key: 'az', baseUrl: 'https://res.openai.azure.com' },
];
const LIST = { data: [{ id: 'gpt-9-nova' }, { id: 'gpt-5.5' }, { id: 'text-embedding-3-small' }] };

async function unlocked(): Promise<Harness> {
  const h = await startBackground({ local: await walletStorage(KEYS) });
  await h.unlock();
  h.fetch.mockImplementation(async () => jsonResponse(LIST));
  return h;
}
const ask = (h: Harness, providerId: string, credentialId?: string) => h.internal('listKeyModels', { providerId, credentialId });

describe('background: listKeyModels', () => {
  it('asks the provider with the key, and returns its chat models', async () => {
    const h = await unlocked();
    expect(await ask(h, 'openai')).toEqual({ models: [{ id: 'gpt-5.5', displayName: 'gpt-5.5' }, { id: 'gpt-9-nova', displayName: 'gpt-9-nova' }] });
    const [url, init] = h.fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/models');
    expect(init).toMatchObject({ redirect: 'error', headers: { authorization: 'Bearer sk-first' } });
    // The wallet's own request: not in the log, and not a use of the key,
    // which automatic routing sorts by.
    expect(requestLog(h)).toEqual([]);
    expect(JSON.stringify(h.local.data)).not.toContain('lastUsedAt');
  });

  it('uses the pinned key, and asks each key once in ten minutes', async () => {
    const h = await unlocked();
    const now = vi.spyOn(Date, 'now');
    const start = Date.now();
    await ask(h, 'openai', 'o2');
    expect(h.fetch.mock.calls[0][1].headers.authorization).toBe('Bearer sk-second');
    await ask(h, 'openai', 'o2');
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await ask(h, 'openai', 'o1');
    expect(h.fetch).toHaveBeenCalledTimes(2);
    now.mockReturnValue(start + 11 * 60_000);
    await ask(h, 'openai', 'o2');
    expect(h.fetch).toHaveBeenCalledTimes(3);
    now.mockRestore();
  });

  it('asks for all of Anthropic\'s models at once', async () => {
    const h = await unlocked();
    h.fetch.mockImplementation(async () => jsonResponse({ data: [{ type: 'model', id: 'claude-nova-9', display_name: 'Claude Nova 9' }] }));
    expect(await ask(h, 'anthropic')).toEqual({ models: [{ id: 'claude-nova-9', displayName: 'Claude Nova 9' }] });
    expect(h.fetch.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/models?limit=1000');
  });

  it('asks a local server at its own address', async () => {
    const h = await unlocked();
    await ask(h, 'lm_studio');
    expect(h.fetch.mock.calls[0][0]).toBe('http://localhost:1300/v1/models');
  });

  it('has no list when the provider refuses, fails, or sends none, and tries again next time', async () => {
    const h = await unlocked();
    h.fetch.mockImplementationOnce(async () => jsonResponse({ error: { message: 'no' } }, 401));
    expect(await ask(h, 'openai')).toEqual({ models: null });
    h.fetch.mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
    expect(await ask(h, 'openai')).toEqual({ models: null });
    h.fetch.mockImplementationOnce(async () => jsonResponse({ data: [] }));
    expect(await ask(h, 'openai')).toEqual({ models: null });
    expect((await ask(h, 'openai')).models).toHaveLength(2);
  });

  it('gives up after five seconds', async () => {
    const h = await unlocked();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('late', 'TimeoutError')));
    h.fetch.mockImplementation(async (_url: string, init: RequestInit) => { init.signal!.throwIfAborted(); return jsonResponse(LIST); });
    expect(await ask(h, 'openai')).toEqual({ models: null });
    expect(timeout).toHaveBeenCalledWith(5_000);
    timeout.mockRestore();
  });

  it('asks nobody without a key, for a key of another provider, for Azure, or while locked', async () => {
    const h = await unlocked();
    expect(await ask(h, 'gemini')).toEqual({ models: null });
    expect(await ask(h, 'openai', 'c1')).toEqual({ models: null });
    expect(await ask(h, 'azure_openai')).toEqual({ models: null });
    expect(await ask(h, 'nope')).toEqual({ models: null });
    expect(h.fetch).not.toHaveBeenCalled();
    await ask(h, 'openai');
    await h.internal('lock');
    expect(await ask(h, 'openai')).toEqual({ models: null });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
});
