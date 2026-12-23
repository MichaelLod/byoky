# Proposal

## Why

The bridge runs on macOS and Linux only. Windows is the most common system among developers (about half of them in the surveys we found), so half of the people who use coding agents can't use Byoky with them at all: not `run`, not `connect`, not the OpenClaw plugin.

## What Changes

- `byoky-bridge install`, `status`, `uninstall`, `run` and `connect` work on Windows, with Chrome, Edge, Brave, Vivaldi, Chromium and Firefox.
- GitHub's checks run the bridge on Windows, in a real browser, with every change to it.

Out of scope: Windows on tools that don't support it themselves (Hermes), and tools inside WSL with a browser outside of it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tool-setup`: the systems it works on

## Impact

- Bridge: `native-manifest.ts`, `installer.ts`, `run-mode.ts`; new `windows.ts`
- OpenClaw plugin: registering on Windows is left to the bridge's own command
- e2e fixtures, a Windows workflow, README, `/docs`, the guides
