# Proposal

## Why

Coding agents are where people type in most of their AI keys and spend most on them (`openspec/research/2026-12-23-demand.md`). Byoky has a local bridge for them, but starting one takes five steps: install the bridge, connect, export two variables, know which, and do it again after every browser restart or lock. All tools share one app in the wallet, so they can't have their own model or cap. Codex isn't described at all.

## What Changes

- `byoky-bridge run codex` (also `claude`, `opencode`) starts the tool with the user's wallet behind it. Any other program works with `byoky-bridge run -- <command>`.
- It registers the bridge with the browser if needed, asks for approval in the wallet, and changes no file of the tool's.
- Each tool is an app of its own in the wallet, by name, with its own group, model and cap.
- When the wallet locks or the browser restarts during a session, the tool's next request waits while the wallet asks to unlock, then goes through.
- The approval page no longer loads fonts from Google.

Out of scope: Windows (the bridge doesn't support it yet), editing the tools' config files, desktop apps that read only those files, tools that need a subscription's login, and Gemini CLI, which refuses its own login type when its address is changed (tried with 0.74.1).

## Capabilities

### New Capabilities

- `tool-setup`: how a program on the user's computer is started with the wallet behind it.

### Modified Capabilities

None.

## Impact

- `packages/bridge`: a `run` command, a small local relay per run, the approval page
- Extension: names for the tools' addresses
- `/docs`, the home page, the bridge README and the README
- Needs `add-openai-responses` for Codex on anything but OpenAI
