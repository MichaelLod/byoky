# Design

## Context

The extension answers apps on two paths in `background.ts`: the page path, which calls the provider itself, and `proxyViaBridge` for Claude setup tokens. Both send `BYOKY_PROXY_RESPONSE_DONE` and count in a `finally` or after a promise resolves. The third path, for command-line tools, lets the bridge report usage when its reply has ended, and command-line tools can't ask for session usage, so it stays as it is.

iOS also sends the end of a reply before it logs, but both happen on the main actor without a pause in between, and the page's next message is handled there too. It can't read numbers from before the reply, so iOS needs no change here.

The phones' log entries hold `actualProviderId` and `actualModel`, but no key id. iOS leaves out `actualModel` when a group pins a model of the app's own provider. That goes unnoticed as long as the pinned model is in the request body, which is what iOS logs, but a Gemini pin goes into the URL, so the log names a model that never answered.

## Goals / Non-Goals

**Goals:** the same numbers in all three wallets, without a change to stored data.

**Non-Goals:** per-key numbers on the phones. Several keys of one provider keep sharing their numbers there.

## Decisions

**Count, then send the end of the reply.** On success, both paths await the usage write and then send DONE. The `finally` block stays for replies that were cut off or cancelled, guarded so that nothing is counted twice. The alternative was to make the session-usage call wait for running writes, but that leaves every other reader with the old race.

**The write must not delay the reply noticeably.** All content has already been forwarded when counting starts; only the end marker waits. The write gets a 1 second limit, after which DONE is sent and counting finishes in the background. An app never hangs on a stuck storage call.

**Log both models on iOS.** The direct path logs the app's own request and, next to it, the pinned model, as Android and the extension do.

**One helper per phone for "who answered".** Add `servedProviderId` and `servedModel` to the log entry type in Swift and Kotlin (`actual… ?? …`) and use them in the four places that aggregate. Views then can't pick the wrong field again.

**Hide the button rather than move it.** `showFab` becomes true only on the dashboard. Adding a key is one tap away from every other page through the navigation, so a second position isn't worth the layout work.

**Name at most two asked-for models.** "asked for a, b and 2 more" under the model that answered, worded the same in all three wallets. The extension's statistics get it too; its request history already shows both models.

**A lost tap needs a second tap.** The nightly UI test failed because the tap on the name field had no effect while the simulator was busy, and focus never came, 13 seconds later either. Waiting longer wouldn't have helped, so the helper taps again, up to three times. All UI test classes share it. Checked by dropping every first tap: 20 fields needed the second one, and all 15 tests passed.

**A long press can arrive as a tap.** The first CI run after that failed elsewhere: the simulator stalled for about 3 seconds, the finger-down and finger-up of a long press reached the app together, and the tap opened the app instead of its menu. The app was right, so the test closes it and presses again. Checked by making the first press a tap. Run the UI tests with `SIM_DEVICE_TYPE=iPhone-SE-3rd-generation` to match CI; the script's default is a larger phone.

## Risks / Trade-offs

- [The end marker waits for storage] → 1 second limit, plus a test with a storage call that never returns.
- [Counted twice when the reply fails after counting] → one `recorded` flag per request, covered by a test that breaks the connection between the two steps.
- [Users see phone numbers move between keys after the update] → it is a correction; one line in the release notes.
