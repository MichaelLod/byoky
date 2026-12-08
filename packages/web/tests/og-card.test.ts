// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ogCard } from '../app/og-card';

const CARD = { badge: 'OPEN SOURCE', headline: 'THE WALLET', accent: 'FOR API KEYS', sub: 'Keys stay in the wallet.' };
const PNG = [0x89, 0x50, 0x4e, 0x47];

async function png(): Promise<number[]> {
  const res = await ogCard(CARD);
  return [...new Uint8Array(await res.arrayBuffer()).slice(0, 4)];
}

describe('share cards', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The cards are drawn during `next build`. Both of these used to end in
  // "No fonts are loaded" and a failed build.
  it('are still drawn when Google Fonts cannot be reached', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', fetchMock);
    expect(await png()).toEqual(PNG);
    // Two fonts, three tries each.
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('are still drawn when Google Fonts answers without a TTF', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response("@font-face { src: url(https://example.test/f.woff2) format('woff2'); }")));
    expect(await png()).toEqual(PNG);
  });
});
