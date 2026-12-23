# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in byoky, please report it privately via [GitHub Security Advisories](https://github.com/MichaelLod/byoky/security/advisories/new).

**Do not open a public issue for security vulnerabilities.**

You should receive an initial response within 48 hours. We will work with you to understand the issue and coordinate a fix before any public disclosure.

## Scope

Security issues we care about include:

- API key exposure or leakage from any wallet (browser extension, iOS app + Safari extension, Android app)
- Encryption weaknesses in local key storage (AES-256-GCM, PBKDF2, Keychain/Keystore usage) or in `.byoky` backup files
- Ways to unlock the wallet, or to pass a password prompt, without the master password or the enrolled biometrics
- Bypass of the approval flow (apps accessing keys or proxying without user consent)
- Cross-origin, content script or in-wallet browser bridge injection attacks
- Abuse of the local proxies (`@byoky/bridge`, the Android localhost proxy) from other origins or processes
- Session token prediction or replay attacks
- Any code path that sends credentials somewhere other than the provider the user configured

## How the wallet is unlocked

- **Master password.** It encrypts every key and can't be reset. All wallets lock out guessing: after 5 wrong passwords the next try has to wait, and the wait grows. The unlock screen and every other place that asks for the password share that count.
- **Auto-lock.** The wallet locks after 5 minutes, 15 minutes (20 in the extension), 1 hour or 4 hours without use. There is no "never", and a longer time takes the master password. In the extension the choice sits in local storage; a value that isn't on the list means the default, so changing it there can select 4 hours at most.
- **Face ID, Touch ID and fingerprint** (iOS and Android, off until the user turns it on with the master password). The secret that opens the wallet is bound to the biometrics in the phone's secure hardware; the app doesn't act on a yes or no from the prompt.
  - iOS: a Keychain item holds the key derived from the master password. Only the biometrics enrolled when it was stored can read it, it needs a device passcode, and it never leaves the device or enters a backup.
  - Android: a Keystore key that needs strong biometrics for each use opens the encrypted master password. Weak face unlock isn't accepted.
  - Adding or removing a face or fingerprint makes the secret unreadable. The wallet then asks for the master password, and biometric unlock stays off until it is turned on again.
  - The master password is required at least every 14 days, and always for exporting keys, changing the address a key is sent to and a longer auto-lock time.
  - Turning it off or resetting the wallet deletes the secret.

What this means for you: **with biometric unlock on, anyone whose face or finger is set up on the phone can open the wallet and use its keys**, and so can someone who makes you use yours. They still can't export the keys or send them elsewhere without the master password. Leave it off if that is a risk for you. Browser extensions, the one in Safari included, always take the password.

## Supported Versions

| Version | Supported |
|---------|-----------|
| Latest  | Yes       |
