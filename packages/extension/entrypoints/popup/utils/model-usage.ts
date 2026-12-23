import type { RequestLogEntry } from '@byoky/core';
import { sumCosts, type CostSum } from './cost';

/**
 * One line of a key's "By Model" statistics: a model that answered, and the
 * models apps had asked for when it stood in for them (askedFor, in the
 * order of the log, without `model` itself). Mirrors `ModelUsage` on iOS
 * and Android.
 */
export interface ModelUsage {
  model: string;
  requests: number;
  tokens: number;
  cost: CostSum;
  askedFor: string[];
}

/**
 * The models that served `entries`, most tokens first. A routed or pinned
 * request counts for the model it went to, not the one the app asked for.
 */
export function modelUsage(
  entries: Pick<RequestLogEntry, 'model' | 'actualModel' | 'inputTokens' | 'outputTokens' | 'cost' | 'covered' | 'status'>[],
): ModelUsage[] {
  const byModel = new Map<string, Omit<ModelUsage, 'cost'> & { entries: Parameters<typeof sumCosts>[0] }>();
  for (const e of entries) {
    const served = e.actualModel ?? e.model;
    if (!served) continue;
    const usage = byModel.get(served) ?? { model: served, requests: 0, tokens: 0, askedFor: [], entries: [] };
    usage.entries.push(e);
    usage.requests++;
    usage.tokens += (e.inputTokens ?? 0) + (e.outputTokens ?? 0);
    if (e.model && e.model !== served && !usage.askedFor.includes(e.model)) usage.askedFor.push(e.model);
    byModel.set(served, usage);
  }
  return [...byModel.values()]
    .map(({ entries: served, ...usage }) => ({ ...usage, cost: sumCosts(served) }))
    .sort((a, b) => b.tokens - a.tokens || (a.model < b.model ? -1 : 1));
}

/** "asked for a", "asked for a, b", "asked for a, b and 2 more". */
export function askedForText(askedFor: string[]): string {
  const more = askedFor.length > 2 ? ` and ${askedFor.length - 2} more` : '';
  return `asked for ${askedFor.slice(0, 2).join(', ')}${more}`;
}
