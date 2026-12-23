# Design

## Context

`byoky-bridge connect` opens a page on `127.0.0.1:19281`. The wallet knows an app by its page's address, so that one port stands for every tool. The bridge listens on 19280 and answers 401 once the session is gone (lock, 24 hours, revoked); after a browser restart nothing listens at all.

## Decisions

**Start the tool, don't edit its settings.** Every tool here takes its provider from environment variables or flags. The popular switchers rewrite config files, and their most common complaints are about files that lost something. Nothing on disk also means nothing to undo.

**A relay per run, in front of the bridge.** The tool talks to `127.0.0.1:<free port>` in the `byoky-bridge run` process, which passes requests on to the bridge. It holds each request until the reply has started, so a request that finds the session gone can be sent again after the user has unlocked. Doing this in the bridge isn't possible: the browser starts and stops it.

**A key per tool, not the bridge token.** The tool gets a random key, new for each run, and the relay accepts only that. What a tool logs or hands to its children is then useless once the run ends. Claude Code asks the user to approve a key it hasn't seen, so it gets the same one each time, derived from the bridge token and its name (HMAC): a program left over from an earlier run could use it while a later one lasts.

**A fixed pair of ports per tool.** The approval page's port is the app's identity in the wallet: Claude Code keeps 19281, which `connect` has always used. The wallet shows these by name next to the address ("Codex · 127.0.0.1:19285"), because the address is what it really checks.

**Codex** gets a provider of its own through `-c` flags (`wire_api = "responses"`); its built-in `openai` provider would use its ChatGPT login. **OpenCode** takes its settings from `OPENCODE_CONFIG_CONTENT`.

## Tried with the real tools (2026-12-23)

The task was the same for each: find the bug in a file, fix it, run its test.

| Tool | Model | Result |
|---|---|---|
| Codex 0.179.0 | Claude Sonnet 5.6 | fixed in 3 requests |
| Codex 0.179.0 | its own, GPT-6 Luna; the session ended after the first request | resumed, fixed |
| Claude Code 2.1.356 | GPT-6 Luna | fixed in 6 requests |
| Claude Code 2.1.356 | its own, Claude Haiku 5.5; the session ended after the first request | resumed, fixed |
| OpenCode 1.19.6 | Claude Haiku 5.5, for a GPT model and as its own | fixed, both |
| A script with OpenAI's SDK, `run --` | Claude Haiku 5.5 | answered |

Claude Code's user id has 176 characters and Responses allows 64, so the translation now leaves a longer one out.

## Risks / Trade-offs

- [Another local program could sit on a tool's port and ask for approval under its name] → the user still has to approve, and a program that runs as the user can already do worse. The address stays visible.
- [The default browser isn't the one with Byoky] → the page says so, and prints its address to open elsewhere.
- [A held request fills memory] → same size limit as the bridge.
