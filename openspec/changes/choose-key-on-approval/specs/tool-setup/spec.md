# Spec Delta

## ADDED Requirements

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

#### Scenario: The user picks something else, or the wallet is too old
- **WHEN** the approval ends with another model than the proposed one
- **THEN** the command says which one answers before the tool starts
