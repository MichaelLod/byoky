/**
 * One call to a provider: how an app's request becomes what goes upstream,
 * for the route its group decided, and what serves it when that key can't.
 * Both ways into the wallet use it: pages, and tools through the bridge.
 */
import {
  PROVIDERS,
  TranslationError,
  buildHeaders,
  createStreamTranslator,
  createTranslationContext,
  dialectForDestination,
  dialectOfRequest,
  familyOf,
  fitRequestToModel,
  injectStreamUsageOptions,
  isBackupStatus,
  isChatCompletionsEndpoint,
  isModelPinnableRequest,
  limitWaitMs,
  needsTranslation,
  parseModel,
  resolveProviderBaseUrl,
  rewriteProxyUrl,
  rewriteRequestModel,
  rewriteRequestUrl,
  routedModel,
  translateErrorResponse,
  translateRequest,
  translateResponse,
  validateProxyUrl,
  type Credential,
  type PricedCall,
  type ProxyRequest,
  type RequestLogEntry,
  type SerializedFormDataEntry,
  type SessionRoute,
  type SessionTranslation,
  type TranslationContext,
} from '@byoky/core';

/** The app's request, as far as a provider call needs it. */
export type AppRequest = Pick<ProxyRequest, 'requestId' | 'providerId' | 'url' | 'method' | 'headers' | 'body' | 'bodyEncoding'>;

/** Why a request can't be sent to its route: about the request, not the key. */
export class UpstreamRefusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export interface Upstream {
  route: SessionRoute;
  credential: Credential;
  /** Who is called: the destination of a routed request, else the app's provider. */
  providerId: string;
  call: PricedCall;
  /** Set when the reply has to be translated back. */
  translation?: SessionTranslation;
  /** The app's URL with the credential's own host in place of a placeholder: what is logged. */
  appUrl: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  bodyEncoding?: ProxyRequest['bodyEncoding'];
}

/**
 * The call for `req` on `route`, or an UpstreamRefusal when the request can't
 * go there. `fitToModel`: tools on this computer send shapes their users
 * can't change, and some are refused outright by the model they name
 * (OpenClaw sends a thinking budget to Claude Opus 5.5), so theirs are fitted
 * to that model's rules whatever the group pins. One that fits already goes
 * out byte for byte.
 */
