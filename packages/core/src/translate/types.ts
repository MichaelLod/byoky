import type { ModelFamily } from '../models.js';

/**
 * An API a request can be written for. A family's own name is its usual
 * one; OpenAI has a second, the Responses API, next to Chat Completions.
 * Families still describe models and providers.
 */
export type Dialect = ModelFamily | 'openai-responses';

/** What a Responses app calls a tool that went out under another name (see openai-responses.ts). */
export interface ResponsesToolName {
  name: string;
  namespace?: string;
  /** Absent for a plain function. */
  kind?: 'custom' | 'tool_search';
}

/**
 * Per-request translation context.
 *
 * Constructed once at the proxy entry when `shouldTranslate(src, dst)` returns
 * true, then threaded through every step of the request → response → stream
 * pipeline. The fields are read-only inputs to the adapters; each adapter
 * maintains its own private state in the closures returned by
 * createStreamParser / createStreamSerializer.
 */
export interface TranslationContext {
  /** Family of the provider the SDK targeted. */
  srcFamily: ModelFamily;
  /** Family of the provider we're actually forwarding to. */
  dstFamily: ModelFamily;
  /** The API the app called and the one the request goes to, where that
   *  isn't the family's usual one (see createTranslationContext). */
  srcDialect?: Dialect;
  dstDialect?: Dialect;
  /** Model the SDK requested (echoed back to the app in responses). */
  srcModel?: string;
  /** Model we substitute into the outbound request. */
  dstModel: string;
  /**
   * Provider we're forwarding to (e.g. 'openai', 'groq'), when the caller
   * knows it. Hosts of one dialect differ in details the family alone
   * doesn't settle, such as OpenAI's max_completion_tokens.
   */
  dstProviderId?: string;
  /** Whether the SDK asked for a streaming response. */
  isStreaming: boolean;
  /** byoky's per-request id, used to synthesize ids in the destination dialect. */
  requestId: string;
  /**
   * The app's stop sequences, when the destination doesn't take them all:
   * the reply is cut at them (see stopSequencesToCut).
   */
  stopSequences?: string[];
  /** A Responses app's own names and kinds of its tools, by the name they went out under. */
  responsesTools?: Record<string, ResponsesToolName>;
}

/**
 * Where a same-family model rewrite sends a request: a group pins another
 * model of the app's own family, so the request keeps its dialect and only
 * has to fit that model's rules (see rewriteRequestModel).
 */
export interface ModelShapingContext {
  /** The model the group pins. */
  dstModel: string;
  /** The provider the request goes to, when known (as in TranslationContext). */
  dstProviderId?: string;
  /**
   * The app's stop sequences, when Byoky ends the reply at them (as in
   * TranslationContext): the request then names only those the model takes.
   * Absent, the reply is passed on as it comes and they stay in the request.
   */
  stopSequences?: string[];
}

/**
 * Errors raised inside the translation pipeline. Caught at the proxy boundary
 * and turned into a 502 response in the source dialect with code
 * TRANSLATION_FAILED.
 */
export class TranslationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'TranslationError';
    this.code = code;
  }
}
