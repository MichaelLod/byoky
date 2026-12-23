import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  startBackground,
  walletStorage,
  jsonResponse,
  connectApproved,
  requestLog,
  senderFor,
  type CredentialSpec,
} from './helpers/background-harness';

// What requests cost, estimated from list prices, and an app's monthly cap.

const APP = 'http://localhost:3000';
const MODEL = 'claude-haiku-4-5-20251001'; // $1 in, $5 out, $0.10 read, $1.25 written
const DOLLAR = 1_000_000;
const DECEMBER = new Date(2026, 11, 20, 12);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const reply = (usage: Record<string, unknown>) => jsonResponse({
  id: 'msg_1', type: 'message', role: 'assistant', model: MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage,
});

const KEYS: CredentialSpec[] = [
  { id: 'a1', providerId: 'anthropic', key: 'sk-ant-A' },
  { id: 'o1', providerId: 'openai', key: 'sk-O' },
  { id: 'g1', providerId: 'groq', key: 'gsk-G' },
];

async function wallet(monthlyLimit?: number, extra: Record<string, unknown> = {}, start = DECEMBER, keys = KEYS) {
  let now = start.getTime();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  // `new Date()` reads the real clock, not Date.now.
  const RealDate = Date;
  vi.stubGlobal('Date', class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(now);
      else super(...(args as [number]));
    }
  });
  const h = await startBackground({
    local: await walletStorage(keys, {
      ...(monthlyLimit === undefined ? {} : { tokenAllowances: [{ origin: APP, monthlyLimit }] }),
      ...extra,
    }),
  });
  await h.unlock();
  const { payload } = await connectApproved(h, APP, { providers: keys.map((k) => ({ id: k.providerId })) });
  const send = async (providerId: string, url: string, body: object) => {
    const { meta, error } = await h.proxy(APP, { sessionKey: payload.sessionKey, providerId, url, body: JSON.stringify(body) }).result;
    return { status: (meta?.status ?? error?.status) as number, error: error?.error as { code: string; message: string } | undefined };
  };
  const ask = (model = MODEL, maxTokens = 1) => send('anthropic', 'https://api.anthropic.com/v1/messages', { model, max_tokens: maxTokens, messages: [{ role: 'user', content: 'hi' }] });
  const spent = async () => (await h.internal('getAllowances') as { spend: Record<string, number> }).spend[APP] ?? 0;
  return { h, ask, send, spent, setDate: (d: Date) => { now = d.getTime(); } };
}

describe('background: what a request cost', () => {
  it('is kept with it, cached tokens at their own price, and added to the month', async () => {
    const { h, ask, spent } = await wallet();
    h.fetch.mockImplementation(async () => reply({ input_tokens: 1000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 2000, output_tokens: 500 }));
    await ask();
    expect(requestLog(h)[0]).toMatchObject({ inputTokens: 53_000, outputTokens: 500, cost: 1000 + 5000 + 2500 + 2500 });
    expect(await spent()).toBe(11_000);
    await ask();
    expect(await spent()).toBe(22_000);
  });

  it('goes by the model that answered', async () => {
    const { h, ask } = await wallet(undefined, {
      groups: [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g', name: 'g', providerId: 'openai', model: 'gpt-5.4-nano', createdAt: 1 }],
      appGroups: { [APP]: 'g' },
    });
    h.fetch.mockImplementation(async () => jsonResponse({ id: 'c', object: 'chat.completion', model: 'gpt-5.4-nano', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 1000 } }));
    await ask();
    expect(requestLog(h)[0]).toMatchObject({ actualModel: 'gpt-5.4-nano', cost: 200 + 1250 });
  });

  it('is left open for a model without a known price, and a failed request has none', async () => {
    const { h, send, ask, spent } = await wallet();
    h.fetch.mockImplementation(async () => jsonResponse({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 100 } }));
    await send('groq', 'https://api.groq.com/openai/v1/chat/completions', { model: 'llama-3.3-70b-versatile', messages: [] });
    expect(requestLog(h)[0]).toMatchObject({ inputTokens: 100 });
    expect(requestLog(h)[0]).not.toHaveProperty('cost');
    h.fetch.mockImplementation(async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }));
    await ask();
    expect(requestLog(h)[0]).not.toHaveProperty('cost');
    expect(await spent()).toBe(0);
  });
});

