## ADDED Requirements

### Requirement: The widely used coding agents start by name
`byoky-bridge run` SHALL start Pi, GitHub Copilot CLI, Qwen Code and Mistral Vibe by name, each as an app of its own, and MUST NOT change their files.

#### Scenario: Pi
- **WHEN** the user runs `byoky-bridge run pi` and approves it in the wallet
- **THEN** Pi starts with its own list of models, and its requests are answered through the wallet

#### Scenario: Copilot without a GitHub account
- **WHEN** a user who isn't signed in to GitHub runs `byoky-bridge run copilot --model <model>` and approves it
- **THEN** Copilot CLI starts, and its requests are answered through the wallet

#### Scenario: The tool's own login stays
- **WHEN** the user has signed in to the tool or set a provider up in it, and later starts it without the bridge
- **THEN** it works as it did before

### Requirement: A tool that needs a model says so before it starts
When a tool can't start without a model and the user names none, the command SHALL say how to name one, and MUST NOT ask the wallet first.

#### Scenario: Copilot without a model
- **WHEN** the user runs `byoky-bridge run copilot` with neither `--model` nor `--use`, and has set none in the environment
- **THEN** the command says so with an example and ends with an error, and no approval page opens
