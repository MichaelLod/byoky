/**
 * Mobile bundle entry point.
 *
 * This file is the entry for the IIFE bundle shipped to iOS / Android. It
 * wraps the translate layer's pure functions in a string-in / string-out
 * interface and assigns it to globalThis.BYOKY_TRANSLATE so the host JS
 * engine (JavaScriptCore on iOS, androidx JavaScriptSandbox / V8 on Android)
 * can call them across the native bridge.
 *
 * Neither host provides Web APIs. Android's JavaScriptSandbox has no global
 * `URL`, which core uses to vet credential base URLs and match endpoints, so
 * we install a fail-closed fallback (./url-fallback.ts) when — and only
 * when — `URL` is undefined. iOS installs its own Foundation-backed shim
 * before loading this bundle, and that one is left alone.
 *
 * The wrapper:
 *   - takes JSON-encoded TranslationContext + body strings (no native object
 *     marshaling — just strings, which both bridges handle trivially);
 *   - holds a small handle table for the stateful stream translator, since
 *     native code can't keep references to JS objects across bridge calls;
 *   - surfaces JS errors as thrown exceptions which both engines convert to
 *     native errors (NSError on iOS, RuntimeException on Android).
 *
 * Anything beyond translation stays native: HTTP, credentials, UI, storage.
 */

import {
  translateRequest as _translateRequest,
  translateResponse as _translateResponse,
  createStreamTranslator as _createStreamTranslator,
  translateErrorResponse as _translateErrorResponse,
  createTranslationContext,
  rewriteRequestModel as _rewriteRequestModel,
} from './index.js';
import { TranslationError } from './types.js';
import {
  familyOf,
  shouldTranslate as _shouldTranslate,
  sameFamily as _sameFamily,
  rewriteProxyUrl as _rewriteProxyUrl,
  dialectOfRequest,
  needsTranslation as _needsTranslation,
  isChatCompletionsEndpoint,
} from './families.js';
import { installURLFallback } from './url-fallback.js';
import { modelsForProvider, findModel } from '../models.js';
import { chatModels, modelListRequest as _modelListRequest, parseModelsList } from '../list-models.js';
import { autoRouteModelFor as _autoRouteModelFor } from '../routing.js';
import { costOf as _costOf, requestPricing as _requestPricing } from '../cost.js';
import type { TokenUsage } from '../proxy-utils.js';
import type { AuthMethod } from '../types.js';
import {
  detectRequestCapabilities as _detectRequestCapabilities,
  rewriteToolNamesForClaudeCode as _rewriteToolNamesForClaudeCode,
  injectClaudeCodeSystemPrompt as _injectClaudeCodeSystemPrompt,
  createToolNameSSERewriter as _createToolNameSSERewriter,
  rewriteToolNamesInJSONBody as _rewriteToolNamesInJSONBody,
} from '../proxy-utils.js';
import type { TranslationContext } from './types.js';

// Must run before anything calls `new URL()`. No module above uses URL at
// load time, so installing here (after the imports are evaluated) is enough.
const urlImpl: 'native' | 'fallback' = installURLFallback() ? 'fallback' : 'native';

interface StreamHandle {
  process(chunk: string): string;
  flush(): string;
}

const streams = new Map<number, StreamHandle>();
const ccRewriters = new Map<number, StreamHandle>();
let nextHandle = 1;

interface MobileBridge {
  /** Translate a request body. Throws on unrepresentable features. */
  translateRequest(ctxJson: string, body: string): string;
  /**
   * translateRequest for native code that has to tell a refusal from a
   * failure: JSON `{"body": "..."}`, or `{"error": {"code", "message"}}` for
   * a request the destination can't serve (a message written for the app,
   * as in rewriteRequestModel). Still throws on anything else.
   */
  tryTranslateRequest(ctxJson: string, body: string): string;
  /** Translate a non-streaming response body. */
  translateResponse(ctxJson: string, body: string): string;
  /** Open a stateful stream translator. Returns an integer handle. */
  createStreamTranslator(ctxJson: string): number;
  /** Process one upstream SSE chunk through a stream translator handle. */
  processStreamChunk(handle: number, chunk: string): string;
  /** Flush remaining buffered output and release the handle. */
  flushStreamTranslator(handle: number): string;
  /** Release a handle without flushing (e.g. on cancellation or error). */
  releaseStreamTranslator(handle: number): void;

