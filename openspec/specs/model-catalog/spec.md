# model-catalog Specification

## Purpose

Defines which AI models the wallet knows and offers, how it treats models it doesn't know, and how its built-in list is kept in line with the providers.

## Requirements

### Requirement: The group editor offers the key's own models
When the user picks a model for a group, the wallet SHALL offer the chat models the provider lists for the user's key. The request MUST go directly from the wallet to that provider.

#### Scenario: New model on the user's account
- **WHEN** the provider lists a chat model that Byoky's built-in list doesn't contain
- **THEN** the group editor offers it

#### Scenario: Provider can't be reached
- **WHEN** the provider doesn't answer within 5 seconds or refuses the request
- **THEN** the editor offers the built-in list for that provider
- **AND** the user can still type any model name

#### Scenario: Several keys for one provider
- **WHEN** the group is pinned to one of several keys
- **THEN** the list comes from the pinned key

### Requirement: Unknown models follow their model line
The wallet SHALL apply the rules of the closest known model of the same line to a model it doesn't know. When no line matches, it MUST send the request without assuming a limitation.

#### Scenario: Newer version of a known line
- **WHEN** a group names a newer version of a model line whose models refuse forced tool selection
- **THEN** a translated request to it doesn't force a tool

#### Scenario: Unrecognised name
- **WHEN** a group names a model that belongs to no known line
- **THEN** the request is sent, and a refusal by the provider reaches the app as the provider's own error

### Requirement: Unknown capabilities are shown as unknown
When a user moves an app to a model whose abilities are derived from its model line rather than known, the wallet SHALL say so instead of presenting them as fact.

#### Scenario: Moving an app that uses tools
- **WHEN** the user moves an app that has used tools to a group with an unknown model
- **THEN** the wallet says that it can't tell whether the model supports tools
- **AND** the user can continue

### Requirement: One list for all of Byoky
Every Byoky product that names models, including the website, templates and plugins, SHALL offer only models from the built-in list, and MUST NOT offer one whose announced shutdown date has passed.

#### Scenario: Model removed from the list
- **WHEN** a model is removed from the built-in list while the website or a template still names it
- **THEN** the tests fail and name the file

### Requirement: The list is checked before each release
The release process SHALL compare the built-in list with the providers' current models and report missing models, vanished models, shutdowns within 60 days, and prices not checked for 90 days. A default model that the provider no longer lists MUST stop the release.

#### Scenario: Provider has a new model
- **WHEN** a provider lists a chat model that the built-in list lacks
- **THEN** the report names it, and the release can continue

#### Scenario: Default model is gone
- **WHEN** a default model is no longer listed by its provider
- **THEN** the release stops with a message naming the model

#### Scenario: No key for a provider
- **WHEN** the developer has no key for one of the providers
- **THEN** the report says that this provider was not checked
