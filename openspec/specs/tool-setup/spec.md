# tool-setup Specification

## Purpose

Defines how a program on the user's computer, such as a coding agent, is started with the wallet behind it, and what happens when the wallet locks while it runs.

## Requirements

### Requirement: One command starts a tool with the wallet behind it
The bridge SHALL start a named coding tool, or any command the user gives, so that its AI requests go through the wallet. It MUST NOT change the tool's own files.

#### Scenario: Codex
- **WHEN** the user runs `byoky-bridge run codex` and approves it in the wallet
- **THEN** Codex starts, and its requests are answered with the keys and routing the wallet has for it

#### Scenario: Any other program
- **WHEN** the user runs `byoky-bridge run -- python agent.py`
- **THEN** the program finds the wallet's address and a key in the variables OpenAI's, Anthropic's and Google's SDKs read

#### Scenario: Its arguments and exit code
- **WHEN** the user adds arguments, and the tool exits with a code
- **THEN** the tool gets the arguments as written, and the command exits with the same code

### Requirement: Each tool is its own app
The wallet SHALL treat each named tool as an app of its own, shown by name together with its address.

#### Scenario: Two tools, two models
- **WHEN** Codex is in a group with a Claude model and OpenCode in one with a GPT model
- **THEN** each is answered by its own group's model, and counts towards its own cap

### Requirement: The tool never holds a key that outlives it
The tool MUST get neither a provider's key nor the bridge token, only a key that works while the command runs.

#### Scenario: After the tool has ended
- **WHEN** something the tool started still has its key
- **THEN** the key no longer reaches the wallet, and later runs have another
- **AND** Claude Code is the exception: it gets the same key again in later runs, because it asks the user to approve every key it hasn't seen

#### Scenario: Another program
- **WHEN** a program without that key, or a web page, calls the tool's address
- **THEN** it is refused

### Requirement: A locked wallet pauses the tool instead of failing it
When the wallet's session has ended, the command SHALL ask for approval again, hold the tool's requests meanwhile, and then send them. A request whose reply has begun MUST NOT be sent twice.

#### Scenario: Locked during a session
- **WHEN** the wallet locks while a tool runs and the tool sends its next request
- **THEN** the approval page opens, and once the user has unlocked the request is answered

#### Scenario: The user declines
- **WHEN** the user closes the request in the wallet
- **THEN** the tool gets an error that says why, and the next request asks again

### Requirement: The approval page stays on the computer
The page that asks for the wallet's approval MUST NOT load anything from another host.

#### Scenario: Opening it
- **WHEN** the browser shows the page
- **THEN** every request it makes goes to the page's own address
