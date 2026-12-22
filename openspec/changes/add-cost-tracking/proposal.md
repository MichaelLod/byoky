# Proposal

## Why

Byoky's promise includes spending caps, but it counts only tokens. Nobody thinks in tokens: 100,000 of them cost a few cents on one model and several dollars on another, and an app's cap means something different each time its group changes. Prompt caching distorts it further, because cached tokens cost about a tenth but count in full. The caps also run for the lifetime of an app, so a regular user has to raise them by hand.

## What Changes

- The wallet estimates what each request cost, from the providers' list prices and the actual token counts, including cached tokens.
- Usage per key, app and model shows dollars next to tokens.
- An app can have a monthly cap in dollars, next to the existing token limits.
- Requests on a Claude subscription and on local models show no cost.
- Models without a known price are marked "no price" instead of being counted as free.

Out of scope: actual invoices or balances from providers, other currencies, negotiated prices, and any payment feature. The existing token limits keep working as they are.

## Capabilities

### New Capabilities

- `spend-tracking`: how the wallet estimates what requests cost, shows it, and enforces a money limit per app.

### Modified Capabilities

None. `usage-accounting` (from `fix-known-gaps`) keeps its rules for counting tokens.

## Impact

- `packages/core`: usage parsing (cached tokens kept apart), cost calculation from the prices added in `keep-models-current`
- iOS and Android usage parsers, ledgers and statistics; extension log, signed usage totals, dashboard, connected apps
- `computeAllowanceCheck` and its copies on the phones
- `/docs`: the meaning of `QUOTA_EXCEEDED`, the spending cap section
