import type { ProviderId } from '../types.js';
import type { ModelFamily } from '../models.js';
import type { Dialect } from './types.js';
import { PROVIDERS } from '../providers.js';
import { getAdapter, hasAdapter } from './adapter.js';
import { needsResponsesApi, servesResponses } from './adapters/openai-models.js';
import { resolveProviderBaseUrl } from '../proxy-utils.js';

/**
 * Translation family detection.
 *
 * The translation layer reasons about provider *families* — sets of providers
 * that speak the same API dialect. Two providers in the same family can
 * substitute for each other byte-for-byte (modulo auth). Two providers in
 * different families need translation in between.
 *
 * All four supported families are wired in: anthropic, openai, gemini, cohere.
 * Adding a new provider that speaks an existing dialect is a one-line change
 * to the relevant provider set; adding a new family requires writing an
 * adapter (see adapter.ts) and appending it here.
 */

const FAMILY_PROVIDERS: Record<ModelFamily, ReadonlySet<ProviderId>> = {
  anthropic: new Set<ProviderId>(['anthropic']),
  openai: new Set<ProviderId>([
    'openai',
    'azure_openai',
    'groq',
    'together',
    'deepseek',
    'xai',
    'perplexity',
    'fireworks',
    'openrouter',
    'mistral',
    // Local OpenAI-compatible servers. They work as routing destinations
    // (the credential's loopback base URL is used, see rewriteProxyUrl), but
    // auto-routing never picks them: there is no model routing could name
    // for them (see autoRouteModelFor in routing.ts). Nor does it send a
    // request meant for one to another provider: only a group does that.
    'ollama',
    'lm_studio',
  ]),
  gemini: new Set<ProviderId>(['gemini']),
  cohere: new Set<ProviderId>(['cohere']),
};

/**
 * Map a provider id to its translation family. Returns null for providers
 * outside any known family — translation cannot be performed when either
 * side returns null.
 */
export function familyOf(providerId: ProviderId): ModelFamily | null {
  for (const family of Object.keys(FAMILY_PROVIDERS) as ModelFamily[]) {
    if (FAMILY_PROVIDERS[family].has(providerId)) return family;
  }
  return null;
}

/**
 * Should the request from `srcProviderId` to `dstProviderId` be translated?
 *
 * True iff:
 *  - both providers are in known families
 *  - both families have registered adapters
 *  - the families differ (same family = pass-through)
 */
export function shouldTranslate(
  srcProviderId: ProviderId,
  dstProviderId: ProviderId,
): boolean {
  const src = familyOf(srcProviderId);
  if (!src || !hasAdapter(src)) return false;
  const dst = familyOf(dstProviderId);
  if (!dst || !hasAdapter(dst)) return false;
  return src !== dst;
}

/**
 * True iff both providers are in a known family AND share the same family.
 *
 * Used by the routing resolver to detect *same-family swaps* — two providers
 * with the same wire format but different endpoints/credentials (e.g. the app
 * SDK targets Groq, the user's group routes to OpenAI). Same-family swaps
 * skip translation entirely and only need: URL rewrite, credential swap,
 * body model substitution.
 */
export function sameFamily(
  srcProviderId: ProviderId,
  dstProviderId: ProviderId,
): boolean {
  const src = familyOf(srcProviderId);
  if (!src) return false;
  return src === familyOf(dstProviderId);
}

/**
 * The API a request to `url` is written for: the family's usual one, or
 * OpenAI's Responses API by its path. Null for a provider outside every family.
 */
export function dialectOfRequest(providerId: ProviderId, url: string | undefined): Dialect | null {
  const family = familyOf(providerId);
  if (family !== 'openai' || !url || !hasAdapter('openai-responses')) return family;
  return getAdapter('openai-responses').matchesChatEndpoint(url) ? 'openai-responses' : family;
}

/** A request as routing sees it: who it was for, where it goes, and the app's own URL and body. */
export interface RoutedRequest {
  srcProviderId: ProviderId;
  dstProviderId: ProviderId;
  dstModel: string;
  url?: string;
  body?: string;
}

/**
 * The API a routed request goes out on. A Responses app stays on Responses
 * where the destination serves it; everything else uses the family's usual
 * API, unless OpenAI serves the request only on Responses (needsResponsesApi).
 */
export function dialectForDestination(request: RoutedRequest): Dialect | null {
  const { srcProviderId, dstProviderId, dstModel, url, body } = request;
  const family = familyOf(dstProviderId);
  if (family !== 'openai') return family;
  if (
    dialectOfRequest(srcProviderId, url) === 'openai-responses' &&
    (servesResponses(dstProviderId) || srcProviderId === dstProviderId)
  ) {
    return 'openai-responses';
  }
  return needsResponsesApi(dstModel, dstProviderId, requestTraits(body)) ? 'openai-responses' : family;
}

function requestTraits(body: string | undefined): { tools: boolean; reasoningOff: boolean } {
  try {
    const parsed = JSON.parse(body ?? '') as { tools?: unknown; reasoning_effort?: unknown } | null;
    return { tools: Array.isArray(parsed?.tools) && parsed.tools.length > 0, reasoningOff: parsed?.reasoning_effort === 'none' };
  } catch {
    return { tools: false, reasoningOff: false };
  }
}

