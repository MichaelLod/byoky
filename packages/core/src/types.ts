export type ProviderId = 'anthropic' | 'openai' | 'gemini' | (string & {});

/**
 * How a key signs in. 'oauth' was a Claude setup token.
 * @deprecated 'oauth': wallets since 1.3.0 have only API keys, and report nothing else.
 */
export type AuthMethod = 'api_key' | 'oauth';

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  authMethods: AuthMethod[];
  baseUrl: string;
  /**
   * Path appended to baseUrl for the chat-completions endpoint. Set only for
   * openai-family providers whose chat path isn't the adapter default
   * (`/v1/chat/completions`) — e.g. groq mounts the OpenAI-compatible surface
   * under `/openai/v1/chat/completions`, fireworks under `/inference/v1/...`.
   * When absent, the family adapter's buildChatUrl decides the path.
   */
  chatPath?: string;
  /**
   * Provider has no fixed upstream host (e.g. Azure OpenAI, where every
   * tenant has its own `<resource>.openai.azure.com`). The `baseUrl` on the
   * provider config is a placeholder only — the real host comes from the
   * per-credential `baseUrl` field supplied at credential-creation time.
   */
  requiresCustomBaseUrl?: boolean;
}

// --- Credentials ---

export interface CredentialBase {
  id: string;
  providerId: ProviderId;
  label: string;
  authMethod: AuthMethod;
  createdAt: number;
  lastUsedAt?: number;
  /**
   * Per-credential upstream origin. Required for providers with no fixed
   * host: Azure OpenAI (tenant-specific subdomain) and local providers
   * (Ollama, LM Studio — user-run loopback servers). Ignored for providers
   * whose upstream host is fixed.
   */
  baseUrl?: string;
}

export interface ApiKeyCredential extends CredentialBase {
  authMethod: 'api_key';
  encryptedKey: string;
}

/**
 * What is left of a Claude setup token that an earlier version stored: the
 * wallet deleted the token. It serves nothing, and keeps its apps from being
 * served by another key until the user decides (see resolveRoute).
 */
export interface RetiredCredential extends CredentialBase {
  authMethod: 'oauth';
}

export type Credential = ApiKeyCredential | RetiredCredential;

export interface CredentialMeta {
  id: string;
  providerId: ProviderId;
  label: string;
  authMethod: AuthMethod;
  createdAt: number;
  lastUsedAt?: number;
  maskedKey?: string;
}

// --- Sessions ---

export interface Session {
  id: string;
  sessionKey: string;
  appOrigin: string;
  appName?: string;
  providers: SessionProvider[];
  requestedProviders: string[];
  createdAt: number;
  expiresAt: number;
  /** The proposed model (ConnectRequest.suggestedModel) the user has already been asked about. */
  answeredSuggestion?: string;
}

export interface SessionProvider {
  providerId: ProviderId;
  credentialId: string;
  available: boolean;
  authMethod: AuthMethod;
  /**
   * Cross-family translation routing. Set when the resolved group binds the
   * app's requested provider to a credential in a different provider family
   * (e.g. app calls Anthropic, group routes to OpenAI). The proxy handler
   * reads this to translate the request body, rewrite the URL, and wrap the
   * SSE chunk loop with the matching stream translator.
   *
   * `providerId` (the field above) is the SOURCE — what the SDK targeted.
   * `credentialId` points at the DESTINATION's credential.
   *
   * Mutually exclusive with `swap`.
   */
  translation?: SessionTranslation;
  /**
   * Same-family swap routing. Set when the group binds the app's requested
   * provider to a credential in a *different* provider *within the same
   * family* (e.g. app calls Groq, group routes to OpenAI — both speak the
   * openai wire format). The proxy handler skips translation entirely and
   * instead: rewrites the URL to the destination provider's chat endpoint,
   * optionally overrides the body's `model` field, and uses the
   * destination credential for auth. Body and response stream flow through
   * unchanged.
   *
   * Mutually exclusive with `translation`.
   */
  swap?: SessionSwap;
  /**
   * Direct-path model override. Set when the group binds the requested
   * provider (no cross-family / swap needed) but pins a specific model. The
   * proxy handler rewrites the outgoing body's top-level `model` field to
   * this value. Translation and swap carry their pinned model in their own
   * `dstModel`; `modelOverride` is only used on the plain direct path.
   */
  modelOverride?: string;
  /** What serves a request that the key above can't (the group's backup). */
  backup?: SessionRoute;
}

