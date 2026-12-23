# Tasks

## 1. Facts first

- [x] 1.1 Live check against OpenAI: which listed models take tools with reasoning on Chat Completions, and whether a tool result without its reasoning item is accepted with `store: false`; results and date are in `design.md`
- [x] 1.2 Record real Responses replies (text, tool call, reasoning, incomplete, error; streamed and not) as test fixtures without account data; the fixtures load in a test

## 2. The adapter

- [x] 2.1 Add `Dialect`, register adapters by it, and keep `srcFamily`/`dstFamily` working; all existing translation tests pass unchanged
- [x] 2.2 Responses request: parse and write, including instructions, images, tools, tool choice and structured output; round-trip tests pass
- [x] 2.3 Responses reply and errors: parse and write; tests against the fixtures pass
- [x] 2.4 Responses stream: parse and write; OpenAI's SDK reads the written stream in a test, also when chunks split in the middle of an event
- [x] 2.5 Reasoning pass-through with the provider prefix; tests cover the same provider, another provider and a Chat Completions app
- [x] 2.6 Refuse server-side features by name; one test per feature

- [x] 2.7 Codex's tools: namespaces, free-form tools, tools declared in the conversation and a client-run tool search, there and back; tests use shapes recorded from codex-cli 0.179.0, and a real Codex session fixes a file on two Claude models
- [x] 2.8 Ask Claude to cache an agent's prompt, and carry the cached counts through; unit tests, and a measurement on a recorded session

## 3. Routing

- [x] 3.1 Add `dialectForModel` and use it for translated and pinned requests; tests cover GPT-6 with and without tools, GPT-5.5, Groq and Azure
- [x] 3.2 Extension: page path and command-line path accept Responses requests for routing; background tests cover both, and an unrouted request is unchanged byte for byte
- [x] 3.3 Add shared vectors for source and destination styles; core, Swift and Kotlin tests read them
- [x] 3.4 Extend the bundle's context builder with the URL and sync the bundle; a bundle test passes
- [x] 3.5 iOS and Android: use the bundle's URL and context; unit tests and the in-wallet browser tests pass
- [x] 3.6 Mark the GPT-6 models as able to use tools; the warning when moving an app no longer appears for them

- [x] 3.7 Don't add `stream_options.include_usage` to Responses requests (every streamed one failed with a 400, in all three wallets, up to 1.1.4), and count a reply that ends with `response.incomplete`; tests in core, the extension, Swift and Kotlin

## 4. OpenClaw and docs

- [x] 4.1 Switch the plugin's OpenAI entry to `openai-responses` and add the GPT-6 models; the OpenClaw e2e flow runs a tool call on one, and the plugin scan passes
- [x] 4.2 Update `/docs` and the SDK README with a Responses example and the list of refused features; the docs snippet tests pass

## 5. Whole-system check

- [x] 5.1 Add a `/v1/responses` route to `e2e/fake-providers.ts` and an e2e test that moves a Responses app from OpenAI to Anthropic and back
- [x] 5.2 Run the live tests for Responses to and from each family; all pass, or a failure is shown to be the provider's
