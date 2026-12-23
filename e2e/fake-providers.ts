import type { BrowserContext, Request, Route } from '@playwright/test';

/**
 * Fake Anthropic, OpenAI and Gemini APIs for the default (non-live) e2e run.
 *
 * Playwright's context.route also intercepts the extension service worker's
 * fetches, so the wallet's real proxy path runs unchanged: the request
 * leaves background.ts with the real key injected and lands here. Every
 * other host is blackholed by --host-resolver-rules (fixtures.ts), so a
 * request these routes miss fails instead of reaching a real provider.
 *
 * A request without the key the wallet was given gets the provider's 401.
 */

export type FakeProviderId = 'anthropic' | 'openai' | 'gemini';

export interface FakeKeys {
  anthropic: string;
  openai: string;
  gemini: string;
}

export interface SeenRequest {
  provider: FakeProviderId;
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeProviders {
  /** Every request the fakes answered, in order. */
  requests: SeenRequest[];
  /**
   * Holds the answer to the next request for `provider` until release().
   * `seen` resolves when that request arrives.
   */
  holdNext(provider: FakeProviderId): { seen: Promise<SeenRequest>; release: () => void };
  /** Answers every request of `provider` with this error until called with null. */
  fail(provider: FakeProviderId, error: { status: number; headers?: Record<string, string> } | null): void;
  /** The tokens every following reply reports. */
  setUsage(usage: { input: number; output: number }): void;
}

const HOSTS = new Map<string, FakeProviderId>([
  ['api.anthropic.com', 'anthropic'],
  ['api.openai.com', 'openai'],
  ['generativelanguage.googleapis.com', 'gemini'],
]);

/** GET /v1/models: one that Byoky's list has, one it doesn't, one that isn't for chat. */
export const LISTED_OPENAI_MODELS = ['gpt-9-nova', 'gpt-5.5', 'text-embedding-3-small'];

const REPLY = 'OK';
const DEFAULT_USAGE = { input: 12, output: 2 };
const USAGE = { ...DEFAULT_USAGE };

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function sse(route: Route, events: Array<{ event?: string; data: unknown }>): Promise<void> {
  const body = events
    .map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`)
    .join('');
  return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' }, body });
}

function parseBody(request: Request): unknown {
  const raw = request.postData();
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function modelOf(body: unknown, fallback: string): string {
  const model = (body as { model?: unknown } | undefined)?.model;
  return typeof model === 'string' ? model : fallback;
}

/**
 * OpenAI's reasoning models: the o-series and every GPT from 5 on. They
 * answer max_tokens with a 400 and take max_completion_tokens instead.
 */
function isOpenAIReasoningModel(model: string): boolean {
  if (/^o\d/.test(model)) return true;
  const gpt = /^gpt-(\d+)/.exec(model);
  return !!gpt && Number(gpt[1]) >= 5;
}

function wantsStream(body: unknown): boolean {
  return (body as { stream?: unknown } | undefined)?.stream === true;
}

async function anthropic(route: Route, req: SeenRequest, keys: FakeKeys): Promise<void> {
  if (req.headers['x-api-key'] !== keys.anthropic) {
    return json(route, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  }
  const path = new URL(req.url).pathname;
  if (req.method !== 'POST' || path !== '/v1/messages') {
    return json(route, 404, { type: 'error', error: { type: 'not_found_error', message: `fake has no ${req.method} ${path}` } });
  }
  const model = modelOf(req.body, 'claude-haiku-4-5-20251001');
  const id = 'msg_e2e_fake';
  if (!wantsStream(req.body)) {
    return json(route, 200, {
      id,
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: REPLY }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: USAGE.input, output_tokens: USAGE.output },
    });
  }
  return sse(route, [
    { event: 'message_start', data: { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: USAGE.input, output_tokens: 1 } } } },
    { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
    { event: 'ping', data: { type: 'ping' } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: REPLY } } },
    { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: USAGE.output } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ]);
}

async function openai(route: Route, req: SeenRequest, keys: FakeKeys): Promise<void> {
  if (req.headers['authorization'] !== `Bearer ${keys.openai}`) {
    return json(route, 401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } });
  }
  const path = new URL(req.url).pathname;
  if (req.method === 'GET' && path === '/v1/models') {
    return json(route, 200, { object: 'list', data: LISTED_OPENAI_MODELS.map((id) => ({ id, object: 'model', created: 0, owned_by: 'openai' })) });
  }
  if (req.method === 'POST' && path === '/v1/responses') return openaiResponses(route, req);
  if (req.method !== 'POST' || path !== '/v1/chat/completions') {
    return json(route, 404, { error: { message: `fake has no ${req.method} ${path}`, type: 'invalid_request_error' } });
  }
  const model = modelOf(req.body, 'gpt-5.4-mini');
  if (isOpenAIReasoningModel(model) && (req.body as { max_tokens?: unknown } | undefined)?.max_tokens !== undefined) {
    // What api.openai.com answers (gpt-5.4-mini, 2026-11-01).
    return json(route, 400, {
      error: {
        message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
        type: 'invalid_request_error',
        param: 'max_tokens',
        code: 'unsupported_parameter',
      },
    });
  }
  const id = 'chatcmpl-e2e-fake';
  const created = Math.floor(Date.now() / 1000);
  const usage = { prompt_tokens: USAGE.input, completion_tokens: USAGE.output, total_tokens: USAGE.input + USAGE.output };
  if (!wantsStream(req.body)) {
    return json(route, 200, {
      id,
      object: 'chat.completion',
      created,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: REPLY }, finish_reason: 'stop' }],
      usage,
    });
  }
  const chunk = (delta: unknown, finish: string | null) => ({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] });
  return sse(route, [
    { data: chunk({ role: 'assistant', content: '' }, null) },
    { data: chunk({ content: REPLY }, null) },
    { data: chunk({}, 'stop') },
    { data: { id, object: 'chat.completion.chunk', created, model, choices: [], usage } },
    { data: '[DONE]' },
  ]);
}

/** OpenAI's Responses API: what the wallet sends there, or an app does itself. */
async function openaiResponses(route: Route, req: SeenRequest): Promise<void> {
  const body = req.body as { stream_options?: { include_usage?: unknown }; messages?: unknown } | undefined;
  // What api.openai.com answers (2026-12-23).
  const unknown = body?.stream_options?.include_usage !== undefined ? 'stream_options.include_usage' : body?.messages !== undefined ? 'messages' : null;
  if (unknown) {
    return json(route, 400, { error: { message: `Unknown parameter: '${unknown}'.`, type: 'invalid_request_error', param: unknown, code: 'unknown_parameter' } });
  }
  const item = { id: 'msg_e2e_fake', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: REPLY, annotations: [], logprobs: [] }] };
  const response = {
    id: 'resp_e2e_fake', object: 'response', created_at: Math.floor(Date.now() / 1000), model: modelOf(req.body, 'gpt-5.5'), error: null, incomplete_details: null,
    status: 'completed', output: [item], usage: { input_tokens: USAGE.input, output_tokens: USAGE.output, total_tokens: USAGE.input + USAGE.output },
  };
  if (!wantsStream(req.body)) return json(route, 200, response);
  const where = { item_id: item.id, output_index: 0, content_index: 0 };
  const events: Array<Record<string, unknown> & { type: string }> = [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [], usage: null } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', ...where, part: { type: 'output_text', text: '', annotations: [] } },
    { type: 'response.output_text.delta', ...where, delta: REPLY },
    { type: 'response.output_text.done', ...where, text: REPLY },
    { type: 'response.content_part.done', ...where, part: item.content[0] },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ];
  return sse(route, events.map((data, sequence_number) => ({ event: data.type, data: { ...data, sequence_number } })));
}

async function gemini(route: Route, req: SeenRequest, keys: FakeKeys): Promise<void> {
  if (req.headers['x-goog-api-key'] !== keys.gemini) {
    return json(route, 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
  }
  const url = new URL(req.url);
  const action = /^\/v1beta\/models\/([^/:]+):(generateContent|streamGenerateContent)$/.exec(url.pathname);
  if (req.method !== 'POST' || !action) {
    return json(route, 404, { error: { code: 404, message: `fake has no ${req.method} ${url.pathname}`, status: 'NOT_FOUND' } });
  }
  const response = {
    candidates: [{ content: { role: 'model', parts: [{ text: REPLY }] }, finishReason: 'STOP', index: 0 }],
    usageMetadata: { promptTokenCount: USAGE.input, candidatesTokenCount: USAGE.output, totalTokenCount: USAGE.input + USAGE.output },
    modelVersion: action[1],
  };
  if (action[2] === 'generateContent') return json(route, 200, response);
  return sse(route, [{ data: response }]);
}

const HANDLERS: Record<FakeProviderId, (route: Route, req: SeenRequest, keys: FakeKeys) => Promise<void>> = {
  anthropic,
  openai,
  gemini,
};

export async function installFakeProviders(ctx: BrowserContext, keys: FakeKeys): Promise<FakeProviders> {
  const holds = new Map<FakeProviderId, { arrived: (req: SeenRequest) => void; released: Promise<void> }>();
  Object.assign(USAGE, DEFAULT_USAGE);
  const failures = new Map<FakeProviderId, { status: number; headers?: Record<string, string> }>();
  const fakes: FakeProviders = {
    requests: [],
    setUsage(usage) { Object.assign(USAGE, usage); },
    fail(provider, error) {
      if (error) failures.set(provider, error);
      else failures.delete(provider);
    },
    holdNext(provider) {
      let arrived!: (req: SeenRequest) => void;
      let release!: () => void;
      const seen = new Promise<SeenRequest>((resolve) => { arrived = resolve; });
      holds.set(provider, { arrived, released: new Promise<void>((resolve) => { release = resolve; }) });
      return { seen, release };
    },
  };
  await ctx.route(
    (url) => url.protocol === 'https:' && HOSTS.has(url.hostname),
    async (route, request) => {
      const provider = HOSTS.get(new URL(request.url()).hostname)!;
      const seen: SeenRequest = {
        provider,
        method: request.method(),
        url: request.url(),
        headers: await request.allHeaders(),
        body: parseBody(request),
      };
      fakes.requests.push(seen);
      const failure = failures.get(provider);
      if (failure) {
        return route.fulfill({
          status: failure.status,
          headers: { 'content-type': 'application/json', ...failure.headers },
          body: JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'fake: over the limit' } }),
        });
      }
      const hold = holds.get(provider);
      if (hold) {
        holds.delete(provider);
        hold.arrived(seen);
        await hold.released;
        // The wallet may have given up on it meanwhile.
        await HANDLERS[provider](route, seen, keys).catch(() => {});
        return;
      }
      await HANDLERS[provider](route, seen, keys);
    },
  );
  return fakes;
}
