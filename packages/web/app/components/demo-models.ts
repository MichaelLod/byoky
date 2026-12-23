import { DEFAULT_MODELS, MODELS, type ModelFamily } from '@byoky/core/models';

/**
 * What a demo asks of a model besides text. `tools`: called with tools on
 * Chat Completions, without `reasoning_effort`, as the tool demo does.
 */
type Need = 'tools';

/**
 * Byoky's models of a provider (core's model list, which routing uses too),
 * its default first. Deprecated ones are left out.
 */
function listed(providerId: ModelFamily, need?: Need): string[] {
  const ids = MODELS
    .filter((m) => m.providerId === providerId && !m.deprecated)
    .filter((m) => need !== 'tools' || (m.capabilities.tools && !m.chatTools))
    .map((m) => m.id);
  const first = DEFAULT_MODELS[providerId];
  return [first, ...ids.filter((id) => id !== first)];
}

/** OpenRouter's name for a Claude, GPT or Gemini model: a vendor prefix, and Claude's version with a dot. */
export function openRouterName(id: string): string {
  if (id.startsWith('claude-')) return `anthropic/${id.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`;
  return id.startsWith('gemini-') ? `google/${id}` : `openai/${id}`;
}

// Providers core has no list for: models are only named here, and a wallet
// that can list its own replaces them (session.listModels in the chat demo).
const OTHERS: Record<string, string[]> = {
  groq: ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  xai: ['grok-4-fast-non-reasoning', 'grok-4-fast-reasoning', 'grok-4', 'grok-3-mini'],
  mistral: ['mistral-large-latest', 'mistral-small-latest'],
  together: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
  fireworks: ['accounts/fireworks/models/llama4-maverick-instruct-basic', 'accounts/fireworks/models/llama-v3p3-70b-instruct'],
  perplexity: ['sonar', 'sonar-pro', 'sonar-deep-research'],
};

/** The models the demos and the chat offer for a provider, the first one selected. */
export function demoModels(providerId: string, need?: Need): string[] {
  switch (providerId) {
    case 'anthropic':
    case 'openai':
    case 'gemini':
    case 'cohere':
      return listed(providerId, need);
    case 'openrouter':
      return [
        ...[DEFAULT_MODELS.anthropic, DEFAULT_MODELS.openai, DEFAULT_MODELS.gemini].map(openRouterName),
        'meta-llama/llama-3.3-70b-instruct',
      ];
    default:
      return OTHERS[providerId] ?? [];
  }
}