export function prepareUpstream(
  req: AppRequest,
  route: SessionRoute,
  credential: Credential,
  apiKey: string,
  { fitToModel = false } = {},
): Upstream {
  const translation = effectiveTranslation(route, req);
  const swap = translation ? undefined : route.swap;
  const routed = !!(translation || swap);
  const providerId = translation?.dstProviderId ?? swap?.dstProviderId ?? req.providerId;
  // The key goes out with this provider's headers, so it has to be its own
  // (see resolveSessionProviders).
  if (credential.providerId !== providerId) {
    throw new UpstreamRefusal(403, 'PROVIDER_UNAVAILABLE', `The key this app is routed to is not a ${providerId} key`);
  }

  // An app knows only the registry's placeholder host for a provider without
  // a fixed one (Azure's YOUR_RESOURCE, a local server's default port; the
  // SDK's listModels uses it too). Unrouted, such a request goes to the
  // credential's own host; any other host is still checked as it is.
  const appUrl = !routed && PROVIDERS[req.providerId]?.requiresCustomBaseUrl
    ? rebaseOntoCredential(req.providerId, req.url, credential.baseUrl) ?? req.url
    : req.url;
  if (!sourceUrlAllowed(req.providerId, appUrl, routed, credential.baseUrl)) {
    const whose = PROVIDERS[req.providerId]?.requiresCustomBaseUrl ? 'credential' : 'provider';
    throw new UpstreamRefusal(403, 'INVALID_URL', `Request URL does not match the ${whose}'s registered base URL`);
  }
  // Routing rewrites the request onto the destination's chat endpoint, so
  // only chat requests can be swapped or translated. Model lists or
  // embeddings would be mangled into chat calls.
  if (routed && !isRoutableChatRequest(req.providerId, req.url)) {
    throw new UpstreamRefusal(400, 'ROUTING_UNSUPPORTED', `This app is routed to ${providerId}, and only chat requests can be routed to another provider`);
  }

  let url = appUrl;
  let body = req.body;
  if (translation) {
    if (req.bodyEncoding) {
      throw new UpstreamRefusal(400, 'TRANSLATION_NOT_SUPPORTED', 'Cross-family routing does not support binary request bodies.');
    }
    try {
      body = applyRequestTranslation(translation, req.body, req.requestId, req.url);
    } catch (err) {
      // One the destination can't serve is the request's fault, and an SDK
      // would only repeat a 5xx.
      const known = err instanceof TranslationError;
      throw new UpstreamRefusal(known ? 400 : 502, known ? err.code : 'TRANSLATION_FAILED', err instanceof Error ? err.message : 'Translation failed');
    }
    const rewritten = rewriteProxyUrl(translation.dstProviderId, translation.dstModel, detectStreamingRequest(req.body, req.url), credential.baseUrl, destinationDialect(translation, req));
    if (!rewritten) throw new UpstreamRefusal(502, 'TRANSLATION_FAILED', `Cannot rewrite URL for destination provider ${providerId}`);
    url = rewritten;
  } else if (swap) {
    // Same family: another URL and key, and the group's model if it has one.
    if (req.bodyEncoding === 'base64') {
      throw new UpstreamRefusal(400, 'ROUTING_UNSUPPORTED', `This app is routed to ${providerId}, and a binary request body can't be routed to another provider`);
    }
    const rewritten = rewriteProxyUrl(swap.dstProviderId, swap.dstModel ?? '', detectStreamingRequest(req.body, req.url), credential.baseUrl, dialectOfRequest(req.providerId, req.url) ?? undefined);
    if (!rewritten) throw new UpstreamRefusal(502, 'SWAP_FAILED', `Cannot rewrite URL for destination provider ${providerId}`);
    url = rewritten;
  }

  // A model the group pins in the app's own family (a swap, or the direct
  // path) replaces the app's choice, and the request is fitted to that
  // model's rules. Gemini names the model in the URL, so the pin goes there.
  const pinnedModel = translation ? undefined : routedModel(route);
  if (pinnedModel) url = rewriteRequestUrl({ dstProviderId: providerId, dstModel: pinnedModel, url });
  if (pinnedModel && body && !req.bodyEncoding) {
    try {
      body = rewriteRequestModel({ dstProviderId: providerId, dstModel: pinnedModel, url: req.url }, body);
    } catch (err) {
      throw new UpstreamRefusal(400, err instanceof TranslationError ? err.code : 'ROUTING_UNSUPPORTED', err instanceof Error ? err.message : 'This app\'s model can\'t serve the request');
    }
  }
  if (fitToModel && !translation && body && !req.bodyEncoding) body = fitRequestToModel({ providerId, url: req.url }, body);

  return {
    route,
    credential,
    providerId,
    call: calledWith(route, credential, req),
    ...(translation ? { translation } : {}),
    appUrl,
    url,
    method: req.method,
    headers: buildHeaders(providerId, req.headers, apiKey, credential.authMethod),
    body,
    bodyEncoding: req.bodyEncoding,
  };
}

/** Whom `route` calls for `req` and with which model: what the price and a provider's limit go by. */
export function calledWith(route: SessionRoute, credential: Pick<Credential, 'authMethod'>, req: Pick<AppRequest, 'providerId' | 'url' | 'body' | 'bodyEncoding'>): PricedCall {
  // Embeddings, audio and the like keep the app's model (rewriteRequestModel).
  const pinned = isModelPinnableRequest(req.url) ? routedModel(route) : undefined;
  return {
    providerId: route.translation?.dstProviderId ?? route.swap?.dstProviderId ?? req.providerId,
    model: pinned ?? loggedModel(req),
    authMethod: credential.authMethod,
  };
}

