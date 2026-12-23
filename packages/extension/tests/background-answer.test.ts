import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Group } from '@byoky/core';
import { connectApproved, jsonResponse, startBackground, walletStorage, type Harness } from './helpers/background-harness';

// openspec request-routing: what answers an app is chosen where it is
// approved, and a model the app proposes is only ever a proposal.

const APP = 'https://app.example';
const CLAUDE_CODE = 'http://127.0.0.1:19281';
const KEYS = [
  { id: 'a1', providerId: 'anthropic', key: 'sk-ant-A' },
  { id: 'o1', providerId: 'openai', key: 'sk-O' },
];
const GPT = 'gpt-6-luna';
const ASK = { providerId: 'anthropic', url: 'https://api.anthropic.com/v1/messages', body: JSON.stringify({ model: 'claude-haiku-4-5', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }) };

afterEach(() => { vi.unstubAllGlobals(); });

async function wallet(extra: Record<string, unknown> = {}, keys = KEYS) {
  const h = await startBackground({ local: await walletStorage(keys, extra) });
  await h.unlock();
  h.fetch.mockImplementation(async () => jsonResponse({}));
  return h;
}

/** Waits for the request in the wallet and approves it, with a choice or without. */
async function approve(h: Harness, answer?: object, trust = false) {
  await h.until(async () => (await h.internal('getPendingApprovals')).approvals.length > 0, 10_000, 'a request');
  const [approval] = (await h.internal('getPendingApprovals')).approvals;
  return { approval, result: await h.internal('approveConnect', { approvalId: approval.id, trust, ...(answer ? { answer } : {}) }) };
}
const connect = (h: Harness, origin = APP, suggestedModel?: string) =>
  h.connect(origin, { providers: [{ id: 'anthropic' }], ...(suggestedModel ? { suggestedModel } : {}) });
const waiting = async (h: Harness) => {
  await h.settle(30);
  return (await h.internal('getPendingApprovals')).approvals.length as number;
};
/** Waits until the wallet has asked the user `times` times: a request is in the queue before it knows whether to. */
const asked = (h: Harness, times: number) =>
  h.until(() => h.broadcasts.filter((b) => b.action === 'newPendingApproval').length === times, 10_000, 'the wallet asking the user');
const groups = async (h: Harness) => ((await h.internal('getGroups')).groups as Group[]).filter((g) => g.id !== 'default');
/** Where a request of the app goes: the host and the model it names. */
async function goesTo(h: Harness, sessionKey: string, origin = APP) {
  h.fetch.mockClear();
  await h.proxy(origin, { sessionKey, ...ASK }).result;
  const [url, init] = h.fetch.mock.calls[0] as [string, RequestInit];
  return [new URL(url).host, (JSON.parse(init.body as string) as { model: string }).model];
}

