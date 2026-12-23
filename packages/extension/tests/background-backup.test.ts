import { describe, it, expect, afterEach, vi } from 'vitest';
import type { GroupBackup } from '@byoky/core';
import {
  startBackground,
  walletStorage,
  jsonResponse,
  connectApproved,
  requestLog,
  senderFor,
  type Harness,
} from './helpers/background-harness';

// A group's backup: another key serves a request that the group's own can't,
// and the app sees one ordinary reply.

const APP = 'http://localhost:3000';
const MESSAGES = 'https://api.anthropic.com/v1/messages';
const CLAUDE = (text: string) => ({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-4-6', stop_reason: 'end_turn',
  content: [{ type: 'text', text }], usage: { input_tokens: 5, output_tokens: 3 },
});
const GPT = { id: 'c1', object: 'chat.completion', model: 'gpt-5.5', choices: [{ index: 0, message: { role: 'assistant', content: 'from GPT' }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } };
const ASK = { model: 'claude-sonnet-4-6', max_tokens: 50, messages: [{ role: 'user', content: 'hi' }] };
const SECOND_KEY: GroupBackup = { providerId: 'anthropic', credentialId: 'a2' };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Answer = () => Response | Promise<Response>;
const refusal = (status: number, headers: Record<string, string> = {}): Answer => () =>
  new Response(JSON.stringify({ type: 'error', error: { type: 'some_error', message: `failed ${status}` } }), { status, headers: { 'content-type': 'application/json', ...headers } });

async function wallet(backup: GroupBackup | undefined, opts: { group?: Record<string, unknown>; extra?: Record<string, unknown> } = {}) {
  const h = await startBackground({
    local: await walletStorage([
      { id: 'a1', providerId: 'anthropic', key: 'sk-ant-FIRST' },
      { id: 'a2', providerId: 'anthropic', key: 'sk-ant-SECOND' },
      { id: 'o1', providerId: 'openai', key: 'sk-OPENAI' },
      { id: 'oat', providerId: 'anthropic', key: 'sk-ant-oat01-x', authMethod: 'oauth' },
    ], {
      groups: [
        { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
        { id: 'g', name: 'g', providerId: 'anthropic', credentialId: 'a1', createdAt: 1, ...(backup ? { backup } : {}), ...opts.group },
      ],
      appGroups: { [APP]: 'g' },
      ...opts.extra,
    }),
  });
  await h.unlock();
  const { payload } = await connectApproved(h, APP, { providers: [{ id: 'anthropic' }] });
  const answers: Record<string, Answer> = {};
  h.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const key = headers['x-api-key'] ?? headers.authorization?.replace('Bearer ', '');
    return answers[key]();
  });
  /** What the app gets: the reply's status, or the wallet's own error. */
  const send = async (url: string, body: object) => {
    const { meta, text, error } = await h.proxy(APP, { sessionKey: payload.sessionKey, providerId: 'anthropic', url, body: JSON.stringify(body) }).result;
    return { status: (meta?.status ?? error?.status) as number, text, error };
  };
  const ask = (body: object = ASK) => send(MESSAGES, body);
  /** The keys called, in order. */
  const called = () => h.fetch.mock.calls.map(([, init]) => {
    const headers = (init as RequestInit).headers as Record<string, string>;
    return (headers['x-api-key'] ?? headers.authorization).replace(/^.*(FIRST|SECOND|OPENAI)$/, '$1');
  });
  return { h, sessionKey: payload.sessionKey, answers, ask, send, called };
}