/** Sends a prepared call. */
export function fetchUpstream(upstream: Upstream, signal: AbortSignal): Promise<Response> {
  const text = upstream.bodyEncoding ? upstream.body : injectStreamUsageOptions(upstream.providerId, upstream.body);
  const { body, stripContentType } = reconstructBody(text, upstream.bodyEncoding);
  const headers = { ...upstream.headers };
  if (stripContentType) delete headers['content-type'];
  // redirect: 'error' — a redirect would carry the injected API key headers
  // to wherever the upstream points.
  return fetch(upstream.url, { method: upstream.method, headers, body: body || undefined, redirect: 'error', signal });
}

/** Set on a request that a backup served: which key couldn't, and what its provider answered (0: nothing). */
export type BackupReason = NonNullable<RequestLogEntry['backupFor']>;

/**
 * Keys that answered 429, and until when they are left alone. By key and
 * model, since providers limit each model by itself. In memory only: a
 * restart costs one more refused request at most.
 */
export class LimitedKeys {
  private readonly until = new Map<string, number>();

  private id({ credential, call }: Upstream): string {
    return JSON.stringify([credential.id, call.model ?? null]);
  }

  has(upstream: Upstream): boolean {
    const until = this.until.get(this.id(upstream));
    if (until === undefined) return false;
    if (Date.now() < until) return true;
    this.until.delete(this.id(upstream));
    return false;
  }

  note(upstream: Upstream, response: Response): void {
    if (response.status === 429) this.until.set(this.id(upstream), Date.now() + limitWaitMs(response.headers.get('retry-after'), Date.now()));
  }

  clear(): void {
    this.until.clear();
  }
}

/**
 * Sends `first`, and the backup's call when that key can't serve it. The
 * switch is made on the status, before anything has reached the app, so the
 * app sees one reply. When both fail it gets the first one's.
 */
