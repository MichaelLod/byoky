import type { ProviderId, CapabilitySet, RequestLogEntry } from './types.js';

export type { CapabilitySet } from './types.js';

/**
 * Model registry for translation-aware routing.
 *
 * This is the source of truth for which models exist, what family they belong
 * to, and what they can do. It's used by:
 *  - the translation layer, to pick a destination model when a group has none
 *    pinned and to validate capability gaps before forwarding a request
 *  - the popup, to surface model choice in the group editor and to warn the
 *    user at drag-time when an app's history uses features the destination
 *    model doesn't support
 *
 * IMPORTANT: this list is hardcoded by hand. It is intentionally narrow —
 * only models that translation actually needs to reason about. Other models
 * still work for pass-through (no translation) requests; they just can't be
 * the *destination* of a translated request.
 *
 * It is also the one list of models for the rest of Byoky: the website, the
 * bridge, the templates and the OpenClaw plugin take theirs from here.
 *
 * last verified: 2026-12-22, from the providers' model pages, model lists and
 * live calls. `pnpm models:check` compares it with what they offer now.
 *  - Anthropic: platform.claude.com/docs/en/about-claude/models/overview
 *               platform.claude.com/docs/en/about-claude/model-deprecations
 *  - OpenAI:    developers.openai.com/api/docs/models (and /models/<id>)
 *               developers.openai.com/api/docs/deprecations
 *  - Gemini:    ai.google.dev/gemini-api/docs/models (and /models/<id>)
 *               ai.google.dev/gemini-api/docs/deprecations
 *  - Cohere:    docs.cohere.com/docs/models
 *               docs.cohere.com/docs/deprecations
 *
 * Shut-down models are removed. A deprecated model stays until its shutdown
 * date, with `deprecated` set, because it still works for the apps that
 * use it; it is never a default.
 */

/**
 * The dialect a model speaks at the API surface. Two models in the same
 * family can substitute for each other without translation; two models in
 * different families require the translation layer to bridge them.
 */
export type ModelFamily = 'anthropic' | 'openai' | 'gemini' | 'cohere';

export interface ModelCapabilities {
  /** Function/tool calling. */
  tools: boolean;
  /** Forced tool selection (`tool_choice: required` / `{type: tool, name}`). */
  toolChoice: boolean;
  /** Multiple tool calls in a single turn. */
  parallelToolCalls: boolean;
  /** Image inputs. */
  vision: boolean;
  /** JSON-schema-constrained outputs (OpenAI `response_format: json_schema`,
   *  Gemini `responseSchema`, Claude `output_config.format`). */
  structuredOutput: boolean;
  /** Accepts a top-level system prompt. */
  systemPrompt: boolean;
  /** Streaming responses (SSE). */
  streaming: boolean;
  /** Anthropic-style extended thinking / OpenAI o-series reasoning. */
  reasoning: boolean;
}

/**
 * A list price in US dollars per million tokens. The first row of a model
 * always applies; later ones take over from a date, above a prompt size, or
 * both, and then hold for the whole request.
 */
export interface ModelPrice {
  input: number;
  output: number;
  /** Prompt tokens read from the provider's cache. */
  cacheRead: number;
  /** Prompt tokens written to it for the short time (Anthropic 5 minutes,
   *  OpenAI 30 minutes). Absent: no charge beyond `input`. */
  cacheWrite?: number;
  /** ... and for the long one (Anthropic 1 hour, OpenAI 12 hours). */
  cacheWriteLong?: number;
  /** The row applies from this ISO date on (UTC). */
  from?: string;
  /** The row applies to requests with more prompt tokens than this. */
  abovePromptTokens?: number;
}

export interface ModelEntry {
  /** Exact API model id. */
  id: string;
  /** Provider this model is hosted on. */
  providerId: ProviderId;
  /** API dialect family — determines whether translation is needed. */
  family: ModelFamily;
  /** Human-readable label for UI. */
  displayName: string;
  /** Maximum input context window in tokens. */
  contextWindow: number;
  /** Maximum tokens the model can produce in a single response. */
  maxOutput: number;
  capabilities: ModelCapabilities;
  /**
   * How OpenAI's Chat Completions takes this model's tools, when not as
   * usual: only with `reasoning_effort: 'none'`, or never. Its Responses API
   * takes them like any other's, and the wallet sends routed requests there
   * (needsResponsesApi in translate/adapters/openai-models.ts). Only a
   * client that calls Chat Completions itself has to look at this.
   */
  chatTools?: 'reasoning-off' | 'never';
  /**
   * What the provider charges, from its pricing page (see PRICES_CHECKED);
   * absent when it publishes no price. Look one up with `priceFor`.
   */
  prices?: ModelPrice[];
  /**
   * Set once the provider has announced a shutdown. The model works until
   * `shutdown` (an ISO date); `replacement` is the provider's recommended
   * successor, which may not be in this registry.
   */
  deprecated?: { shutdown: string; replacement: string };
}

