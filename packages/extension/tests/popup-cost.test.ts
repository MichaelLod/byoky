import { describe, it, expect } from 'vitest';
import { costText, sumCosts } from '../entrypoints/popup/utils/cost';
import { modelUsage } from '../entrypoints/popup/utils/model-usage';

const entry = (fields: Record<string, unknown>) => ({ status: 200, inputTokens: 10, outputTokens: 10, ...fields });
const text = (...entries: Array<Record<string, unknown>>) => costText(sumCosts(entries.map(entry)));

describe('estimated costs', () => {
  it('say when part of a total, or all of it, has no price', () => {
    expect(text({ cost: 1_000_000 }, { cost: 240_000 })).toBe('≈ $1.24');
    expect(text({ cost: 1_000_000 }, {})).toBe('≈ $1.00+');
    expect(text({}, {})).toBe('no price');
    expect(text({ cost: 0 })).toBe('≈ $0.00');
    expect(text({ cost: 3 })).toBe('<$0.001');
  });

  it('name a subscription and the user\'s own machine', () => {
    expect(text({ covered: 'subscription' })).toBe('subscription');
    expect(text({ covered: 'local' })).toBe('on your device');
    expect(text({ covered: 'subscription' }, { cost: 10_000 })).toBe('≈ $0.01');
  });

  it('leave out requests that used nothing', () => {
    expect(text({ inputTokens: undefined, outputTokens: undefined })).toBe('');
    expect(text({ inputTokens: 0, outputTokens: 0 }, { cost: 10_000 })).toBe('≈ $0.01');
  });

  it('are counted for the model that answered', () => {
    const models = modelUsage([
      entry({ model: 'gpt-5.5', actualModel: 'claude-haiku-5-5', cost: 5_000 }),
      entry({ model: 'claude-haiku-5-5', cost: 5_000 }),
      entry({ model: 'llama', inputTokens: 1 }),
    ]);
    expect(models.map((m) => [m.model, costText(m.cost)])).toEqual([['claude-haiku-5-5', '≈ $0.01'], ['llama', 'no price']]);
  });
});
