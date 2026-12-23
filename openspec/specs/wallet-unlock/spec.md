# wallet-unlock Specification

## Purpose

Defines how a user unlocks the wallet, when the wallet locks itself, and which actions always need the master password.

## Requirements

### Requirement: Biometric unlock is opt-in
The iOS and Android wallets SHALL offer biometric unlock on devices with strong biometrics, turned off until the user enables it with the master password.

#### Scenario: Turning it on
- **WHEN** the user enables biometric unlock and enters the correct master password
- **THEN** the next unlock can be done with Face ID, Touch ID or a fingerprint

#### Scenario: Wrong password while turning it on
- **WHEN** the user enters a wrong master password
- **THEN** biometric unlock stays off, and the attempt counts towards the password lockout

#### Scenario: No suitable biometrics
- **WHEN** the device has none set up, or only a kind the system rates as weak
- **THEN** the setting is unavailable and says why

### Requirement: The password always works
The wallet SHALL accept the master password on the unlock screen whether or not biometric unlock is on.

#### Scenario: Biometrics fail or are cancelled
- **WHEN** the user cancels the prompt or the system rejects the attempt
- **THEN** the password field is available, and no failed password attempt is counted

### Requirement: Changed biometrics turn the feature off
When the biometrics enrolled on the device change, the wallet MUST refuse biometric unlock until the user enters the master password and enables it again.

#### Scenario: New fingerprint added
- **WHEN** someone adds a fingerprint or face to the device
- **THEN** the next unlock needs the master password
- **AND** the wallet explains why

### Requirement: Regular password entry
The wallet MUST ask for the master password when 14 days have passed since it was last entered, even if biometric unlock is on.

#### Scenario: Two weeks of biometric unlocks
- **WHEN** the user unlocks 14 days after last entering the master password
- **THEN** the wallet asks for the password and says that this keeps it from being forgotten

#### Scenario: Device clock set back
- **WHEN** the device's clock shows a time before the last password entry
- **THEN** the wallet asks for the password

### Requirement: Sensitive actions need the password
Exporting keys, changing a key's address, and extending the auto-lock time MUST require the master password. Biometrics MUST NOT be accepted for them.

#### Scenario: Export after a biometric unlock
- **WHEN** the user unlocked with biometrics and exports a backup
- **THEN** the wallet asks for the master password first

### Requirement: The user chooses the auto-lock time
Every wallet SHALL let the user choose an auto-lock time from a fixed list of at most 4 hours. An unreadable or unlisted stored value MUST be treated as the default.

#### Scenario: Shorter time
- **WHEN** the user picks 5 minutes and leaves the wallet unused that long
- **THEN** the wallet locks

#### Scenario: Update from an earlier version
- **WHEN** a wallet from before this change is updated
- **THEN** it locks after the same time as before

#### Scenario: Tampered setting
- **WHEN** the stored time isn't one of the offered values
- **THEN** the wallet uses the default time

### Requirement: Resetting removes biometric access
Resetting the wallet or turning biometric unlock off SHALL delete everything stored for it.

#### Scenario: Wallet reset
- **WHEN** the user resets the wallet and creates a new one
- **THEN** biometric unlock is off, and nothing of the old wallet can be unlocked with it
