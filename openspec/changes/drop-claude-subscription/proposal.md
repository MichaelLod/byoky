# Proposal

## Why

Anthropic's terms ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), read 2026-12-23) don't permit other developers "to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users", nor to "collect, store, or intermediate Claude.ai credentials or session tokens". Byoky does both for Claude setup tokens, and rewrites requests so that they pass as Claude Code's. That puts users' Anthropic accounts at risk, and Byoky's own terms already forbid adding such a token. The user decided on 2026-12-23 to remove it. The site stopped offering it the same day.

## What Changes

- **BREAKING** The wallets no longer accept Claude setup tokens, use them or keep them. A stored token is deleted when the new version starts. Its entry stays, says why it no longer works, and gives way to the Anthropic API key the user adds.
- **BREAKING** Backups with a setup token are imported without it, and the wallet says so.
- The rewriting of requests into Claude Code's shape is gone from core, the extension, the bridge and both phones.
- The bridge makes no calls of its own any more, so no credential of any kind reaches it.

Out of scope: subscriptions of other providers, which Byoky never supported.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `credential-management`: what happens to setup tokens
- `spend-tracking`: only local models cost nothing extra
- `usage-accounting`: replies carried by the bridge itself no longer exist

## Impact

- Core: `proxy-utils.ts`, `routing.ts`, `cost.ts`, `providers.ts`, the phones' bundle
- Extension: `background.ts`, `upstream.ts`, `vault-file.ts`, Add credential, wallet list, backup fields
- iOS and Android: request handling, credentials, backup files, Add credential
- Bridge: `host-core.ts`, `proxy-server.ts`; OpenClaw plugin: texts
- Docs, READMEs, store listings, `docs/ANTHROPIC_OAUTH_SETUP_TOKENS.md` (deleted)
