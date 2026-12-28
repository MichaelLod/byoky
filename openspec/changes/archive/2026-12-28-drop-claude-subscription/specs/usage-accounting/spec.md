# Spec Delta

## REMOVED Requirements

### Requirement: Usage is counted before a reply is complete
**Reason**: One of its scenarios was about replies the bridge fetched itself, which no longer exist.
**Migration**: "A reply is counted before it is complete" says the rest unchanged.

## ADDED Requirements

### Requirement: A reply is counted before it is complete
The wallet SHALL record a request's tokens before it tells the app that the reply is complete. A failure to record usage MUST NOT turn a delivered reply into an error.

#### Scenario: App asks for its usage right after a reply
- **WHEN** an app receives the end of a reply and immediately asks for its session usage
- **THEN** the numbers include that reply's input and output tokens

#### Scenario: Usage can't be written
- **WHEN** the reply arrived in full but storing its usage fails
- **THEN** the app still receives the complete reply without an error
