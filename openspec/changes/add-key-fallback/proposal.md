# Proposal

## Why

When a key runs out of quota, hits a rate limit or its provider is down, every app that uses it stops. The wallet often holds another key that would work, but the user has to notice, open the wallet and move the apps by hand. The most common case is a limit reached in the middle of a coding session. Only the wallet can solve this, because only it knows all the user's keys.

## What Changes

- A group can name one backup: another key, or another provider with a model. It is empty by default.
- When the first key fails before any part of the answer has reached the app, the wallet sends the same request to the backup. The app sees one normal reply.
- A key that reported a limit is skipped for as long as the provider asked, so later requests go straight to the backup.
- The wallet shows when a backup served a request, and why.
- It works for apps in the browser, in the phones' built-in browser, and for command-line tools through the bridge.

Out of scope: Claude setup tokens on either side (Anthropic [doesn't permit](https://code.claude.com/docs/en/legal-and-compliance) other apps to route requests through a subscription, so Byoky adds no new use of them), chains of several backups, spreading load across keys, choosing the cheapest model, a backup for the default group (it names no provider), and switching in the middle of an answer.

## Capabilities

### New Capabilities

- `request-routing`: which key, provider and model serve an app's request, and what happens when they can't.

### Modified Capabilities

None.

## Impact

- `packages/core/src/routing.ts` and `types.ts`, with the Swift and Kotlin copies and the shared `routing.json` vectors
- `background.ts`: the upstream call moves into its own module, because pages and local tools need the same logic
- `packages/extension/lib/routing-state.ts` (signed group settings), group editors in all wallets, request log