/**
 * Whether a Chat Completions request, moved to another model of that API,
 * names stop sequences the model doesn't take. The reply then has to be read
 * to be ended there. Not for a model the app chose itself, nor for what
 * reading the reply would lose (several answers, custom tools): the provider
 * answers those.
 */
function hasStopsToCut({ dstModel, dstProviderId, body }: RoutedRequest): boolean {
  if (!body?.includes('"stop"')) return false;
  const adapter = getAdapter('openai');
  try {
    const { model, tools } = JSON.parse(body) as { model?: unknown; tools?: unknown };
    if (model === dstModel) return false;
    if (Array.isArray(tools) && tools.some((t: { type?: unknown } | null) => t?.type !== 'function')) return false;
    const { stopSequences: stops = [], n = 1 } = adapter.parseRequest(body);
    return n <= 1 && adapter.acceptedStopSequences({ dstModel, dstProviderId }, stops).length < stops.length;
  } catch {
    // Not a request; the provider says what is wrong with it.
    return false;
  }
}

/**
 * Whether a routed chat request has to be translated: the app's API and the
 * destination's differ. True across families, and within OpenAI's when one
 * side speaks Responses and the other Chat Completions, or when the model
 * refuses the app's stop sequences (see hasStopsToCut).
 */
export function needsTranslation(request: RoutedRequest): boolean {
  const src = dialectOfRequest(request.srcProviderId, request.url);
  const dst = dialectForDestination(request);
  if (!src || !dst || !hasAdapter(src) || !hasAdapter(dst)) return false;
  if (src === dst && !(src === 'openai' && hasStopsToCut(request))) return false;
  // Embeddings and the like have no translation, and no other API to go to.
  return !request.url || getAdapter(src).matchesChatEndpoint(request.url);
}

/**
 * Check whether a URL targets the canonical chat endpoint for the given
 * family (for OpenAI's, either of its two). Translation only handles the chat surface — embeddings, audio,
 * file uploads, etc. cannot be translated and should hard-fail rather than
 * silently route somewhere broken.
 */
export function isChatCompletionsEndpoint(family: ModelFamily, url: string): boolean {
  if (!hasAdapter(family)) return false;
  if (family === 'openai' && hasAdapter('openai-responses') && getAdapter('openai-responses').matchesChatEndpoint(url)) return true;
  return getAdapter(family).matchesChatEndpoint(url);
}

/**
 * `base` with `path` after it. A server's address is often saved with the
 * start of the path in it (LM Studio shows `http://localhost:1234/v1`), which
 * then isn't put there twice.
 */
function joinWithoutRepeat(base: string, path: string): string {
  const start = base.indexOf('/', base.indexOf('://') + 3);
  const own = start === -1 ? '' : base.slice(start);
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (own.endsWith(path.slice(0, end))) return `${base}${path.slice(end)}`;
  }
  return `${base}${path}`;
}

/**
 * Rewrite a proxy request URL to target the destination provider's canonical
 * chat endpoint. The source URL was constructed by the SDK against the source
 * provider's base URL; we replace it with a destination URL built from the
 * destination adapter's own rules (which for gemini means putting the model
 * in the path and switching the method on `stream`).
 *
 * `dialect` is the API it goes out on, when not the family's usual one.
 *
 * Returns null if the destination provider isn't registered, its family has
 * no adapter, or the family can't build a URL for the given inputs.
 */
export function rewriteProxyUrl(
  dstProviderId: ProviderId,
  model: string,
  stream: boolean,
  overrideBaseUrl?: string,
  dialect?: Dialect,
): string | null {
  const provider = PROVIDERS[dstProviderId];
  if (!provider) return null;
  const family = familyOf(dstProviderId);
  if (!family || !hasAdapter(family)) return null;

  // Fixed-host providers always use their registered base URL. Providers
  // without one (Azure OpenAI, Ollama, LM Studio) need the credential's
  // baseUrl, and only a safe one (see resolveProviderBaseUrl).
  const rawBase = resolveProviderBaseUrl(dstProviderId, overrideBaseUrl);
  if (!rawBase) return null;
  const base = rawBase.replace(/\/$/, '');
  // Providers that diverge from the openai adapter's default chat path
  // (`/v1/chat/completions`) declare the real path via chatPath — e.g. groq
  // uses `/openai/v1/chat/completions`, fireworks uses `/inference/v1/...`.
  const responses = dialect === 'openai-responses' && family === 'openai';
  if (provider.chatPath) {
    // The same prefix for both of OpenAI's APIs: /openai/v1/responses on Azure.
    const path = responses ? provider.chatPath.replace(/chat\/completions$/, 'responses') : provider.chatPath;
    return provider.requiresCustomBaseUrl ? joinWithoutRepeat(base, path) : `${base}${path}`;
  }
  return getAdapter(responses ? dialect : family).buildChatUrl(base, model, stream);
}
