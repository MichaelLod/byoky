import type { RequestLogEntry, TokenAllowance, CapabilitySet } from './types.js';
import { PROVIDERS } from './providers.js';

/**
 * Providers whose upstream is a user-run local server (Ollama, LM Studio).
 * For these we allow `http://` — but only when the hostname is a loopback
 * address, to prevent a malicious credential from pointing at an arbitrary
 * internal host.
 */
const LOCAL_HTTP_PROVIDERS = new Set(['ollama', 'lm_studio']);

/** Whether `providerId` is a user-run local server (Ollama, LM Studio). */
export function isLocalServerProvider(providerId: string): boolean {
  return LOCAL_HTTP_PROVIDERS.has(providerId);
}

/**
 * localhost, 127.0.0.1 and IPv6 [::1]. The iOS and Android wallets accept
 * the same three (tests/vectors/local-server-urls.json), so a credential
 * made here works on every wallet.
 */
function isLoopbackHost(hostname: string): boolean {
  // URL.hostname keeps the brackets on IPv6 literals.
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

function isAllowedProtocol(providerId: string, u: URL): boolean {
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:' && LOCAL_HTTP_PROVIDERS.has(providerId) && isLoopbackHost(u.hostname)) {
    return true;
  }
  return false;
}

/**
 * The upstream base URL to use for a provider, given an optional
 * per-credential override.
 *
 * Fixed-host providers (Anthropic, OpenAI, …) always use their registered
 * base URL and the override is ignored: a tampered or imported credential
 * must not be able to send prompts and the API key somewhere else.
 *
 * `requiresCustomBaseUrl` providers (Azure OpenAI, Ollama, LM Studio) have no
 * fixed host, so the override is required. It must be https, or http to a
 * loopback host for local providers, and may not carry credentials, a query
 * or a fragment. Returns null when there is no usable base URL.
 */
export function resolveProviderBaseUrl(
  providerId: string,
  overrideBaseUrl?: string,
): string | null {
  const provider = PROVIDERS[providerId];
  if (!provider) return null;
  if (!provider.requiresCustomBaseUrl) return provider.baseUrl;
  if (!overrideBaseUrl) return null;
  try {
    const base = new URL(overrideBaseUrl);
    if (!isAllowedProtocol(providerId, base)) return null;
    if (base.username || base.password || base.search || base.hash) return null;
    return overrideBaseUrl;
  } catch {
    return null;
  }
}

/**
 * Validate that a proxy request URL targets the provider's base URL, as
 * resolved by resolveProviderBaseUrl. Prevents API key exfiltration by
 * rejecting requests to arbitrary domains.
 *
 * `overrideBaseUrl` is the credential's own base URL. It only counts for
 * `requiresCustomBaseUrl` providers (and is required there); fixed-host
 * providers are always checked against their registered origin.
 */
