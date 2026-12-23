import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '../src/catalog.js';

const cost = (provider: string, id: string) => catalog(provider).find((m) => m.id === id)?.cost;

describe('catalog', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('gives OpenClaw the price of the day', () => {
    // Google doubles its Flash prices on 2027-01-01. OpenClaw's config gets
    // the new one at the next login, without a release.
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z') });
    expect(cost('gemini', 'gemini-3.6-flash')).toEqual({ input: 0.75, output: 3.75, cacheRead: 0.075, cacheWrite: 0 });
    vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
    expect(cost('gemini', 'gemini-3.6-flash')).toEqual({ input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite: 0 });
  });

  it('gives the short-prompt price, with cache writes where they cost extra', () => {
    expect(cost('anthropic', 'claude-haiku-5-5')).toEqual({ input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 });
    expect(cost('openai', 'gpt-5.5')).toEqual({ input: 5, output: 30, cacheRead: 0.5, cacheWrite: 0 });
  });

  it('has the GPT-6 models, which take tools on the API the plugin configures', () => {
    expect(catalog('openai').map((m) => m.id)).toEqual(expect.arrayContaining(['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna']));
    expect(catalog('openai')[0].id).toBe('gpt-5.5');
  });
});
