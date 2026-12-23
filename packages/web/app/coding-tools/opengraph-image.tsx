import { ogCard, ogSize } from '../og-card';

export const alt = 'Run Codex, Claude Code and OpenCode with Byoky';
export const size = ogSize;
export const contentType = 'image/png';

export default function Image() {
  return ogCard({
    badge: 'ONE COMMAND',
    headline: 'YOUR CODING TOOLS',
    accent: 'ON YOUR OWN KEYS',
    sub: 'Codex, Claude Code and OpenCode, with your Byoky wallet behind them.',
  });
}
