// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ogCard } from '../app/og-card';

const CARD = { badge: 'OPEN SOURCE', headline: 'THE WALLET', accent: 'FOR API KEYS', sub: 'Keys stay in the wallet.' };
const PNG = [0x89, 0x50, 0x4e, 0x47];

describe('the site build', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The cards are drawn during `next build`. They, and the pages, used to get
  // their fonts from Google then: a bad answer failed the build, or drew the
  // cards in another font until the next deploy.
  it('draws the share cards with its own fonts, without the network', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', fetchMock);
    const res = await ogCard(CARD);
    expect([...new Uint8Array(await res.arrayBuffer()).slice(0, 4)]).toEqual(PNG);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks Google for no fonts', () => {
    const app = join(__dirname, '../app');
    const sources = readdirSync(app, { recursive: true, encoding: 'utf-8' })
      .filter((f) => /\.(tsx?|css)$/.test(f) && statSync(join(app, f)).isFile());
    expect(sources.length).toBeGreaterThan(20);
    const hits = sources.filter((f) => /from 'next\/font\/google'|fonts\.(googleapis|gstatic)\.com/.test(readFileSync(join(app, f), 'utf-8')));
    expect(hits).toEqual([]);
  });
});
