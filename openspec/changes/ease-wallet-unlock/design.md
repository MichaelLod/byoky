# Design

## Context

iOS keeps a derived key in memory while unlocked (`masterKey`). Android keeps the password itself (`masterPassword`) and derives a key per secret. Both verify the password with PBKDF2 and share one lockout counter. The iOS app and its Safari extension hold separate wallets, and only the app can show a biometric prompt.

## Goals / Non-Goals

**Goals:** the system's secure hardware releases the unlock secret, not a yes/no answer that Byoky's code could be tricked into accepting.

**Non-Goals:** a change to how keys are encrypted at rest.

## Decisions

**Bind the secret to biometrics in hardware.** A plain "is it the user?" check followed by an unlock with a stored secret can be bypassed on a compromised phone. Instead:
- iOS: a Keychain item with `biometryCurrentSet` and `WhenPasscodeSetThisDeviceOnly`, holding the derived key. Changed biometrics make it unreadable, and it never enters a device backup.
- Android: a Keystore key that needs strong biometrics for each use and is invalidated by new enrolment. It encrypts the master password, because the wallet needs the password in memory. The prompt unlocks the cipher itself.

**Same path after release.** On Android the recovered password goes through the normal unlock, so nothing else changes. On iOS the unlock continues after the password check; if a stored-data migration needs the password, the wallet asks for it once.

**14 days.** Forgotten passwords are the main risk of biometric unlock here, because there is no reset, and exporting keys to a new phone needs the password. The time of the last entry is stored next to the biometric secret, inside the protected part.

**Fixed choices, at most 4 hours.** "Never" would leave keys usable on any unattended device. Making the time longer needs the password, making it shorter doesn't. In the extension the value sits in local storage; a tampered value can at worst select 4 hours, which is why the list is short and checked on every read.

**Password-only in the extension.** Browser passkeys can release a secret too, but support differs between Chrome, Firefox and Safari. It would be a change of its own.

## Risks / Trade-offs

- [Someone who can use the phone's biometrics can now unlock the wallet] → opt-in, strong biometrics only, password for export. `SECURITY.md` says so.
- [Some Android phones report broken biometric hardware] → any Keystore error turns the feature off and falls back to the password. The existing Keystore fault tests get a biometric case.
- [App Review asks why Face ID is used] → a specific usage text: "Unlock your wallet with Face ID instead of your password."

## Migration Plan

Nothing changes until the user opts in. An older version installed over this one ignores the extra item and asks for the password.
