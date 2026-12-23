# Tasks

## 1. Core

- [x] 1.1 Routing: pick as before, serve nothing when the pick is a token's entry, and say why; shared vectors for a pinned one, an unpinned one, a backup and automatic routing
- [x] 1.2 Remove the Claude Code rewriting, its headers and its bundle functions; the OAuth method is gone from the provider list, and the deprecated names are marked; tests pass
- [x] 1.3 Costs: no subscription in new estimates; shared vectors pass

## 2. Extension

- [ ] 2.1 Delete stored tokens when the extension starts, keep the entries; tests cover a locked wallet, an old wallet, a second start and a write that fails
- [ ] 2.2 Refuse to add one, by any path; an Anthropic API key replaces the entries, also in groups and backups; tests cover both
- [ ] 2.3 Wallet list, Add credential, the question before deleting, the backup fields; popup tests pass
- [ ] 2.4 Remove the calls through the bridge from both request paths; tests cover the refusal for a page and a local tool, with other keys present
- [ ] 2.5 Backup files: left out of exports, skipped and counted on import; tests with a file from 1.2.0 pass

## 3. iOS and Android

- [x] 3.1 iOS: the same rules, texts and tests, including a wallet stored by 1.2.0; unit and UI tests pass
- [x] 3.2 Android: the same; unit and emulator tests pass

## 4. Bridge and plugin

- [ ] 4.1 The bridge makes no calls of its own; an old extension's token request gets an error that says to update; tests cover it
- [ ] 4.2 Texts of the bridge, its approval pages and the OpenClaw plugin; the plugin scan passes

## 5. Telling people

- [ ] 5.1 Docs, READMEs, SECURITY.md, privacy page; delete `docs/ANTHROPIC_OAUTH_SETUP_TOKENS.md`; the web tests pass
- [ ] 5.2 Store listings and release notes

## 6. Whole

- [ ] 6.1 End to end: a wallet with a token from 1.2.0 is updated, its app is refused, an API key brings it back
- [ ] 6.2 No reference to setup tokens is left outside of the handling of old data; checked with a search
