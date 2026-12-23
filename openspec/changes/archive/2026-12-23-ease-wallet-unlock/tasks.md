# Tasks

## 1. Auto-lock time

- [x] 1.1 Extension: store the choice, read it with the fixed list as the check, and use it for the idle timer and after a worker restart; background tests cover the default, 5 minutes and a tampered value
- [x] 1.2 Extension: add the setting to the Security section, with the password for a longer time; a component test passes
- [x] 1.3 iOS: the same setting; `WalletStore` tests with a fake clock pass
- [x] 1.4 Android: the same setting; `AutoLockTimer` tests pass

## 2. Biometric unlock on iOS

- [x] 2.1 Keychain item bound to the current biometrics, with store, read and delete; tests cover a missing item and an invalidated one
- [x] 2.2 Unlock with it in `WalletStore`, including the 14 day rule and the clock check; unit tests with a fake keychain pass
- [x] 2.3 Settings switch and unlock screen with the password always reachable; a UI test with the simulator's enrolled and failing Face ID passes
- [x] 2.4 Delete the item on reset and when switched off; a test reads it afterwards and finds nothing
- [x] 2.5 Add the Face ID usage text to `Info.plist`; the App Store checks the archive when 1.2.0 is uploaded

## 3. Biometric unlock on Android

- [x] 3.1 Add `androidx.biometric` and a Keystore key that needs strong biometrics for each use; an emulator test shows that decrypting without a prompt fails
- [x] 3.2 Unlock with it, including the 14 day rule and the clock check; unit tests pass
- [x] 3.3 Settings switch and unlock screen; an emulator test with a simulated fingerprint passes
- [x] 3.4 Turn the feature off on invalidation or a Keystore error (a first refusal after a recognized finger only asks for the password: Android 16 does that once after a sensor lockout), and delete it on reset; the Keystore fault tests cover both

## 4. Password for sensitive actions

- [x] 4.1 Confirm on both phones that export and address changes ask for the password after a biometric unlock; one test per phone and action
- [x] 4.2 Update `SECURITY.md`, the security section of `/docs` and the README table; the web tests pass

## 5. On real devices

- [ ] 5.1 (moved to TODO.md, needs real phones) Try it on an iPhone with Face ID and an Android phone with a fingerprint: unlock, cancel, add a new fingerprint, reset; the results are noted in the pull request or commit
