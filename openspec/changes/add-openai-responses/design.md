# Design

## Context

Translation goes through a neutral in-between format: the source adapter parses, the destination adapter writes. Adapters are registered per model family (`anthropic`, `openai`, `gemini`, `cohere`), and translation runs only when two families differ. The Responses API breaks that assumption: it is a second style within the `openai` family.

What already works: the wallets allow `/v1/responses` for unrouted requests, and all three usage parsers read its token counts. The in-between format already has thinking blocks with an opaque `signature`.

## Goals / Non-Goals

**Goals:** one new adapter, no second translation path, and the same code on the phones through the bundle.

**Non-Goals:** moving existing Chat Completions traffic to Responses where it works today.

## Decisions

**Styles, not a fifth family.** Introduce `Dialect = ModelFamily | 'openai-responses'` and register adapters by dialect. Families keep describing models and providers, so routing, the model list and the group editor don't change. A fifth family would have made every "same family" check wrong for OpenAI models. The exported `TranslationContext` keeps `srcFamily` and `dstFamily` and gains optional `srcDialect` and `dstDialect`, so `@byoky/core` users aren't broken.

**The URL decides the source style, a rule decides the destination.** `dialectOfRequest(providerId, url)` reads the path. `dialectForModel(providerId, model, request)` returns Responses only for OpenAI's own API and Azure, and only when the request has tools and the model needs it. Everything else stays on Chat Completions. Sending all OpenAI traffic to Responses would leave one path instead of two, but it would change every working translation at once. That can follow once this has run in production.

**Translate when styles differ.** A Chat Completions app pinned to `gpt-6.3-astra` stays in the family but changes style, so the pinned-model path asks for the dialects first and translates when they differ. `UNSUPPORTED_FEATURE` in `reasoningOffForTools` goes away for OpenAI and stays for hosts without Responses.

**Stateless by design.** Outgoing requests set `store: false` and ask for `reasoning.encrypted_content`. The encrypted reasoning travels in the thinking block's `signature`, prefixed with `byoky:openai:` so that a later turn can tell whose it is. Reasoning with another prefix, or none, is dropped when it goes to OpenAI, and the prefixed kind is dropped when it goes elsewhere. Chat Completions apps have no field for it, so their tool loops lose the reasoning between turns.

**Refuse early.** `previous_response_id`, `conversation`, `background` and built-in tools are checked while parsing, before a key is used. Dropping them silently would give answers that ignore the user's files or history.

**OpenClaw speaks Responses itself.** OpenClaw accepts `openai-responses` as an API type, so the plugin switches its OpenAI entry to it, and unrouted requests need no translation. Groups that route OpenClaw elsewhere use the new source support.

**Phones.** The bundle's context builder gets the app's URL as an extra argument, and the URL for the outgoing request comes from the bundle instead of native code. Bundle and native code ship in one app, so there is no mixed-version case.

## Risks / Trade-offs

- [OpenAI may reject a tool result whose reasoning item is missing] → the first task is a live test of exactly that with `store: false`. If it is rejected, Chat Completions apps get reasoning switched to the lowest level for tool loops.
- [Streaming events are more detailed than in the other formats] → test with OpenAI's official SDK as the reader, not only with recorded text.
- [Azure's Responses support differs by deployment] → an Azure 404 on that path is reported as "this deployment has no Responses API".
- [Two OpenAI paths to maintain] → accepted for now; the rule lives in one function.

## Migration Plan

No stored data changes. Undoing the change is a release with `dialectForModel` returning Chat Completions.

## Findings (live, 2026-12-23)

| | Chat Completions with tools | Responses with tools | `effort: none` | `temperature` on Responses |
|---|---|---|---|---|
| gpt-6.3-astra, gpt-6.2-sol | 400 | reasons and calls | 400 | 400 |
| gpt-6-luna | 400 (200 with reasoning off) | reasons and calls | 200 | 400 |
| gpt-5.5 | 200 | reasons and calls | 200 | 400 |
| gpt-5.4-nano | 200 | calls (reasons only when asked) | 200 | 200 |
| gpt-4.1-mini | 200 | calls | 400 (`reasoning.effort` unknown) | 200 |

- With `store: false`, a tool result is accepted with its reasoning item, without it, with the item's id left out, and by another OpenAI model than the one that wrote it. A made-up `encrypted_content` is a 400, so nobody else's reasoning may be sent.
- `max_output_tokens` below 16 is a 400. A schema without `strict` must be a strict one, so the adapter always says which.
- `-pro` and `-codex` models answer Chat Completions with a 404 ("This is not a chat model"), so they always go to Responses.
- Codex (0.179.0) sends its tools in an `additional_tools` item of the conversation, in namespaces, some as free-form `custom` tools, and offers `web_search` unless told not to. Refusing that one would have refused Codex, so optional tools are left out with a note to the model.
- Without caching, a four-turn Codex session on Claude Haiku 5.5 paid for 49,666 input tokens in full; with it for 10, plus 12,986 written to the cache and 36,670 read from it, about 60% less.
- OpenClaw 2026.5.6 with the plugin's settings (`api: openai-responses`) read, edited and answered on GPT-6 Luna in four requests; its install scanner (2026.3.24) reports nothing critical.