describe('background: a group with a backup key', () => {
  it.each([401, 402, 403, 429, 500, 503, 529])('has it answer when its own key gets a %d', async (status) => {
    const { h, answers, ask, called } = await wallet(SECOND_KEY);
    answers['sk-ant-FIRST'] = refusal(status);
    answers['sk-ant-SECOND'] = () => jsonResponse(CLAUDE('from the backup'));
    const r = await ask();
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text).content[0].text).toBe('from the backup');
    expect(called()).toEqual(['FIRST', 'SECOND']);
    expect(requestLog(h)).toHaveLength(1);
    expect(requestLog(h)[0]).toMatchObject({ status: 200, credentialId: 'a2', backupFor: { credentialId: 'a1', status }, inputTokens: 5, outputTokens: 3 });
  });

  it('has it answer when the provider can\'t be reached', async () => {
    const { h, answers, ask } = await wallet(SECOND_KEY);
    answers['sk-ant-FIRST'] = () => { throw new TypeError('Failed to fetch'); };
    answers['sk-ant-SECOND'] = () => jsonResponse(CLAUDE('ok'));
    expect((await ask()).status).toBe(200);
    expect(requestLog(h)[0].backupFor).toEqual({ credentialId: 'a1', status: 0 });
  });

  it.each([400, 404, 413, 422])('passes a %d on: another key wouldn\'t change it', async (status) => {
    const { answers, ask, called } = await wallet(SECOND_KEY);
    answers['sk-ant-FIRST'] = refusal(status);
    const r = await ask();
    expect(r.status).toBe(status);
    expect(called()).toEqual(['FIRST']);
  });

  it('gives the app the first key\'s error when both fail', async () => {
    const { h, answers, ask } = await wallet(SECOND_KEY);
    answers['sk-ant-FIRST'] = refusal(429);
    for (const second of [refusal(500), refusal(400), () => { throw new TypeError('down'); }]) {
      answers['sk-ant-SECOND'] = second;
      const r = await ask();
      expect(r.status).toBe(429);
      expect(r.text).toContain('failed 429');
    }
    expect(requestLog(h)[0]).toMatchObject({ status: 429, credentialId: 'a1' });
    expect(requestLog(h)[0].backupFor).toBeUndefined();
  });

  it('changes nothing for a group without one', async () => {
    const { answers, ask, called } = await wallet(undefined);
    answers['sk-ant-FIRST'] = refusal(429);
    expect((await ask()).status).toBe(429);
    expect((await ask()).status).toBe(429);
    expect(called()).toEqual(['FIRST', 'FIRST']);
  });

  it('never switches once an answer has begun', async () => {
    const { answers, ask, called } = await wallet(SECOND_KEY);
    answers['sk-ant-FIRST'] = () => new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode('event: message_start\ndata: {"type":"message_start"}\n\n')); },
      pull(c) { c.error(new Error('connection lost')); },
    }), { headers: { 'content-type': 'text/event-stream' } });
    const r = await ask({ ...ASK, stream: true });
    expect(r.error).toBeDefined();
    expect(called()).toEqual(['FIRST']);
  });

  it('isn\'t asked for a request the app cancelled', async () => {
    const { h, sessionKey, answers, called } = await wallet(SECOND_KEY);
    answers['sk-ant-SECOND'] = () => jsonResponse(CLAUDE('unwanted'));
    h.fetch.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const { port } = h.proxy(APP, { sessionKey, providerId: 'anthropic', url: MESSAGES, body: JSON.stringify(ASK) });
    await h.until(() => h.fetch.mock.calls.length === 1);
    port.close();
    await h.until(() => requestLog(h).length === 1);
    expect(called()).toEqual(['FIRST']);
    expect(requestLog(h)[0]).toMatchObject({ status: 499, credentialId: 'a1' });
  });

  it('is left out when its key was deleted', async () => {
    const { answers, ask, called } = await wallet({ providerId: 'anthropic', credentialId: 'gone' });
    answers['sk-ant-FIRST'] = refusal(429);
    expect((await ask()).status).toBe(429);
    expect(called()).toEqual(['FIRST']);
  });

  it('is not a setup token\'s, on either side', async () => {
    const asBackup = await wallet({ providerId: 'anthropic', credentialId: 'oat' });
    asBackup.answers['sk-ant-FIRST'] = refusal(429);
    expect((await asBackup.ask()).status).toBe(429);
    vi.unstubAllGlobals();
    const { h } = await wallet(SECOND_KEY, { group: { credentialId: 'oat' } });
    const { sessions } = await h.internal('getSessions') as { sessions: Array<{ providers: Array<{ backup?: unknown }> }> };
    expect(sessions[0].providers[0].backup).toBeUndefined();
  });
});

