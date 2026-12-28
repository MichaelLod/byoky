# credential-management Specification

## Purpose

Covers how the user adds, finds and manages the API keys and setup tokens held in the wallet.

## Requirements

### Requirement: The add-key button stays out of other pages
The extension SHALL offer the floating add-key button only on the page that lists the user's keys. It MUST NOT cover content on any other page.

#### Scenario: Long list of connected apps
- **WHEN** the user scrolls through a list of connected apps longer than the window
- **THEN** no add-key button covers any row or its controls

#### Scenario: Page that lists the keys
- **WHEN** the user is on the page that lists the keys
- **THEN** the add-key button is there, and the last key can be scrolled clear of it

### Requirement: Subscription tokens are neither accepted nor kept
The wallet MUST NOT accept a Claude setup token, send one to any provider, or keep one that an earlier version stored. It MUST NOT change a request to look as if another program had sent it.

#### Scenario: Pasting a setup token
- **WHEN** the user pastes a text that starts with `sk-ant-oat` as an API key
- **THEN** it isn't saved, and the wallet says that it needs an API key and where to get one

#### Scenario: Update of a wallet that has one
- **WHEN** the new version starts in the extension, or is unlocked for the first time on a phone
- **THEN** the stored token is deleted
- **AND** its entry stays in the wallet, says that Claude subscriptions are no longer supported, and offers to add an API key

#### Scenario: Backup file with a setup token
- **WHEN** the user imports a backup that holds a setup token and other keys
- **THEN** the other keys are imported, and the wallet says that the token was left out

#### Scenario: A token saved as an API key
- **WHEN** an earlier version took a setup token in the field for an API key
- **THEN** it is never sent, and at the next unlock it is deleted like the others

### Requirement: Losing a subscription token never starts a bill
Apps that a setup token served MUST NOT be served by another key until the user adds an Anthropic API key, moves them, or deletes the token's entry.

#### Scenario: The wallet has another key
- **WHEN** an app used the setup token, and the wallet also has an OpenAI key and an older Anthropic API key
- **THEN** its next request is refused with a message that says why and what to do, and neither key is used

#### Scenario: A newer key comes from a backup file
- **WHEN** the user imports a file with an Anthropic key that is newer than the deleted token
- **THEN** the token's apps still wait, whichever provider they ask for

#### Scenario: The user adds an API key
- **WHEN** the user adds an Anthropic API key
- **THEN** it takes the place of the token's entry, also in groups that named it as their key or their backup

#### Scenario: The user deletes the entry
- **WHEN** the user deletes the token's entry
- **THEN** the wallet first says that its apps will use the other keys in the wallet
