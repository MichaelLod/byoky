# Tasks

## 1. Preparation without a change in behaviour

- [x] 1.1 Move building, sending and judging an upstream call into `packages/extension/lib/upstream.ts` and use it on both paths; all existing extension and e2e tests pass unchanged

## 2. Routing rules

- [x] 2.1 Add `fallback` to `Group` and to the result of `resolveRoute`; core tests cover the same provider, another provider, a deleted key and the default group
- [x] 2.2 Add the cases to `gen-routing-vectors.mjs` and regenerate `routing.json`; the core tests read them
- [ ] 2.3 Port to Swift and Kotlin; both read the new vectors and pass
- [x] 2.4 Sign the backup in `routing-state.ts`; tests cover a wallet signed by 1.1.3, a changed backup and a removed one

## 3. Using the backup

- [x] 3.1 Add the rule for which failures count, shared through vectors for all three wallets; tests cover every listed status, 400, 404 and a cancelled request
- [x] 3.2 Extension, page requests: try the backup, count once, log both keys; background tests cover success, both failing and a broken stream
- [x] 3.3 Extension: waiting times per key with their reset on edits; tests with a fake clock pass
- [x] 3.4 Extension, command-line tools: the same through the bridge; background tests pass
- [ ] 3.5 iOS and Android: the same logic in `NativeBridgeHandler` and `ProxyService`; unit tests pass

## 4. What the user sees

- [x] 4.1 Extension: backup choice in the group editor, with the warning for local groups and the hint about a missing key; component tests pass
- [ ] 4.2 iOS and Android: the same in their group editors; UI tests pass
- [ ] 4.3 (extension done) Show in the request history (extension) and the key statistics (phones) that a backup was used and why; tests pass
- [x] 4.4 Describe backups in `/docs` and the README, including that apps need no change; the web tests pass

## 5. Whole-system check

- [x] 5.1 e2e: the fake provider answers 429, the app gets the backup's answer, the next request skips the first key, and the app's usage counts one request each time
- [x] 5.2 Live: an app whose key is refused gets its answer from another real provider