export async function fetchWithBackup(
  first: Upstream,
  /** The backup's call; null when there is none or the request can't go there. */
  prepareBackup: () => Promise<Upstream | null>,
  limited: LimitedKeys,
  signal: AbortSignal,
): Promise<{ upstream: Upstream; response: Response; backupFor?: BackupReason }> {
  let backupTried = false;
  const tryBackup = async (status: number) => {
    if (backupTried) return null;
    backupTried = true;
    const upstream = await prepareBackup().catch(() => null);
    if (!upstream || limited.has(upstream) || signal.aborted) return null;
    const response = await fetchUpstream(upstream, signal).catch((err: unknown) => {
      // The app hung up while the backup worked: that is its request now.
      if (signal.aborted) throw err;
      return null;
    });
    if (!response) return null;
    limited.note(upstream, response);
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    return { upstream, response, backupFor: { credentialId: first.credential.id, status } };
  };

  if (limited.has(first)) {
    const served = await tryBackup(429);
    if (served) return served;
  }
  let response: Response;
  try {
    response = await fetchUpstream(first, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    const served = await tryBackup(0);
    if (served) return served;
    throw err;
  }
  limited.note(first, response);
  if (!isBackupStatus(response.status)) return { upstream: first, response };
  const served = await tryBackup(response.status);
  if (!served) return { upstream: first, response };
  void response.body?.cancel().catch(() => {});
  return served;
}

// ─── The request, piece by piece ─────────────────────────────────────────

/**
 * Build a TranslationContext for a given session translation + request.
 * Captures the model the SDK asked for so it can be echoed back in
 * responses.
 */
function buildTranslationContext(
  translation: SessionTranslation,
  requestBody: string | undefined,
  requestId: string,
  requestUrl?: string,
): TranslationContext | null {
  return createTranslationContext({
    ...translation,
    url: requestUrl,
    body: requestBody,
    srcModel: (requestBody ? parseModel(requestBody) : undefined) ?? modelFromUrl(requestUrl),
    isStreaming: detectStreamingRequest(requestBody, requestUrl),
    requestId,
  });
}

/**
 * The translation a request needs: the one its group's routing says, or
 * within the OpenAI family one between its two APIs. A Responses app
 * routed to a host that has only Chat Completions needs it, and so does a
 * Chat Completions app whose group pins a model that OpenAI serves only on
 * Responses (see needsTranslation). A request that nothing routes or pins
 * goes out as the app wrote it.
 */
export function effectiveTranslation(
  sp: SessionRoute | undefined,
  req: Pick<ProxyRequest, 'providerId' | 'url' | 'body' | 'bodyEncoding'>,
): SessionTranslation | undefined {
  if (!sp || sp.translation || req.bodyEncoding) return sp?.translation;
  const dstProviderId = sp.swap?.dstProviderId ?? req.providerId;
  const dstModel = sp.swap ? sp.swap.dstModel ?? parseModel(req.body) : sp.modelOverride;
  if (!dstModel) return undefined;
  const routed = { srcProviderId: req.providerId, dstProviderId, dstModel };
  return needsTranslation({ ...routed, url: req.url, body: req.body }) ? routed : undefined;
}

/** The API a translated request goes out on, for its URL. */
function destinationDialect(translation: SessionTranslation, req: Pick<ProxyRequest, 'url' | 'body'>) {
  return dialectForDestination({ ...translation, ...req }) ?? undefined;
}

/**
 * The model a request names, for the log: its body's, or for Gemini, which
 * names it in the path, its URL's (F066). An encoded (binary) body has none.
 */
export function loggedModel(req: Pick<ProxyRequest, 'url' | 'body' | 'bodyEncoding'>): string | undefined {
  return (req.bodyEncoding ? undefined : parseModel(req.body)) ?? modelFromUrl(req.url);
}

/** Gemini puts the model in the path: /v1beta/models/{model}:generateContent. */
function modelFromUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const match = /\/models\/([^/:]+):/.exec(new URL(url).pathname);
    return match ? decodeURIComponent(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether `url`, as the app sent it, fits the provider it asked for.
 * Unrouted it is where the request goes, so it must be that provider's
 * host: for one without a fixed host (Azure OpenAI, Ollama, LM Studio),
 * the credential's own (`credentialBaseUrl`). Routed, the request goes to
 * the destination's URL and this one only names the endpoint; a provider
 * without a fixed host then has no host to hold it to, so any URL one of
 * its credentials could have (https, or http to this machine for a local
 * server) passes.
 */
function sourceUrlAllowed(providerId: string, url: string, routed: boolean, credentialBaseUrl?: string): boolean {
  if (!routed) return validateProxyUrl(providerId, url, credentialBaseUrl);
  if (!PROVIDERS[providerId]?.requiresCustomBaseUrl) return validateProxyUrl(providerId, url);
  try {
    return validateProxyUrl(providerId, url, new URL(url).origin);
  } catch {
    return false;
  }
}

/**
 * Apps and the bridge know only the registry's placeholder host for a
 * provider without a fixed one (Azure's YOUR_RESOURCE, the local servers'
 * default ports). A request they send there goes to the credential's own
 * origin, same path and query: the placeholder has no path, so the app's
 * path is already whole, and a credential's own path (LM Studio's
 * `http://localhost:1234/v1`) is not put in front of it again. Null when
 * `url` names another host (validated as it is), already names the
 * credential's origin, or the credential has no usable base URL.
 */
export function rebaseOntoCredential(providerId: string, url: string, credentialBaseUrl: string | undefined): string | null {
  const placeholder = PROVIDERS[providerId]?.baseUrl;
  const base = resolveProviderBaseUrl(providerId, credentialBaseUrl);
  if (!placeholder || !base) return null;
  try {
    const target = new URL(url);
    const origin = new URL(base).origin;
    if (target.origin !== new URL(placeholder).origin || target.origin === origin) return null;
    return `${origin}${target.pathname}${target.search}`;
  } catch {
    return null;
  }
}

function isRoutableChatRequest(providerId: string, url: string): boolean {
  const family = familyOf(providerId);
  return !!family && isChatCompletionsEndpoint(family, url);
}

function detectStreamingRequest(body: string | undefined, url?: string): boolean {
  // Gemini asks for a stream in the URL, not the body.
  if (url) {
    try {
      if (new URL(url).pathname.endsWith(':streamGenerateContent')) return true;
    } catch { /* fall through to the body */ }
  }
  if (!body) return false;
  try {
    const parsed = JSON.parse(body) as { stream?: boolean };
    return parsed.stream === true;
  } catch {
    return false;
  }
}

/**
 * Run the request body through the canonical-IR translation pipeline.
 * Throws TranslationError on shapes the destination cannot represent.
 */
function applyRequestTranslation(
  translation: SessionTranslation,
  body: string | undefined,
  requestId: string,
  requestUrl?: string,
): string | undefined {
  if (!body) return body;
  const ctx = buildTranslationContext(translation, body, requestId, requestUrl);
  if (!ctx) {
    throw new TranslationError('TRANSLATION_FAILED', 'Cannot resolve translation families');
  }
  return translateRequest(ctx, body);
}

/**
 * Translate a single non-streaming response body from the destination
 * dialect back to the source dialect.
 */
export function applyResponseTranslation(
  translation: SessionTranslation,
  requestBody: string | undefined,
  requestId: string,
  responseBody: string,
  requestUrl?: string,
): string {
  const ctx = buildTranslationContext(translation, requestBody, requestId, requestUrl);
  if (!ctx) {
    throw new TranslationError('TRANSLATION_FAILED', 'Cannot resolve translation families');
  }
  return translateResponse(ctx, responseBody);
}

/**
 * A translated request's upstream error body, for the app: in the app's
 * dialect when the destination's error parses as one (so its SDK can
 * read it), with that dialect's error type for `status` (the response's
 * HTTP status, which the app gets unchanged), otherwise as it came. An
 * HTML 502 from a CDN or a plain-text error is passed through rather than
 * failing the response.
 */
export function translateErrorBody(
  translation: SessionTranslation,
  requestBody: string | undefined,
  requestId: string,
  responseBody: string,
  requestUrl: string | undefined,
  status: number,
): string {
  const ctx = buildTranslationContext(translation, requestBody, requestId, requestUrl);
  if (!ctx) return responseBody;
  try {
    return translateErrorResponse(ctx, responseBody, status) ?? responseBody;
  } catch {
    return responseBody;
  }
}

/**
 * Build the SSE stream rewriter that translates upstream chunks (in the
 * destination dialect) back to the source dialect.
 */
export function buildResponseStreamRewriter(
  translation: SessionTranslation,
  requestId: string,
  requestBody?: string,
  requestUrl?: string,
): { process(s: string): string; flush(): string } | undefined {
  // The request body carries the model the app asked for, which the
  // translated stream echoes back instead of the destination's.
  const ctx = buildTranslationContext(translation, requestBody, requestId, requestUrl);
  if (!ctx) return undefined;
  return createStreamTranslator(ctx);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function reconstructBody(
  body: string | undefined,
  bodyEncoding: string | undefined,
): { body: BodyInit | undefined; stripContentType: boolean } {
  if (body === undefined) return { body: undefined, stripContentType: false };

  if (bodyEncoding === 'formdata') {
    const entries = JSON.parse(body) as SerializedFormDataEntry[];
    const formData = new FormData();
    for (const entry of entries) {
      if (entry.type === 'text') {
        formData.append(entry.name, entry.value);
      } else {
        const binary = base64ToUint8(entry.value);
        const blob = new Blob([new Uint8Array(binary)], { type: entry.contentType || 'application/octet-stream' });
        formData.append(entry.name, blob, entry.filename);
      }
    }
    return { body: formData, stripContentType: true };
  }

  if (bodyEncoding === 'base64') {
    const binary = base64ToUint8(body);
    return { body: binary.buffer as ArrayBuffer, stripContentType: false };
  }

  return { body, stripContentType: false };
}