/** Which key serves a request, and how it gets to that key's provider. */
export type SessionRoute = Pick<SessionProvider, 'credentialId' | 'translation' | 'swap' | 'modelOverride'>;

export interface SessionTranslation {
  srcProviderId: ProviderId;
  dstProviderId: ProviderId;
  dstModel: string;
}

export interface SessionSwap {
  /** Provider the SDK asked for (same as SessionProvider.providerId). */
  srcProviderId: ProviderId;
  /** Provider to actually call upstream (same family, different endpoint). */
  dstProviderId: ProviderId;
  /**
   * Optional destination model. When set, the proxy handler overrides the
   * request body's top-level `model` field with this value before forwarding.
   * When absent, the SDK's original model passes through unchanged.
   */
  dstModel?: string;
}

// --- Connect ---

export interface ConnectRequest {
  providers?: ProviderRequirement[];
  capabilities?: string[];
  reconnectOnly?: boolean;
  /**
   * A model the user asked for in the app or tool, as `provider/model`
   * ("openai/gpt-6-luna") or just the model's name. The wallet proposes it
   * in the approval; only the user can accept it, and the app's own requests
   * stay as they are. Wallets before 1.3.0 ignore it.
   */
  suggestedModel?: string;
}

export interface ProviderRequirement {
  id: ProviderId;
  /**
   * A hint for the approval prompt that the app can't work without this
   * provider. The connection succeeds without it; check
   * `providers[id]?.available` in the response.
   */
  required?: boolean;
}

export interface ConnectResponse {
  sessionKey: string;
  /** @deprecated Internal transport marker since the vault was removed; don't rely on its value. */
  proxyUrl: string;
  providers: Record<
    string,
    {
      available: boolean;
      authMethod: AuthMethod;
    }
  >;
  /** Whether `suggestedModel` answers this app now. Only when the request named one. */
  usesSuggestedModel?: boolean;
}

// --- Proxy ---

export interface ProxyRequest {
  requestId: string;
  sessionKey: string;
  providerId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  bodyEncoding?: 'base64' | 'formdata';
}

export interface SerializedFormDataEntry {
  name: string;
  value: string;
  type: 'text' | 'file';
  filename?: string;
  contentType?: string;
}

export interface ProxyResponseMeta {
  requestId: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
}

export interface ProxyResponseChunk {
  requestId: string;
  chunk: string;
  /**
   * 'base64' when `chunk` carries raw response bytes, base64-encoded. Set for
   * responses whose content type isn't text (see isTextContentType), such as
   * audio; absent means `chunk` is UTF-8 text. Each chunk decodes on its own.
   */
  chunkEncoding?: 'base64';
}

export interface ProxyResponseError {
  requestId: string;
  status: number;
  error: { code: string; message: string };
}

// --- Protocol messages ---

export type MessageType =
  | 'BYOKY_CONNECT_REQUEST'
  | 'BYOKY_CONNECT_RESPONSE'
  | 'BYOKY_DISCONNECT'
  | 'BYOKY_PROXY_REQUEST'
  | 'BYOKY_PROXY_RESPONSE_META'
  | 'BYOKY_PROXY_RESPONSE_CHUNK'
  | 'BYOKY_PROXY_RESPONSE_DONE'
  | 'BYOKY_PROXY_RESPONSE_ERROR'
  | 'BYOKY_SESSION_STATUS'
  | 'BYOKY_SESSION_STATUS_RESPONSE'
  | 'BYOKY_SESSION_USAGE'
  | 'BYOKY_SESSION_USAGE_RESPONSE'
  | 'BYOKY_SESSION_REVOKED'
  | 'BYOKY_PROVIDERS_UPDATED'
  | 'BYOKY_ERROR';

