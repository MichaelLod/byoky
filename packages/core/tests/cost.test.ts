import { describe, expect, it } from 'vitest';
import { costOf, formatDollars, hasPrice, requestPricing, spendMonth } from '../src/cost.js';
import { parseUsage } from '../src/proxy-utils.js';
import type { AuthMethod } from '../src/types.js';
import vectors from './vectors/cost.json';

describe('vectors/cost.json', () => {
  it.each(vectors.usage.map((c) => [c.name, c] as const))('usage: %s', (_name, c) => {
    expect(parseUsage(c.providerId, c.reply)).toEqual(c.expect);
  });

  it.each(vectors.costs.map((c) => [c.name, c] as const))('cost: %s', (_name, c) => {
    const call = { providerId: c.providerId, model: c.model ?? undefined, authMethod: c.authMethod as AuthMethod };
    expect(costOf(c.usage, call, new Date(c.at))).toEqual(c.expect);
    expect(hasPrice(call, new Date(c.at))).toBe(c.expect !== null);
  });

  it.each(vectors.pricing.map((c) => [c.name, c] as const))('pricing: %s', (_name, c) => {
    expect(requestPricing({ method: c.method, url: c.url, body: c.body ?? undefined, ...(c.encoded ? { bodyEncoding: 'base64' as const } : {}) })).toEqual(c.expect);
  });

  it('a request that is free or has no price is so whatever its model', () => {
    const call = { providerId: 'openai', model: 'gpt-6-luna', authMethod: 'api_key' as const };
    const usage = { inputTokens: 1_000_000, outputTokens: 0 };
    expect(costOf(usage, call, new Date())).not.toBeNull();
    expect(costOf(usage, { ...call, free: true }, new Date())).toEqual({ microDollars: 0 });
    expect(costOf(usage, { ...call, unpriced: 'fast mode' }, new Date())).toBeNull();
    // Nothing costs extra on the user's own machine or subscription.
    expect(costOf(usage, { ...call, providerId: 'ollama', unpriced: 'fast mode' }, new Date())).toEqual({ microDollars: 0, covered: 'local' });
  });
});

describe('dollar amounts', () => {
  it('show small ones apart, and never a cost as nothing', () => {
    expect([0, 1, 999, 1_000, 3_400, 10_000, 1_239_000, 1_234_567_890].map(formatDollars))
      .toEqual(['$0.00', '<$0.001', '<$0.001', '$0.001', '$0.003', '$0.01', '$1.24', '$1,234.57']);
  });

  it('count for the device\'s month', () => {
    expect(spendMonth(new Date(2026, 11, 31, 23, 59))).toBe('2026-12');
    expect(spendMonth(new Date(2027, 0, 1))).toBe('2027-01');
  });
});
