# request-routing Specification

## Purpose

Defines which key, provider and model serve an app's request, and what the wallet does when the chosen one can't.

## Requirements

### Requirement: A backup is the user's explicit choice
A group SHALL be able to name one backup key or provider. Without one, the wallet MUST return the first key's failure to the app and MUST NOT try another key.

#### Scenario: No backup set
- **WHEN** a pinned key is out of quota and the group has no backup
- **THEN** the app receives the provider's error

#### Scenario: Backup key was deleted
- **WHEN** the group's backup names a key that no longer exists
- **THEN** the app receives the first key's error
- **AND** the group shows that its backup is missing

### Requirement: The backup's model
A backup SHALL be able to name its own model. Without one, another key of the group's provider MUST get the group's model, and another provider the one routing uses for it; a provider without such a model MUST be given one before the group can be saved.

#### Scenario: Second key of the same provider
- **WHEN** a group is set to a model and its backup is another key of the same provider without a model
- **THEN** the backup answers with the group's model

### Requirement: Failures that use the backup
The wallet SHALL use the backup when the first key's provider can't be reached, or answers with status 401, 402, 403, 429 or any status from 500 to 599. It MUST NOT use it for other errors, or when the app cancelled the request.

#### Scenario: Quota used up
- **WHEN** the first key's provider answers 429 and the group has a working backup
- **THEN** the app receives the backup's answer with a success status

#### Scenario: Faulty request
- **WHEN** the first provider answers 400
- **THEN** the app receives that error, and the backup is not contacted

#### Scenario: Both fail
- **WHEN** the backup fails too
- **THEN** the app receives the first key's error

### Requirement: Never two answers
Once any part of a successful answer has been passed to the app, the wallet MUST NOT switch to the backup for that request.

#### Scenario: Stream breaks off
- **WHEN** the first provider starts streaming an answer and the connection then breaks
- **THEN** the app is told the stream broke, and the backup is not contacted

### Requirement: Limited keys are skipped for a while
After a 429, the wallet SHALL send the group's requests straight to the backup for the time the provider asked for, at most 1 hour, or 60 seconds if it named none.

#### Scenario: Provider names a waiting time
- **WHEN** the first key gets a 429 that asks to wait 10 minutes
- **THEN** requests in the next 10 minutes go straight to the backup, and the first key is tried again after that

#### Scenario: User changes the group
- **WHEN** the user edits the group or the key during that time
- **THEN** the next request tries the first key again

### Requirement: Local stays local unless the user says otherwise
When a group that uses a local model server is given a cloud provider as its backup, the wallet MUST warn that prompts will leave the device and require a confirmation before saving.

#### Scenario: Cloud backup for a local group
- **WHEN** the user picks an OpenAI key as the backup of a group that uses Ollama
- **THEN** the wallet explains that prompts go to OpenAI when Ollama doesn't answer, and saves only after confirmation

#### Scenario: Group with a cloud backup becomes local
- **WHEN** the user changes the provider of a group that has an OpenAI backup from Anthropic to Ollama
- **THEN** the wallet asks for the same confirmation before saving

### Requirement: Limits hold across both keys
A request that uses the backup SHALL count once against the app's limits, with the tokens of the answer the app received. An app over its limit MUST be refused before either key is used.

#### Scenario: App at its limit
- **WHEN** an app has used up its limit and its group has a backup
- **THEN** the request is refused, and neither provider is contacted

### Requirement: The user can see that a backup was used
The wallet SHALL record for each request served by a backup which key failed and with what status, and show it wherever requests are listed.

#### Scenario: Looking at the history
- **WHEN** the user opens the request history after a backup served a request
- **THEN** the entry names the key that answered, the key that failed and the reason

### Requirement: Backup settings can't be tampered with
The extension MUST protect a group's backup with the same integrity check as its other settings. Wallets from before this change MUST open without being paused.

#### Scenario: Backup changed outside the wallet
- **WHEN** a stored group's backup is changed without the wallet key
- **THEN** the wallet treats the settings as tampered and pauses apps, as for any other change

#### Scenario: Update from an earlier version
- **WHEN** a wallet with signed groups from version 1.1.3 is updated and unlocked
- **THEN** its groups work as before, and apps are not paused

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
