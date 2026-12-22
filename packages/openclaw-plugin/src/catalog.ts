import { MODELS, priceFor } from '@byoky/core/models';

export interface ModelDef {
  id: string;
  name: string;
  reasoning: boolean;
  input: Array<'text' | 'image'>;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
}

// Anthropic's, OpenAI's and Gemini's come from @byoky/core's model list
// (models.ts): the same ids, limits, reasoning flags and list prices, and the
// same order. The first model of a provider is the default OpenClaw sets when
// you connect it alone. OpenClaw turns thinking on by default for a model
// marked reasoning; its Anthropic client then sends a thinking budget
// (adaptive thinking only to Opus and Sonnet 4.6), which the wallet fits to
// the model.

/**
 * The models of `providerId` OpenClaw can use. It sends tools on every turn
 * and never `reasoning_effort`, so OpenAI's models that take tools on Chat
 * Completions only with reasoning off, or not at all, are left out: GPT-6
 * and later. `max_tokens` is the model's own; Anthropic's is overwritten at
 * auth time by `plugins.entries.byoky.config.anthropicMaxTokens` (default
 * 4096) so Tier-1 keys aren't pre-rejected by Anthropic's OTPM gate.
 *
 * OpenClaw's config takes one price per model: today's, for a short prompt
 * (GPT-5.5 and 5.4 and Haiku 5.5 cost more for long ones). cacheWrite is the
 * short-lived write, 0 where the provider charges nothing for it.
 */
export function catalog(providerId: string): ModelDef[] {
  const today = new Date();
  return MODELS.filter((m) => m.providerId === providerId && m.capabilities.tools && !m.toolsNeedReasoningOff).map((m) => {
    const price = priceFor(m.id, today);
    return {
      id: m.id,
      name: m.displayName,
      reasoning: m.capabilities.reasoning,
      input: m.capabilities.vision ? ['text', 'image'] : ['text'],
      cost: {
        input: price?.input ?? 0,
        output: price?.output ?? 0,
        cacheRead: price?.cacheRead ?? 0,
        cacheWrite: price?.cacheWrite ?? 0,
      },
      contextWindow: m.contextWindow,
      maxTokens: m.maxOutput,
    };
  });
}