  // ── Routing helpers exposed for native ProxyService routing decisions ──
  // These avoid duplicating the family→providers mapping in Swift + Kotlin.
  // The mapping changes when a new family is added, and we want one place
  // to update it (here in core), not three.

  /**
   * True iff a request from `srcProviderId` should be translated to
   * `dstProviderId`. False for same-family pairs and unknown providers.
   */
  shouldTranslate(srcProviderId: string, dstProviderId: string): boolean;

  /**
   * True iff both providers belong to the same known family — i.e. a
   * same-family swap is possible. Used by the routing resolver to decide
   * between the translation path and the (simpler) swap path.
   */
  sameFamily(srcProviderId: string, dstProviderId: string): boolean;

  /**
   * Build a JSON-encoded TranslationContext for use with translateRequest /
   * translateResponse / createStreamTranslator. Throws if either provider is
   * outside a known family — caller is expected to gate on shouldTranslate
   * first. This keeps the native side from having to know the context shape.
   *
   * `isStreaming` controls how the response/stream paths synthesize ids.
   * `requestId` is byoky's per-request id used by adapters that need to
   * generate destination-dialect ids (e.g. anthropic message ids).
   * An empty `srcModel` means the request named none: responses then carry
   * the destination's model, as in the extension.
   * `body` is the app's request, `url` the URL it called: from them comes
   * which of OpenAI's two APIs each side speaks, and what the reply has to
   * know of the request (see createTranslationContext in index.ts).
   */
  buildTranslationContext(
    srcProviderId: string,
    dstProviderId: string,
    srcModel: string,
    dstModel: string,
    isStreaming: boolean,
    requestId: string,
    body?: string,
    url?: string,
  ): string;

  /**
   * Whether a routed request that stays in its family has to be translated
   * all the same: one side speaks OpenAI's Responses API and the other Chat
   * Completions. Native code asks for a swap, and for a model its group
   * pins, with the app's own URL and body, and then takes the translation
   * path. False for anything but a chat request.
   */
  needsTranslation(srcProviderId: string, dstProviderId: string, dstModel: string, url: string, body: string): boolean;

  /**
   * The URL a translated request goes to, on the API its context
   * (buildTranslationContext) says. `overrideBaseUrl` as in rewriteProxyUrl.
   */
  rewriteTranslatedUrl(ctxJson: string, overrideBaseUrl?: string): string | null;

  /** The URL for a same-family swap, on the API the app called at `url`. */
  rewriteSwappedUrl(srcProviderId: string, url: string, dstProviderId: string, model: string, stream: boolean, overrideBaseUrl?: string): string | null;

  /**
   * Rewrite the upstream URL when routing cross-family. The SDK built the
   * source URL against the source provider's base + path; we replace it with
   * the destination provider's canonical chat endpoint, which may have a
   * different shape (e.g. gemini puts the model in the path).
   *
   * `overrideBaseUrl` lets the caller substitute the destination's host at
   * request time — required for providers without a fixed upstream host
   * (Azure OpenAI, Ollama, LM Studio). When omitted, the provider's
   * registered baseUrl is used. Pass empty string to mean "no override"
   * across the native bridge (JSC/Hermes can't express undefined cleanly).
   *
   * Returns the new URL string, or null when the destination provider isn't
   * registered or has no adapter.
   */
  rewriteProxyUrl(dstProviderId: string, model: string, stream: boolean, overrideBaseUrl?: string): string | null;

  /**
   * True iff `url` targets the chat endpoint of `providerId`'s family (the
   * only surface translation handles). False for unknown providers and for
   * URLs the host's `URL` cannot parse. Also lets native tests prove URL
   * parsing works inside the host engine.
   */
  isChatEndpoint(providerId: string, url: string): boolean;

  /**
   * Return JSON-encoded model entries for a provider, or "[]" if the
   * registry has no entries for it. Used by the routing editor to suggest
   * destination models. Each entry: `{id, displayName, contextWindow,
   * maxOutput, capabilities}`.
   */
  getModelsForProvider(providerId: string): string;

  /**
   * Return a JSON-encoded summary for a single model id, or null if the
   * model isn't in the registry. Used by the routing editor to show a
   * capability footer beneath the destination model field.
   */
  describeModel(modelId: string): string | null;

  /**
   * How to ask a provider which models a key can use, for the group editor:
   * JSON `{path, headers}`, the path relative to the provider's base URL (or
   * the credential's own). null when there is nothing to ask: Perplexity has
   * no list, and an Azure model names a deployment, which its list doesn't.
   */
  modelListRequest(providerId: string): string | null;

