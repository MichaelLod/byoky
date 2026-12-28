# Spec Delta

## ADDED Requirements

### Requirement: The key is chosen where the app is approved
The approval SHALL let the user choose what answers the app: what the app asks for, one of their groups, or a key and model picked there. It MUST show, for each provider the app asks for, which key would serve it with the present choice, and which backup key steps in.

#### Scenario: Leaving it as it is
- **WHEN** the user approves an app without touching the choice
- **THEN** the app is served as before this change

#### Scenario: Another provider's model
- **WHEN** an app asks for Anthropic, and the user picks an OpenAI key and a GPT model and approves
- **THEN** the app's first request is answered by that model
- **AND** the wallet has a group with the app's name that holds the key and model

#### Scenario: Choosing again
- **WHEN** the user later picks another model for that app
- **THEN** the same group is changed, and its backup stays, with the model it had

#### Scenario: A model on the user's computer
- **WHEN** the user picks a local model for an app whose group has a backup at another provider
- **THEN** the backup is removed, and the screen says so before the user agrees
- **AND** no prompt leaves the device when the local model doesn't answer

#### Scenario: The wallet locks during the approval
- **WHEN** the wallet locks before the user's choice has taken effect
- **THEN** the app isn't connected with another key

#### Scenario: A pick that can't work
- **WHEN** the picked key's provider needs a model to be named, and none is
- **THEN** the app can't be approved with it, and the screen says what is missing

### Requirement: An app may propose a model, and only the user accepts it
A connect request SHALL be able to name a model. The wallet MUST show it as the app's proposal, preselect it when a key fits, and MUST NOT apply it without the user's approval, not for a trusted site either.

#### Scenario: Trusted site proposes another model
- **WHEN** a trusted site connects and proposes a model that isn't the one its group has
- **THEN** the user is asked, and nothing changes before they approve

#### Scenario: No key for it
- **WHEN** the wallet has no key for the proposed model's provider
- **THEN** the approval says so, and what the app asks for stays chosen
