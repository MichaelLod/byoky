# Tasks

## 1. The built-in list

- [x] 1.1 Add the price row type and `priceFor(model, date, promptTokens)` to core; unit tests cover a dated change, a prompt-size step and an unknown model
- [x] 1.2 Add `claude-opus-5-6`, `claude-sonnet-5-6`, `gpt-6.3-astra` and `gpt-6.1-terra`, and prices for every model that has a published one, from the providers' pages; a live call to each new model succeeds and the check date is in the code
- [x] 1.3 Turn the exact name patterns in the OpenAI and Anthropic adapters into rules by model line; tests cover a known model, a made-up next version and an unknown name
- [x] 1.4 Run `scripts/sync-mobile-bundle.sh`; the iOS and Android unit tests pass

## 2. One source for everything that names models

- [x] 2.1 OpenClaw plugin: build its model list from core; the list for existing models is unchanged except for corrected prices, and `scripts/scan-openclaw-plugin.mjs` passes
- [x] 2.2 Bridge (`hermes-setup.ts`) and website (`/demo`, `/chat`, docs, OpenClaw and Hermes pages): import from core; no Claude 4.x remains as a first choice, and the web tests pass
- [x] 2.3 Update the templates, `README.md` and the SDK README; `scripts/template-smoke.sh` passes
- [x] 2.4 Widen `model-ids.test.ts` to templates, READMEs, bridge and plugin; it fails when a file names a removed model

## 3. Models from the user's key

- [x] 3.1 Extension: background action that lists a key's models with a 5 second limit and a 10 minute memory cache; tests cover success, refusal, timeout and a pinned key
- [x] 3.2 Extension: use it in the group editor, with the built-in list as fallback; an e2e test with the fake provider shows a model that core doesn't know
- [x] 3.3 Expose the list parsing in `mobile-entry.ts` and sync the bundle; a test runs it from the bundle
- [x] 3.4 iOS: the group editor lists the key's models; unit and UI tests pass
- [x] 3.5 Android: the same; unit and emulator tests pass
- [x] 3.6 All wallets: when moving an app to a model that isn't in the built-in list, say its abilities are unknown; each wallet has a test

## 4. Keeping it current

- [x] 4.1 Write `scripts/check-models.mjs` and `pnpm models:check`; script tests cover a new model, a vanished default, a shutdown within 60 days, a price not checked for 90 days and a missing key
- [x] 4.2 Call it from `release.sh` before the version bump; the script tests show that a vanished default stops the release and a new model doesn't
- [x] 4.3 Compare the candidates for the Claude default with the live translation tests, then set `DEFAULT_MODELS.anthropic`; the result and date are in the code comment