describe('background: a backup at another provider', () => {
  const GPT_BACKUP: GroupBackup = { providerId: 'openai', model: 'gpt-5.5' };

  it('gets the app\'s own request, translated, and its reply is translated back', async () => {
    const { h, answers, ask } = await wallet(GPT_BACKUP, { group: { model: 'claude-opus-4-1' } });
    answers['sk-ant-FIRST'] = refusal(529);
    answers['sk-OPENAI'] = () => jsonResponse(GPT);
    const r = await ask();
    expect(JSON.parse(r.text)).toMatchObject({ type: 'message', content: [{ type: 'text', text: 'from GPT' }] });
    const [url, init] = h.fetch.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(JSON.parse(String(init.body))).toMatchObject({ model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }] });
    expect(JSON.stringify(init.headers)).not.toContain('sk-ant');
    expect(requestLog(h)[0]).toMatchObject({ providerId: 'anthropic', actualProviderId: 'openai', actualModel: 'gpt-5.5', credentialId: 'o1', inputTokens: 7, outputTokens: 2 });
  });

  it('is skipped for a request it can\'t take, and the app gets the first error', async () => {
    const { send, answers, called } = await wallet(GPT_BACKUP);
    answers['sk-ant-FIRST'] = refusal(500);
    const r = await send(`${MESSAGES}/count_tokens`, ASK);
    expect(r.status).toBe(500);
    expect(called()).toEqual(['FIRST']);
  });
});

describe('background: a key that reached its limit', () => {
  const limited = async (headers: Record<string, string>) => {
    const w = await wallet(SECOND_KEY);
    w.answers['sk-ant-FIRST'] = refusal(429, headers);
    w.answers['sk-ant-SECOND'] = () => jsonResponse(CLAUDE('ok'));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    await w.ask();
    w.h.fetch.mockClear();
    return { ...w, at: (ms: number) => clock.mockReturnValue(now + ms) };
  };

  it('is left alone for as long as the provider asked', async () => {
    const { ask, called, at, h } = await limited({ 'retry-after': '600' });
    at(599_000);
    await ask();
    expect(called()).toEqual(['SECOND']);
    expect(requestLog(h)[0].backupFor).toEqual({ credentialId: 'a1', status: 429 });
    at(600_000);
    await ask();
    expect(called()).toEqual(['SECOND', 'FIRST', 'SECOND']);
  });

  it('is left alone for a minute without a word, an hour at most', async () => {
    const unnamed = await limited({});
    unnamed.at(60_000);
    await unnamed.ask();
    expect(unnamed.called()).toEqual(['FIRST', 'SECOND']);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    const long = await limited({ 'retry-after': '86400' });
    long.at(3_600_000);
    await long.ask();
    expect(long.called()).toEqual(['FIRST', 'SECOND']);
  });

  it('is asked after all when the backup fails meanwhile, once each', async () => {
    const { ask, called, answers } = await limited({ 'retry-after': '600' });
    answers['sk-ant-SECOND'] = refusal(500);
    const r = await ask();
    expect(r.status).toBe(429);
    expect(called()).toEqual(['SECOND', 'FIRST']);
  });

  it('is used again at once after the group was edited', async () => {
    const { ask, called, h } = await limited({ 'retry-after': '600' });
    await h.internal('updateGroup', { id: 'g', patch: { name: 'renamed' } });
    await ask();
    expect(called()).toEqual(['FIRST', 'SECOND']);
  });

  it('is limited for the model that was asked for only', async () => {
    const { ask, called } = await limited({ 'retry-after': '600' });
    await ask({ ...ASK, model: 'claude-haiku-4-5' });
    expect(called()).toEqual(['FIRST', 'SECOND']);
  });
});

