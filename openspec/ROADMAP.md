# Byoky improvement plan

Written 2026-12-22 against v1.1.3. Each item is an OpenSpec change under `changes/`. ✓ means built and tested,
and waiting for its release or out.

| # | Change | What users get | Size | Needs |
|---|--------|----------------|------|-------|
| 1 ✓ | [fix-known-gaps](changes/archive/2026-12-22-fix-known-gaps/proposal.md) | Correct usage numbers in every wallet, no button over the app list | S | – |
| 2 ✓ | [keep-models-current](changes/archive/2026-12-22-keep-models-current/proposal.md) | New models usable the day they appear, one list instead of about twenty copies | M | – |
| 3 ✓ | [add-openai-responses](changes/archive/2026-12-23-add-openai-responses/proposal.md) | OpenAI's newest models with tools, and Responses apps that can be routed | L | 2 |
| 3b ✓ | [connect-coding-tools](changes/archive/2026-12-23-connect-coding-tools/proposal.md) | `byoky-bridge run codex`: coding agents with the wallet behind them, each with its own model and cap | M | 3 |
| 4 ✓ | [ease-wallet-unlock](changes/archive/2026-12-23-ease-wallet-unlock/proposal.md) | Face ID and fingerprint unlock, a choice of auto-lock time | M | – |
| 5 ✓ | [add-key-fallback](changes/archive/2026-12-23-add-key-fallback/proposal.md) | A backup key takes over when the first is out of quota or down | L | 1 |
| 6 ✓ | [add-cost-tracking](changes/archive/2026-12-23-add-cost-tracking/proposal.md) | Usage in dollars and a monthly dollar cap per app | M | 1, 2 |
| 7 ✓ | [drop-claude-subscription](changes/archive/2026-12-28-drop-claude-subscription/proposal.md) | No more setup tokens: their accounts were at risk, and Anthropic's terms forbid it | M | – |
| 8 ✓ | [choose-key-on-approval](changes/archive/2026-12-28-choose-key-on-approval/proposal.md) | Pick the key and model while approving an app; `byoky-bridge run --use gpt-6-luna claude` | L | 3b |
| 9 ✓ | [bridge-on-windows](changes/archive/2026-12-28-bridge-on-windows/proposal.md) | The bridge, and with it every coding tool, on Windows | M | 3b |

## Suggested releases

- **1.1.4**: changes 1 and 2, released 2026-12-22 (Firefox and the Mac app follow: Mozilla's agreement has to be accepted, Apple is reviewing the Mac app's 1.1.3).
- **1.2.0**: changes 3, 3b, 4, 5 and 6, released 2026-12-23 (the Mac app and Firefox follow, for the same reasons).
- **1.3.0**: changes 7, 8 and 9, released 2026-12-28 (the Mac app with it, in place of 1.1.3, which Apple hadn't looked at in 20 days; Firefox and Google Play follow: Mozilla's agreement, and Google's form about sign-in details).

## Why this order

- Research on 2026-12-23 ([where the demand is](research/2026-12-23-demand.md)) added 3b and confirmed 5 and 6: coding agents
  are where people use and lose the most keys and money.
- 1 comes first because 5 and 6 build on the usage numbers it corrects.
- 2 comes before 3 and 6: both read model rules and prices from the list it cleans up.
- 3 is the most valuable feature. Moving an app between providers is Byoky's main promise, and it
  fails today for apps on the API that OpenAI recommends for new projects.

## Left out on purpose

- Anything that needs a Byoky server, and any payment feature.
- New providers (Replicate, Hugging Face): nobody has asked for them. See `TODO.md`.
- Splitting `background.ts` (4,609 lines) as a project of its own. Change 5 moves the part it touches
  into a module; the rest can follow the same way when a feature needs it.
