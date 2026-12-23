# spend-tracking Specification

## Purpose

Defines how the wallet estimates what requests cost, how it shows that to the user, and how it enforces a money limit per app.

## Requirements

### Requirement: Each request gets a cost estimate
The wallet SHALL estimate a request's cost in US dollars from the list price of the model that answered and the token counts the provider reported, and keep the estimate that was valid at the time of the request.

#### Scenario: Prompt with cached parts
- **WHEN** a reply reports 1,000 new input tokens, 50,000 tokens read from cache and 500 output tokens
- **THEN** the estimate uses the model's separate price for each of the three

#### Scenario: Routed request
- **WHEN** an app asks for one model and routing serves another
- **THEN** the estimate uses the price of the model that answered

#### Scenario: Price changes later
- **WHEN** a model's price changes after a request was made
- **THEN** the recorded cost of that request stays the same

#### Scenario: Price depends on prompt size
- **WHEN** a model costs more above a certain prompt size and the prompt exceeds it
- **THEN** the estimate uses the higher price

### Requirement: Unknown prices are never shown as zero
When the wallet has no price for a model, it SHALL show the usage as having no price and leave it out of dollar totals, with a note that the total is incomplete.

#### Scenario: Model without a price
- **WHEN** a key served requests on a priced and an unpriced model
- **THEN** the total shows the priced part and says that some usage has no price

### Requirement: Subscriptions and local models cost nothing extra
The wallet SHALL count requests made with a Claude setup token or to a local model server as 0 dollars and label them as covered by the subscription or local.

#### Scenario: Setup token
- **WHEN** a request is served with a Claude setup token
- **THEN** it is shown as covered by the Claude subscription, and adds nothing to the app's spending

### Requirement: Costs are presented as estimates
Every place that shows a cost SHALL mark it as an estimate based on list prices.

#### Scenario: Key statistics
- **WHEN** the user opens a key's statistics
- **THEN** the dollar amount is marked as an estimate, and an explanation says that the provider's bill decides

### Requirement: Monthly dollar cap per app
The user SHALL be able to set a dollar cap per app that applies to each calendar month in the device's time zone. Once the app's estimated spending reaches it, the wallet MUST refuse further requests with status 429 and code `QUOTA_EXCEEDED` until the next month or a higher cap.

#### Scenario: Cap reached
- **WHEN** an app with a cap of 5 dollars has spent an estimated 5 dollars this month
- **THEN** its next request is refused before any provider is contacted
- **AND** the message names the cap and the date it resets

#### Scenario: New month
- **WHEN** the next calendar month begins
- **THEN** the app can make requests again without the user doing anything

#### Scenario: Many requests at once
- **WHEN** an app close to its cap sends several requests at the same time
- **THEN** the estimated cost of running requests counts towards the cap

#### Scenario: The backup costs more than the first key
- **WHEN** a request goes to the group's backup
- **THEN** the backup's estimated cost is held before it is called
- **AND** a backup the cap has no room for isn't called, and the app gets the first key's error

#### Scenario: Request cancelled
- **WHEN** the app, or a tool on the computer, cancels a request before its reply starts
- **THEN** it is charged the estimated cost of the call that was running, the backup's included

#### Scenario: Token limit and dollar cap
- **WHEN** an app has both, and either is reached
- **THEN** its requests are refused

### Requirement: A dollar cap can't be bypassed with an unpriced request
The wallet MUST price the request it sends to the provider, not what the app wrote. While an app has a dollar cap, the wallet MUST refuse its requests without a known price, name the model or the reason, and say that a token limit can be used instead. Only model lists and token counts, which no provider charges for, are exempt.

#### Scenario: Capped app asks for an unknown model
- **WHEN** an app with a dollar cap requests a model that has no price
- **THEN** the request is refused with a message that names the model

#### Scenario: The wallet can't tell what it costs
- **WHEN** an app with a dollar cap sends a body the wallet can't read, a request that names no model, a batch, an image or a reply made in the background
- **THEN** the request is refused

#### Scenario: Option that costs extra
- **WHEN** an app with a dollar cap asks for a faster service tier, a fast mode or a region, or for a tier the wallet doesn't know
- **THEN** the request is refused with a message that names the option

#### Scenario: Two models in one request
- **WHEN** a request to Gemini's own API names one model in its address and another in its body
- **THEN** the price is that of the one in the address, which is the one that answers

### Requirement: Spending totals are protected
The extension MUST protect monthly spending totals and dollar caps with the same integrity check as token usage and limits. Wallets from before this change MUST open without being paused.

#### Scenario: Total lowered outside the wallet
- **WHEN** a stored spending total is changed without the wallet key
- **THEN** the wallet pauses apps until the user has checked the limits

#### Scenario: Update from an earlier version
- **WHEN** a wallet with signed usage from version 1.1.3 is updated and unlocked
- **THEN** its token limits work as before, and apps are not paused