export function validateProxyUrl(
  providerId: string,
  url: string,
  overrideBaseUrl?: string,
): boolean {
  const baseUrl = resolveProviderBaseUrl(providerId, overrideBaseUrl);
  if (!baseUrl) return false;
  try {
    const target = new URL(url);
    if (!isAllowedProtocol(providerId, target)) return false;
    return target.origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Path segments that mark provider-side storage or account management (files,
 * batches, fine-tunes, assistants, org admin, key provisioning). An approved
 * app may only make inference calls; these would let it read data other apps
 * stored under the same key, or change the account. The iOS and Android
 * wallets carry identical copies of this rule.
 */
const BLOCKED_PATH_SEGMENTS = new Set([
  'files', 'upload', 'uploads', 'batches', 'batch', 'fine_tuning', 'fine-tunes', 'fine_tunes',
  'assistants', 'threads', 'vector_stores', 'organization', 'organizations', 'admin', 'projects',
  'evals', 'containers', 'cachedcontents', 'realtime', 'keys', 'api_keys', 'invites', 'users', 'webhooks',
]);

/**
 * Whether a response with no readable usage should be charged an estimate:
 * only text generation (chat, completions, messages, responses) is, and only
 * when the reply is JSON or SSE. Embeddings, images, audio and the like would
 * be wildly overcharged by a bytes-based guess, and local servers bill
 * nothing. The iOS and Android wallets apply the same rule.
 */
export function shouldEstimateUsage(upstreamProviderId: string, appUrl: string, contentType: string): boolean {
  if (LOCAL_HTTP_PROVIDERS.has(upstreamProviderId)) return false;
  const type = contentType.toLowerCase();
  if (!type.includes('json') && !type.includes('text/event-stream')) return false;
  return isGenerationUrl(appUrl);
}

/**
 * The path of `url` as the provider reads it, or null: servers decode
 * %-escapes, so `/v1/chat/%63ompletions` is `/v1/chat/completions`.
 */
function decodedPath(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
}

/** Whether `url` generates text: the replies that report the tokens they used. */
export function isGenerationUrl(url: string): boolean {
  const path = decodedPath(url);
  if (path === null) return false;
  if (/:(stream)?[Gg]enerateContent$/.test(path)) return true;
  const segments = path.toLowerCase().split('/').filter((s) => s.length > 0);
  return GENERATION_PATH_SUFFIXES.some((suffix) => endsWithSegments(segments, suffix));
}

const GENERATION_PATH_SUFFIXES = [
  'chat/completions', 'completions', 'responses', 'responses/compact', 'messages', 'chat', 'complete', 'generate',
].map((s) => s.split('/'));

const TOKEN_COUNT_PATH_SUFFIXES = ['messages/count_tokens', 'responses/input_tokens'].map((s) => s.split('/'));

/**
 * Whether a group's pinned model applies to a request to `url` (the URL the
 * app called): text generation and token counting, the endpoints that take
 * the chat models a group pins. Embeddings, moderation, audio, images,
 * rerank, Mistral's fill-in-the-middle and Gemini's embedContent take
 * models of their own kind, which a pinned chat model would only get
 * refused, so they keep the app's model. The iOS and Android wallets apply
 * the same rule where the bundled core can't.
 */
export function isModelPinnableRequest(url: string): boolean {
  const segments = (decodedPath(url) ?? '').toLowerCase().split('/').filter((s) => s.length > 0);
  if (endsWithSegments(segments, ['fim', 'completions'])) return false;
  return isGenerationUrl(url) || isTokenCountUrl(url);
}

function isTokenCountUrl(url: string): boolean {
  const path = decodedPath(url) ?? '';
  if (/:countTokens$/.test(path)) return true;
  const segments = path.toLowerCase().split('/').filter((s) => s.length > 0);
  return TOKEN_COUNT_PATH_SUFFIXES.some((suffix) => endsWithSegments(segments, suffix));
}

/** Whether no provider charges for the request: reading its model list, or counting a prompt's tokens. */
export function isFreeRequest(method: string, url: string): boolean {
  if (method.toUpperCase() === 'POST') return isTokenCountUrl(url);
  if (method.toUpperCase() !== 'GET') return false;
  const segments = (decodedPath(url) ?? '').toLowerCase().split('/').filter((s) => s.length > 0);
  return segments.at(-1) === 'models' || segments.at(-2) === 'models';
}

/** A request as it goes to a provider. */
export interface SentRequest {
  method: string;
  url: string;
  body?: string;
  /** Set for a body that isn't text: it is encoded, and says nothing here. */
  bodyEncoding?: 'base64' | 'formdata';
}

/**
 * The model a request is for. Gemini's own API names it in the path
 * (`/v1beta/models/{model}:generateContent`) and goes by that, whatever the
 * body says; the others name it in the body.
 */
export function requestedModel({ url, body, bodyEncoding }: Pick<SentRequest, 'url' | 'body' | 'bodyEncoding'>): string | undefined {
  const inPath = /\/([^/:]+):[A-Za-z]+$/.exec(decodedPath(url) ?? '');
  if (inPath) return inPath[1];
  if (!body || bodyEncoding) return undefined;
  try {
    const { model } = JSON.parse(body) as { model?: unknown };
    return typeof model === 'string' && model ? model : undefined;
  } catch {
    return undefined;
  }
}

/** Gemini's `models/{model}:{action}` inference actions. */
const GEMINI_POST_ACTIONS = new Set([
  'generateContent', 'streamGenerateContent', 'countTokens', 'embedContent', 'batchEmbedContents',
]);

/** Trailing path segments of the inference endpoints, across provider dialects. */
const POST_PATH_SUFFIXES = [
  'chat/completions', 'completions', 'responses', 'responses/input_tokens', 'embeddings', 'moderations',
  'audio/speech', 'audio/transcriptions', 'audio/translations', 'images/generations', 'images/edits',
  'images/variations', 'messages', 'messages/count_tokens', 'complete', 'chat', 'embed', 'rerank',
  'generate', 'api/show',
].map((s) => s.split('/'));

function endsWithSegments(segments: string[], suffix: string[]): boolean {
  if (suffix.length > segments.length) return false;
  const offset = segments.length - suffix.length;
  return suffix.every((s, i) => segments[offset + i] === s);
}

/**
 * Whether an app may make this request through the wallet: GET only for model
 * listing, POST only to inference endpoints, nothing else (no DELETE, no
 * files, batches or account management). Only the path is checked; the
 * origin is validateProxyUrl's job.
 */
export function isAllowedProxyRequest(method: string, url: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  // Upstream servers decode %-escapes, so /v1/%74hreads must count as
  // /v1/threads. A segment that doesn't decode is refused outright.
  // A decoded segment holding a separator (%2F, %5C, %3B) would split
  // differently upstream, so it's refused too.
  let raw: string[];
  try {
    raw = path.split('/').filter((s) => s.length > 0).map((s) => decodeURIComponent(s));
  } catch {
    return false;
  }
  if (raw.some((s) => /[/\\;]/.test(s) || s === '.' || s === '..')) return false;
  const segments = raw.map((s) => s.toLowerCase());
  if (segments.some((s) => BLOCKED_PATH_SEGMENTS.has(s))) return false;

  switch (method.toUpperCase()) {
    case 'GET': {
      const n = segments.length;
      if (n >= 1 && segments[n - 1] === 'models') return true;
      if (n >= 2 && segments[n - 2] === 'models' && !segments[n - 1].includes(':')) return true;
      return endsWithSegments(segments, ['api', 'tags']) || endsWithSegments(segments, ['api', 'version']);
    }
    case 'POST': {
      const last = raw[raw.length - 1] ?? '';
      const colon = last.lastIndexOf(':');
      if (colon !== -1 && GEMINI_POST_ACTIONS.has(last.slice(colon + 1))) return true;
      return POST_PATH_SUFFIXES.some((suffix) => endsWithSegments(segments, suffix));
    }
    default:
      return false;
  }
}

/**
 * Allow-list of forwardable client header names (lowercase). Anything not on
 * this list is dropped before we hit the upstream provider.
 *
 * Why an allow-list and not a deny-list:
 *   - Hop-by-hop headers (`host`, `connection`, `transfer-encoding`, `te`,
 *     `upgrade`, `proxy-authorization`) must never traverse a proxy — and
 *     transfer-encoding mismatched with content-length is a classic request-
 *     smuggling vector against any upstream that disagrees with our parser.
 *   - `cookie` would carry session state into the provider's logs.
 *   - SDK telemetry / browser-fetch metadata (`x-stainless-*`, `sec-fetch-*`,
 *     `origin`, `referer`) leaks the real client environment to providers
 *     and frequently triggers their bot-detection middleware.
 *   - `authorization` / `x-api-key` / `api-key` are the SDK's *fake* session
 *     keys; the real ones are injected below.
 *
 * Auth-related headers and content-length are added back below by the
 * provider-specific branches and by fetch() itself.
 */
const FORWARDABLE_HEADERS = new Set([
  'content-type',
  'accept',
  // Anthropic
  'anthropic-version',
  'anthropic-beta',
  'anthropic-dangerous-direct-browser-access',
  'x-app',
  'user-agent',
  // Cohere
  'x-client-name',
  // OpenAI
  'openai-organization',
  'openai-project',
  'openai-beta',
  // Google
  'x-goog-api-client',
]);

/**
 * Upstream response headers an app never gets. Some name the account behind
 * the key (OpenAI's organization and project, Anthropic's organization id),
 * which any connected app could read to link the same user across sites and
 * sessions; the rest are server, tracing and cookie headers. Everything else
 * is passed on: SDKs read the content type, the request ids and the retry
 * and rate-limit headers. The iOS and Android wallets strip the same set
 * (tests/vectors/response-headers.json).
 */
export const STRIPPED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  'openai-organization',
  'openai-project',
  'anthropic-organization-id',
  'server',
  'x-cloud-trace-context',
  'set-cookie',
  'set-cookie2',
  'alt-svc',
  'via',
]);

