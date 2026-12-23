import { fineTuneBase, getModel, modelAt } from '../../models.js';
import { TranslationError } from '../types.js';

/*
 * What OpenAI's models accept, shared by the adapters of its two APIs (Chat
 * Completions in openai.ts, Responses in openai-responses.ts).
 */

/** The name OpenAI knows `model` by: without OpenRouter's prefix, and a fine-tuned model by its base. */
export function openAIName(model: string): string {
  return fineTuneBase(model.replace(/^openai\//i, ''));
}

/**
 * True for OpenAI reasoning models (the o-series and GPT-5 onward), which
 * reject max_tokens and, unless their reasoning is off, temperature/top_p.
 * A registry entry decides for its own id. Groups accept any model id, so
 * other ids are matched by name (see openAIName): every GPT from 5 on
 * reasons, GPT-6 included.
 */
export function isOpenAIReasoningModel(model: string): boolean {
  const entry = getModel(model);
  if (entry?.family === 'openai') return entry.capabilities.reasoning;
  const id = openAIName(model);
  if (/^o\d/i.test(id)) return true;
  const gpt = /^gpt-(\d+)/i.exec(id);
  return !!gpt && Number(gpt[1]) >= 5;
}

/**
 * Whether `model` has no reasoning_effort 'none', where that rule holds: on
 * OpenAI's own API, Azure's and unknown hosts. Other hosts serve these
 * models their own way.
 *
 * It goes by line: Astra from GPT-6 on and Sol from GPT-6.1 on ("GPT-6 Astra
 * and GPT-6.1 Sol do not support the none reasoning effort", OpenAI's
 * latest-model guide, 2026-11-01). Live, 'none' is a 400 on 6 Astra, 6.1
 * Sol, 6.2 Astra and Sol (2026-12-08) and 6.3 Astra (2026-12-22), and taken
 * by 6 Sol, 6.1 Terra, 6 Luna and every GPT-5.x. A newer Astra or Sol is
 * taken to follow, since listing versions missed each new one.
 */
export function alwaysReasons(model: string, providerId: string | undefined): boolean {
  if (providerId != null && providerId !== 'openai' && providerId !== 'azure_openai') return false;
  const id = openAIName(model);
  const m = /^gpt-(\d+)(?:\.(\d+))?-(astra|sol)(?![a-z0-9])/i.exec(id);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  return major > 6 || (major === 6 && (m[3].toLowerCase() === 'astra' || minor >= 1));
}

/**
 * Whether a request with tools must turn `model`'s reasoning off. From
 * GPT-5.6 on, OpenAI's Chat Completions takes function tools only with
 * reasoning_effort 'none' (gpt-6-luna model page: "Chat Completions
 * supports function calling only with reasoning_effort set to none"; the
 * same 400 from gpt-5.6-luna, gpt-6-sol, gpt-6.1-terra, checked live
 * 2026-11-01); reasoning with tools needs the Responses API, where the wallets send
 * such a request (needsResponsesApi); this holds for a caller that names no
 * dialect. Models that can't turn reasoning off can't take tools there at
 * all: that is a TranslationError rather than the upstream's 400. Only
 * OpenAI's own API (and Azure's, and unknown hosts) are held to this; other
 * hosts serve these models their own way.
 */
export function reasoningOffForTools(model: string, providerId: string | undefined): boolean {
  if (providerId != null && providerId !== 'openai' && providerId !== 'azure_openai') return false;
  if (!chatToolsNeedReasoningOff(model)) return false;
  if (alwaysReasons(model, providerId)) {
    throw new TranslationError(
      'UNSUPPORTED_FEATURE',
      `OpenAI's Chat Completions API doesn't take tools for ${model} (only its Responses API does). Pin this app to a model that does, such as gpt-5.5 or gpt-6-luna.`,
    );
  }
  return true;
}

/** GPT-5.6 and every later GPT (see reasoningOffForTools). */
function chatToolsNeedReasoningOff(model: string): boolean {
  const version = /^gpt-(\d+)(?:\.(\d+))?/i.exec(openAIName(model));
  if (!version) return false;
  const major = Number(version[1]);
  return major > 5 || (major === 5 && Number(version[2] ?? 0) >= 6);
}

/** The hosts of OpenAI's models that serve its Responses API as OpenAI does. */
const RESPONSES_PROVIDERS: ReadonlySet<string> = new Set(['openai', 'azure_openai']);

export function servesResponses(providerId: string | undefined): boolean {
  return providerId != null && RESPONSES_PROVIDERS.has(providerId);
}

/**
 * Whether a request to `model` on OpenAI (or Azure) has to go to the
 * Responses API:
 *  - Always for the `-pro` and `-codex` models: "This is not a chat model"
 *    (404 on gpt-5.2-pro, 5.3-codex, 5.4-pro and 5.5-pro, live 2026-12-23).
 *  - With tools, for GPT-5.6 on: Chat Completions takes them only with the
 *    reasoning off, and not at all for a model that always reasons
 *    ("function tools conflict with the default 'reasoning_effort' in Chat
 *    Completions", live 2026-12-23 on 6.3 Astra, 6.2 Sol and 6 Luna).
 *    An app that turned the reasoning off itself stays where it is.
 */
export function needsResponsesApi(
  model: string,
  providerId: string | undefined,
  request: { tools: boolean; reasoningOff?: boolean },
): boolean {
  if (!servesResponses(providerId)) return false;
  if (/^(?:gpt-|o\d).*-(?:pro|codex)(?![a-z])/i.test(openAIName(model))) return true;
  if (!request.tools || !chatToolsNeedReasoningOff(model)) return false;
  return alwaysReasons(model, providerId) || !request.reasoningOff;
}

/**
 * OpenAI-dialect hosts whose models take image input unless the registry
 * says otherwise: OpenAI's current chat models are multimodal, and Azure
 * serves the same models. The other hosts (DeepSeek, Groq, Mistral, the
 * local servers, ...) serve many text-only models and answer an image part
 * with a 400, so an id the registry doesn't know is taken as text-only there.
 */
const VISION_BY_DEFAULT_PROVIDERS: ReadonlySet<string> = new Set(['openai', 'azure_openai']);

/**
 * Whether the destination model takes image (and so file) input: the
 * registry's answer when it knows the model, otherwise the destination
 * host's default (VISION_BY_DEFAULT_PROVIDERS). Without a dstProviderId the
 * dialect's own host, OpenAI, is assumed.
 */
export function openAIAcceptsImages(model: string, dstProviderId: string | undefined): boolean {
  const entry = modelAt(model, dstProviderId);
  if (entry) return entry.capabilities.vision;
  return VISION_BY_DEFAULT_PROVIDERS.has(dstProviderId ?? 'openai');
}
