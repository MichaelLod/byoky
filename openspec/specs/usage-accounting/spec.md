# usage-accounting Specification

## Purpose

Defines when a request's tokens are counted, which key, provider and model they count for, and what apps and users see of those numbers.

## Requirements

### Requirement: Usage is counted before a reply is complete
The wallet SHALL record a request's tokens before it tells the app that the reply is complete. A failure to record usage MUST NOT turn a delivered reply into an error.

#### Scenario: App asks for its usage right after a reply
- **WHEN** an app receives the end of a reply and immediately asks for its session usage
- **THEN** the numbers include that reply's input and output tokens

#### Scenario: Reply served through the bridge with a setup token
- **WHEN** the reply came through the local bridge and the app immediately asks for its session usage
- **THEN** the numbers include that reply's tokens

#### Scenario: Usage can't be written
- **WHEN** the reply arrived in full but storing its usage fails
- **THEN** the app still receives the complete reply without an error

### Requirement: Routed usage counts for the key that served it
Every wallet SHALL show a request's tokens under the provider and model that answered it, not the ones the app asked for. A request that was not routed counts for the provider and model the app named.

#### Scenario: App routed to another provider
- **WHEN** an app asks for an Anthropic model and its group routes it to an OpenAI model
- **THEN** the OpenAI key's statistics include the request under the OpenAI model
- **AND** the Anthropic key's statistics do not include it

#### Scenario: Request logged before the update
- **WHEN** the wallet is updated and holds log entries of routed requests from the version before
- **THEN** those entries count for the provider that answered them

### Requirement: Routed requests are recognisable
Every wallet SHALL show, wherever it lists usage by model, which models were reached by routing and which model the app had asked for.

#### Scenario: Statistics of a key that served routed requests
- **WHEN** the user opens the statistics of a key that served requests meant for another model
- **THEN** the entry names the model that answered and the model the app asked for
