# Proposal

## Why

Answering an app with another provider's model is Byoky's main promise, and what people ask for most in tools for coding agents ([where the demand is](../../research/2026-12-23-demand.md)): the most used switcher has 163,000 stars. In Byoky it takes six steps in two places: approve the app, open Connected Apps, create a group, name it, choose provider, key and model, move the app. Most people who approve an app never learn that they could.

## What Changes

- The approval asks one more thing, already answered: which key and model answers this app. The user can leave it as the app asks, take one of their groups, or pick a key and a model there.
- `byoky-bridge run --use <model> <tool>` starts a tool with that model proposed: the approval shows it chosen, and the user confirms. `byoky-bridge run --use gpt-6-luna claude` is Claude Code on GPT-6 Luna.
- A connected app's card offers the same choice.

Out of scope: letting an app or tool change its model without the user, and choosing several models for one app (Claude Code's small and large one).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `request-routing`: the choice while approving
- `tool-setup`: a proposed model

## Impact

- Core: `ConnectRequest.suggestedModel`; SDK passes it on
- Extension: `ApprovalRequest.tsx`, `ConnectedApps.tsx`, `background.ts` (approve, connect), `lib/connect-request.ts`
- iOS and Android: the app list. (There is no approval there: opening an app in the wallet's browser is the user's consent.)
- Bridge: `run-mode.ts`, `connect-mode.ts`, CLI help, README; `/docs`, `/claude-code`
