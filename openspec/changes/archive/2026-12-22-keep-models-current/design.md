# Design

## Context

`models.ts` holds about twenty models with their abilities and limits. The adapters add rules by name pattern, some open-ended (`gpt-5` and up reasons), some exact: `ALWAYS_REASONING` names `gpt-6-astra`, `gpt-6.1-sol` and `gpt-6.2-(astra|sol)`, so `gpt-6.3-astra` slips through and gets the provider's 400. `list-models.ts` can already read every provider's model list, but only apps use it, through the SDK. The OpenClaw plugin has its own list with prices, and its comments already record that Gemini Flash prices double on 2027-01-01.

## Goals / Non-Goals

**Goals:** a new model works without a Byoky release; one place to edit; a missed update is noticed.

**Non-Goals:** guessing prices for unknown models. A model without a known price has none.

## Decisions

**Read the list with the user's key, in the wallet.** The extension calls `list-models.ts` in the background script. The phones call the same parsing code through the embedded bundle, with the request made by native code as for any other call. A list hosted by Byoky would be simpler but breaks the local-only rule. Lists are kept in memory for 10 minutes and never stored.

**Rules by model line, open upwards.** Replace exact patterns with entries such as "`gpt-6+` `astra` and `sol`: always reasons". The registry entry wins when there is one. A wrong guess for a future model is possible, but today's behaviour is wrong for every new model by default.

**Prices live in `models.ts`.** Each model gets a list of price rows: input, output, cache read, cache write (5 minutes and 1 hour), an optional `from` date, and an optional prompt size above which the row applies. That covers Gemini's change on 2027-01-01, GPT-5.5's higher price above 272K tokens and Haiku 5.5's step at 100K tokens. The type is defined here and first used by the OpenClaw plugin.

**Consumers import, templates are generated.** The website, the bridge and the plugin import from `@byoky/core`; the bundler copies what is needed, so the plugin gets no new runtime dependency. The plugin scan (`scripts/scan-openclaw-plugin.mjs`) must still pass. Templates and README snippets are plain text, so the existing `packages/web/tests/model-ids.test.ts` check is widened to cover them.

**Report, don't block, except for defaults.** Providers add models weekly, and a release must not wait for each one. A vanished default breaks automatic routing for everyone, so that one blocks.

**The new default is chosen by measurement.** Sonnet 5.5 and 5.6 may refuse forced tool selection, which Sonnet 4.6 accepts, so changing the default can break apps that force a tool. The live translation tests run against both candidates, and the default moves only if every case that passes with 4.6 passes with the new one, or the adapter handles the difference.

## Risks / Trade-offs

- [Provider lists contain non-chat models] → reuse the filters in `list-models.ts`, and test them with recorded lists from each provider.
- [A line rule is wrong for a future model] → the provider's own error reaches the app, and `models:check` lists the model as unverified.
- [Listing models marks a key as used or costs money] → model lists are free at all supported providers, and the call doesn't touch `lastUsedAt`, which automatic routing sorts by.

## Migration Plan

Nothing stored changes. Groups that name a model keep it. Users without a pinned model get the new default with the update; the release notes say so.

## Outcome

- **Default for Claude: Sonnet 5.5** (2026-12-22). 60 translated calls per model with output limits of 5 to 50 tokens: 4.6 and 5.5 answered all, 5.6 left 5 empty, all with limits of 10 tokens or less, because it always thinks. 5.5 also passed every case with tools, forced tools and a JSON schema, and costs a third less than 4.6.
- **Sonnet 5.6 and thinking off.** The rules were already by line for Claude, but Sonnet from 5.5 on got `between_tools`, which 5.6 refuses. Found by the live calls for this change.
- **Setup tokens** get the list too, in all three wallets: Anthropic refuses such a token only for requests that carry an `Origin`, and the extension's GET carries none.
- **No list for Azure and Perplexity.** Azure's names models where the wallet needs deployments; Perplexity has none.
- **Cohere** (added after an independent review and a live agent conversation with every destination): text beside a tool call, thinking in the history and a thinking budget were errors on Command A, `tool_choice` on its reasoning models. Fixed, and `agent-conversation.live.test.ts` keeps watch.
- **Still open:** Gemini 4 is not in the built-in list, because its request rules weren't checked. `pnpm models:check` names it each time. A key that lists it can pick it.