/**
 * Capability preset for "modern frontier model with everything turned on".
 * Used to keep entries below from drifting in their defaults.
 */
const FRONTIER: ModelCapabilities = {
  tools: true,
  toolChoice: true,
  parallelToolCalls: true,
  vision: true,
  structuredOutput: true,
  systemPrompt: true,
  streaming: true,
  reasoning: true,
};

export const MODELS: ModelEntry[] = [
  // ─── Anthropic ───────────────────────────────────────────────────────────
  // Opus and Sonnet 5.5 and 5.6 and Fable 5.1 and 5.2 reject a forced
  // tool_choice (`any` / `tool`) with a 400; Haiku 5.5 accepts one.
  {
    id: 'claude-opus-5-6',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Opus 5.6',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 8 }],
  },
  {
    id: 'claude-sonnet-5-6',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Sonnet 5.6',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 4 }],
  },
  {
    id: 'claude-opus-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Opus 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 8 }],
  },
  {
    id: 'claude-sonnet-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Sonnet 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 4 }],
  },
  {
    id: 'claude-haiku-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Haiku 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [
      { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWriteLong: 0.2 },
      { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625, cacheWriteLong: 1, abovePromptTokens: 100_000 },
    ],
  },
  {
    id: 'claude-fable-5-2',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Fable 5.2',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10, cacheWriteLong: 16 }],
  },
  {
    id: 'claude-fable-5-1',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Fable 5.1',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
    prices: [{ input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5, cacheWriteLong: 20 }],
  },
  {
    id: 'claude-opus-4-7',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Opus 4.7',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [{ input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25, cacheWriteLong: 10 }],
  },
  {
    id: 'claude-sonnet-4-6',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Sonnet 4.6',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [{ input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, cacheWriteLong: 6 }],
  },
  {
    id: 'claude-haiku-4-5-20251001',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Haiku 4.5',
    contextWindow: 200_000,
    maxOutput: 64_000,
    capabilities: FRONTIER,
    prices: [{ input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, cacheWriteLong: 2 }],
  },

  // ─── OpenAI ──────────────────────────────────────────────────────────────
  {
    id: 'gpt-5.5',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [
      { input: 5, output: 30, cacheRead: 0.5 },
      { input: 10, output: 45, cacheRead: 1, abovePromptTokens: 272_000 },
    ],
  },
  // GPT-6 (model pages and live calls 2026-11-01, 2026-12-08, 2026-12-22 and
  // 2026-12-23): the Astras and 6.2 Sol can't turn reasoning off; Terra and
  // Luna can. All take tools with reasoning on through the Responses API.
  {
    id: 'gpt-6.3-astra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.3 Astra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'never',
    prices: [
      { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, cacheWriteLong: 20 },
      { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20, cacheWriteLong: 40, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-6.1-terra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.1 Terra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'reasoning-off',
    prices: [
      { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25, cacheWriteLong: 2.5 },
      { input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 5, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-6.2-astra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.2 Astra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'never',
    prices: [
      { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, cacheWriteLong: 20 },
      { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20, cacheWriteLong: 40, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-6.2-sol',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.2 Sol',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'never',
    prices: [
      { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 5 },
      { input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 10, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-6-astra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6 Astra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'never',
    prices: [
      { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5, cacheWriteLong: 25 },
      { input: 20, output: 75, cacheRead: 2, cacheWrite: 25, cacheWriteLong: 50, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-6-luna',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6 Luna',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    chatTools: 'reasoning-off',
    prices: [
      { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWriteLong: 0.25 },
      { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25, cacheWriteLong: 0.5, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-5.4',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.4',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [
      { input: 2.5, output: 15, cacheRead: 0.25 },
      { input: 5, output: 22.5, cacheRead: 0.5, abovePromptTokens: 272_000 },
    ],
  },
  {
    id: 'gpt-5.4-mini',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.4 mini',
    contextWindow: 400_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
    prices: [{ input: 0.75, output: 4.5, cacheRead: 0.075 }],
  },
  {
    id: 'gpt-5.4-nano',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.4 nano',
    contextWindow: 400_000,
    maxOutput: 128_000,
    // Takes image input on Chat Completions too (OpenAI's model page lists
    // text and image input; checked live 2026-11-01).
    capabilities: FRONTIER,
    deprecated: { shutdown: '2027-04-01', replacement: 'gpt-6-luna' },
    prices: [{ input: 0.2, output: 1.25, cacheRead: 0.02 }],
  },

  // ─── Google Gemini ───────────────────────────────────────────────────────
  // 3.6 Flash is the default (see DEFAULT_MODELS): 3.8 Flash, the newer
  // one, failed every call on 2 Nov 2026.
  {
    id: 'gemini-3.6-flash',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 3.6 Flash',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 0.75, output: 3.75, cacheRead: 0.075 },
      { input: 1.5, output: 7.5, cacheRead: 0.15, from: '2027-01-01' },
    ],
  },
  {
    id: 'gemini-3.8-flash',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 3.8 Flash',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 0.75, output: 3.75, cacheRead: 0.075 },
      { input: 1.5, output: 7.5, cacheRead: 0.15, from: '2027-01-01' },
    ],
  },
  // Gemini 4 (model and pricing pages 2026-12-23; Hydrogen and Helium also
  // live). They always think, whatever budget they get. Carbon's page says
  // 65,536 output tokens, the API's own list 32,768, which is what counts.
  // Writing to the cache costs extra from 12 January 2027; how a reply will
  // report it isn't documented yet, so until then costOf takes it as input.
  {
    id: 'gemini-4-carbon',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini Carbon',
    contextWindow: 1_048_576,
    maxOutput: 32_768,
    capabilities: FRONTIER,
    prices: [
      { input: 4, output: 20, cacheRead: 0.2 },
      { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, from: '2027-01-12' },
    ],
  },
  {
    id: 'gemini-4-neon',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini Neon',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 3, output: 15, cacheRead: 0.15 },
      { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 3.75, from: '2027-01-12' },
    ],
  },
  {
    id: 'gemini-helium',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini Helium',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 1.5, output: 7.5, cacheRead: 0.075 },
      { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.875, from: '2027-01-12' },
    ],
  },
  {
    id: 'gemini-4-hydrogen',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini Hydrogen',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 1.5, output: 7.5, cacheRead: 0.075 },
      { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.875, from: '2027-01-12' },
    ],
  },
  // Google serves the 2.5 models only to projects that used them before;
  // they are not deprecated, but new projects get an error and should use
  // a 3.x Flash. Their prices are from 2026-11-01: the pricing page has
  // stopped listing them (2026-12-22).
  {
    id: 'gemini-2.5-pro',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 2.5 Pro',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [
      { input: 1.25, output: 10, cacheRead: 0.125 },
      { input: 2.5, output: 15, cacheRead: 0.25, abovePromptTokens: 200_000 },
    ],
  },
  {
    id: 'gemini-2.5-flash',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 2.5 Flash',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
    prices: [{ input: 0.3, output: 2.5, cacheRead: 0.03 }],
  },

  // ─── Cohere ──────────────────────────────────────────────────────────────
  {
    id: 'command-a-03-2025',
    providerId: 'cohere',
    family: 'cohere',
    displayName: 'Command A',
    contextWindow: 256_000,
    maxOutput: 8_000,
    capabilities: {
      ...FRONTIER,
      // Command A does not accept image inputs at the chat API surface, and
      // refuses the `thinking` parameter (400, live 2026-12-22).
      vision: false,
      reasoning: false,
    },
  },
  // The two that reason (docs.cohere.com/docs/models and live calls
  // 2026-12-22). Both refuse tool_choice; the Cohere adapter's cohereReasons
  // has the rest. Not the default: with a small max_tokens they can end
  // before the answer, as Claude Sonnet 5.6 does.
  {
    id: 'command-a-plus-05-2026',
    providerId: 'cohere',
    family: 'cohere',
    displayName: 'Command A Plus',
    contextWindow: 128_000,
    maxOutput: 64_000,
    capabilities: { ...FRONTIER, toolChoice: false },
  },
  {
    id: 'command-a-reasoning-08-2025',
    providerId: 'cohere',
    family: 'cohere',
    displayName: 'Command A Reasoning',
    contextWindow: 256_000,
    maxOutput: 32_768,
    capabilities: { ...FRONTIER, toolChoice: false, vision: false },
  },
];

/**
 * Default destination model per family. Used when a group routes across
 * families and the user hasn't pinned a specific model on the group.
 *
 * Pick the family flagship: highest-capability, broadest context, full feature
 * set, and callable by every account. The mini/nano variants are not
 * defaults — users can opt in explicitly. Claude's is Sonnet 5.5 and not
 * 5.6: apps routed here bring their own output limits, and 5.6 always
 * thinks. Of 60 translated calls each with limits of 5 to 50 tokens (live,
 * 2026-12-22), 4.6 and 5.5 answered all, 5.6 left 5 empty, all at 10 tokens
 * or less; 5.5 costs a third less than 4.6. Gemini's is 3.6 Flash, a stable
 * model with no shutdown announced (ai.google.dev/gemini-api/docs/
 * deprecations, checked 2026-11-02): 3.8 Flash, the one Google points new
 * projects to, failed every call on 2 Nov 2026 (503 "high demand" or no
 * answer within 45-300 s, 0 of 13) while 3.6 Flash answered every call in
 * 1.3-3.8 s; 2.5 Pro is closed to new projects, and translation hasn't been
 * checked against Gemini 4 Argon's request rules.
 */
export const DEFAULT_MODELS: Record<ModelFamily, string> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-5.5',
  gemini: 'gemini-3.6-flash',
  cohere: 'command-a-03-2025',
};

/**
 * When each provider's prices above were last compared with its pricing
 * page. `pnpm models:check` asks for a look after 90 days.
 *  - platform.claude.com/docs/en/about-claude/pricing
 *  - developers.openai.com/api/docs/pricing (Standard tier)
 *  - ai.google.dev/gemini-api/docs/pricing (paid Standard tier; storage of
 *    cached tokens is billed by the hour and not listed here)
 *  - cohere.com/pricing (names no price for these models)
 */
export const PRICES_CHECKED: Record<ModelFamily, string> = {
  anthropic: '2026-12-22',
  openai: '2026-12-22',
  gemini: '2026-12-23',
  cohere: '2026-12-22',
};

/**
 * The list price of a request to `model` at `at` with `promptTokens` tokens
 * in its prompt (cached ones included), or undefined when the registry has
 * no price for it. Never a guess: an unknown price is not zero.
 */
export function priceFor(model: string, at: Date, promptTokens = 0): ModelPrice | undefined {
  const day = at.toISOString().slice(0, 10);
  const rows = (getModel(model)?.prices ?? []).filter(
    (p) => (p.from ?? '') <= day && promptTokens > (p.abovePromptTokens ?? -1),
  );
  // The newest price first, then the highest prompt size it has a row for.
  const newest = rows.reduce((d, p) => ((p.from ?? '') > d ? p.from! : d), '');
  return rows
    .filter((p) => (p.from ?? '') === newest)
    .sort((a, b) => (b.abovePromptTokens ?? -1) - (a.abovePromptTokens ?? -1))[0];
}

/**
 * Look up a model by its exact API id. Returns undefined for unknown ids
 * (which is fine for pass-through requests — translation just won't activate).
 */
export function getModel(id: string): ModelEntry | undefined {
  return MODELS.find((m) => m.id === id);
}

/**
 * The model a user's fine-tuned OpenAI model was made from, which is what it
 * is named after (`ft:gpt-5.4-mini-2026-03-17:org:name:id`); any other id as
 * it is.
 */
export function fineTuneBase(id: string): string {
  const m = /^ft:([^:]+)/i.exec(id);
  return m ? m[1].replace(/-\d{4}-\d{2}-\d{2}$/, '') : id;
}

/** The entry OpenRouter means by `vendor/name`. */
function openRouterModel(id: string): ModelEntry | undefined {
  const m = /^(?:anthropic|openai|google|cohere)\/([^/:]+)$/.exec(id);
  if (!m) return undefined;
  const name = m[1].startsWith('claude-') ? m[1].replace(/(\d)\.(\d)/, '$1-$2') : m[1];
  // Claude Haiku 4.5's own id carries a date.
  return getModel(name) ?? MODELS.find((e) => e.id.replace(/-\d{8}$/, '') === name);
}

/**
 * The entry whose limits hold for `model` at `providerId`: the registry's
 * own, the base of a fine-tuned model, or on OpenRouter the one it names.
 * Undefined for any other id.
 */
export function modelAt(model: string, providerId: string | undefined): ModelEntry | undefined {
  return getModel(fineTuneBase(model)) ?? (providerId === 'openrouter' ? openRouterModel(model) : undefined);
}

/**
 * The registry's entry for `id` as a user may have picked it: its own id,
 * OpenRouter's name for it (`openai/gpt-5.5`, `anthropic/claude-sonnet-5.5`),
 * or a model they fine-tuned from it. For showing what a model can do;
 * undefined means Byoky doesn't know.
 *
 * A model that never takes tools on Chat Completions is not looked up under
 * OpenRouter's name: Byoky speaks only that API to OpenRouter, and hasn't
 * seen how it serves those models' tools.
 */
export function findModel(id: string): ModelEntry | undefined {
  const own = getModel(fineTuneBase(id));
  if (own) return own;
  const entry = openRouterModel(id);
  return entry?.chatTools === 'never' ? undefined : entry;
}

/**
 * The most tokens `model` writes in one response, when the registry knows
 * it (see modelAt); undefined for any other id, whose limit Byoky can't know.
 * `providerId` is the provider the request goes to.
 */
export function maxOutputFor(model: string, providerId?: string): number | undefined {
  return modelAt(model, providerId)?.maxOutput;
}

/**
 * `maxTokens` capped at what `model` can write in one response: an app
 * sizes its output limit for its own model, and a provider refuses a
 * request whose limit is above the model's (Anthropic: "max_tokens: N >
 * 64000, which is the maximum allowed number of output tokens"). Unknown
 * models are left as they are.
 */
export function capMaxTokens(maxTokens: number, model: string, providerId?: string): number {
  const cap = maxOutputFor(model, providerId);
  return cap !== undefined && maxTokens > cap ? cap : maxTokens;
}

/**
 * List all known models for a given provider.
 */
export function modelsForProvider(providerId: ProviderId): ModelEntry[] {
  return MODELS.filter((m) => m.providerId === providerId);
}

/**
 * List all known models for a given family.
 */
export function modelsForFamily(family: ModelFamily): ModelEntry[] {
  return MODELS.filter((m) => m.family === family);
}

/**
 * The set of capability flags an app actually used in past requests, derived
 * from inspecting the request bodies. Used by the popup to compare against a
 * candidate destination model and surface drag-time warnings.
 *
 * Defined in types.ts (re-exported above) so RequestLogEntry can reference
 * it without a circular import. Kept intentionally narrow: only the
 * capabilities that matter for the Anthropic↔OpenAI translation surface in
 * v0.5.0. Extending this requires updating both detectRequestCapabilities
 * and an entry in ModelCapabilities.
 */
export const EMPTY_CAPABILITY_SET: CapabilitySet = {
  tools: false,
  vision: false,
  structuredOutput: false,
  reasoning: false,
};

/**
 * Diff a set of capabilities the app has used against a destination model.
 * Returns the list of capability names the model lacks. Empty array means the
 * model satisfies everything the app has needed so far. For a model the
 * registry doesn't have (undefined) that is everything the app has used:
 * whether the model takes any of it isn't known, and the wallet says so.
 */
export function capabilityGaps(used: CapabilitySet, model: ModelEntry | undefined): (keyof CapabilitySet)[] {
  const has = model?.capabilities;
  const gaps: (keyof CapabilitySet)[] = [];
  if (used.tools && !has?.tools) gaps.push('tools');
  if (used.vision && !has?.vision) gaps.push('vision');
  if (used.structuredOutput && !has?.structuredOutput) gaps.push('structuredOutput');
  if (used.reasoning && !has?.reasoning) gaps.push('reasoning');
  return gaps;
}

/**
 * Aggregate capability usage across a list of request log entries. Walks
 * each entry's `usedCapabilities` (set at log time by detectRequestCapabilities)
 * and OR-merges them into a single CapabilitySet describing everything the
 * app has needed across its history.
 *
 * Used by the popup at drag-time to compare against a candidate destination
 * model — if any used capability is missing from the model, surface a warning
 * before confirming the group reassignment.
 */
export function detectAppCapabilities(entries: RequestLogEntry[]): CapabilitySet {
  const out: CapabilitySet = {
    tools: false,
    vision: false,
    structuredOutput: false,
    reasoning: false,
  };
  for (const e of entries) {
    const used = e.usedCapabilities;
    if (!used) continue;
    if (used.tools) out.tools = true;
    if (used.vision) out.vision = true;
    if (used.structuredOutput) out.structuredOutput = true;
    if (used.reasoning) out.reasoning = true;
  }
  return out;
}

/**
 * Human-readable label for a capability key. Used in warning messages.
 */
export function capabilityLabel(key: keyof CapabilitySet): string {
  switch (key) {
    case 'tools':
      return 'tool calling';
    case 'vision':
      return 'image inputs';
    case 'structuredOutput':
      return 'structured outputs';
    case 'reasoning':
      return 'extended reasoning';
  }
}