/**
 * An upstream response's headers as an app may see them: names in lower
 * case, without STRIPPED_RESPONSE_HEADERS.
 */
export function filterResponseHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!STRIPPED_RESPONSE_HEADERS.has(lower)) out[lower] = value;
  }
  return out;
}

/**
 * Reject header values containing CR/LF/NUL — defense against header injection
 * smuggled through arbitrary string values. undici already rejects these,
 * but explicit + early is cheaper than discovering it inside fetch().
 */
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || code === 0x00) return true;
  }
  return false;
}

/**
 * Build the real auth headers for a provider API request.
 * Strips any fake session-key headers and injects the real API key.
 */
export function buildHeaders(
  providerId: string,
  requestHeaders: Record<string, string>,
  apiKey: string,
): Record<string, string> {
  // Allow-list: only known-safe headers are forwarded. Everything else (host,
  // cookie, transfer-encoding, x-stainless-*, sec-fetch-*, origin, referer,
  // proxy-authorization, content-length, ...) is dropped silently. fetch()
  // recomputes content-length from the actual body it sends, and the auth
  // headers are injected in the provider-specific branches below.
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(requestHeaders)) {
    if (typeof value !== 'string') continue;
    const lower = key.toLowerCase();
    if (!FORWARDABLE_HEADERS.has(lower)) continue;
    if (hasControlChars(value)) continue;
    headers[lower] = value;
  }

  if (providerId === 'anthropic') {
    // Strip betas that opt the request into a paid tier the key probably
    // can't bill against: tools like Hermes attach context-1m-2025-08-07 to
    // everything, which routes ALL requests through long-context billing. A
    // basic key then gets a 400 ("long context beta is not yet available for
    // this subscription") even when the request is well under 200K tokens.
    const incompatibleBetas = new Set(['context-1m-2025-08-07']);
    if (headers['anthropic-beta']) {
      const filtered = headers['anthropic-beta']
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && !incompatibleBetas.has(s));
      if (filtered.length > 0) {
        headers['anthropic-beta'] = filtered.join(',');
      } else {
        delete headers['anthropic-beta'];
      }
    }

    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = headers['anthropic-version'] ?? '2023-06-01';
    // Always opt in: Anthropic flags any browser-origin request signature
    // and 401s without this, even though our service-worker proxy isn't
    // actually exposing the key to the page.
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (providerId === 'azure_openai') {
    headers['api-key'] = apiKey;
  } else if (providerId === 'gemini') {
    // Google AI Studio accepts x-goog-api-key OR ?key= query param. The
    // header is safer (query params get sanitized out of logs).
    headers['x-goog-api-key'] = apiKey;
  } else if (providerId === 'ollama' || providerId === 'lm_studio') {
    // Local servers run unauthenticated by default. If the user did supply
    // a key (LM Studio can be configured with one), forward it as Bearer.
    if (apiKey) headers['authorization'] = `Bearer ${apiKey}`;
  } else {
    headers['authorization'] = `Bearer ${apiKey}`;
  }

  return headers;
}

