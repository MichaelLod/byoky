# Tasks

## 1. Facts first

- [ ] 1.1 Live check against OpenAI: which listed models take tools with reasoning on Chat Completions, and whether a tool result without its reasoning item is accepted with `store: false`; results and date are in `design.md`
- [ ] 1.2 Record real Responses replies (text, tool call, reasoning, incomplete, error; streamed and not) as test fixtures without account data; the fixtures load in a test

## 2. The adapter

- [ ] 2.1 Add `Dialect`, register adapters by it, and keep `srcFamily`/`dstFamily` working; all existing translation tests pass unchanged
- [ ] 2.2 Responses request: parse and write, including instructions, images, tools, tool choice and structured output; round-trip tests pass
- [ ] 2.3 Responses reply and errors: parse and write; tests against the fixtures pass
- [ ] 2.4 Responses stream: parse and write; OpenAI's SDK reads the written stream in a test, also when chunks split in the middle of an event
- [ ] 2.5 Reasoning pass-through with the provider prefix; tests cover the same provider, another provider and a Chat Completions app
- [ ] 2.6 Refuse server-side features by name; one test per feature

## 3. Routing

- [ ] 3.1 Add `dialectForModel` and use it for translated and pinned requests; tests cover GPT-6 with and without tools, GPT-5.5, Groq and Azure
- [ ] 3.2 Extension: page path and command-line path accept Responses requests for routing; background tests cover both, and an unrouted request is unchanged byte for byte
- [ ] 3.3 Add shared vectors for source and destination styles; core, Swift and Kotlin tests read them
- [ ] 3.4 Extend the bundle's context builder with the URL and sync the bundle; a bundle test passes
- [ ] 3.5 iOS and Android: use the bundle's URL and context; unit tests and the in-wallet browser tests pass
- [ ] 3.6 Mark the GPT-6 models as able to use tools; the warning when moving an app no longer appears for them

## 4. OpenClaw and docs

- [ ] 4.1 Switch the plugin's OpenAI entry to `openai-responses` and add the GPT-6 models; the OpenClaw e2e flow runs a tool call on one, and the plugin scan passes
- [ ] 4.2 Update `/docs` and the SDK README with a Responses example and the list of refused features; the docs snippet tests pass

## 5. Whole-system check

- [ ] 5.1 Add a `/v1/responses` route to `e2e/fake-providers.ts` and an e2e test that moves a Responses app from OpenAI to Anthropic and back
- [ ] 5.2 Run the live tests for Responses to and from each family; all pass, or a failure is shown to be the provider's