describe('background: limits with a backup', () => {
  it('count a request once, with the tokens of the answer', async () => {
    const { h, answers, ask, called } = await wallet(SECOND_KEY, { extra: { tokenAllowances: [{ origin: APP, totalLimit: 100 }] } });
    answers['sk-ant-FIRST'] = refusal(503);
    answers['sk-ant-SECOND'] = () => jsonResponse(CLAUDE('ok'));
    await ask({ ...ASK, max_tokens: 1 });
    expect(((await h.local.get('usageTotals')).usageTotals as Record<string, unknown>)[APP]).toEqual({ anthropic: 8 });
    h.fetch.mockClear();
    answers['sk-ant-SECOND'] = () => jsonResponse({ ...CLAUDE('ok'), usage: { input_tokens: 90, output_tokens: 10 } });
    await ask({ ...ASK, max_tokens: 1 });
    h.fetch.mockClear();
    const r = await ask({ ...ASK, max_tokens: 1 });
    expect([r.status, r.error?.error.code]).toEqual([429, 'QUOTA_EXCEEDED']);
    expect(called()).toEqual([]);
  });
});

describe('background: a tool on this computer whose group has a backup', () => {
  it('gets the backup\'s answer through the bridge', async () => {
    const { h, sessionKey, answers, called } = await wallet({ providerId: 'openai', model: 'gpt-5.5' });
    answers['sk-ant-FIRST'] = refusal(429);
    answers['sk-OPENAI'] = () => jsonResponse(GPT);
    h.nativeHost = (msg, conn) => {
      if (msg.type === 'ping') conn.reply({ type: 'pong' });
      if (msg.type === 'start-proxy') conn.reply({ type: 'proxy-started' });
    };
    expect((await h.internal('startBridgeProxy', { sessionKey, port: 19280 }, senderFor(APP))).success).toBe(true);
    const bridge = h.nativeConnections.find((c) => c.fromExtension.some((m) => m.type === 'start-proxy'))!;
    bridge.reply({ type: 'proxy_http', requestId: 'b1', sessionKey, providerId: 'anthropic', url: MESSAGES, method: 'POST', headers: {}, body: JSON.stringify(ASK) });
    const reply = () => bridge.fromExtension.filter((m) => m.requestId === 'b1');
    await h.until(() => reply().some((m) => m.type === 'proxy_http_response_done'), 5_000, 'the end of the response');
    expect(reply().filter((m) => m.type === 'proxy_http_response_meta').map((m) => m.status)).toEqual([200]);
    expect(reply().map((m) => m.chunk ?? '').join('')).toContain('from GPT');
    expect(called()).toEqual(['FIRST', 'OPENAI']);
  });
});

describe('background: setting a backup', () => {
  it('stores and removes one, and refuses what can\'t work', async () => {
    const { h } = await wallet(undefined);
    const update = (backup: unknown, id = 'g') => h.internal('updateGroup', { id, patch: { backup } }) as Promise<{ group?: { backup?: GroupBackup }; error?: string }>;
    expect((await update({ providerId: 'openai', credentialId: 'o1', model: ' gpt-5.5 ' })).group?.backup).toEqual({ providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' });
    expect((await update({ providerId: 'nope' })).error).toBe('Invalid backup provider');
    expect((await update('openai')).error).toBe('Invalid backup provider');
    expect((await update({ providerId: 'openai', credentialId: 'gone' })).error).toBe('Backup key not found');
    expect((await update({ providerId: 'openai', credentialId: 'a2' })).error).toBe('Backup key does not match its provider');
    expect((await update({ providerId: 'anthropic', credentialId: 'oat' })).error).toBe('A backup has to be an API key');
    expect((await update({ providerId: 'openai' }, 'default')).error).toContain('default group');
    const { groups } = await h.internal('getGroups') as { groups: Array<{ id: string; backup?: unknown }> };
    expect(groups.find((g) => g.id === 'g')?.backup).toEqual({ providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' });
    expect((await update(null)).group).not.toHaveProperty('backup');
  });
});