/**
 * Parse the model name from a request body (JSON).
 */
const MAX_BODY_PARSE_SIZE = 10_485_760; // 10 MB

/**
 * Inspect a request body and return the set of advanced capabilities it uses.
 *
 * Used by the request logger to record per-request capability fingerprints,
 * which the popup later aggregates by app to surface drag-time warnings when
 * a user is about to route an app to a model that lacks one of those
 * capabilities.
 *
 * Inspects the body shape generously: tries both Anthropic and OpenAI shapes
 * since either dialect may be on the wire (the source-side body is what we
 * inspect, before any translation).
 */
export function detectRequestCapabilities(body?: string): CapabilitySet {
  const empty: CapabilitySet = {
    tools: false,
    vision: false,
    structuredOutput: false,
    reasoning: false,
  };
  if (!body || body.length > MAX_BODY_PARSE_SIZE) return empty;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return empty;
  }

  const out: CapabilitySet = { ...empty };

  // tools[] is the same key in both Anthropic and OpenAI dialects. Codex
  // declares its own inside the conversation (OpenAI's Responses API).
  const input = (Array.isArray(parsed.input) ? parsed.input : []) as Array<{ type?: unknown; content?: unknown } | null>;
  if ((Array.isArray(parsed.tools) && parsed.tools.length > 0) || input.some((item) => item?.type === 'additional_tools')) {
    out.tools = true;
  }

  // OpenAI structured output: response_format with json_schema (not just json_object).
  const rf = parsed.response_format as { type?: string; json_schema?: unknown } | undefined;
  if (rf && typeof rf === 'object' && rf.type === 'json_schema') {
    out.structuredOutput = true;
  }
  // The same constraint in the other dialects: Cohere's json_schema (inside
  // json_object), Gemini's responseSchema/responseJsonSchema, Claude's
  // output_config.format, OpenAI's Responses API's text.format.
  const gc = (parsed.generationConfig ?? parsed.generation_config) as Record<string, unknown> | undefined;
  const format = ((parsed.output_config ?? parsed.text) as { format?: { type?: unknown } } | undefined)?.format;
  if (
    (rf && typeof rf === 'object' && rf.type === 'json_object' && rf.json_schema != null) ||
    (gc && typeof gc === 'object' &&
      (gc.responseSchema ?? gc.response_schema ?? gc.responseJsonSchema ?? gc.response_json_schema) != null) ||
    (format && typeof format === 'object' && format.type === 'json_schema')
  ) {
    out.structuredOutput = true;
  }

  // Anthropic extended thinking is opted-in via the `thinking` field.
  if (parsed.thinking != null) {
    out.reasoning = true;
  }

  // Vision: walk messages[] looking for image/image_url content blocks.
  const messages = Array.isArray(parsed.messages) ? parsed.messages : input;
  if (messages.length > 0) {
    outer: for (const msg of messages) {
      const content = (msg as { content?: unknown })?.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        const type = (block as { type?: unknown }).type;
        if (type === 'image' || type === 'image_url' || type === 'input_image') {
          out.vision = true;
          break outer;
        }
      }
    }
  }

  return out;
}

