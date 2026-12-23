import { getModel, MODELS, priceFor, type ModelEntry } from './models.js';
import { isLocalServerProvider, type TokenUsage } from './proxy-utils.js';
import type { AuthMethod } from './types.js';

/**
 * What requests cost, estimated from the providers' list prices. In whole
 * millionths of a dollar: one token at $1 per million tokens is one of them,
 * and integers add up the same in every wallet.
 */

/** Who served a request, as far as its price depends on it. */
export interface PricedCall {
  /** The provider that was called, after routing. */
  providerId: string;
  model: string | undefined;
  authMethod: AuthMethod;
}

export type RequestCost =
  | { microDollars: number }
  /** Nothing on top of what the user pays anyway: a subscription, or their own machine. */
  | { microDollars: 0; covered: 'subscription' | 'local' }
  /** The wallet knows no price. Not zero. */
  | null;

/** The entry with a price for `model`; also for a dated snapshot of it, which costs the same. */
function pricedModel(model: string, providerId: string): ModelEntry | undefined {
  const undated = (id: string) => id.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  const entry = getModel(model) ?? MODELS.find((m) => undated(m.id) === undated(model));
  // Another host's price for the same model is its own (Azure, OpenRouter).
  return entry?.providerId === providerId && entry.prices ? entry : undefined;
}

/** The estimated cost of a request that used `usage`, at the prices of `at`. */
export function costOf(usage: TokenUsage, call: PricedCall, at: Date): RequestCost {
  if (isLocalServerProvider(call.providerId)) return { microDollars: 0, covered: 'local' };
  if (call.authMethod === 'oauth') return { microDollars: 0, covered: 'subscription' };
  const entry = call.model ? pricedModel(call.model, call.providerId) : undefined;
  const price = entry && priceFor(entry.id, at, usage.inputTokens);
  if (!price) return null;
  const { cacheReadTokens: read = 0, cacheWriteTokens: write = 0, cacheWriteLongTokens: long = 0 } = usage;
  const cost = (usage.inputTokens - read - write - long) * price.input
    + read * price.cacheRead
    + write * (price.cacheWrite ?? price.input)
    + long * (price.cacheWriteLong ?? price.cacheWrite ?? price.input)
    + usage.outputTokens * price.output;
  // Prices have few decimals, so what is left beyond the sixth is the
  // arithmetic's, not the price's. Rounded up: a cap must hold.
  return { microDollars: Math.ceil(Number(cost.toFixed(6))) };
}

/** Whether a request to this model can be held to a dollar cap. */
export function hasPrice(call: PricedCall, at: Date): boolean {
  return costOf({ inputTokens: 0, outputTokens: 0 }, call, at) !== null;
}

/** The month a dollar cap counts for: `2026-12`, in the device's time zone. */
export function spendMonth(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
}

/** `$1.24`, `$0.003`, `<$0.001`: enough digits to tell small amounts apart. */
export function formatDollars(microDollars: number): string {
  const dollars = microDollars / 1_000_000;
  if (microDollars > 0 && dollars < 0.001) return '<$0.001';
  const digits = dollars > 0 && dollars < 0.01 ? 3 : 2;
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
