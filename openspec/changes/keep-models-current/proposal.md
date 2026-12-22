# Proposal

## Why

Byoky's model list goes stale within days. It was last updated on 2026-12-08, and on 2026-12-22 it lacks `claude-opus-5-6`, `claude-sonnet-5-6` and OpenAI's flagship `gpt-6.3-astra`. Model names are also copied by hand into about twenty more files (demo, chat, docs, templates, bridge, OpenClaw plugin), where most still offer Claude 4.x.

## What Changes

- The model field in the group editor lists the models the user's own key can call, fetched from the provider. Byoky's built-in list fills in when the provider can't be reached.
- A model Byoky has never heard of follows the rules of its model line, so a new version works before the next Byoky release.
- The built-in list gains the missing models and list prices, including prices that change on a date or with prompt length.
- The demo, chat, templates, Hermes setup and OpenClaw plugin take their models from that list instead of their own copies.
- A new command, `pnpm models:check`, compares the list with what the providers offer and with their announced shutdowns. The release script runs it and prints the differences.
- The default Claude model for automatic routing moves from Sonnet 4.6 to a current one, after a live comparison.

Out of scope: loading a model list from a Byoky server (Byoky has none), and showing prices to users (`add-cost-tracking`).

## Capabilities

### New Capabilities

- `model-catalog`: which models the wallet knows and offers, what it assumes about unknown ones, and how the built-in list stays correct.

### Modified Capabilities

None.

## Impact

- `packages/core/src/models.ts`, `list-models.ts`, `routing.ts`, `translate/adapters/*` (rules by model line), and the embedded phone bundle
- Group editors in the extension, iOS and Android
- `packages/openclaw-plugin/src/index.ts`, `packages/bridge/src/hermes-setup.ts`, `packages/create-byoky-app/templates`, `packages/web`
- `scripts/release.sh`, new `scripts/check-models.mjs`
- The model check needs provider keys, so it runs on the developer's machine, not in the public CI.
