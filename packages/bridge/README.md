# @byoky/bridge

Local HTTP proxy that lets CLI tools and desktop apps route LLM API calls through the Byoky browser extension. API keys never leave the extension, and the bridge itself calls no provider.

```
CLI App → HTTP → Bridge (localhost) → Native Messaging → Extension → LLM API
```

## Install

```bash
npm install -g @byoky/bridge
byoky-bridge install
```

`byoky-bridge install` registers the native messaging host with each of Chrome, Chromium, Brave, Edge, Vivaldi and Firefox that is installed, on macOS, Linux and Windows (since 1.3.0; no administrator rights needed). Start a browser once before installing, and run it again after adding a browser. `byoky-bridge uninstall` removes the registrations again.

Only the Chrome Web Store extension (and Firefox's `byoky@byoky.com`) may launch the bridge. For an unpacked build of this repo, add `--dev`; for any other ID, pass it:

```bash
byoky-bridge install --dev
byoky-bridge install --extension-id <your-extension-id>
```

## Run a coding tool

```bash
byoky-bridge run codex
byoky-bridge run claude --model claude-sonnet-5-6
byoky-bridge run opencode
byoky-bridge run --use gpt-6-luna claude   # Claude Code, answered by GPT-6 Luna
byoky-bridge run -- python agent.py   # any program that uses the OpenAI, Anthropic or Google SDK
```

This registers the bridge if no browser has it yet, asks for approval in the wallet, and starts the program with its address and key in the environment (Codex: in `-c` flags). Arguments after the name go to the tool, and its exit code comes back. No file of the tool's is changed.

- Each named tool is an app of its own in the wallet, so it can have its own group, model and spending cap.
- `--use <model>` has another model answer the tool, of any provider you have a key for. The wallet shows it chosen in the approval, and you confirm. Name the provider when Byoky can't know it: `--use openrouter/qwen/qwen3-coder`, `--use ollama/qwen3:8b`. Started again with the same model, the tool doesn't ask. If you change the tool's model in the wallet later, that wins. Needs the extension 1.3.0 or newer.
- Requests go through a small relay that lives as long as the tool. When the wallet has locked, the session has expired or the browser was restarted, the relay opens the approval page again, holds the request, and sends it once you have approved.
- The tool's key only works on that relay, while it runs. The tool gets neither your API keys nor the bridge token.
- With an unpacked build of the extension: `byoky-bridge run --dev codex`.

Desktop apps that aren't started from a terminal don't see the environment. Use `connect` for those.

## Connect (generic)

One command to open the wallet, approve a session, and start the HTTP proxy on `127.0.0.1:19280`:

```bash
byoky-bridge connect
```

It opens a browser tab on `http://127.0.0.1:19281`, runs the Byoky SDK connect flow, and asks the extension to open the proxy. The page's port stays the same on every run, so the wallet keeps treating it as the same app, with the same spending cap and routing group. Once you approve in the Byoky popup the CLI prints:

```
✓ Bridge listening on http://127.0.0.1:19280
  Providers: anthropic
```

The proxy stays up as long as your browser is running — the extension's service worker holds the native-messaging port open. Re-run `byoky-bridge connect` after a browser restart, whenever the wallet has locked (by hand or after 20 idle minutes), and at least once a day: a session lasts 24 hours. Until then requests get a 401 with `"code":"bridge_session_expired"`.

Point your client at it, with the bridge token as the API key:

```bash
export ANTHROPIC_BASE_URL=http://127.0.0.1:19280/anthropic
export ANTHROPIC_API_KEY=$(byoky-bridge token)
# Use ANTHROPIC_API_KEY, not ANTHROPIC_AUTH_TOKEN — API_KEY is what Claude Code's
# first-run wizard checks to skip the OAuth login prompt.
claude
```

In PowerShell:

```powershell
$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:19280/anthropic"
$env:ANTHROPIC_API_KEY = byoky-bridge token
claude
```

Options:

```bash
byoky-bridge connect --port 19280 --providers anthropic
# comma-separated for multi-provider:
byoky-bridge connect --providers anthropic,openai
# serve the approval page on another port (the wallet sees a new app):
byoky-bridge connect --handshake-port 19299
```

## Bridge token

Every request to the proxy must carry the bridge token, so other programs on your machine can't spend your keys. `byoky-bridge token` prints it; it's created on first use at `~/.byoky-bridge/token` (mode 0600) and stays the same across restarts, so you configure clients once.

Send it wherever your client puts an API key: `x-api-key`, `Authorization: Bearer <token>`, `x-goog-api-key` or `api-key`. A missing or wrong token gets a 401 with `"code":"bridge_token_invalid"`. The bridge strips the header before the request goes on; the extension injects the real credential.

To rotate it, run `rm ~/.byoky-bridge/token && byoky-bridge connect`, then update your clients.

## How it works

The bridge is a native messaging host — Chrome spawns it as a subprocess when the extension needs it. When `byoky-bridge connect` runs, the extension sends a `start-proxy` message telling the bridge to listen on `127.0.0.1:<port>`. Requests hit the proxy, get relayed to the extension over native messaging, and the extension injects the real API key before calling the provider API.

The bridge never sees your API keys: the extension makes every call to a provider. (Before 1.3.0 the bridge made the calls for Claude setup tokens, which Byoky no longer supports.)

Everything stays on your machine: the proxy only listens on `127.0.0.1` and talks to no Byoky-hosted service. It refuses requests that carry an `Origin` header, so web pages and other browser extensions can't call it; the Byoky extension itself talks to the bridge over native messaging only.

## Usage from the browser

`byoky-bridge connect` and the OpenClaw plugin's login start the proxy from their own page on `127.0.0.1`: the page connects to the wallet with the Byoky SDK, then asks the extension to open the proxy. Only pages on `localhost`, `127.0.0.1` or `[::1]` can make that request, and only for a session they own; the SDK has no public API for it. Web apps on any other origin can't start the bridge and don't need it: they call the extension directly through `@byoky/sdk`.

The wallet runs one bridge per port, each serving one app's session. The OpenClaw plugin starts its own on port 19283, so it runs alongside `byoky-bridge connect` on 19280, and each keeps its own providers, spending cap and routing group. Starting a bridge replaces the one on the same port, and the same app's bridge on another port.

Once running, the HTTP surface is:

- **Health check:** `GET http://127.0.0.1:19280/health` → `{"status":"ok"}`; with the token, `{"status":"ok","providers":[...]}`
- **API proxy:** `POST http://127.0.0.1:19280/<provider>/...` (token required)

A request the wallet refuses comes back with the wallet's status and code, e.g. 429 `QUOTA_EXCEEDED` when the app's spending cap is used up, or 403 `PROVIDER_UNAVAILABLE` for a provider the session doesn't have, and with `x-should-retry: false`, so the Anthropic and OpenAI SDKs don't send it again.

Example:

```bash
curl http://127.0.0.1:19280/anthropic/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: $(byoky-bridge token)" \
  -H "anthropic-version: 2023-06-01" \
  -d '{
    "model": "claude-sonnet-5-5",
    "max_tokens": 1024,
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

## CLI Commands

| Command | Description |
|---------|-------------|
| `byoky-bridge install` | Register native messaging host with browsers (`--dev` adds the unpacked build) |
| `byoky-bridge uninstall` | Remove native messaging registration |
| `byoky-bridge status` | Check registration status |
| `byoky-bridge run <tool>` | Start `codex`, `claude` or `opencode` with your wallet behind it |
| `byoky-bridge run -- <command>` | The same for any other program |
| `byoky-bridge connect` | Open browser, approve a session, start the proxy on `:19280` |
| `byoky-bridge token` | Print the bridge token clients use as their API key |
| `byoky-bridge hermes-setup` | Patch `~/.hermes/config.yaml` so Hermes Agent routes through the bridge (writes the token as `api_key`) |

## Supported Providers

Anthropic, OpenAI, Google Gemini, Mistral, Cohere, xAI, DeepSeek, Perplexity, Groq, Together AI, Fireworks AI, OpenRouter, Azure OpenAI, Ollama, LM Studio.

Azure OpenAI, Ollama and LM Studio run on a host of your own: the bridge forwards their requests and the extension sends them to the base URL stored with your key. For Azure, point the client at `http://127.0.0.1:19280/azure_openai/openai/v1` and use the deployment name as the model.

## License

[MIT](../../LICENSE)
