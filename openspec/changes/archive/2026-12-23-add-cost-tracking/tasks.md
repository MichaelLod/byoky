# Tasks

## 1. Calculation in core

- [x] 1.1 Return the cached token parts from usage parsing for Anthropic, OpenAI (both APIs) and Gemini, streamed and not; new tests pass, and every existing token count is unchanged
- [x] 1.2 Add `costOf(usage, model, date)` in micro-dollars; tests cover cached parts, a dated price, a prompt-size step, a subscription, a local server and an unknown model
- [x] 1.3 Write the cases as shared vectors, expose the function in `mobile-entry.ts` and sync the bundle; a bundle test passes
- [x] 1.4 Return the cached parts from the Swift and Kotlin parsers; both pass the shared vectors

## 2. Recording

- [x] 2.1 Extension: store the cost with each log entry and add it to the signed monthly total; tests cover a new month, a wallet signed by 1.1.3 and a changed total
- [x] 2.2 A setup token's requests are marked as covered by the subscription, on both paths; background tests pass
- [x] 2.3 iOS and Android: the same totals in their ledgers; unit tests with a fake clock pass

## 3. The cap

- [x] 3.1 Add the dollar cap to `TokenAllowance` and to the check in core, with reservations and the rule for unpriced models; tests cover each scenario in the spec
- [x] 3.2 Sign the cap in `routing-state.ts`; tests cover a wallet from 1.1.3 and a raised cap
- [x] 3.3 Port the check to Swift and Kotlin; shared vectors pass
- [x] 3.4 Extension, iOS and Android: field for the cap in the app's limits, with the current month's spending; UI tests pass

## 4. Showing it

- [x] 4.1 Extension: estimated dollars on the dashboard, in key statistics, connected apps and request history, with "no price" and "subscription"; component tests pass
- [x] 4.2 iOS and Android: the same in key statistics and app details; screenshots at the largest text size show no cut-off amounts
- [x] 4.3 Update `/docs`, the SDK README (`QUOTA_EXCEEDED`) and the README table; the web tests pass

## 5. Whole-system check

- [x] 5.1 e2e: an app with a small cap is refused once the fake provider's usage reaches it, and shows what it spent (the next month is covered by the background tests, with a fake clock)
- [ ] 5.2 (moved to TODO.md, needs the providers' usage pages) Live: ten requests with caching on Anthropic and OpenAI; the sum of the estimates is within 5% of the providers' usage pages, and the result is noted in `design.md`