export function parseModel(body?: string): string | undefined {
  if (!body || body.length > MAX_BODY_PARSE_SIZE) return undefined;
  try {
    const parsed = JSON.parse(body);
    return parsed.model ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Providers that require `stream_options: { include_usage: true }` to report
 * token usage in streaming (SSE) responses. Without this flag their streaming
 * chunks never contain a `usage` object and we record 0 tokens.
 */
const STREAM_USAGE_PROVIDERS = new Set([
  'openai',
  'azure_openai',
  'together',
  'deepseek',
]);

/**
 * Inject `stream_options.include_usage` into the request body for providers
 * that don't report token usage in streaming responses by default.
 * Returns the (possibly modified) body string. No-ops for non-JSON or
 * non-streaming requests, and for OpenAI's Responses API (told by its `input`,
 * or a stored prompt's object): it always reports usage, and refuses the
 * field (400 "Unknown parameter: 'stream_options.include_usage'", live
 * 2026-12-23).
 */
export function injectStreamUsageOptions(
  providerId: string,
  body?: string,
): string | undefined {
  if (!body || !STREAM_USAGE_PROVIDERS.has(providerId)) return body;
  try {
    const parsed = JSON.parse(body);
    const responses = parsed.input !== undefined || (typeof parsed.prompt === 'object' && !Array.isArray(parsed.prompt));
    if (!responses && parsed.stream === true && !parsed.stream_options?.include_usage) {
      parsed.stream_options = { ...parsed.stream_options, include_usage: true };
      return JSON.stringify(parsed);
    }
  } catch {
    // not JSON — return as-is
  }
  return body;
}

/**
 * Parse token usage from a provider API response body.
 * Handles both regular JSON responses and SSE streaming responses.
 */
export function parseUsage(
  providerId: string,
  body: string,
): TokenUsage | undefined {
  try {
    // For streaming responses (SSE), try to find usage in the last data chunk.
    // SSE frames start a line with "data: "; a JSON reply merely containing
    // that text (e.g. "metadata: …" in the model's output) is not a stream.
    if (/^data: /m.test(body)) {
      const lines = body.split('\n').filter((l) => l.startsWith('data: ') && !l.includes('[DONE]'));

      // Anthropic streaming: input_tokens is in message_start.message.usage,
      // output_tokens is in message_delta.usage — combine both.
      if (providerId === 'anthropic') {
        let inputTokens: number | undefined;
        let outputTokens: number | undefined;
        let cached: CacheParts = {};
        for (const line of lines) {
          try {
            const parsed = JSON.parse(line.replace('data: ', ''));
            if (parsed.type === 'message_start') {
              const u = (parsed.message as Record<string, unknown>)?.usage as Record<string, number> | undefined;
              if (u?.input_tokens != null) {
                inputTokens = anthropicInputTokens(u);
                cached = anthropicCacheParts(u);
              }
            } else if (parsed.type === 'message_delta') {
              const u = parsed.usage as Record<string, number> | undefined;
              if (u?.output_tokens != null) outputTokens = u.output_tokens;
            }
          } catch { continue; }
        }
        if (inputTokens != null && outputTokens != null) {
          return sanitizeTokenCounts(inputTokens, outputTokens, cached);
        }
        return undefined;
      }

      // Gemini streaming (?alt=sse): each frame is a full GenerateContentResponse.
      // usageMetadata typically appears on the last frame.
      if (providerId === 'gemini') {
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const parsed = JSON.parse(lines[i].replace('data: ', ''));
            const usage = extractUsageFromParsed('gemini', parsed);
            if (usage) return usage;
          } catch {
            continue;
          }
        }
        return undefined;
      }

      // Cohere streaming: usage is on the final `message-end` frame under
      // `delta.usage.tokens`.
      if (providerId === 'cohere') {
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const parsed = JSON.parse(lines[i].replace('data: ', ''));
            if (parsed.type === 'message-end') {
              const tokens = parsed.delta?.usage?.tokens as
                | { input_tokens?: number; output_tokens?: number }
                | undefined;
              if (tokens?.input_tokens != null && tokens.output_tokens != null) {
                return sanitizeTokenCounts(tokens.input_tokens, tokens.output_tokens);
              }
            }
          } catch { continue; }
        }
        return undefined;
      }

      // OpenAI-compatible streaming: last chunk may include usage
      for (let i = lines.length - 1; i >= 0; i--) {
        const json = lines[i].replace('data: ', '');
        try {
          const parsed = JSON.parse(json);
          const usage = extractUsageFromParsed(providerId, parsed);
          if (usage) return usage;
        } catch {
          continue;
        }
      }
      return undefined;
    }

    const parsed = JSON.parse(body);
    return extractUsageFromParsed(providerId, parsed);
  } catch {
    return undefined;
  }
}

