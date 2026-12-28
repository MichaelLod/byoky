# Proposal

## Why

`byoky-bridge run` knows Codex, Claude Code and OpenCode. Other coding agents that people use as much, or nearly, only work as "Local program", if at all: they share one app in the wallet, so they can't have their own model or cap.

Downloads from npm in the 30 days up to 2026-12-27, and PyPI's last month for Vibe:

| Tool | Downloads | How it takes another address |
|---|---|---|
| Codex (there already) | 126.8 million | |
| Claude Code (there already) | 57.1 million | |
| **Pi** (`@earendil-works/pi-coding-agent`) | 39.7 million | An extension given with `-e` that sets a provider's `baseUrl`; it reads no variable for it |
| OpenCode (there already) | 15.0 million | |
| **GitHub Copilot CLI** (`@github/copilot`) | 10.0 million | A providers file named by `COPILOT_PROVIDERS_CONFIG`; no GitHub account needed |
| Gemini CLI | 2.5 million | Refuses its own login type then (tried with 0.74.1) |
| **Qwen Code** (`@qwen-code/qwen-code`) | 1.5 million | `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` |
| **Mistral Vibe** (`mistral-vibe`) | 1.0 million | `VIBE_*` variables, which outrank its files |

Pi matters most: it ignores the variables that `run -- pi` sets, so today its requests don't reach the wallet.

## What Changes

- `byoky-bridge run pi`, `copilot`, `qwen` and `vibe` start these tools with the user's wallet behind them, with `--use` and everything else that `run` does.
- Each is an app of its own in the wallet, by name.
- A tool is only added once it has been run for real against the wallet: a question, a tool call, and `--use` with another provider's model. One that fails stays out, and the reason is written next to Gemini CLI's.

Out of scope: tools below 500,000 downloads a month (Cline, Kilo Code, Aider, Crush), which `run --` may already start; editing a tool's own files; subscriptions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tool-setup`: more tools by name, and what happens with one that needs a model named.

## Impact

- `packages/bridge`: `run-mode.ts`, a small Pi extension in the package, help and README
- Extension: names for the new addresses (`lib/local-tools.ts`). With an older extension the tools work, but the wallet shows only their address.
- `/docs`, the home page, the README
