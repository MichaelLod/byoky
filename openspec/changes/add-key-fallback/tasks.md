# Tasks

## 1. Preparation without a change in behaviour

- [ ] 1.1 Move building, sending and judging an upstream call into `packages/extension/lib/upstream.ts` and use it on all three paths; all existing extension and e2e tests pass unchanged

## 2. Routing rules

- [ ] 2.1 Add `fallback` to `Group` and to the result of `resolveRoute`; core tests cover the same provider, another provider, a deleted key and the default group
- [ ] 2.2 Add the cases to `gen-routing-vectors.mjs` and regenerate `routing.json`; the core tests read them
- [ ] 2.3 Port to Swift and Kotlin; both read the new vectors and pass
- [ ] 2.4 Sign the backup in `routing-state.ts`; tests cover a wallet signed by 1.1.3, a changed backup and a removed one

## 3. Using the backup

- [ ] 3.1 Add the rule for which failures count, shared through vectors for all three wallets; tests cover every listed status, 400, 404 and a cancelled request
- [ ] 3.2 Extension, page requests: try the backup, count once, log both keys; background tests cover success, both failing and a broken stream
- [ ] 3.3 Extension: waiting times per key with their reset on edits; tests with a fake clock pass
- [ ] 3.4 Setup tokens on the page path: the backup takes over from a 429 through the bridge; a test with the fake bridge passes
- [ ] 3.5 Bridge: `holdStatuses` and the held answer, announced at start; bridge tests cover hold, release, a tool that hangs up, and an older extension
- [ ] 3.6 Extension, command-line tools: serve the backup after a held answer; the e2e test with the bridge passes, also with a bridge that lacks the feature
- [ ] 3.7 iOS and Android: the same logic in `NativeBridgeHandler` and `ProxyService`; unit tests pass

## 4. What the user sees

- [ ] 4.1 Extension: backup choice in the group editor, with the warning for local groups and the hint about a missing key; component tests pass
- [ ] 4.2 iOS and Android: the same in their group editors; UI tests pass
- [ ] 4.3 Show in the request history (extension) and the key statistics (phones) that a backup was used and why; tests pass
- [ ] 4.4 Describe backups in `/docs` and the README, including that apps need no change; the web tests pass

## 5. Whole-system check

- [ ] 5.1 e2e: the fake provider answers 429, the app gets the backup's answer, the next request skips the first key, and the app's usage counts one request each time
- [ ] 5.2 Live: a Claude Code session on a setup token with an API key as backup survives a forced 429 at the bridge
