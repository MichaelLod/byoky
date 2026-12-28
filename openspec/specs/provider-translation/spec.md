# provider-translation Specification

## Purpose

Defines which app requests the wallet can move between AI providers and API styles, what survives the translation, and what is refused with a clear reason.

## Requirements

### Requirement: Responses apps can be routed
The wallet SHALL route a request made to OpenAI's Responses API to any provider it can route Chat Completions requests to, and return the answer in the Responses format.

#### Scenario: Responses app moved to Anthropic
- **WHEN** an app calls the Responses API and its group routes to an Anthropic model
- **THEN** the app receives a valid Responses reply with the model's text and token usage

#### Scenario: Streaming
- **WHEN** the app asks for a streamed reply
- **THEN** it receives the Responses event sequence, from the created event to exactly one completed, incomplete or failed event
- **AND** OpenAI's official SDK reads the stream without an error

#### Scenario: Tool call round trip
- **WHEN** the model calls a function, and the app sends the result back in the next request
- **THEN** the model receives the result matched to its call and continues

#### Scenario: OpenAI-compatible provider
- **WHEN** the group routes to a provider that offers only Chat Completions, such as Groq
- **THEN** the request is translated to Chat Completions and the reply back to Responses

### Requirement: Tools and reasoning work together on OpenAI models
When a routed or pinned request uses tools and the OpenAI model supports tools with reasoning only through the Responses API, the wallet SHALL send it there and MUST NOT switch reasoning off or refuse the request.

#### Scenario: Anthropic app with tools routed to a GPT-6 model
- **WHEN** an Anthropic app sends a request with tools, and its group routes to a GPT-6 model that always reasons
- **THEN** the model answers with a tool call, and the app receives it in Anthropic's format

#### Scenario: Chat Completions app pinned to such a model
- **WHEN** an OpenAI app on Chat Completions sends tools, and its group pins such a model
- **THEN** the app receives a Chat Completions reply that contains the tool call

#### Scenario: Request without tools
- **WHEN** a routed request to the same model uses no tools
- **THEN** it is served as before this change

### Requirement: Translated requests are not stored at OpenAI
The wallet MUST ask OpenAI not to store any request it translates to the Responses API.

#### Scenario: Request sent by translation
- **WHEN** the wallet translates a request to the Responses API
- **THEN** the outgoing request turns storage off

### Requirement: Reasoning survives a tool loop
When both sides can carry a model's reasoning between turns, the wallet SHALL pass it through unchanged and unread. When one side can't, it MUST leave the reasoning out rather than fail the conversation.

#### Scenario: Anthropic app in a tool loop with an OpenAI model
- **WHEN** the app returns the thinking block of the previous turn together with a tool result
- **THEN** OpenAI receives its own reasoning item back unchanged

#### Scenario: Reasoning from another provider
- **WHEN** a conversation holds reasoning produced by a different provider than the one now answering
- **THEN** that reasoning is left out and the request succeeds

### Requirement: Untranslatable features are refused by name
When a routed Responses request depends on a feature that exists only at OpenAI, the wallet SHALL refuse it before contacting any provider, with status 400, code `UNSUPPORTED_FEATURE`, and a message that names the feature.

#### Scenario: Stored conversation
- **WHEN** a routed request refers to a previous response stored at OpenAI
- **THEN** the app gets the error naming that field and advice to send the full conversation instead

#### Scenario: Built-in tool
- **WHEN** a routed request asks for OpenAI's file search, code interpreter, computer use or a remote MCP server
- **THEN** the app gets the error naming that tool

#### Scenario: Optional web search
- **WHEN** a routed request offers OpenAI's web search or image generation without forcing it, as Codex always does
- **THEN** the request is served without that tool
- **AND** the model is told that it isn't available

### Requirement: Every kind of tool an app declares can be routed
The wallet SHALL offer tools in namespaces, free-form tools and a tool search the app runs itself to the destination as functions, and return the model's calls as the kind, name and namespace the app declared.

#### Scenario: Codex moved to Anthropic
- **WHEN** Codex, whose tools come inside the conversation and in namespaces, is routed to a Claude model
- **THEN** the model edits a file through Codex's free-form patch tool, runs a command and finishes

### Requirement: An agent's prompt is cached
When a routed request to Anthropic offers tools and doesn't force one, the wallet SHALL ask Anthropic to cache its prompt, and report the cached tokens to the app in the app's own format.

#### Scenario: Second turn of an agent
- **WHEN** an agent sends its conversation again with a tool's result
- **THEN** the part sent before is read from the cache

### Requirement: Replies end at the app's stop sequences
When a routed or pinned model doesn't take all of an app's stop sequences, the wallet SHALL send only those it takes and end the reply itself at the first sequence it contains, streamed or not. The app MUST NOT receive any text from that sequence on.

#### Scenario: Agent pinned to a model without stop sequences
- **WHEN** an OpenAI app sends a stop sequence, its group pins an OpenAI model that refuses them, and the model writes past the sequence
- **THEN** the app's reply ends before the sequence, with the finish reason for a stop
- **AND** the usage counts every token the model wrote

#### Scenario: Model the app chose itself
- **WHEN** an app sends a stop sequence to a model that refuses them, and nothing routes or pins the request
- **THEN** the app receives the provider's own error

### Requirement: Unrouted requests stay untouched
The wallet MUST send a Responses request that no group routes or pins to OpenAI with the body the app wrote.

#### Scenario: App on its own OpenAI key
- **WHEN** an app without a routing group sends a Responses request that uses stored conversations and web search
- **THEN** the body reaches OpenAI byte for byte

### Requirement: Local tools can use tool-calling OpenAI models
The OpenClaw plugin SHALL offer the GPT-6 models from the built-in list with tool calling, and they MUST work both on the user's OpenAI key and through a group that routes elsewhere.

#### Scenario: Agent on a GPT-6 model
- **WHEN** the user selects a GPT-6 model in OpenClaw and the agent calls a tool
- **THEN** the call and its result pass through the bridge and the agent continues