describe('background: an app with a monthly dollar cap', () => {
  it('is refused once the cap is reached, before any provider is asked, until the next month', async () => {
    const { h, ask, spent, setDate } = await wallet(5 * DOLLAR, {}, new Date(2026, 11, 31, 23, 55));
    h.fetch.mockImplementation(async () => reply({ input_tokens: 5_000_000, output_tokens: 0 }));
    expect((await ask()).status).toBe(200);
    expect(await spent()).toBe(5 * DOLLAR);
    h.fetch.mockClear();

    const refused = await ask();
    expect(refused).toMatchObject({ status: 429, error: { code: 'QUOTA_EXCEEDED' } });
    expect(refused.error!.message).toContain('has reached its cap of $5.00 for this month (estimated). It starts again on January 1.');
    expect(h.fetch).not.toHaveBeenCalled();

    setDate(new Date(2027, 0, 1, 0, 1));
    h.fetch.mockImplementation(async () => reply({ input_tokens: 1000, output_tokens: 0 }));
    expect((await ask()).status).toBe(200);
    expect(await spent()).toBe(1000);
    // Only the current month is kept.
    expect((await h.local.get('spendTotals')).spendTotals).toEqual({ '2027-01': { [APP]: 1000 } });
  });

  it('counts what running requests may cost', async () => {
    const { h, ask } = await wallet(DOLLAR / 100);
    const answers: Array<() => void> = [];
    h.fetch.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve(reply({ input_tokens: 10, output_tokens: 10 })))));
    // 2,000 output tokens may cost a cent.
    const first = ask(MODEL, 2000);
    await h.until(() => answers.length === 1);
    expect((await ask(MODEL, 2000)).status).toBe(429);
    answers[0]();
    expect((await first).status).toBe(200);
    const second = ask(MODEL, 2000);
    await h.until(() => answers.length === 2);
    answers[1]();
    expect((await second).status).toBe(200);
  });

  it('can\'t use a model whose price nobody knows, but can list models', async () => {
    const { h, send } = await wallet(5 * DOLLAR);
    h.fetch.mockImplementation(async () => jsonResponse({ data: [] }));
    const refused = await send('groq', 'https://api.groq.com/openai/v1/chat/completions', { model: 'llama-3.3-70b-versatile', messages: [] });
    expect(refused).toMatchObject({ status: 429, error: { code: 'QUOTA_EXCEEDED' } });
    expect(refused.error!.message).toContain('doesn\'t know the price of llama-3.3-70b-versatile');
    expect(h.fetch).not.toHaveBeenCalled();
    const { meta } = await h.proxy(APP, { sessionKey: (await h.session!.get('_sessions') as { _sessions: Array<[string, unknown]> })._sessions[0][0], providerId: 'openai', url: 'https://api.openai.com/v1/models', method: 'GET' }).result;
    expect(meta?.status).toBe(200);
  });

  it('isn\'t served by a backup without a price', async () => {
    const { h, ask } = await wallet(5 * DOLLAR, {
      groups: [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g', name: 'g', providerId: 'anthropic', createdAt: 1, backup: { providerId: 'groq', model: 'llama-3.3-70b-versatile' } }],
      appGroups: { [APP]: 'g' },
    });
    h.fetch.mockImplementation(async () => new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } }));
    expect((await ask()).status).toBe(429);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('is held to a token limit too, whichever comes first', async () => {
    const { h, ask } = await wallet(undefined, { tokenAllowances: [{ origin: APP, monthlyLimit: 5 * DOLLAR, totalLimit: 100 }] });
    h.fetch.mockImplementation(async () => reply({ input_tokens: 100, output_tokens: 0 }));
    await ask();
    expect((await ask()).error?.message).toContain('Token allowance exceeded');
  });

  it('starts from zero after "Reset usage"', async () => {
    const { h, ask, spent } = await wallet(DOLLAR);
    h.fetch.mockImplementation(async () => reply({ input_tokens: 1_000_000, output_tokens: 0 }));
    await ask();
    expect((await ask()).status).toBe(429);
    await h.internal('resetAppUsage', { origin: APP });
    expect(await spent()).toBe(0);
    expect((await ask()).status).toBe(200);
  });
});

