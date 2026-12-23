# Design

## Context

`parseUsage` returns input and output tokens and adds Anthropic's cached tokens to the input, so an app can't escape its limit with large cached prompts. That must stay for token limits, but it loses what a price needs. The Swift and Kotlin parsers do the same. The extension keeps lifetime totals per app and provider under a signature; the request log keeps only the last 500 entries and can't serve as the basis for a cap. Prices per model come from `keep-models-current`.

## Goals / Non-Goals

**Goals:** estimates close to the bill for the providers with known prices, and a cap that holds.

**Non-Goals:** cent-exact billing. Discounts, taxes, batch prices and server-side tool fees are not covered.

## Decisions

**Keep the parts, derive the sum.** The usage result gains optional `cacheReadTokens`, `cacheWriteTokens` and `cacheWriteLongTokens`. `inputTokens` keeps its meaning (everything), so token limits don't move. New input is the total minus the parts. OpenAI and Gemini report cached tokens as part of the prompt, Anthropic next to it; the parser evens that out. GPT-6 also charges for writing to its cache and reports it as `cache_write_tokens` within the prompt (live, 2026-12-23: 9,810 of 9,813 tokens on the first call), so leaving it out would undercount a long prompt by a fifth.

**Whole millionths of a dollar.** Costs are stored as integers in micro-dollars, computed once when the request ends, and rounded up. Decimal fractions would drift between JavaScript, Swift and Kotlin and break shared vectors and signatures.

**Computed in core, on every wallet.** The phones call the calculation through the embedded bundle, so there is one price table and one formula. Android versions without the bundle's engine show tokens only, and the dollar cap can't be set there.

**A total per month next to the lifetime tokens.** `spendTotals = { '2026-12': { origin: microDollars } }` lives in the signed usage part, in the form of the token totals, so the same code counts, checks and salvages it, so a request still costs one signature. Only the current month is kept. A total whose month isn't the current one counts as zero and is replaced with the next write.

**Signing without a migration.** As in `add-key-fallback`, the spending total and the dollar cap are appended to the signed text only when present. A wallet from 1.1.3 has neither and verifies unchanged.

**Refuse what has no price under a cap.** Letting it pass would make the cap a suggestion, and an app could choose such a request on purpose. The price is read from the request as it is sent (`requestPricing`), and anything not known to cost the list price counts as unpriced: encoded bodies, requests without a model, batches, images, background replies, and the options that cost extra. Those are OpenAI's fast and ultrafast tiers, Gemini's priority tier (75 to 100% more), Anthropic's fast mode and its 10% for a region (their pricing pages, 2026-12-23). The normal values are listed rather than the dear ones, so a new tier can't slip through. Without a dollar cap these requests work, and show as having no price.

**Reserve before sending.** A running request holds the price of its estimated prompt plus the output it asks for, through the existing reservation for tokens. A backup's call raises that to its own price first, in one step with another look at the cap.

**Calendar month, device time.** People compare with a monthly budget. A rolling 30 days would match no bill and be harder to explain.

## Risks / Trade-offs

- [Prices go out of date] → `models:check` reports price rows older than 90 days, estimates are labelled as such, and changes known in advance carry a start date.
- [A user sets the clock forward to reset a cap] → it is the user's own cap; apps can't change the clock.
- [The last request goes slightly over the cap] → the same as for token limits today: a request is refused once the cap is reached, not when it might be.
- [An OpenAI project can be set to the fast tier as a whole, and a request doesn't show it] → the estimates are too low then; the explanation says that the provider's bill decides.
- [Providers reached through others, such as OpenRouter, charge different prices] → only their models with a listed price of their own are priced.

## Migration Plan

Log entries from before the update have no cost and show as "no price". Spending starts at zero with the update, and the statistics name the start date.
