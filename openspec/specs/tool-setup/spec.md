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

### Requirement: A tool can be started on a model of the user's choice
`byoky-bridge run --use <model> <tool>` SHALL start the tool with its requests answered by that model, once the user has approved it in the wallet. It MUST NOT start the tool on another model without saying so.

#### Scenario: Claude Code on another provider's model
- **WHEN** the user runs `byoky-bridge run --use gpt-6-luna claude` and approves
- **THEN** Claude Code starts, and its requests are answered by GPT-6 Luna

#### Scenario: Started again with the same model
- **WHEN** the tool is still connected and was approved with that model
- **THEN** it starts at once, without asking

#### Scenario: Started with another model
- **WHEN** the tool is connected and is started with a different `--use`
- **THEN** the wallet asks again

#### Scenario: The user picks something else
- **WHEN** the user approves the tool with another choice than the proposed model
- **THEN** the command says that the wallet's choice answers, and starts the tool

#### Scenario: The wallet is too old
- **WHEN** the wallet doesn't know proposals
- **THEN** the command says so and doesn't start the tool

#### Scenario: Locked during a session
- **WHEN** the wallet locks while the tool runs, and the user has given it another model in the wallet since
- **THEN** the new approval doesn't propose the first model again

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
