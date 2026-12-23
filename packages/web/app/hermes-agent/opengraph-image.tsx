import { ogCard, ogSize } from '../og-card';

export const alt = 'Run Hermes Agent with Byoky — your API key stays in your wallet';
export const size = ogSize;
export const contentType = 'image/png';

export default function Image() {
  return ogCard({
    badge: '5-MINUTE GUIDE',
    headline: 'RUN HERMES AGENT',
    accent: 'WITH BYOKY',
    sub: 'Your own API keys, a monthly cap, any provider’s models. The keys stay in your wallet.',
  });
}
