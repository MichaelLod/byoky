'use client';

import { useState } from 'react';

const AI_PROMPT = `You are helping me set up Claude Code (Anthropic's official CLI) to run on Byoky (https://byoky.com/claude-code).

Context:
- Byoky is a local BYOK wallet ("the MetaMask for API keys"). The browser extension holds my API keys and proxies every LLM request so keys never leave the wallet. Byoky runs no servers.
- The Byoky bridge is a tiny local HTTP proxy on 127.0.0.1:19280. Claude Code talks to the bridge, which forwards through native messaging to the extension, which calls Anthropic.
- I already have the Byoky browser extension installed (Chrome or Firefox) with an Anthropic API key in it. Do not worry about that side.

Your job — run these commands on my machine and report each step:

1. Install Claude Code if I don't already have it:
     npm install -g @anthropic-ai/claude-code
   Verify with \`claude --version\`.

2. Install (or update to) the latest Byoky bridge:
     npm install -g @byoky/bridge@latest
   \`byoky-bridge run\` must list the tool "claude"; if it doesn't, an older copy is in the way: find it with \`which -a byoky-bridge\` and tell me.

3. Tell me to run this myself, in a terminal of my own, because Claude Code needs one:
     byoky-bridge run claude
   It registers the bridge with my browser if needed, opens a browser tab where I click "Connect wallet" and approve Claude Code in the Byoky popup, and then starts Claude Code. Any arguments for Claude Code go after it. It changes none of my files. If the page says the bridge isn't installed, I restart the browser once and run it again.

Troubleshooting cheatsheet (only mention if the relevant error shows up):
- "ECONNREFUSED 127.0.0.1:19280" → the bridge proxy isn't running. Start Claude Code with \`byoky-bridge run claude\`.
- "invalid x-api-key" or "Invalid bearer token" → the wallet credential is bad or expired. Ask me to swap it.
- "rate_limit_error" → my Anthropic account is being throttled upstream. Wait a few minutes.
- Claude Code complains about missing model → override with \`--model claude-sonnet-5-5\` (or another model my key can use).

Rules:
- Run one command at a time and show me the output before moving on.
- If a global npm install fails with EACCES, suggest a per-user npm prefix fix — do NOT auto-sudo.
- Do not edit any files in my repo. This is an install task, not a code change.
- If a step errors, stop and ask me — do not keep retrying.
`;

export function InstallWithAI() {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AI_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard denied — fall through silently */
    }
  };

  return (
    <button
      type="button"
      className="btn btn-secondary"
      onClick={copy}
      style={{ minWidth: '220px' }}
    >
      <span style={{ fontSize: '14px' }}>✦</span>
      {copied ? 'Copied!' : 'Copy AI install prompt'}
    </button>
  );
}
