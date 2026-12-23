import { describe, it, expect, afterEach, vi } from 'vitest';
import { credentialAad, encrypt, type Credential } from '@byoky/core';
import { FakeStorageArea, connectApproved, jsonResponse, requestLog, senderFor, startBackground, walletStorage, type CredentialSpec, type FakeNativeConnection, type Harness } from './helpers/background-harness';
import { SETUP_TOKEN_REFUSED } from '../lib/setup-tokens';
import { exportVaultFile } from '../lib/vault-file';
import oldWallet from './fixtures/wallet-1.1.1.json';

// openspec credential-management: Claude setup tokens that an earlier version
// stored are deleted, and their apps wait for the user instead of running up
// a bill on another key.

const APP = 'https://app.example';
const TOOL = 'http://localhost:3000';
const ANTHROPIC = { providerId: 'anthropic', url: 'https://api.anthropic.com/v1/messages', body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }) };
const TOKEN: CredentialSpec = { id: 'tok', providerId: 'anthropic', key: 'sk-ant-oat01-SECRET', authMethod: 'oauth', label: 'Claude Max' };
const OLDER_KEY: CredentialSpec = { id: 'a1', providerId: 'anthropic', key: 'sk-ant-OLDER' };
const OPENAI: CredentialSpec = { id: 'o1', providerId: 'openai', key: 'sk-OPENAI' };

afterEach(() => { vi.unstubAllGlobals(); });

