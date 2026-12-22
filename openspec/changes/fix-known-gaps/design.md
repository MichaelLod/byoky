# Design

## Context

The extension answers apps on two paths in `background.ts`: the page path, which calls the provider itself, and `proxyViaBridge` for Claude setup tokens. Both send `BYOKY_PROXY_RESPONSE_DONE` and count in a `finally` or after a promise resolves. The third path, for command-line tools, lets the bridge report usage when its reply has ended, and command-line tools can't ask for session usage, so it stays as it is.

The phones' log entries hold `actualProviderId` and `actualModel`, but no key id.

## Goals / Non-Goals

**Goals:** the same numbers in all three wallets, without a change to stored data.

**Non-Goals:** per-key numbers on the phones. Several keys of one provider keep sharing their numbers there.

## Decisions

**Count, then send the end of the reply.** On success, both paths await the usage write and then send DONE. The `finally` block stays for replies that were cut off or cancelled, guarded so that nothing is counted twice. The alternative was to make the session-usage call wait for running writes, but that leaves every other reader with the old race.

**The write must not delay the reply noticeably.** All content has already been forwarded when counting starts; only the end marker waits. The write gets a 1 second limit, after which DONE is sent and counting finishes in the background. An app never hangs on a stuck storage call.

**One helper per phone for "who answered".** Add `servedProviderId` and `servedModel` to the log entry type in Swift and Kotlin (`actual… ?? …`) and use them in the four places that aggregate. Views then can't pick the wrong field again.

**Hide the button rather than move it.** `showFab` becomes true only on the dashboard. Adding a key is one tap away from every other page through the navigation, so a second position isn't worth the layout work.

## Risks / Trade-offs

- [The end marker waits for storage] → 1 second limit, plus a test with a storage call that never returns.
- [Counted twice when the reply fails after counting] → one `recorded` flag per request, covered by a test that breaks the connection between the two steps.
- [Users see phone numbers move between keys after the update] → it is a correction; one line in the release notes.
