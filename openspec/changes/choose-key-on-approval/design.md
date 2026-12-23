# Design

## Context

An app's key and model come from its group: a name, a provider, a key, a model and a backup, in the wallet's signed state. An app without one is in the default group, which routes nothing. A session is made on approval, from the group the app is in at that moment.

## Goals / Non-Goals

**Goals:** one choice in one place; nothing new to learn for people who don't want it; no new kind of stored state.

**Non-Goals:** replacing groups. Someone with ten apps on one model still wants one.

## Decisions

**A pick becomes a group with the app's name.** Routing, backups, caps and all three wallets work with groups already. A pick for an app that has such a group to itself (its name, no other app in it) changes that group and keeps its backup, so trying three models doesn't leave three groups. A name that is taken gets a number.

**The approval shows what will happen, not what was chosen.** The list of providers under the choice ("Anthropic: uses your OpenAI key, translated") follows the pick, worked out by the same code that routes. A pick that needs a model and has none can't be approved, as in the group editor.

**The routing is changed before the session is made,** while the request is still waiting. If the change fails, the user reads why and the request is still there.

**A proposal is only a proposal.** `suggestedModel` comes from the page, so any website can send one. It is a model's name, or `provider/model`; the wallet looks for a key of that provider and preselects it. It is never applied without the user: a trusted site that proposes something other than its present route is asked about like a new one. Without a fitting key the approval says so and stays on what the app asks for.

**A proposal is asked about once per session.** A tool that is connected and now started with another `--use` has to be asked about, so a session is only reused for a proposal its group already has. But a website may send the same one on every page load: once the user has answered it, that answer stands until the session ends.

**`run` remembers what was approved** per tool in `~/.byoky-bridge/`, and with the same `--use` and a live connection starts at once, without the page. If the user changes the app's group in the wallet afterwards, the wallet wins; that is said in the README.

## Risks / Trade-offs

- [One more thing on the approval screen] → one line with an answer in place; the fields only appear when the user wants another key.
- [Websites propose a dear model] → the approval names key, provider and model, and the estimate and caps work as for any group.
- [An older extension ignores the proposal] → its answer doesn't say whether the model is used, and `run` stops instead of starting on the wrong model.
- [The app learns whether its proposal was taken] → that one bit is needed to tell the user the truth; which other model answers isn't said.