/**
 * Tokens a reply reports. `inputTokens` is the whole prompt, cached or not:
 * what limits count. The parts of it that were read from the provider's cache
 * or written to it are named only for the price, and only when there are any.
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  /** Written for the short time (see ModelPrice.cacheWrite). */
  cacheWriteTokens?: number;
  /** ... and for the long one. */
  cacheWriteLongTokens?: number;
}

type CacheParts = Omit<TokenUsage, 'inputTokens' | 'outputTokens'>;

function sanitizeTokenCounts(input: number, output: number, cached: CacheParts = {}): TokenUsage | undefined {
  const i = Math.max(0, Math.floor(input));
  const o = Math.max(0, Math.floor(output));
  if (!Number.isFinite(i) || !Number.isFinite(o)) return undefined;
  const usage: TokenUsage = { inputTokens: i, outputTokens: o };
  // Never more parts than there is prompt, whatever a provider reports.
  let left = i;
  for (const part of ['cacheReadTokens', 'cacheWriteTokens', 'cacheWriteLongTokens'] as const) {
    const n = Math.min(Math.floor(tokenCount(cached[part])), left);
    if (n > 0) usage[part] = n;
    left -= n;
  }
  return usage;
}

function tokenCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** Anthropic: the cached parts next to `input_tokens`, writes split by how long they last. */
function anthropicCacheParts(usage: Record<string, unknown>): CacheParts {
  const split = usage.cache_creation as Record<string, unknown> | undefined;
  const long = tokenCount(split?.ephemeral_1h_input_tokens);
  return {
    cacheReadTokens: tokenCount(usage.cache_read_input_tokens),
    cacheWriteTokens: Math.max(0, tokenCount(usage.cache_creation_input_tokens) - long),
    cacheWriteLongTokens: long,
  };
}

