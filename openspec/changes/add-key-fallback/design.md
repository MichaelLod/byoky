# Design

## Context

`resolveRoute` picks one key per request. It deliberately never replaces a pinned key: a silent swap would hide which key is paying. The extension then has three paths that call a provider: page requests (`handleRequest`), setup tokens through the bridge (`proxyViaBridge`), and command-line tools (`handleBridgeProxyRequest`). For setup tokens from command-line tools the bridge streams the answer straight to the tool, and the extension sees only a report at the end.

Group settings are signed in the extension. The signed text lists each group's fields explicitly.

## Goals / Non-Goals

**Goals:** one implementation of "try, judge, try the backup" for all paths; no waiting once a limit is known.

**Non-Goals:** retrying the same key. Provider SDKs already do that.

## Decisions

**One optional backup per group.** `Group` gains `fallback?: { providerId, credentialId?, model? }`. A list would raise questions about order and loops, and one backup covers the cases named in the proposal. A list can replace it later without losing data.

**The resolver returns both.** `resolveRoute` returns the decision as today plus an optional `fallback` decision, resolved by the same rules. Swift and Kotlin follow, checked by new cases in `routing.json`.

**Judge by status, before the first byte.** Every path knows the status before it passes anything on, so the switch is invisible to the app. The request is translated from the app's original body for each attempt, never from the first attempt's output.

**A shared module for the attempt.** Move building, sending and judging an upstream call from `background.ts` to `lib/upstream.ts`, first without any change in behaviour, with the existing tests as proof. Adding the logic three times would triple the ways to get it wrong.

**The bridge holds back a failed answer.** The direct request gains `holdStatuses`. If the provider answers with one of them, the bridge sends the extension `proxy_direct_held` with status and headers and passes nothing to the tool. The extension then either serves the backup or releases the held error. The bridge announces support at start, as `reportsDirectFetch` does today. With an older bridge the first error goes to the tool as it does now.

**Waiting times stay in memory.** They are kept per key and lost when the browser restarts, which costs one extra failed request at most. The time comes from `retry-after` or Anthropic's reset header. The 1 hour limit keeps a wrong header from disabling a key for days. 401, 402 and 403 set no waiting time, so a repaired key works at once.

**Signing without a migration.** A group's signed entry gets a seventh element only when a backup is set. Wallets without backups produce exactly the text that 1.1.3 signed. Removing or changing a backup changes the text and fails the check.

**403 counts as a key problem.** Providers use it for keys without access to a model. It can also mean a refused region, where a backup helps too.

## Risks / Trade-offs

- [The backup costs money the user didn't expect] → off by default, a visible marker in the history, and the app's limits apply to both.
- [Longer wait when the first provider hangs] → no extra timeout is added; only a real failure or status triggers the backup. Slow reasoning models must not be cut off.
- [Answers differ in style between models] → the editor recommends a key of the same provider first.
- [Older extension with a newer wallet] → a downgraded extension would see a signature mismatch for groups with a backup and pause apps. Stores don't downgrade, so this is accepted.

## Migration Plan

No stored data is converted. Groups without a backup behave exactly as before.
