# byoky TODO

Tracked deferrals and follow-ups. Living document — add to it freely; remove
items when they ship or are explicitly dropped. Planned work is in
`openspec/ROADMAP.md`.

---

## Provider support — currently removed

These providers were removed from the registry in 0.5.0 because their inference
APIs cannot be translated through the canonical chat-completions surface, and
the byoky pitch ("drag any app between any provider") is misleading when a
provider can't actually participate in cross-family routing.

### Replicate

- **Why removed:** Every model on Replicate has its own `input` schema. There
  is no shared chat format. Some models are text→text, some image→text, some
  diffusion (text→image), some TTS, some video. The endpoint shape is
  `POST /v1/predictions { version, input }` with model-specific fields.
- **What it'd take to bring back:** Per-model adapters. Each Replicate model we
  want to support would need its own translation entry that maps from the
  canonical chat shape to that model's specific input schema and back. That's
  not a translation feature — it's a model registry with hand-rolled adapters,
  closer to what LangChain or Replicate's own client does.
- **Status:** Out of scope until there's clear user demand AND a finite set of
  Replicate models worth supporting. If we do bring it back, it should ship as
  its own subsystem (`packages/core/src/replicate-adapters/`) rather than
  pretending to be a generic translation target.

### HuggingFace Inference API

- **Why removed:** The general HF Inference API at
  `api-inference.huggingface.co` is per-model — same problem as Replicate. Each
  model has its own inference schema (text-generation has `inputs` + per-task
  `parameters`, classification has different shape, etc.). No unified chat
  surface across the catalog.
- **Workaround for users who want HF:** HuggingFace runs a separate
  OpenAI-compatible router at `https://router.huggingface.co/v1/chat/completions`
  for serverless inference of certain models. A user with HF credentials can
  point a custom OpenAI-family provider at that URL and it works as a
  drop-in OpenAI-compatible provider.
- **Status:** Possible quick re-add — register a new `huggingface_router`
  provider entry pointing at the HF chat router URL and put it in the OpenAI
  family. No translator code needed. **Defer until user asks.**

---

## Stop sequences when only the model is pinned

OpenAI's reasoning models refuse `stop`. For an app of another family Byoky
leaves it out and ends the reply itself
(`packages/core/src/translate/stop-sequences.ts`). An OpenAI app whose group
pins such a model still gets OpenAI's 400: its replies are passed on as they
come, so nothing could cut them, and dropping `stop` silently would let an
agent read made-up tool results. To fix it, send that case through the cutter
too.

---

## Checks that need a person

- **Face ID and fingerprint on real phones** (1.2.0): unlock, cancel, add a
  new face or finger, reset. The iPhone simulator enforces neither the
  protection of the stored key nor its loss when a face is added.
- **Estimated costs against the bill** (1.2.0): ten requests with caching on
  Anthropic and OpenAI should come within 5% of what their usage pages say.
  Those pages need the account's own login.

---

## Gemini 4: two things to look at

- Carbon and Neon have no free tier, so only Hydrogen and Helium were tried
  live (2026-12-23). Carbon's output limit is 32,768 in Google's API and
  65,536 on its page; `models.ts` has the lower one.
- From 12 January 2027 Google charges 1.25 times the input price for tokens
  written to the cache. `models.ts` has the price, but nobody knows yet how a
  reply reports them. Until `parseUsage` reads that field, estimates for new
  long prompts are up to a fifth too low.

---

## Translation layer — phase 2 follow-ups

_Shipped in 0.5.0 — canonical IR refactor + Gemini and Cohere adapters._
See `packages/core/src/translate/ir.ts`, `adapter.ts`, and `adapters/*.ts`.
Full 4-family cross-product (12 directed pairs) is now supported via a single
`FamilyAdapter` interface; each new family is one file and one line in
`index.ts` to register. Live tests cover openai↔anthropic (pre-existing),
anthropic↔gemini (new), gemini→openai (new), and openai↔cohere (new, requires
`COHERE_API_KEY`).

**Cohere tool schema trivia**: older docs and blog tutorials show v1's
`parameter_definitions` shape. **Cohere v2 uses OpenAI-style `parameters`**
(JSON Schema wrapped in `function: { parameters }`). Don't regress back to v1
if you extend the cohere adapter.

---

## Misc

### Add `huggingface_router` as an OpenAI-compatible provider

- See "HuggingFace Inference API" above.
- Trivial: one new entry in `PROVIDERS` with
  `baseUrl: 'https://router.huggingface.co'` and put `huggingface_router` in
  `OPENAI_FAMILY` in `families.ts`.
- Defer until user asks.

### Add Perplexity / other minor OpenAI-compatible providers

- Perplexity is already in `OPENAI_FAMILY` and works.
- Other small OpenAI-compatible providers can be added with a one-line entry
  if requested.