/** OpenAI, both APIs: the cached parts, which its prompt count includes. GPT-6 charges for writes. */
function openAICacheParts(details: unknown): CacheParts {
  const d = (details ?? {}) as Record<string, unknown>;
  const split = d.cache_write_tokens_details as Record<string, unknown> | undefined;
  const long = tokenCount(split?.ttl_12h_tokens);
  return {
    cacheReadTokens: tokenCount(d.cached_tokens),
    cacheWriteTokens: Math.max(0, tokenCount(d.cache_write_tokens) - long),
    cacheWriteLongTokens: long,
  };
}

/**
 * Anthropic reports prompt-cache reads and writes apart from input_tokens.
 * They're still prompt tokens the app sent, and an allowance that ignored
 * them could be run down almost for free with large cached prompts. The iOS
 * and Android wallets count them the same way.
 */
function anthropicInputTokens(usage: Record<string, number>): number {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return n(usage.input_tokens) + n(usage.cache_creation_input_tokens) + n(usage.cache_read_input_tokens);
}

/** Extract token usage from a parsed provider response object. */
export function extractUsageFromParsed(
  providerId: string,
  parsed: Record<string, unknown>,
): TokenUsage | undefined {
  // Anthropic: { usage: { input_tokens, output_tokens } }
  if (providerId === 'anthropic') {
    const usage = parsed.usage as Record<string, number> | undefined;
    if (usage?.input_tokens != null && usage?.output_tokens != null) {
      return sanitizeTokenCounts(anthropicInputTokens(usage), usage.output_tokens, anthropicCacheParts(usage));
    }
  }

  // Gemini: { usageMetadata: { promptTokenCount, candidatesTokenCount } }
  if (providerId === 'gemini') {
    const meta = parsed.usageMetadata as Record<string, number> | undefined;
    if (meta?.promptTokenCount != null) {
      // thoughtsTokenCount is charged separately on thinking-enabled models;
      // roll it into output tokens so billing adds up.
      const thoughts = meta.thoughtsTokenCount ?? 0;
      return sanitizeTokenCounts(
        meta.promptTokenCount,
        (meta.candidatesTokenCount ?? 0) + thoughts,
        { cacheReadTokens: tokenCount(meta.cachedContentTokenCount) },
      );
    }
  }

  // Cohere v2: { usage: { tokens: { input_tokens, output_tokens } } }
  if (providerId === 'cohere') {
    const usage = parsed.usage as
      | { tokens?: { input_tokens?: number; output_tokens?: number } }
      | undefined;
    if (usage?.tokens?.input_tokens != null && usage.tokens.output_tokens != null) {
      return sanitizeTokenCounts(usage.tokens.input_tokens, usage.tokens.output_tokens);
    }
  }

  // Groq streaming: usage is nested under x_groq.usage instead of top-level usage
  if (providerId === 'groq') {
    const xGroq = parsed.x_groq as Record<string, unknown> | undefined;
    if (xGroq?.usage) {
      const groqUsage = xGroq.usage as Record<string, number>;
      if (groqUsage.prompt_tokens != null && groqUsage.completion_tokens != null) {
        return sanitizeTokenCounts(groqUsage.prompt_tokens, groqUsage.completion_tokens);
      }
    }
  }

  // OpenAI-compatible (openai, groq, together, deepseek, xai, perplexity, fireworks, openrouter, mistral, azure_openai):
  // { usage: { prompt_tokens, completion_tokens } }
  const usage = parsed.usage as Record<string, number> | undefined;
  if (usage?.prompt_tokens != null && usage?.completion_tokens != null) {
    return sanitizeTokenCounts(usage.prompt_tokens, usage.completion_tokens, openAICacheParts(usage.prompt_tokens_details));
  }
  // Embeddings report prompt tokens only.
  if (usage?.prompt_tokens != null && usage.completion_tokens == null && usage.input_tokens == null) {
    return sanitizeTokenCounts(usage.prompt_tokens, 0);
  }

  // OpenAI Responses API: { usage: { input_tokens, output_tokens } }, and in
  // streams the last event (response.completed, or response.incomplete for a
  // reply cut off at its limit) carries the whole response.
  const last = parsed.type === 'response.completed' || parsed.type === 'response.incomplete' || parsed.type === 'response.failed';
  const responsesUsage = (last
    ? (parsed.response as Record<string, unknown> | undefined)?.usage
    : usage) as Record<string, number> | undefined;
  if (responsesUsage?.input_tokens != null && responsesUsage?.output_tokens != null) {
    return sanitizeTokenCounts(responsesUsage.input_tokens, responsesUsage.output_tokens, openAICacheParts(responsesUsage.input_tokens_details));
  }

  return undefined;
}