// What an app can do to be charged less than its requests cost, or nothing.
describe('background: a dollar cap an app tries to get around', () => {
  const CHAT = 'https://api.openai.com/v1/chat/completions';
  const DEAR = { model: 'gpt-6-astra', max_completion_tokens: 100_000, messages: [{ role: 'user', content: 'hi' }] };
  const dear = () => jsonResponse({
    id: 'c', object: 'chat.completion', model: 'gpt-6-astra', choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100_000, completion_tokens: 100_000 },
  });
  const inGroup = (group: Record<string, unknown>) => ({
    groups: [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g', name: 'g', createdAt: 1, ...group }], appGroups: { [APP]: 'g' },
  });
  const hangs = (_url: unknown, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  const sessionKeyOf = async (h: Awaited<ReturnType<typeof wallet>>['h']) =>
    (await h.session!.get('_sessions') as { _sessions: Array<[string, unknown]> })._sessions[0][0];

  it.each([
    ['an encoded body', CHAT, { body: btoa(JSON.stringify(DEAR)), bodyEncoding: 'base64' }, 'a request it can\'t read'],
    ['a stored prompt', 'https://api.openai.com/v1/responses', { body: '{"prompt":{"id":"pmpt_1"}}' }, 'a request that names no model'],
    ['a background reply', 'https://api.openai.com/v1/responses', { body: '{"model":"gpt-6-luna","input":"hi","background":true}' }, 'replies made in the background'],
    ['a dearer tier', CHAT, { body: JSON.stringify({ ...DEAR, service_tier: 'priority' }) }, 'the "priority" service tier'],
    ['an image', 'https://api.openai.com/v1/images/generations', { body: '{"model":"gpt-image-2","prompt":"x"}' }, 'this kind of request'],
  ])('can\'t use %s', async (_name, url, request, why) => {
    const { h } = await wallet(DOLLAR);
    const { error } = await h.proxy(APP, { sessionKey: await sessionKeyOf(h), providerId: 'openai', url, ...request }).result;
    expect(error).toMatchObject({ status: 429, error: { code: 'QUOTA_EXCEEDED' } });
    expect(error?.error.message).toContain(`doesn't know the price of ${why}`);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('is charged for a body padded past the size the log reads', async () => {
    const { h, spent } = await wallet(DOLLAR);
    h.fetch.mockImplementation(async () => dear());
    await h.proxy(APP, { sessionKey: await sessionKeyOf(h), providerId: 'openai', url: CHAT, body: JSON.stringify(DEAR) + ' '.repeat(10_485_760) }).result;
    expect(await spent()).toBeGreaterThan(DOLLAR);
  });

  it('is charged for the model in Gemini\'s URL, whatever the body says', async () => {
    const { h, spent } = await wallet(5 * DOLLAR, {}, DECEMBER, [...KEYS, { id: 'gem', providerId: 'gemini', key: 'AIza-G' }]);
    h.fetch.mockImplementation(async () => jsonResponse({ candidates: [], usageMetadata: { promptTokenCount: 100_000, candidatesTokenCount: 50_000 } }));
    const sessionKey = await sessionKeyOf(h);
    await h.proxy(APP, { sessionKey, providerId: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent', body: '{"model":"gemini-2.5-flash","contents":[]}' }).result;
    expect(await spent()).toBe(125_000 + 500_000);
  });

  it('can\'t send its own model past the one its group sets', async () => {
    const { h } = await wallet(undefined, inGroup({ providerId: 'openai', model: 'gpt-6-luna' }));
    h.fetch.mockImplementation(async () => dear());
    const sessionKey = await sessionKeyOf(h);
    const { error } = await h.proxy(APP, { sessionKey, providerId: 'openai', url: CHAT, body: btoa(JSON.stringify(DEAR)), bodyEncoding: 'base64' }).result;
    expect(error).toMatchObject({ status: 400, error: { code: 'ROUTING_UNSUPPORTED' } });
    expect(h.fetch).not.toHaveBeenCalled();
    // An escaped URL is the same endpoint to the provider.
    await h.proxy(APP, { sessionKey, providerId: 'openai', url: 'https://api.openai.com/v1/chat/%63ompletions', body: JSON.stringify(DEAR) }).result;
    expect(JSON.parse((h.fetch.mock.calls[0][1] as RequestInit).body as string).model).toBe('gpt-6-luna');
  });

  const LOCAL: CredentialSpec[] = [...KEYS, { id: 'l1', providerId: 'ollama', key: '', baseUrl: 'http://localhost:11434' }];
  const LOCAL_FIRST = inGroup({ providerId: 'ollama', model: 'llama3', backup: { providerId: 'openai', credentialId: 'o1', model: 'gpt-6-astra' } });
  const isLocal = (url: unknown) => String(url).includes('11434');

  it('is held to it by a dear backup behind a free first key, also in parallel', async () => {
    const { h, send, spent } = await wallet(DOLLAR, LOCAL_FIRST, DECEMBER, LOCAL);
    const waiting: Array<() => void> = [];
    h.fetch.mockImplementation((url: unknown) => (isLocal(url) ? Promise.reject(new TypeError('down')) : new Promise((resolve) => waiting.push(() => resolve(dear())))));
    const all = Array.from({ length: 10 }, () => send('openai', CHAT, DEAR));
    await h.until(() => waiting.length === 1);
    // The others are answered while the first still holds what it may cost:
    // with their first key's error, or refused by the cap if they came later.
    let answered = 0;
    for (const request of all) void request.then(() => { answered++; });
    await h.until(() => answered === 9);
    waiting[0]();
    const statuses = (await Promise.all(all)).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 502 || s === 429)).toHaveLength(9);
    expect(waiting).toHaveLength(1);
    expect(await spent()).toBeGreaterThan(DOLLAR);
  });

  it('is charged for the backup when it hangs up while that works', async () => {
    const { h, spent } = await wallet(100 * DOLLAR, LOCAL_FIRST, DECEMBER, LOCAL);
    h.fetch.mockImplementation((url: unknown, init: RequestInit) => (isLocal(url) ? Promise.reject(new TypeError('down')) : hangs(url, init)));
    const { port } = h.proxy(APP, { sessionKey: await sessionKeyOf(h), providerId: 'openai', url: CHAT, body: JSON.stringify(DEAR) });
    await h.until(() => h.fetch.mock.calls.length === 2);
    port.close();
    await h.until(() => requestLog(h)[0]?.cost !== undefined);
    expect(await spent()).toBeGreaterThan(DOLLAR);
  });

  it('is charged for a local tool\'s request that ends before the reply starts', async () => {
    const { h, spent } = await wallet(100 * DOLLAR);
    h.fetch.mockImplementation(hangs);
    h.nativeHost = (msg, conn) => {
      if (msg.type === 'ping') conn.reply({ type: 'pong' });
      if (msg.type === 'start-proxy') conn.reply({ type: 'proxy-started' });
    };
    const sessionKey = await sessionKeyOf(h);
    await h.internal('startBridgeProxy', { sessionKey, port: 19280 }, senderFor(APP));
    const bridge = h.nativeConnections.find((c) => c.fromExtension.some((m) => m.type === 'start-proxy'))!;
    bridge.reply({ type: 'proxy_http', requestId: 'b1', sessionKey, providerId: 'openai', url: CHAT, method: 'POST', headers: {}, body: JSON.stringify(DEAR) });
    await h.until(() => h.fetch.mock.calls.length === 1);
    bridge.crash();
    await h.until(() => requestLog(h)[0]?.cost !== undefined);
    expect(requestLog(h)[0]).toMatchObject({ status: 499 });
    expect(await spent()).toBeGreaterThan(DOLLAR);
  });
});

describe('background: the spending can\'t be lowered outside the wallet', () => {
  it('pauses apps when the stored total was changed or removed', async () => {
    for (const edit of [{ '2026-12': { [APP]: 1 } }, {}]) {
      const { h, ask } = await wallet(5 * DOLLAR);
      h.fetch.mockImplementation(async () => reply({ input_tokens: 4_000_000, output_tokens: 0 }));
      expect((await ask()).status).toBe(200);
      await h.local.set({ spendTotals: edit });
      const refused = await ask();
      expect(refused.status).toBe(429);
      expect((await h.internal('getAllowances') as { limitsHold: string | null }).limitsHold).toBe('usage');
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
