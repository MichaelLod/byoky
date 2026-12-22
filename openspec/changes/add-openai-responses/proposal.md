# Proposal

## Why

Byoky translates only OpenAI's Chat Completions API. OpenAI now says "Responses is recommended for all new projects", and its newest models take tools only there. That breaks Byoky's main promise in two directions:

- **Apps on the Responses API can't be routed.** Moving one to another provider returns `ROUTING_UNSUPPORTED` ("only chat requests can be routed").
- **OpenAI's top models can't use tools through Byoky.** GPT-6 Astra and GPT-6.2 Astra and Sol are marked "no tools", and other models from GPT-5.6 on get their reasoning switched off when tools are used. The OpenClaw plugin, the most downloaded Byoky package (8,149 downloads in the 30 days to 2026-12-20), leaves out every GPT-6 model for this reason.

## What Changes

- Apps that call the Responses API can be moved to Anthropic, Gemini, Cohere and the OpenAI-compatible providers, with streaming, tools, images and structured output.
- Requests routed to an OpenAI model that needs the Responses API for tools are sent there, with reasoning left on.
- This includes OpenAI apps on Chat Completions whose group pins such a model. Today they get an error.
- The OpenClaw plugin offers the GPT-6 models with tools.
- The model list no longer marks those models as unable to use tools.
- Requests Byoky translates to the Responses API are never stored at OpenAI.

Out of scope: OpenAI's server-side features when routing to another provider (stored conversations, background mode, web search, file search, code interpreter, remote MCP), the Realtime API, and rewriting requests that nothing routes. Those still go out exactly as the app wrote them.

## Capabilities

### New Capabilities

- `provider-translation`: which requests can be moved between providers and API styles, what is preserved, and what is refused.

### Modified Capabilities

None.

## Impact

- `packages/core/src/translate`: new Responses adapter, translation context, dispatch, `models.ts`
- The request paths in the extension, iOS and Android, and the embedded phone bundle
- `packages/openclaw-plugin`, `/docs`, `e2e/fake-providers.ts`, shared test vectors
- Needs `keep-models-current` for the rules by model line