/** What the check of a dollar cap goes by. */
export interface AllowanceSpend {
  /** Spent this month, with what running requests may still cost. */
  microDollars: number;
  /** What the wallet has no price for, when the request can't be priced: its model, or why. */
  unpriced?: string;
  /** The first day of the next month, as text. */
  resetsOn: string;
}

/**
 * Check whether a request is allowed given token allowances and usage history.
 * Pure computation — no storage access.
 */
export function computeAllowanceCheck(
  allowance: TokenAllowance | undefined,
  entries: Pick<RequestLogEntry, 'providerId' | 'inputTokens' | 'outputTokens'>[],
  providerId: string,
  /** Needed for an app with a monthly dollar cap. */
  spend?: AllowanceSpend,
): { allowed: boolean; reason?: string } {
  if (!allowance) return { allowed: true };

  let totalUsed = 0;
  const byProvider: Record<string, number> = {};
  for (const entry of entries) {
    const tokens = (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0);
    totalUsed += tokens;
    byProvider[entry.providerId] = (byProvider[entry.providerId] ?? 0) + tokens;
  }

  if (allowance.totalLimit != null && totalUsed >= allowance.totalLimit) {
    return { allowed: false, reason: `Token allowance exceeded for ${allowance.origin}` };
  }

  const providerLimit = allowance.providerLimits?.[providerId];
  if (providerLimit != null && (byProvider[providerId] ?? 0) >= providerLimit) {
    return { allowed: false, reason: `Token allowance for ${providerId} exceeded` };
  }

  if (allowance.monthlyLimit != null && spend) {
    if (spend.unpriced != null) {
      return {
        allowed: false,
        reason: `${allowance.origin} has a monthly dollar cap, and Byoky doesn't know the price of ${spend.unpriced}. Set a token limit instead to allow it.`,
      };
    }
    if (spend.microDollars >= allowance.monthlyLimit) {
      return {
        allowed: false,
        reason: `${allowance.origin} has reached its cap of $${(allowance.monthlyLimit / 1_000_000).toFixed(2)} for this month (estimated). It starts again on ${spend.resetsOn}.`,
      };
    }
  }

  return { allowed: true };
}
