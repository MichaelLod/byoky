import { ogCard, ogSize } from '../og-card';

export const alt = 'Run Claude Code with Byoky — your API key stays in your wallet';
export const size = ogSize;
export const contentType = 'image/png';

export default function Image() {
  return ogCard({
    badge: '5-MINUTE GUIDE',
    headline: 'RUN CLAUDE CODE',
    accent: 'WITH BYOKY',
    sub: 'One command, a monthly cap, any provider’s models. Your keys stay in your wallet.',
  });
}
