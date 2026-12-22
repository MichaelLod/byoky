# Tasks

## 1. Calculation in core

- [ ] 1.1 Return the cached token parts from usage parsing for Anthropic, OpenAI (both APIs) and Gemini, streamed and not; new tests pass, and every existing token count is unchanged
- [ ] 1.2 Add `costOf(usage, model, date)` in micro-dollars; tests cover cached parts, a dated price, a prompt-size step, a subscription, a local server and an unknown model
- [ ] 1.3 Write the cases as shared vectors, expose the function in `mobile-entry.ts` and sync the bundle; a bundle test passes
- [ ] 1.4 Return the cached parts from the Swift and Kotlin parsers; both pass the shared vectors

## 2. Recording

- [ ] 2.1 Extension: store the cost with each log entry and add it to the signed monthly total; tests cover a new month, a wallet signed by 1.1.3 and a changed total
- [ ] 2.2 Command-line tools with a setup token: the bridge's report carries the cached parts; bridge and background tests pass, also with a report from an older bridge
- [ ] 2.3 iOS and Android: the same totals in their ledgers; unit tests with a fake clock pass

## 3. The cap

- [ ] 3.1 Add the dollar cap to `TokenAllowance` and to the check in core, with reservations and the rule for unpriced models; tests cover each scenario in the spec
- [ ] 3.2 Sign the cap in `routing-state.ts`; tests cover a wallet from 1.1.3 and a raised cap
- [ ] 3.3 Port the check to Swift and Kotlin; shared vectors pass
- [ ] 3.4 Extension, iOS and Android: field for the cap in the app's limits, with the current month's spending; UI tests pass

## 4. Showing it

- [ ] 4.1 Extension: estimated dollars on the dashboard, in key statistics, connected apps and request history, with "no price" and "subscription"; component tests pass
- [ ] 4.2 iOS and Android: the same in key statistics and app details; screenshots at the largest text size show no cut-off amounts
- [ ] 4.3 Update `/docs`, the SDK README (`QUOTA_EXCEEDED`) and the README table; the web tests pass

## 5. Whole-system check

- [ ] 5.1 e2e: an app with a small cap is refused once the fake provider's usage reaches it, and works again in the next month (fake clock)
- [ ] 5.2 Live: ten requests with caching on Anthropic and OpenAI; the sum of the estimates is within 5% of the providers' usage pages, and the result is noted in `design.md`