  /**
   * The chat models in the provider's answer, as a JSON array of
   * `{id, displayName}`, the ones Byoky knows first (see chatModels in
   * list-models.ts); null when it has none or isn't such a list, and the
   * built-in list (getModelsForProvider) is what to show.
   */
  parseModelList(providerId: string, body: string): string | null;

  /**
   * Inspect a request body and return the JSON-encoded CapabilitySet it uses
   * (tools / vision / structuredOutput / reasoning). Mobile call sites tag
   * each logged request with this so the Apps screen can warn before moving
   * an app to a group whose model lacks a capability the app has been using.
   * Mirrors `detectRequestCapabilities` in proxy-utils.
   */
  detectRequestCapabilities(body: string): string;

  /**
   * Apply Claude-Code request-shape compatibility transforms to an Anthropic
   * OAuth request body: rewrite non-PascalCase tool names to Claude-Code
   * aliases, replace the system field with the bare Claude Code prefix, and
   * relocate the original system text into the first user message wrapped in
   * <system_context>. This aligns an arbitrary framework's request shape
   * with what Claude.ai subscription setup tokens are designed to handle.
   *
   * Input: the raw request body (string). Output: JSON `{body, toolNameMap}`
   * where `toolNameMap` is the alias → original-name map that must be used
   * to rewrite tool_use.name in the response (SSE or JSON) so the upstream
   * framework sees its original names.
   *
   * Safe to call for any body: if no tools array or tools are already
   * PascalCase, toolNameMap is empty and the body is returned unchanged
   * (modulo the system prefix injection, which always fires).
   */
  prepareClaudeCodeBody(body: string): string;

  /**
   * Open a stateful SSE rewriter that translates `tool_use` block names in
   * `content_block_start` events back from Claude-Code aliases to the
   * upstream framework's original names. `mapJson` is the toolNameMap
   * returned by `prepareClaudeCodeBody`. Empty map → identity passthrough.
   * Returns an integer handle passed to `processClaudeCodeSSE` /
   * `flushClaudeCodeSSE` / `releaseClaudeCodeSSE`.
   */
  createClaudeCodeSSERewriter(mapJson: string): number;

  /** Process one upstream SSE chunk through a Claude Code rewriter handle. */
  processClaudeCodeSSE(handle: number, chunk: string): string;

  /** Flush any buffered output for a Claude Code rewriter handle and release it. */
  flushClaudeCodeSSE(handle: number): string;

  /** Release a Claude Code rewriter handle without flushing (e.g. on cancel). */
  releaseClaudeCodeSSE(handle: number): void;

  /**
   * Rewrite `tool_use.name` in a non-streaming Anthropic Messages JSON
   * response body using the alias → original map. Used when Content-Type
   * is application/json rather than text/event-stream. Empty map → body
   * returned unchanged. Unparseable JSON → body returned unchanged.
   */
  rewriteClaudeCodeJSONBody(mapJson: string, body: string): string;

  /**
   * Translate an upstream error body (non-2xx) into the app's dialect,
   * with the error type the app's dialect uses for `status`, the HTTP
   * status the native side passes on unchanged.
   * Returns null when the body isn't a recognisable error (e.g. an HTML 502
   * page); the caller then delivers the raw body.
   */
  translateErrorResponse(ctxJson: string, body: string, status?: number): string | null;

  /**
   * The model routing names for `providerId` when nothing else does (the
   * auto cross-family fallback, a cross-family group saved without a
   * model), or null when routing can't pick one for that provider and must
   * skip it. Mirrors `autoRouteModelFor` in routing.ts, so the native
   * resolvers pick the same model as the extension.
   */
  autoRouteModelFor(providerId: string): string | null;

  /**
   * What a request cost, estimated from list prices (core costOf), as JSON:
   * `{"microDollars":N}`, with `"covered":"subscription"` or `"local"` when it
   * cost nothing extra, or null when the wallet knows no price. `usageJson`
   * has inputTokens, outputTokens and, if any, the cached parts
   * cacheReadTokens, cacheWriteTokens and cacheWriteLongTokens. `atMs` is the
   * time of the request. With zero tokens it tells whether a price is known.
   */
  costOf(usageJson: string, providerId: string, model: string | null, authMethod: string, atMs: number): string | null;