type Stored = { id: string; authMethod: string; label: string };
const stored = (h: Harness) => h.local.data.credentials as Stored[];
const entry = (h: Harness) => stored(h).find((c) => c.authMethod === 'oauth');
const deleted = (h: Harness) => h.until(() => !JSON.stringify(stored(h)).includes('encryptedAccessToken'), 5_000, 'the token deleted');
const groupsOn = (group: Record<string, unknown>, app = APP) => ({
  groups: [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g', name: 'g', providerId: 'anthropic', createdAt: 1, ...group }],
  appGroups: { [app]: 'g' },
});

async function app(creds: CredentialSpec[], extra: Record<string, unknown> = {}) {
  const h = await startBackground({ local: await walletStorage(creds, extra) });
  await h.unlock();
  h.fetch.mockImplementation(async () => jsonResponse({ type: 'message', content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
  const { payload } = await connectApproved(h, APP, { providers: [{ id: 'anthropic' }] });
  const ask = () => h.proxy(APP, { sessionKey: payload.sessionKey, ...ANTHROPIC }).result;
  /** The keys the providers were called with. */
  const keysUsed = () => h.fetch.mock.calls.map(([, init]) => ((init as RequestInit).headers as Record<string, string>)['x-api-key']);
  return { h, ask, keysUsed, payload };
}

describe('a stored Claude setup token', () => {
  it('is deleted when the extension starts, without the password; its entry stays', async () => {
    const local = await walletStorage([TOKEN, OPENAI]);
    expect(JSON.stringify(local)).toContain('encryptedAccessToken');
    const h = await startBackground({ local });
    await deleted(h);
    expect(entry(h)).toEqual({ id: 'tok', providerId: 'anthropic', label: 'Claude Max', authMethod: 'oauth', createdAt: 1_760_000_000_000 });
    expect(stored(h)[1]).toHaveProperty('encryptedKey');
  });

  it('goes from a wallet of 1.1.1 too, whose keys still work after its upgrade', async () => {
    const h = await startBackground({ local: oldWallet.storage });
    await deleted(h);
    expect(JSON.stringify(h.local.data)).not.toMatch(/encryptedRefreshToken|expiresAt/);
    await h.unlock(oldWallet.PASSWORD);
    await h.until(() => stored(h).every((c) => c.authMethod === 'oauth' || (c as unknown as { encryptedKey: string }).encryptedKey.startsWith('v2:')), 20_000, 'the upgrade');
    expect(stored(h).map((c) => c.authMethod)).toEqual(['api_key', 'oauth', 'api_key', 'api_key']);
  }, 60_000);

  it('is deleted once: another start writes nothing', async () => {
    const first = await startBackground({ local: await walletStorage([TOKEN]) });
    await deleted(first);
    const h = await startBackground({ local: first.local.data });
    const set = vi.spyOn(h.local, 'set');
    await h.settle(20);
    expect(set.mock.calls.filter(([items]) => 'credentials' in items)).toEqual([]);
  });

  it('is deleted at the unlock when the write failed at the start', async () => {
    const full = vi.spyOn(FakeStorageArea.prototype, 'set').mockRejectedValue(new Error('disk full'));
    const h = await startBackground({ local: await walletStorage([TOKEN]) });
    await h.settle(20);
    expect(entry(h)).toHaveProperty('encryptedAccessToken');
    full.mockRestore();
    expect((await h.unlock()).success).toBe(true);
    await deleted(h);
  });
});

describe('a Claude setup token saved as an API key', () => {
  const SAVED: CredentialSpec = { id: 's1', providerId: 'anthropic', key: ' sk-ant-oat01-SECRET', label: 'Typed in' };

  it('is deleted at the unlock, and its app hears why', async () => {
    const { h, ask, payload } = await app([OLDER_KEY, SAVED], groupsOn({ credentialId: 's1' }));
    await h.until(() => entry(h) !== undefined, 5_000, 'the token deleted');
    expect(stored(h).map((c) => [c.id, c.authMethod, 'encryptedKey' in c])).toEqual([['a1', 'api_key', true], ['s1', 'oauth', false]]);
    expect(payload.sessionKey).toBeDefined();
    expect((await ask()).error).toMatchObject({ status: 403, error: { message: expect.stringContaining('Claude subscriptions') } });
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('is looked for once', async () => {
    const first = await app([OLDER_KEY]);
    await first.h.until(() => first.h.local.data.setupTokensChecked === true, 5_000, 'the check');
    const h = await startBackground({ local: first.h.local.data });
    const set = vi.spyOn(h.local, 'set');
    await h.unlock();
    await h.settle(50);
    expect(set.mock.calls.filter(([items]) => 'credentials' in items || 'setupTokensChecked' in items)).toEqual([]);
  });

  it('is never sent, whatever provider it was saved for', async () => {
    const h = await startBackground({ local: await walletStorage([{ ...SAVED, providerId: 'openai' }]) });
    await h.unlock();
    const { payload } = await connectApproved(h, APP, { providers: [{ id: 'openai' }] });
    const r = await h.proxy(APP, { sessionKey: payload.sessionKey, providerId: 'openai', url: 'https://api.openai.com/v1/chat/completions', body: '{"model":"gpt-5.5","messages":[]}' }).result;
    expect(r.error).toBeDefined();
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe('an app that used a Claude setup token', () => {
  it.each([
    ['without a group', {}],
    ['in a group for the provider', groupsOn({})],
    ['in a group on the token', groupsOn({ credentialId: 'tok' })],
    ['in a group on the token that has a backup', groupsOn({ credentialId: 'tok', backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' } })],
  ])('is refused with the reason, and no other key is used (%s)', async (_name, extra) => {
    const { h, ask, payload } = await app([TOKEN, OLDER_KEY, OPENAI], extra);
    expect(payload.providers.anthropic.available).toBe(false);
    const r = await ask();
    expect(r.error).toMatchObject({ status: 403, error: { code: 'PROVIDER_UNAVAILABLE', message: expect.stringMatching(/no longer supports Claude subscriptions.*Add an Anthropic API key/) } });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.nativeConnections).toEqual([]);
    expect(requestLog(h)).toEqual([expect.objectContaining({ status: 403, error: expect.stringContaining('Claude subscriptions') })]);
  });

  it('is served by the new API key, not by an older one', async () => {
    const { h, ask, keysUsed } = await app([TOKEN, OLDER_KEY]);
    expect(await h.internal('addCredential', { providerId: 'anthropic', label: 'New', value: 'sk-ant-NEW' })).toEqual({ success: true });
    expect(stored(h).map((c) => c.label)).toEqual(['New', 'a1']);
    await h.settle(20);
    expect((await ask()).done).toBe(true);
    expect(keysUsed()).toEqual(['sk-ant-NEW']);
  });

  it('is served by it in its group too, which keeps its other settings', async () => {
    const { h, ask, keysUsed } = await app([OLDER_KEY, OPENAI, TOKEN], groupsOn({ credentialId: 'tok', model: 'claude-haiku-4-5', backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' } }));
    await h.internal('addCredential', { providerId: 'anthropic', label: 'New', value: 'sk-ant-NEW' });
    const added = stored(h).find((c) => c.label === 'New')!;
    expect(stored(h).map((c) => c.label)).toEqual(['a1', 'o1', 'New']);
    const { groups } = await h.internal('getGroups') as { groups: Array<Record<string, unknown>> };
    expect(groups.find((g) => g.id === 'g')).toMatchObject({ credentialId: added.id, model: 'claude-haiku-4-5', backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' } });
    await h.settle(20);
    expect((await ask()).done).toBe(true);
    expect(keysUsed()).toEqual(['sk-ant-NEW']);
  });

  it('keeps waiting when a key of another provider is added, or a backup file imported', async () => {
    const { h, ask } = await app([TOKEN]);
    await h.internal('addCredential', { providerId: 'openai', label: 'GPT', value: 'sk-NEW' });
    expect(entry(h)).toBeDefined();
    expect((await ask()).error.status).toBe(403);
    expect(await h.internal('importVault', { encryptedVault: oldWallet.vaultFile, importPassword: oldWallet.EXPORT_PASSWORD }))
      .toMatchObject({ success: true, count: 3, skipped: 1, rejected: 0, setupTokens: 1 });
    expect(stored(h).filter((c) => c.authMethod === 'oauth')).toHaveLength(1);
    expect((await ask()).error.status).toBe(403);
    expect(h.fetch).not.toHaveBeenCalled();
  }, 60_000);

  it('is not moved to a newer key from a backup file, when it asks for another provider', async () => {
    const h = await startBackground({ local: await walletStorage([TOKEN]) });
    await h.unlock();
    const { payload } = await connectApproved(h, APP, { providers: [{ id: 'openai' }] });
    const ask = () => h.proxy(APP, { sessionKey: payload.sessionKey, providerId: 'openai', url: 'https://api.openai.com/v1/chat/completions', body: JSON.stringify({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] }) }).result;
    expect((await ask()).error.status).toBe(403);
    const newer = { id: 'k', providerId: 'anthropic', label: 'Work', createdAt: 1_790_000_000_000 };
    const file = await exportVaultFile([{ ...newer, authMethod: 'api_key', encryptedKey: await encrypt('sk-ant-NEWER', 'pw', credentialAad(newer, 'encryptedKey')) } as Credential], 'pw', 'file-password');
    expect(await h.internal('importVault', { encryptedVault: file, importPassword: 'file-password' })).toMatchObject({ count: 1 });
    await h.settle(20);
    expect((await ask()).error).toMatchObject({ status: 403, error: { message: expect.stringContaining('Claude subscriptions') } });
    expect(h.fetch).not.toHaveBeenCalled();
  }, 60_000);

  it('uses the other keys once the user removes the entry', async () => {
    const { h, ask, keysUsed } = await app([TOKEN, OLDER_KEY], groupsOn({ credentialId: 'tok' }));
    await h.internal('removeCredential', { id: 'tok' });
    await h.settle(20);
    expect((await ask()).done).toBe(true);
    expect(keysUsed()).toEqual(['sk-ant-OLDER']);
  });
});

describe('a tool on the computer that used a Claude setup token', () => {
  const host = (msg: any, conn: FakeNativeConnection) => {
    if (msg.type === 'ping') conn.reply({ type: 'pong' });
    if (msg.type === 'start-proxy') conn.reply({ type: 'proxy-started' });
  };

  it('hears the reason when it starts, if there is nothing else for it', async () => {
    const h = await startBackground({ local: await walletStorage([TOKEN]) });
    await h.unlock();
    h.nativeHost = host;
    const { payload } = await connectApproved(h, TOOL, { providers: [{ id: 'anthropic' }] });
    expect(await h.internal('startBridgeProxy', { sessionKey: payload.sessionKey, port: 19280 }, senderFor(TOOL)))
      .toEqual({ success: false, error: expect.stringContaining('no longer supports Claude subscriptions') });
  });

  it('is refused with the reason, and the bridge is sent no key', async () => {
    const h = await startBackground({ local: await walletStorage([TOKEN, OPENAI]) });
    await h.unlock();
    h.nativeHost = host;
    const { payload } = await connectApproved(h, TOOL, { providers: [{ id: 'anthropic' }, { id: 'openai' }] });
    expect((await h.internal('startBridgeProxy', { sessionKey: payload.sessionKey, port: 19280 }, senderFor(TOOL))).success).toBe(true);
    const bridge = h.nativeConnections.find((c) => c.fromExtension.some((m) => m.type === 'start-proxy'))!;
    // The bridge passes on requests for a provider without a key only if told it was asked for.
    expect(bridge.fromExtension.find((m) => m.type === 'start-proxy')).toMatchObject({ providers: ['openai'], requested: ['anthropic', 'openai'] });
    bridge.reply({ type: 'proxy_http', requestId: 'r1', sessionKey: payload.sessionKey, method: 'POST', headers: {}, ...ANTHROPIC });
    await h.until(() => bridge.fromExtension.some((m) => m.requestId === 'r1'), 5_000, 'the answer');
    expect(bridge.fromExtension.filter((m) => m.requestId === 'r1')).toEqual([
      expect.objectContaining({ type: 'proxy_http_error', status: 403, code: 'PROVIDER_UNAVAILABLE', error: expect.stringContaining('Claude subscriptions') }),
    ]);
    expect(JSON.stringify(bridge.fromExtension)).not.toContain('sk-');
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe('a new Claude setup token', () => {
  it.each(['anthropic', 'openai'])('is refused as a key for %s', async (providerId) => {
    const h = await startBackground({ local: await walletStorage([]) });
    await h.unlock();
    for (const payload of [{ value: 'sk-ant-oat01-x' }, { value: ' \nsk-ant-oat01-x', authMethod: 'oauth' }]) {
      expect(await h.internal('addCredential', { providerId, label: 'x', ...payload })).toEqual({ error: SETUP_TOKEN_REFUSED });
    }
    expect(stored(h)).toEqual([]);
  });

  it('is not picked for a group, though a group can stay on what is left of one', async () => {
    const h = await startBackground({ local: await walletStorage([TOKEN, OLDER_KEY], groupsOn({ credentialId: 'tok' })) });
    await h.unlock();
    expect(await h.internal('createGroup', { name: 'n', providerId: 'anthropic', credentialId: 'tok' })).toEqual({ error: 'Credential not found' });
    expect((await h.internal('updateGroup', { id: 'g', patch: { name: 'Renamed', credentialId: 'tok' } })).group).toMatchObject({ name: 'Renamed', credentialId: 'tok' });
    expect((await h.internal('updateGroup', { id: 'g', patch: { credentialId: 'a1' } })).group).toMatchObject({ credentialId: 'a1' });
    expect(await h.internal('updateGroup', { id: 'g', patch: { credentialId: 'tok' } })).toEqual({ error: 'Credential not found' });
  });
});
