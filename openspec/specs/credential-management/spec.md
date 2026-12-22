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