export interface ByokyMessage {
  type: MessageType;
  id: string;
  requestId?: string;
  payload: unknown;
}

// --- Session queries ---

export interface SessionUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  byProvider: Record<string, {
    requests: number;
    inputTokens: number;
    outputTokens: number;
  }>;
}

// --- Errors ---

export enum ByokyErrorCode {
  WALLET_NOT_INSTALLED = 'WALLET_NOT_INSTALLED',
  USER_REJECTED = 'USER_REJECTED',
  PROVIDER_UNAVAILABLE = 'PROVIDER_UNAVAILABLE',
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  NO_SESSION = 'NO_SESSION',
  RATE_LIMITED = 'RATE_LIMITED',
  QUOTA_EXCEEDED = 'QUOTA_EXCEEDED',
  INVALID_KEY = 'INVALID_KEY',
  /** @deprecated No wallet sends this; kept so existing code that names it still compiles. */
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
  PROXY_ERROR = 'PROXY_ERROR',
  /** The app called an endpoint outside the inference allowlist (files, batches, admin, …). */
  ENDPOINT_NOT_ALLOWED = 'ENDPOINT_NOT_ALLOWED',
  RELAY_CONNECTION_FAILED = 'RELAY_CONNECTION_FAILED',
  RELAY_DISCONNECTED = 'RELAY_DISCONNECTED',
  /** The wallet is locked. The request can be retried once the user unlocks it. */
  WALLET_LOCKED = 'WALLET_LOCKED',
  /** The request URL doesn't match the provider's registered base URL. */
  INVALID_URL = 'INVALID_URL',
  /** The app is routed to another provider, and only chat requests can be routed. */
  ROUTING_UNSUPPORTED = 'ROUTING_UNSUPPORTED',
  /** Translating the request or response for the provider the app is routed to failed. */
  TRANSLATION_FAILED = 'TRANSLATION_FAILED',
  /** The request can't be translated for the routed provider (a binary body, for one). */
  TRANSLATION_NOT_SUPPORTED = 'TRANSLATION_NOT_SUPPORTED',
  /** Rerouting the request to another provider of the same family failed. */
  SWAP_FAILED = 'SWAP_FAILED',
  /** @deprecated Sent by wallets before 1.3.0 only: a Claude setup token needed the Byoky Bridge, which wasn't reachable. */
  BRIDGE_UNAVAILABLE = 'BRIDGE_UNAVAILABLE',
  /** @deprecated Sent by wallets before 1.3.0 only: the Byoky Bridge failed to carry a Claude setup token's request. */
  BRIDGE_ERROR = 'BRIDGE_ERROR',
  /** The extension's background went away before it answered. */
  EXTENSION_ERROR = 'EXTENSION_ERROR',
  /** The request came from a different origin than the one the session was granted to. */
  ORIGIN_MISMATCH = 'ORIGIN_MISMATCH',
  /** The page has an opaque origin (a sandboxed frame, a data: URL), which can't hold a session. */
  ORIGIN_UNSUPPORTED = 'ORIGIN_UNSUPPORTED',
  /** The wallet rejected a malformed request. */
  INVALID_REQUEST = 'INVALID_REQUEST',
  /** Byoky was updated or reloaded while this page was open. Reload the page to reconnect. */
  WALLET_RELOADED = 'WALLET_RELOADED',
  UNKNOWN = 'UNKNOWN',
}

const BYOKY_ERROR_CODES = new Set<string>(Object.values(ByokyErrorCode));