describe('choosing what answers an app while approving it', () => {
  it('leaves everything as it was without a choice', async () => {
    const h = await wallet();
    const { payload } = await connectApproved(h, APP, { providers: [{ id: 'anthropic' }] });
    expect(payload).not.toHaveProperty('usesSuggestedModel');
    expect(await groups(h)).toEqual([]);
    expect(await goesTo(h, payload.sessionKey)).toEqual(['api.anthropic.com', 'claude-haiku-4-5']);
  });

  it('takes a key and a model, from the first request on, and keeps them in a group with the app\'s name', async () => {
    const h = await wallet();
    const { response } = connect(h, CLAUDE_CODE);
    expect((await approve(h, { credentialId: 'o1', model: ` ${GPT} ` })).result).toEqual({ success: true });
    const { payload } = await response;
    expect(payload.providers.anthropic.available).toBe(true);
    expect(await goesTo(h, payload.sessionKey, CLAUDE_CODE)).toEqual(['api.openai.com', GPT]);
    expect(await groups(h)).toEqual([expect.objectContaining({ name: 'Claude Code', providerId: 'openai', credentialId: 'o1', model: GPT })]);
  });

  it('takes one of the user\'s groups', async () => {
    const h = await wallet({ groups: [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g', name: 'Cheap', providerId: 'openai', model: GPT, createdAt: 1 }], appGroups: {} });
    const { response } = connect(h);
    await approve(h, { groupId: 'g' });
    expect(await goesTo(h, (await response).payload.sessionKey)).toEqual(['api.openai.com', GPT]);
    expect(await groups(h)).toHaveLength(1);
  });

  it.each([
    [{ groupId: 'gone' }, 'Group not found'],
    [{ credentialId: 'gone', model: GPT }, 'Credential not found'],
  ])('says why it can\'t, and leaves the request waiting (%o)', async (answer, error) => {
    const h = await wallet();
    const { response } = connect(h);
    expect((await approve(h, answer)).result).toEqual({ success: false, error });
    expect(await waiting(h)).toBe(1);
    expect((await approve(h)).result).toEqual({ success: true });
    expect((await response).type).toBe('BYOKY_CONNECT_RESPONSE');
  });

  it('is used by an app that already has a session and asks for more', async () => {
    const h = await wallet();
    const { payload } = await connectApproved(h, APP, { providers: [{ id: 'anthropic' }] });
    const { response } = h.connect(APP, { providers: [{ id: 'anthropic' }, { id: 'openai' }] });
    await approve(h, { credentialId: 'o1', model: GPT });
    expect((await response).payload.sessionKey).toBe(payload.sessionKey);
    expect(await goesTo(h, payload.sessionKey)).toEqual(['api.openai.com', GPT]);
  });
});

describe('choosing again', () => {
  const own = (extra: Record<string, unknown> = {}, apps: Record<string, string> = { [APP]: 'g' }) => ({
    groups: [
      { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
      { id: 'g', name: 'app.example', providerId: 'openai', credentialId: 'o1', model: GPT, createdAt: 1, ...extra },
    ],
    appGroups: apps,
  });

  it('changes the app\'s own group, and keeps its backup', async () => {
    const h = await wallet(own({ backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' } }));
    expect(await h.internal('answerWith', { origin: APP, answer: { credentialId: 'a1', model: 'claude-opus-5-5' } })).toEqual({ success: true });
    expect(await groups(h)).toEqual([{ id: 'g', name: 'app.example', providerId: 'anthropic', credentialId: 'a1', model: 'claude-opus-5-5', backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' }, createdAt: 1 }]);
  });

  it('gives a backup the model it went by, when that was the group\'s', async () => {
    const h = await wallet(own({ backup: { providerId: 'openai', credentialId: 'o2' } }), [...KEYS, { id: 'o2', providerId: 'openai', key: 'sk-O2' }]);
    // Another model of the same provider: the backup goes along.
    await h.internal('answerWith', { origin: APP, answer: { credentialId: 'o1', model: 'gpt-5.5' } });
    expect((await groups(h))[0].backup).toEqual({ providerId: 'openai', credentialId: 'o2' });
    await h.internal('answerWith', { origin: APP, answer: { credentialId: 'a1' } });
    expect((await groups(h))[0].backup).toEqual({ providerId: 'openai', credentialId: 'o2', model: 'gpt-5.5' });
  });

  it('drops a backup that is now the first key, and a model that isn\'t named', async () => {
    const h = await wallet(own({ backup: { providerId: 'anthropic', credentialId: 'a1' } }));
    await h.internal('answerWith', { origin: APP, answer: { credentialId: 'a1' } });
    expect(await groups(h)).toEqual([{ id: 'g', name: 'app.example', providerId: 'anthropic', credentialId: 'a1', createdAt: 1 }]);
  });

  it.each([
    ['a group it shares', own({}, { [APP]: 'g', 'https://other.example': 'g' })],
    ['a group of another name', own({ name: 'Work' })],
    ['a group it isn\'t in', own({}, {})],
  ])('leaves %s alone and makes one of its own', async (_name, state) => {
    const h = await wallet(state);
    await h.internal('answerWith', { origin: APP, answer: { credentialId: 'a1' } });
    const [first, second] = await groups(h);
    expect(first).toMatchObject({ id: 'g', providerId: 'openai', model: GPT });
    expect(second).toMatchObject({ name: first.name === 'app.example' ? 'app.example 2' : 'app.example', providerId: 'anthropic' });
    // And that one is its own from now on.
    await h.internal('answerWith', { origin: APP, answer: { credentialId: 'o1', model: GPT } });
    expect(await groups(h)).toEqual([first, expect.objectContaining({ id: second.id, name: second.name, providerId: 'openai', model: GPT })]);
  });

  // The group editor asks before a local group gets such a backup.
  describe('for a model on the user\'s computer', () => {
    const LOCAL = [
      { id: 'l1', providerId: 'ollama', key: '', baseUrl: 'http://localhost:11434' },
      { id: 'l2', providerId: 'lm_studio', key: '', baseUrl: 'http://localhost:1234' },
    ];
    const backup = { providerId: 'anthropic', credentialId: 'a1', model: 'claude-opus-5-5' };

    it('removes a backup elsewhere, so no prompt leaves it', async () => {
      const h = await wallet(own({ backup }), [...KEYS, ...LOCAL]);
      const { response } = connect(h, APP, 'ollama/qwen3:8b');
      await approve(h, { credentialId: 'l1', model: 'qwen3:8b' });
      expect(await groups(h)).toEqual([{ id: 'g', name: 'app.example', providerId: 'ollama', credentialId: 'l1', model: 'qwen3:8b', createdAt: 1 }]);
      h.fetch.mockClear();
      h.fetch.mockRejectedValue(new TypeError('connection refused'));
      const r = await h.proxy(APP, { sessionKey: (await response).payload.sessionKey, ...ASK }).result;
      expect(r.error).toBeDefined();
      expect(h.fetch.mock.calls.map(([url]) => new URL(url as string).host)).toEqual(['localhost:11434']);
    });

    it.each([
      ['a local backup', { providerId: 'openai', credentialId: 'o1' }, { providerId: 'lm_studio', credentialId: 'l2', model: 'gemma' }],
      ['one the user agreed to for this provider', { providerId: 'ollama', credentialId: 'l1' }, backup],
    ])('keeps %s', async (_name, now, kept) => {
      const h = await wallet(own({ ...now, backup: kept }), [...KEYS, ...LOCAL]);
      await h.internal('answerWith', { origin: APP, answer: { credentialId: 'l1', model: 'llama4' } });
      expect(await groups(h)).toEqual([expect.objectContaining({ providerId: 'ollama', model: 'llama4', backup: kept })]);
    });
  });

  it('says so when it can\'t be saved, and leaves the request waiting', async () => {
    const h = await wallet();
    const { response } = connect(h);
    await waiting(h);
    const full = vi.spyOn(h.local, 'set').mockRejectedValue(new Error('disk full'));
    expect((await approve(h, { credentialId: 'o1', model: GPT })).result).toEqual({ success: false, error: 'Your choice couldn\'t be saved. Try again.' });
    expect(await h.internal('answerWith', { origin: APP, answer: { credentialId: 'o1', model: GPT } })).toEqual({ error: 'Your choice couldn\'t be saved. Try again.' });
    full.mockRestore();
    expect((await approve(h, { credentialId: 'o1', model: GPT })).result).toEqual({ success: true });
    expect(await goesTo(h, (await response).payload.sessionKey)).toEqual(['api.openai.com', GPT]);
  });

  it('never leaves an app on another key when the wallet locks meanwhile', async () => {
    const h = await wallet();
    const outcomes = new Set<string>();
    for (let steps = 0; steps < 40; steps += 2) {
      const origin = `https://a${steps}.example`;
      await h.unlock();
      const { response } = connect(h, origin);
      await h.until(async () => (await h.internal('getPendingApprovals')).approvals.length > 0, 10_000, 'a request');
      const [{ id }] = (await h.internal('getPendingApprovals')).approvals;
      const approving = h.internal('approveConnect', { approvalId: id, trust: false, answer: { credentialId: 'o1', model: GPT } });
      for (let i = 0; i < steps; i++) await Promise.resolve();
      await h.internal('lock');
      const { success } = await approving;
      if (!success) await h.internal('rejectConnect', { approvalId: id });
      const { type, payload } = await response;
      outcomes.add(type);
      if (type !== 'BYOKY_CONNECT_RESPONSE') continue;
      await h.unlock();
      expect(await goesTo(h, payload.sessionKey, origin)).toEqual(['api.openai.com', GPT]);
    }
    expect(outcomes).toContain('BYOKY_ERROR');
  }, 60_000);

  it('can\'t be done by a web page', async () => {
    const h = await wallet();
    const sender = { id: 'byoky-test-extension', url: `${APP}/`, origin: APP, tab: { id: 1, url: `${APP}/` } };
    expect(await h.internal('answerWith', { origin: APP, answer: { credentialId: 'o1', model: GPT } }, sender)).not.toEqual({ success: true });
    expect(await groups(h)).toEqual([]);
  });
});

describe('a model the app proposes', () => {
  it('is shown to the user, and only used if they choose it', async () => {
    const h = await wallet();
    const { response } = connect(h, APP, GPT);
    const { approval } = await approve(h);
    expect(approval.suggestedModel).toBe(GPT);
    const { payload } = await response;
    expect(payload.usesSuggestedModel).toBe(false);
    expect(await goesTo(h, payload.sessionKey)).toEqual(['api.anthropic.com', 'claude-haiku-4-5']);
  });

  it('is reported as used once chosen, and not asked about again', async () => {
    const h = await wallet();
    const { response } = connect(h, APP, GPT);
    await approve(h, { credentialId: 'o1', model: GPT });
    expect((await response).payload.usesSuggestedModel).toBe(true);
    expect((await connect(h, APP, GPT).response).payload.usesSuggestedModel).toBe(true);
    expect(await waiting(h)).toBe(0);
  });

  it('is asked about once per session: the user\'s answer stands', async () => {
    const h = await wallet();
    const first = connect(h, APP, GPT);
    await approve(h);
    await first.response;
    expect((await connect(h, APP, GPT).response).payload.usesSuggestedModel).toBe(false);
    // Another model is another question.
    const other = connect(h, APP, 'openai/gpt-5.5');
    await approve(h, { credentialId: 'o1', model: 'gpt-5.5' });
    expect((await other.response).payload.usesSuggestedModel).toBe(true);
  });

  it('is asked about for a trusted site too, which otherwise connects silently', async () => {
    const h = await wallet();
    await h.internal('addTrustedSite', { origin: APP, allowedProviders: ['anthropic'] });
    const proposing = connect(h, APP, GPT);
    await asked(h, 1);
    await approve(h);
    expect((await proposing.response).payload.usesSuggestedModel).toBe(false);

    await h.internal('addTrustedSite', { origin: 'https://b.example', allowedProviders: ['anthropic'] });
    expect((await connect(h, 'https://b.example').response).type).toBe('BYOKY_CONNECT_RESPONSE');
    // Its session doesn't let a proposal through either.
    void connect(h, 'https://b.example', GPT);
    await asked(h, 2);
    expect(await waiting(h)).toBe(1);
  });

  it('waits for the user also when the wallet was locked, for a trusted site', async () => {
    const h = await wallet();
    await h.internal('addTrustedSite', { origin: APP, allowedProviders: ['anthropic'] });
    await h.internal('lock');
    const proposing = connect(h, APP, GPT);
    const plain = h.connect('https://b.example', { providers: [{ id: 'anthropic' }] });
    await h.settle(20);
    await h.unlock();
    expect(await waiting(h)).toBe(2);
    await approve(h, { credentialId: 'o1', model: GPT });
    expect((await proposing.response).payload.usesSuggestedModel).toBe(true);
    await approve(h);
    await plain.response;
  });

  it.each([[42], ['x'.repeat(201)], ['a b'], ['<b>'], [{ model: GPT }]])('is refused when it isn\'t a plain name (%o)', async (suggestedModel) => {
    const h = await wallet();
    const reply = await h.connect(APP, { providers: [{ id: 'anthropic' }], suggestedModel }).response;
    expect(reply.payload.code).toBe('INVALID_REQUEST');
  });
});

describe('a second request that waits for the first', () => {
  const pending = async (h: Harness) => {
    await h.until(async () => (await h.internal('getPendingApprovals')).approvals.length > 0, 10_000, 'a request');
    return (await h.internal('getPendingApprovals')).approvals as Array<{ id: string; suggestedModel?: string }>;
  };

  it('hears whether its model answers, when the page was reloaded', async () => {
    const h = await wallet();
    const first = connect(h, CLAUDE_CODE, GPT);
    await pending(h);
    first.port.close();
    const second = connect(h, CLAUDE_CODE, GPT);
    await h.settle(20);
    await approve(h, { credentialId: 'o1', model: GPT });
    expect((await second.response).payload.usesSuggestedModel).toBe(true);
  });

  it('is asked about on its own when it proposes another', async () => {
    const h = await wallet();
    const first = connect(h, CLAUDE_CODE);
    await pending(h);
    const second = connect(h, CLAUDE_CODE, GPT);
    await h.settle(20);
    await approve(h);
    expect((await first.response).payload).not.toHaveProperty('usesSuggestedModel');
    expect((await pending(h))[0].suggestedModel).toBe(GPT);
    await approve(h, { credentialId: 'o1', model: GPT });
    expect((await second.response).payload.usesSuggestedModel).toBe(true);
  });
});

it('a proposal the user has answered is marked as such when the app asks for more', async () => {
  const h = await wallet();
  const { response } = connect(h, APP, GPT);
  expect((await approve(h)).approval).not.toHaveProperty('suggestionAnswered');
  await response;
  h.connect(APP, { providers: [{ id: 'anthropic' }, { id: 'openai' }], suggestedModel: GPT });
  expect((await approve(h)).approval).toMatchObject({ suggestedModel: GPT, suggestionAnswered: true });
});
