# Tasks

## 1. The relay

- [x] 1.1 Pass requests on with the tool's key checked and the bridge token put in its place, streaming the reply; tests cover a wrong key, a large streamed reply, a tool that hangs up and a web page's request
- [x] 1.2 When the bridge is gone or its session ended, connect again once for all waiting requests and send them again; tests cover both causes, a refusal by the user, and that a reply already under way is never repeated

## 2. The command

- [x] 2.1 `run <tool>` and `run -- <command>`: environment and flags per tool, exit code and signals passed on; tests with a stand-in program for each
- [x] 2.2 Register the bridge when no browser has it, and say what to do next; a test with an empty home directory
- [x] 2.3 Approval page: named after the tool, no outside requests, quiet while the tool uses the terminal; the page tests pass

## 3. In the wallet

- [x] 3.1 Show the tools by name next to their address; popup tests cover it, and an unknown local address

## 4. With the real tools

- [x] 4.1 Codex, Claude Code and OpenCode each finish a small task through the relay, on their own provider's model and on another's; results are in `design.md`
- [x] 4.2 End to end in a browser: the wallet locks during a run, and the next request goes through after unlocking

## 5. Telling people

- [x] 5.1 A section in `/docs`, on the home page, in the bridge README and the README; the web tests pass
