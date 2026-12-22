# Proposal

## Why

Usage numbers are wrong in two places, and they feed the spending limits' display and two later changes (`add-key-fallback`, `add-cost-tracking`). A few smaller leftovers from 1.1.3 are cheap to close at the same time.

## What Changes

- **Extension:** a request's tokens are counted before the app is told the reply is complete. Today the extension sends `BYOKY_PROXY_RESPONSE_DONE` first and counts afterwards, so an app that asks for its session usage right after a reply can miss that reply. Android had the same order and was fixed in 1.1.3.
- **iOS and Android:** a routed request counts for the provider and model that answered it. Today both phones store the real provider and model but filter by the one the app asked for, so an Anthropic app routed to OpenAI shows up under Anthropic. The extension already does this correctly.
- **iOS and Android:** the key statistics show when a request was routed, and to which model.
- **Extension:** the "+" (add key) button appears only on the page that lists the keys. Today it floats over the lists on the Connected Apps, Request History and Settings pages too.
- **iOS UI tests:** typing into the app name field waits for keyboard focus. The nightly run of 2026-12-21 failed there.
- **Housekeeping:** byoky.com's version table is regenerated (iOS and Android 1.1.3 are live but shown as pending), and `TODO.md` loses the entries that shipped long ago.

Out of scope: a request history page on the phones, and any change to how limits are enforced.

## Capabilities

### New Capabilities

- `usage-accounting`: when and against which key, provider and model a request's tokens are counted, and what apps and users see of it.
- `credential-management`: where and how the user adds and manages keys in the wallet.

### Modified Capabilities

None. The project has no specs yet.

## Impact

- `packages/extension/entrypoints/background.ts` (page requests and setup-token requests), `popup/App.tsx`
- `packages/ios/Byoky/Views/Wallet/WalletView.swift`, `WalletStatsSheet.swift`, `packages/ios/ByokyUITests/ByokySmokeTests.swift`
- `packages/android/.../ui/screens/WalletScreen.kt`, `WalletStatsSheet.kt`
- `packages/web/public/versions.json`, `TODO.md`
- No stored data changes. Log entries already on the phones hold the fields needed, so past numbers are corrected too.
