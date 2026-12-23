import { formatDollars, type RequestLogEntry } from '@byoky/core';

/** What requests cost together, as far as the wallet knows. */
export interface CostSum {
  microDollars: number;
  /** Requests that used tokens, but whose model has no known price. */
  unpriced: number;
  priced: number;
  /** Requests on a subscription or on the user's own machine. */
  covered: Partial<Record<'subscription' | 'local', number>>;
}

type Entry = Pick<RequestLogEntry, 'cost' | 'covered' | 'inputTokens' | 'outputTokens' | 'status'>;

export function sumCosts(entries: Entry[]): CostSum {
  const sum: CostSum = { microDollars: 0, unpriced: 0, priced: 0, covered: {} };
  for (const e of entries) {
    if (e.covered) sum.covered[e.covered] = (sum.covered[e.covered] ?? 0) + 1;
    else if (e.cost !== undefined) {
      sum.microDollars += e.cost;
      sum.priced++;
    } else if ((e.inputTokens ?? 0) + (e.outputTokens ?? 0) > 0) sum.unpriced++;
  }
  return sum;
}

/** An estimated amount: `≈ $1.24`, or `<$0.001`. */
export function estimated(microDollars: number): string {
  const text = formatDollars(microDollars);
  return text.startsWith('<') ? text : `≈ ${text}`;
}

/**
 * A sum in a few characters: `≈ $1.24`, `≈ $1.24+` when part of it has no
 * price, `no price`, `subscription`, `on your device`; empty for nothing.
 */
export function costText(sum: CostSum): string {
  if (sum.priced > 0) return `${estimated(sum.microDollars)}${sum.unpriced > 0 ? '+' : ''}`;
  if (sum.unpriced > 0) return 'no price';
  if (sum.covered.subscription) return 'subscription';
  return sum.covered.local ? 'on your device' : '';
}

/**
 * What a dollar field holds, in millionths of a dollar: null when it is empty
 * (no cap), or 'invalid'. One separator with one or two digits after it is
 * the decimal one, a comma too. A thousands separator is refused rather than
 * guessed: "1,000" is a thousand dollars to some and one to others.
 */
export function parseDollars(raw: string): number | null | 'invalid' {
  const text = raw.trim().replace(/^\$\s*/, '');
  if (text === '') return raw.trim() === '' ? null : 'invalid';
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(text)) return 'invalid';
  return Math.round(Number(text.replace(',', '.')) * 1_000_000);
}

/** A stored cap as its field shows it: `5`, `2.50`. */
export function dollarField(microDollars: number | undefined): string {
  if (microDollars === undefined) return '';
  const dollars = microDollars / 1_000_000;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}