  /**
   * What the price of a request depends on (core requestPricing), as JSON:
   * `{"model":"..."}`, with `"free":true` for a model list or a token count,
   * or `"unpriced":"..."` when it has no known price whatever its model, which
   * completes "Byoky doesn't know the price of ...". Pass the request as it
   * goes to the provider, after routing. `encoded` is true for a body that
   * isn't plain text. A free request costs nothing; for an unpriced one don't
   * call costOf. Under a dollar cap, refuse what is unpriced and what costOf
   * has no price for.
   */
  requestPricing(method: string, url: string, body: string | null, encoded: boolean): string;

  /**
   * Point a request at the model a group pins within the app's own family
   * (a model override or same-family swap) and fit it to that model's
   * request rules. Mirrors `rewriteRequestModel` in the translate layer.
   * `dstProviderId` is the provider the request goes to, `url` the URL the
   * app called.
   *
   * Returns JSON: `{"body": "..."}`, or `{"error": {"code", "message"}}`
   * when the model can't serve the request at all (a message written for
   * the app, so native code can send it on as it is).
   */
  rewriteRequestModel(dstProviderId: string, url: string, body: string, model: string): string;

  /** Bundle version, for native side to assert against expected core version. */
  readonly version: string;

  /**
   * Which `URL` implementation the bundle runs on: 'native' when the host
   * already had one (browsers, the iOS shim), 'fallback' when the bundle
   * installed its own (Android JavaScriptSandbox). For debug surfaces.
   */
  readonly urlImpl: 'native' | 'fallback';
}

/** `{"body"}`, or `{"error"}` when the request can't be served as asked. */
function orRefusal(make: () => string): string {
  try {
    return JSON.stringify({ body: make() });
  } catch (err) {
    if (err instanceof TranslationError) return JSON.stringify({ error: { code: err.code, message: err.message } });
    throw err;
  }
}

