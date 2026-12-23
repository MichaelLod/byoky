import { getModel, MODELS, priceFor, type ModelEntry } from './models.js';
import { isFreeRequest, isGenerationUrl, isLocalServerProvider, requestedModel, type SentRequest, type TokenUsage } from './proxy-utils.js';
import type { AuthMethod } from './types.js';

/**
 * What requests cost, estimated from the providers' list prices. In whole
 * millionths of a dollar: one token at $1 per million tokens is one of them,
 * and integers add up the same in every wallet.
 */

/** What a request's price depends on, read from the request as it is sent. */
export interface RequestPricing {
  model: string | undefined;
  /** A model list or a token count: no provider charges for these. */
  free?: true;
  /** Why it has no known price whatever its model: "Byoky doesn't know the price of ...". */
  unpriced?: string;
}

/** Who served a request, as far as its price depends on it. */
export interface PricedCall extends RequestPricing {
  /** The provider that was called, after routing. */
  providerId: string;
  authMethod: AuthMethod;
}

export type RequestCost =
  | { microDollars: number }
  /** Nothing on top of what the user pays anyway: a subscription, or their own machine. */
  | { microDollars: 0; covered: 'subscription' | 'local' }
  /** The wallet knows no price. Not zero. */
  | null;

// Settings that leave the list price as it is, or lower it. Any other value
// counts as one that costs extra, so that a new one can't slip past a cap.
const LIST_PRICE_TIERS = new Set(['auto', 'default', 'standard', 'standard_only', 'flex', 'batch', 'unspecified']);

/** The setting in a request's body that makes it cost more than the list price (2026-12-23). */
function surcharge(body: Record<string, unknown>): string | undefined {
  const set = (v: unknown) => v !== undefined && v !== null;
  // OpenAI's fast and ultrafast tiers, Gemini's priority tier.
  for (const tier of [body.service_tier, body.serviceTier]) {
    if (!set(tier)) continue;
    const name = String(tier).toLowerCase().replace(/^service_tier_/, '');
    if (!LIST_PRICE_TIERS.has(name)) return /^[\w-]{1,20}$/.test(name) ? `the "${name}" service tier` : 'this service tier';
  }
  // Anthropic's fast mode, and its 10% for a region.
  if (set(body.speed) && body.speed !== 'standard') return 'fast mode';
  if (set(body.inference_geo) && body.inference_geo !== 'global') return 'replies from a chosen region';
  // OpenAI answers these at once, and reports their usage only to whoever fetches the reply later.
  if (body.background === true) return 'replies made in the background';
  return undefined;
}

/**
 * Reads from a request what its price depends on. It has to be the request
 * that goes to the provider: one an app wrote says nothing about what it
 * costs once a group has changed it. Whatever can't be read or whose usage
 * isn't reported has no known price.
 */
export function requestPricing(sent: SentRequest): RequestPricing {
  const model = requestedModel(sent);
  if (isFreeRequest(sent.method, sent.url)) return { model, free: true };
  // Images, audio, embeddings, batches and the like.
  if (sent.method.toUpperCase() !== 'POST' || !isGenerationUrl(sent.url)) return { model, unpriced: 'this kind of request' };
  let body: unknown;
  try {
    body = sent.bodyEncoding ? undefined : JSON.parse(sent.body ?? '');
  } catch { /* not JSON */ }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { model, unpriced: "a request it can't read" };
  if (!model) return { model, unpriced: 'a request that names no model' };
  const unpriced = surcharge(body as Record<string, unknown>);
  return unpriced ? { model, unpriced } : { model };
}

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
  if (call.free) return { microDollars: 0 };
  if (call.unpriced) return null;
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
