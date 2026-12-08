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
 * last verified: 2026-11-01; Claude Fable 5.2 and GPT-6.2 Sol and Astra added
 * on 2026-12-08 from the providers' model pages and live calls.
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
  // Opus 5.5, Sonnet 5.5 and Fable 5.1 and 5.2 reject a forced tool_choice
  // (`any` / `tool`) with a 400; Haiku 5.5 accepts one.
  {
    id: 'claude-opus-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Opus 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
  },
  {
    id: 'claude-sonnet-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Sonnet 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
  },
  {
    id: 'claude-haiku-5-5',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Haiku 5.5',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
  },
  {
    id: 'claude-fable-5-2',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Fable 5.2',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
  },
  {
    id: 'claude-fable-5-1',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Fable 5.1',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, toolChoice: false },
  },
  {
    id: 'claude-opus-4-7',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Opus 4.7',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
  },
  {
    id: 'claude-sonnet-4-6',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Sonnet 4.6',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
  },
  {
    id: 'claude-haiku-4-5-20251001',
    providerId: 'anthropic',
    family: 'anthropic',
    displayName: 'Claude Haiku 4.5',
    contextWindow: 200_000,
    maxOutput: 64_000,
    capabilities: FRONTIER,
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
  },
  // GPT-6 (model pages checked 2026-11-01, live calls again 2026-12-08):
  // Astra can't turn reasoning off; Luna can. On Chat Completions, the only
  // OpenAI API Byoky speaks, Luna calls tools with reasoning off and Astra
  // not at all ("tool calling requires Responses"; see the OpenAI adapter's
  // ALWAYS_REASONING), so Astra is marked without tools. GPT-6.2 Astra and
  // Sol (model pages and live calls 2026-12-08) are like GPT-6 Astra in
  // this: no reasoning_effort 'none', so no tools on Chat Completions.
  {
    id: 'gpt-6.2-astra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.2 Astra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, tools: false, toolChoice: false, parallelToolCalls: false },
  },
  {
    id: 'gpt-6.2-sol',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6.2 Sol',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, tools: false, toolChoice: false, parallelToolCalls: false },
  },
  {
    id: 'gpt-6-astra',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6 Astra',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: { ...FRONTIER, tools: false, toolChoice: false, parallelToolCalls: false },
  },
  {
    id: 'gpt-6-luna',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-6 Luna',
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
  },
  {
    id: 'gpt-5.4',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.4',
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
  },
  {
    id: 'gpt-5.4-mini',
    providerId: 'openai',
    family: 'openai',
    displayName: 'GPT-5.4 mini',
    contextWindow: 400_000,
    maxOutput: 128_000,
    capabilities: FRONTIER,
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
  },
  {
    id: 'gemini-3.8-flash',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 3.8 Flash',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
  },
  // Google serves the 2.5 models only to projects that used them before;
  // they are not deprecated, but new projects get an error and should use
  // a 3.x Flash.
  {
    id: 'gemini-2.5-pro',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 2.5 Pro',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
  },
  {
    id: 'gemini-2.5-flash',
    providerId: 'gemini',
    family: 'gemini',
    displayName: 'Gemini 2.5 Flash',
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    capabilities: FRONTIER,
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
      // Command A does not accept image inputs at the chat API surface.
      vision: false,
    },
  },
];

/**
 * Default destination model per family. Used when a group routes across
 * families and the user hasn't pinned a specific model on the group.
 *
 * Pick the family flagship: highest-capability, broadest context, full feature
 * set, and callable by every account. The mini/nano variants are not
 * defaults — users can opt in explicitly. Gemini's is 3.6 Flash, a stable
 * model with no shutdown announced (ai.google.dev/gemini-api/docs/
 * deprecations, checked 2026-11-02): 3.8 Flash, the one Google points new
 * projects to, failed every call on 2 Nov 2026 (503 "high demand" or no
 * answer within 45-300 s, 0 of 13) while 3.6 Flash answered every call in
 * 1.3-3.8 s; 2.5 Pro is closed to new projects, and translation hasn't been
 * checked against Gemini 4 Argon's request rules.
 */
export const DEFAULT_MODELS: Record<ModelFamily, string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-5.5',
  gemini: 'gemini-3.6-flash',
  cohere: 'command-a-03-2025',
};

/**
 * Look up a model by its exact API id. Returns undefined for unknown ids
 * (which is fine for pass-through requests — translation just won't activate).
 */
export function getModel(id: string): ModelEntry | undefined {
  return MODELS.find((m) => m.id === id);
}

/**
 * The most tokens `model` writes in one response, when the registry knows
 * it (OpenRouter's `openai/`-prefixed ids are looked up without the
 * prefix); undefined for any other id, whose limit Byoky can't know.
 * `providerId` is the provider the request goes to.
 */
export function maxOutputFor(model: string, providerId?: string): number | undefined {
  const entry =
    getModel(model) ??
    (providerId === 'openrouter' && model.startsWith('openai/') ? getModel(model.slice('openai/'.length)) : undefined);
  return entry?.maxOutput;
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
 * model satisfies everything the app has needed so far.
 */
export function capabilityGaps(used: CapabilitySet, model: ModelEntry): (keyof CapabilitySet)[] {
  const gaps: (keyof CapabilitySet)[] = [];
  if (used.tools && !model.capabilities.tools) gaps.push('tools');
  if (used.vision && !model.capabilities.vision) gaps.push('vision');
  if (used.structuredOutput && !model.capabilities.structuredOutput) gaps.push('structuredOutput');
  if (used.reasoning && !model.capabilities.reasoning) gaps.push('reasoning');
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