const bridge: MobileBridge = {
  translateRequest(ctxJson, body) {
    const ctx = JSON.parse(ctxJson) as TranslationContext;
    return _translateRequest(ctx, body);
  },
  tryTranslateRequest(ctxJson, body) {
    return orRefusal(() => _translateRequest(JSON.parse(ctxJson) as TranslationContext, body));
  },
  translateResponse(ctxJson, body) {
    const ctx = JSON.parse(ctxJson) as TranslationContext;
    return _translateResponse(ctx, body);
  },
  createStreamTranslator(ctxJson) {
    const ctx = JSON.parse(ctxJson) as TranslationContext;
    const handle = nextHandle++;
    streams.set(handle, _createStreamTranslator(ctx));
    return handle;
  },
  processStreamChunk(handle, chunk) {
    const s = streams.get(handle);
    if (!s) throw new Error(`byoky: unknown stream handle ${handle}`);
    return s.process(chunk);
  },
  flushStreamTranslator(handle) {
    const s = streams.get(handle);
    if (!s) throw new Error(`byoky: unknown stream handle ${handle}`);
    const out = s.flush();
    streams.delete(handle);
    return out;
  },
  releaseStreamTranslator(handle) {
    streams.delete(handle);
  },
  shouldTranslate(srcProviderId, dstProviderId) {
    return _shouldTranslate(srcProviderId, dstProviderId);
  },
  sameFamily(srcProviderId, dstProviderId) {
    return _sameFamily(srcProviderId, dstProviderId);
  },
  buildTranslationContext(srcProviderId, dstProviderId, srcModel, dstModel, isStreaming, requestId, body, url) {
    const ctx = createTranslationContext({ srcProviderId, dstProviderId, srcModel, dstModel, isStreaming, requestId, body, url });
    if (!ctx) throw new Error(`byoky: no translation from provider "${srcProviderId}" to "${dstProviderId}"`);
    return JSON.stringify(ctx);
  },
  needsTranslation(srcProviderId, dstProviderId, dstModel, url, body) {
    return _needsTranslation({ srcProviderId, dstProviderId, dstModel, url, body });
  },
  rewriteTranslatedUrl(ctxJson, overrideBaseUrl) {
    const ctx = JSON.parse(ctxJson) as TranslationContext;
    if (!ctx.dstProviderId) return null;
    return _rewriteProxyUrl(ctx.dstProviderId, ctx.dstModel, ctx.isStreaming, overrideBaseUrl || undefined, ctx.dstDialect);
  },
  rewriteSwappedUrl(srcProviderId, url, dstProviderId, model, stream, overrideBaseUrl) {
    return _rewriteProxyUrl(dstProviderId, model, stream, overrideBaseUrl || undefined, dialectOfRequest(srcProviderId, url) ?? undefined);
  },
  rewriteProxyUrl(dstProviderId, model, stream, overrideBaseUrl) {
    const override = overrideBaseUrl && overrideBaseUrl.length > 0 ? overrideBaseUrl : undefined;
    return _rewriteProxyUrl(dstProviderId, model, stream, override);
  },
  isChatEndpoint(providerId, url) {
    const family = familyOf(providerId);
    return family ? isChatCompletionsEndpoint(family, url) : false;
  },
  getModelsForProvider(providerId) {
    const list = modelsForProvider(providerId).map((m) => ({
      id: m.id,
      displayName: m.displayName,
      contextWindow: m.contextWindow,
      maxOutput: m.maxOutput,
      capabilities: m.capabilities,
    }));
    return JSON.stringify(list);
  },
  describeModel(modelId) {
    const m = findModel(modelId);
    if (!m) return null;
    return JSON.stringify({
      id: m.id,
      providerId: m.providerId,
      family: m.family,
      displayName: m.displayName,
      contextWindow: m.contextWindow,
      maxOutput: m.maxOutput,
      capabilities: m.capabilities,
    });
  },
  modelListRequest(providerId) {
    const request = _modelListRequest(providerId);
    return request && JSON.stringify(request);
  },
  parseModelList(providerId, body) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return null;
    }
    const models = chatModels(parseModelsList(providerId, parsed));
    return models.length > 0 ? JSON.stringify(models.map(({ id, displayName }) => ({ id, displayName: displayName ?? id }))) : null;
  },
  detectRequestCapabilities(body) {
    return JSON.stringify(_detectRequestCapabilities(body));
  },
  prepareClaudeCodeBody(body) {
    const { body: rewritten, toolNameMap } = _rewriteToolNamesForClaudeCode(body);
    const withSystem = _injectClaudeCodeSystemPrompt(rewritten, { relocateExisting: true });
    return JSON.stringify({ body: withSystem ?? '', toolNameMap });
  },
  createClaudeCodeSSERewriter(mapJson) {
    const map = JSON.parse(mapJson) as Record<string, string>;
    const handle = nextHandle++;
    ccRewriters.set(handle, _createToolNameSSERewriter(map));
    return handle;
  },
  processClaudeCodeSSE(handle, chunk) {
    const r = ccRewriters.get(handle);
    if (!r) throw new Error(`byoky: unknown Claude Code SSE handle ${handle}`);
    return r.process(chunk);
  },
  flushClaudeCodeSSE(handle) {
    const r = ccRewriters.get(handle);
    if (!r) throw new Error(`byoky: unknown Claude Code SSE handle ${handle}`);
    const out = r.flush();
    ccRewriters.delete(handle);
    return out;
  },
  releaseClaudeCodeSSE(handle) {
    ccRewriters.delete(handle);
  },
  rewriteClaudeCodeJSONBody(mapJson, body) {
    const map = JSON.parse(mapJson) as Record<string, string>;
    return _rewriteToolNamesInJSONBody(body, map);
  },
  translateErrorResponse(ctxJson, body, status) {
    const ctx = JSON.parse(ctxJson) as TranslationContext;
    return _translateErrorResponse(ctx, body, typeof status === 'number' ? status : undefined);
  },
  autoRouteModelFor(providerId) {
    return _autoRouteModelFor(providerId) ?? null;
  },
  costOf(usageJson, providerId, model, authMethod, atMs) {
    const cost = _costOf(JSON.parse(usageJson) as TokenUsage, { providerId, model: model ?? undefined, authMethod: authMethod as AuthMethod }, new Date(atMs));
    return cost && JSON.stringify(cost);
  },
  requestPricing(method, url, body, encoded) {
    return JSON.stringify(_requestPricing({ method, url, body: body ?? undefined, ...(encoded ? { bodyEncoding: 'base64' as const } : {}) }));
  },
  rewriteRequestModel(dstProviderId, url, body, model) {
    return orRefusal(() => _rewriteRequestModel({ dstProviderId, dstModel: model, url }, body));
  },
  version: '0.5.3',
  urlImpl,
};

(globalThis as Record<string, unknown>).BYOKY_TRANSLATE = bridge;
