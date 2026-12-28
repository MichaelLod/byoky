# Spec Delta

## ADDED Requirements

### Requirement: The bridge works on macOS, Linux and Windows
The bridge SHALL register itself with the supported browsers and start tools on all three systems, without administrator rights.

#### Scenario: Windows
- **WHEN** a user on Windows runs `byoky-bridge run codex` for the first time and approves it
- **THEN** Codex starts with the wallet behind it

#### Scenario: Arguments with special characters
- **WHEN** the user passes quotes, percent signs or ampersands to a tool on Windows
- **THEN** the tool gets them as written, and none is run as a command

#### Scenario: A name with umlauts
- **WHEN** the user's folder has letters outside of ASCII in its path
- **THEN** the browser can start the bridge

#### Scenario: A program in the current folder
- **WHEN** the current folder holds a program named like the tool
- **THEN** it isn't started in the tool's place