/** Whether `code` is one of the ByokyErrorCode values. */
export function isByokyErrorCode(code: unknown): code is ByokyErrorCode {
  return typeof code === 'string' && BYOKY_ERROR_CODES.has(code);
}

// --- Request log ---

export interface RequestLogEntry {
  id: string;
  sessionId: string;
  appOrigin: string;
  /** Provider the SDK targeted (the source of the request as the app sees it). */
  providerId: ProviderId;
  url: string;
  method: string;
  status: number;
  timestamp: number;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Its estimated cost in millionths of a dollar, at the list prices of that
   * day. Absent when the wallet knows no price.
   */
  cost?: number;
  /** Why it cost nothing extra: a subscription's token, or a server on the user's machine. */
  covered?: 'subscription' | 'local';
  /** Model the SDK requested (extracted from the original request body). */
  model?: string;
  /**
   * The provider we actually called upstream. Set only when cross-family
   * translation rerouted the request to a different provider family.
   * Absent for normal pass-through requests.
   */
  actualProviderId?: ProviderId;
  /** The model we actually called upstream. Set only when translation is on. */
  actualModel?: string;
  /** The group that routed this request. Absent for default-group requests. */
  groupId?: string;
  /**
   * The credential the request was sent with: the destination's when the
   * group routed it to another provider.
   */
  credentialId?: string;
  /**
   * Set when the group's backup served the request: the key that couldn't,
   * and what its provider answered (0 when it couldn't be reached).
   */
  backupFor?: { credentialId: string; status: number };
  /** Capabilities the request body used (tools, vision, etc.). For drag-time warnings. */
  usedCapabilities?: CapabilitySet;
}

/**
 * Capabilities a single request used. Mirrors the CapabilitySet type in
 * models.ts but redeclared here to avoid a circular import. Extending this
 * requires updating both detectRequestCapabilities (in proxy-utils) and the
 * popup's drag-time warning logic.
 */
export interface CapabilitySet {
  tools: boolean;
  vision: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
}

// --- Pending approval ---

export interface PendingApproval {
  id: string;
  appOrigin: string;
  appName?: string;
  providers: ProviderRequirement[];
  /** The app's proposal, as it sent it (see ConnectRequest). */
  suggestedModel?: string;
  /** The user has been asked about it in this session, and chose. */
  suggestionAnswered?: true;
  timestamp: number;
}

// --- Trusted sites ---

export interface TrustedSite {
  origin: string;
  trustedAt: number;
  allowedProviders?: string[];
}

// --- Token allowances ---

export interface TokenAllowance {
  origin: string;
  totalLimit?: number;
  providerLimits?: Record<string, number>;
  /** What the app may spend in a calendar month, in millionths of a dollar (see cost.ts). */
  monthlyLimit?: number;
}

// --- Groups (alias layer) ---
//
// A Group is a logical bucket that apps can be assigned to. The group binds
// a (provider, credential, model) tuple. Reassigning a group's binding
// transparently reroutes every app in that group on the next session.
//
// The 'default' group always exists and is where new apps land before the
// user has chosen otherwise. Apps with no explicit binding in `appGroups`
// are treated as belonging to the default group.

export const DEFAULT_GROUP_ID = 'default';

export interface Group {
  id: string;            // stable id; DEFAULT_GROUP_ID is reserved for the default group
  name: string;          // user-facing label
  providerId: ProviderId;
  credentialId?: string; // optional pin to an owned credential
  model?: string;        // optional default model; phase 1 informational, phase 2 substituted into requests
  backup?: GroupBackup;  // what serves a request the group's own key can't (never set on the default group)
  createdAt: number;
}

/** Where a group's requests go when its own key can't serve them: another key, or another provider with a model. */
export interface GroupBackup {
  providerId: ProviderId;
  credentialId?: string;
  model?: string;
}

// origin → group id; absence means the app belongs to DEFAULT_GROUP_ID
export type AppGroups = Record<string, string>;
