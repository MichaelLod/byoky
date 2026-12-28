# Spec Delta

## REMOVED Requirements

### Requirement: Subscriptions and local models cost nothing extra
**Reason**: Claude subscriptions are no longer supported.
**Migration**: "Local models cost nothing extra" covers what is left.

## ADDED Requirements

### Requirement: Local models cost nothing extra
The wallet SHALL count requests to a local model server as 0 dollars and label them as local. Requests that an earlier version logged as covered by a subscription keep that label.

#### Scenario: Local model
- **WHEN** a request is served by a model server on the user's own computer
- **THEN** it is shown as local, and adds nothing to the app's spending
