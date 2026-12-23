# Design

## Context

A setup token is a credential with `authMethod: 'oauth'`. In the extension its requests don't go out from the browser but through the bridge, which calls Anthropic from Node; the phones call directly. All three rewrite tool names and the system prompt first.

## Goals / Non-Goals

**Goals:** no token used or stored after the update, no surprise for the people who had one, and no code left that disguises requests.

**Non-Goals:** migrating a subscription to anything. There is nothing to migrate it to.

## Decisions

**The token goes, its entry stays.** Deleting the whole entry would hand its apps to another key: a group whose key is gone uses any key of its provider, and an app without a group is routed to whatever the wallet has. An app that cost nothing extra would then run up a bill nobody decided on. So the secret is deleted and the entry stays as a marker. The routing picks as before, and when it picks a marker, it serves nothing and says why.

**The secret is deleted without asking.** It can't be used here any more, the terms forbid keeping it, and `claude setup-token` makes a new one in seconds. Deleting takes no password, so the extension does it when it starts; the phones do it at the next unlock, where their keys are read anyway.

**An Anthropic API key replaces the markers.** Adding one is the user's decision to pay for Claude. The groups pinned to a marker, as their key or as their backup, move to the new key, and the markers go. Deleting a marker by hand works like deleting a key, after a question that says what it means for its apps. The new key takes the marker's place in the list too: an app without a group gets the first key of its provider, and an older one must not get ahead. Importing a backup doesn't replace markers, because it isn't a decision about these apps.

**Backups.** An exported file leaves markers out. An imported one skips setup tokens and counts them in its result. Nothing else in the file is affected.

**The word stays in the protocol.** `authMethod: 'oauth'` remains in the SDK's types, marked as deprecated: a page with a new SDK may meet an old wallet. `BRIDGE_UNAVAILABLE`, `BRIDGE_ERROR` and `TOKEN_EXPIRED` stay in the error codes for the same reason. New wallets send none of them.

**Old and new versions together.** A new bridge answers an old extension's token requests with an error that says to update. A new extension never sends any.

**What was logged stays.** Requests that a subscription covered keep that label in the history and the statistics.

## Risks / Trade-offs

- [People lose something they used] → it is announced on the site, in the release notes and on the entry itself, with what to do instead.
- [An app stops until the user acts] → better than a bill. The error names the reason, and the entry has the button.
- [Someone goes back to an older version] → the token is gone there too; a new one can be added.
