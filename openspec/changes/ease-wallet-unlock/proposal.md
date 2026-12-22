# Proposal

## Why

The wallet asks for a master password of at least 12 characters every time it locks: after 15 idle minutes on the phones and 20 in the extension. Typing that on a phone several times a day pushes people towards weak passwords or away from the app. Neither phone app offers Face ID or fingerprint, and no wallet lets the user choose the time.

## What Changes

- iOS and Android can be unlocked with Face ID, Touch ID or a fingerprint, once the user has turned it on.
- The master password stays. It is required to turn biometrics on, to export keys or change a key's address, after the phone's biometrics change, and at least every 14 days.
- Every wallet lets the user choose when it locks: after 5 minutes, 15 minutes (20 in the extension), 1 hour or 4 hours. The defaults stay as they are.

Out of scope: biometric or passkey unlock in the browser extension, including the Safari extension, which has its own wallet. Also out of scope: resetting a forgotten master password, which can't be done without weakening the encryption, and a "never lock" setting.

## Capabilities

### New Capabilities

- `wallet-unlock`: how the wallet is unlocked, when it locks itself, and when the master password is required.

### Modified Capabilities

None.

## Impact

- iOS: `WalletStore`, `KeychainService`, unlock screen, settings, a Face ID usage text in `Info.plist`
- Android: `WalletStore`, unlock screen, settings, new dependency `androidx.biometric`
- Extension: idle lock in `background.ts`, `Settings.tsx`
- `SECURITY.md`, the security section of `/docs`, store screenshots of the settings pages
