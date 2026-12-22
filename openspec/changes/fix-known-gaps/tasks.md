# Tasks

## 1. Usage before the end of a reply (extension)

- [ ] 1.1 Add failing tests for both paths in `packages/extension/tests`: session usage requested on DONE includes the reply; run them and see them fail
- [ ] 1.2 Count before DONE on the page path in `background.ts`, with the 1 second limit and the once-only guard; the test from 1.1 passes
- [ ] 1.3 Do the same in `proxyViaBridge`; its test from 1.1 passes
- [ ] 1.4 Add tests for a storage call that never returns (DONE still arrives) and for a connection that breaks after counting (counted once); both pass
- [ ] 1.5 Update the session usage section in `packages/web/app/docs/page.tsx` if it mentions a delay; `pnpm --filter @byoky/web test` passes

## 2. Routed usage on the phones

- [ ] 2.1 iOS: add `servedProviderId` and `servedModel` to `RequestLog`, use them in `WalletView` and `WalletStatsSheet`; a unit test with one routed and one direct entry passes
- [ ] 2.2 iOS: show the asked-for model next to a routed model in the statistics; check with a screenshot from the simulator at the largest text size
- [ ] 2.3 Android: the same helpers in `Models.kt`, used in `WalletScreen` and `WalletStatsSheet`; the matching unit test passes
- [ ] 2.4 Android: show the asked-for model in the statistics; check with a screenshot from the emulator

## 3. Add-key button (extension)

- [ ] 3.1 Show the button on the dashboard only and drop the bottom padding elsewhere; an e2e test checks that it is present there and absent on Connected Apps, Request History and Settings
- [ ] 3.2 Check that closing a dialog still returns keyboard focus to a sensible element on pages without the button (`useDialogFocus.ts` falls back to it today); a unit test covers it

## 4. Test and housekeeping

- [ ] 4.1 `ByokySmokeTests.addApp`: wait for keyboard focus before typing the name; the UI test workflow passes three times in a row when started by hand
- [ ] 4.2 Run `scripts/generate-versions.mjs`; `versions.json` shows iOS and Android 1.1.3 as live
- [ ] 4.3 Remove the shipped entries from `TODO.md` (routed model in the request log, model hint in the group form, the five version files); every remaining entry is still true in the code
