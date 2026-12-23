'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import { GitHubStarButton } from '../components/GitHubStarButton';
import { DocsPlayground } from './DocsPlayground';
import type { PlaygroundTab } from '../demo/components/Playground';

/* ─── Navigation structure ────────────────────── */

const AI_PROMPT = `You are helping me build an app on Byoky (https://byoky.com).

# What Byoky is

Byoky is "the MetaMask for API keys": a BYOK ("bring your own key") wallet for AI. Users store their API keys for providers like Anthropic, OpenAI, Gemini, etc. in an encrypted browser extension or mobile app. My app never sees the keys — it connects to the user's wallet and the wallet proxies every LLM call. Byoky runs no servers: there is no account, cloud vault or relay to configure.

# Setup

\`\`\`bash
npm install @byoky/sdk
# or scaffold a full project (templates: chat, multi-provider, backend-relay):
npx create-byoky-app my-app --template chat
\`\`\`

# Quickstart (browser app)

\`\`\`ts
import Anthropic from '@anthropic-ai/sdk';
import { Byoky } from '@byoky/sdk';

const byoky = new Byoky();
const session = await byoky.connect({
  providers: [{ id: 'anthropic', required: true }],
  modal: true, // built-in connect UI: wallet detection + install guidance
});

// Use the native provider SDK — just pass Byoky's fetch and sessionKey
const client = new Anthropic({
  apiKey: session.sessionKey,
  fetch: session.createFetch('anthropic'),
  dangerouslyAllowBrowser: true, // safe with Byoky: apiKey is a session token, not a key
});

const msg = await client.messages.create({
  model: 'claude-sonnet-5-5',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Hello!' }],
});
\`\`\`

# Session API

- \`session.createFetch(providerId)\` — drop-in \`fetch\` for any provider SDK's inference calls. Streaming, vision, tool use and multipart uploads to inference endpoints (e.g. audio transcription) work unchanged. Only inference and model-list endpoints are allowed: no Files, Batches, Assistants, fine-tuning or admin APIs (403 \`ENDPOINT_NOT_ALLOWED\`), so send images and PDFs inline in the request.
- \`session.listModels(providerId)\` — discover models the user's credential can access (live per provider, including local Ollama / LM Studio installs). Returns \`{ id, displayName?, contextWindow?, capabilities?, raw }[]\`. Throws \`PROVIDER_UNAVAILABLE\` for an unknown provider or when the provider's models endpoint answers 404/405; returns a hardcoded list for Perplexity.
- \`session.createRelay(wsUrl)\` — open a WebSocket so a backend server can make LLM calls through this session.
- \`session.getUsage()\` — returns { requests, inputTokens, outputTokens, byProvider }.
- \`session.onDisconnect(cb)\` / \`session.onProvidersUpdated(cb)\` — lifecycle callbacks.
- \`session.sessionKey\`, \`session.providers\` — session properties. (\`session.proxyUrl\` is deprecated: an internal transport marker, don't rely on its value.)
- \`byoky.tryReconnect()\` — silently restore a previous session (returns null if nothing to restore).
- \`byoky.reconnect(savedResponse)\` — restore a session from a ConnectResponse you stored yourself (returns null if it is no longer valid).
- \`byoky.connectMock({ keys })\` — DEV ONLY: returns a fake session that calls providers directly with the supplied keys. Reads \`BYOKY_DEV_KEYS=anthropic:sk-...,openai:sk-...\` from env when no \`keys\` are passed. Refuses to run when \`NODE_ENV=production\`.

# Supported providers (use these IDs with createFetch)

anthropic, openai, gemini, mistral, cohere, xai, deepseek, perplexity, groq, together, fireworks, openrouter, azure_openai, ollama, lm_studio

# Backend relay (for server-side LLM calls)

Frontend opens \`session.createRelay('wss://your-app.com/ws/relay')\` against a WebSocket server I host. Backend uses \`ByokyServer\` from \`@byoky/sdk/server\` and calls \`client.createFetch(id)\` the same way. My backend never sees the API key — all traffic relays through the user's browser → extension → LLM. No Byoky server is involved.

# Rules

- Use native provider SDKs (Anthropic, OpenAI, Google GenAI, etc.). Pass \`session.createFetch(id)\` as \`fetch\` and \`session.sessionKey\` as \`apiKey\`.
- In browser code, also pass \`dangerouslyAllowBrowser: true\` to the Anthropic and OpenAI SDKs, or their constructors throw. It is safe here: \`apiKey\` is a Byoky session token, and the real key stays in the wallet.
- Never collect or prompt the user for an API key — Byoky replaces that entirely.
- Users install one of: Chrome/Firefox extension, the iOS app (Safari extension or its in-wallet browser), or the Android app (in-wallet browser). Each wallet serves apps on its own device; there is no cross-device pairing. The SDK's \`modal: true\` detects the wallet and, when none is found, shows install links plus a hint to open the page in the Byoky app's built-in browser on phones.
- CLI tools and desktop apps don't use the SDK — they send plain HTTP to \`@byoky/bridge\` on localhost, which forwards to the extension.
- Full docs: https://byoky.com/docs

Now help me build: `;

const categories = [
  {
    label: 'Getting Started',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'where-apps-connect', label: 'Where Apps Connect' },
      { id: 'installation', label: 'Installation' },
      { id: 'quickstart', label: 'Quickstart' },
      { id: 'dev-sandbox', label: 'Dev Sandbox' },
    ],
  },
  {
    label: 'SDK Reference',
    items: [
      { id: 'sdk', label: 'Byoky Client' },
      { id: 'session', label: 'Session API' },
      { id: 'providers', label: 'Providers' },
    ],
  },
  {
    label: 'Features',
    items: [
      { id: 'streaming', label: 'Streaming' },
      { id: 'tool-use', label: 'Tool Use' },
      { id: 'structured-output', label: 'Structured Output' },
      { id: 'vision', label: 'Vision' },
      { id: 'list-models', label: 'Model Discovery' },
      { id: 'errors', label: 'Error Handling' },
      { id: 'limits', label: 'Limits & Quotas' },
    ],
  },
  {
    label: 'Guides',
    items: [
      { id: 'backend-relay', label: 'Backend Relay' },
      { id: 'bridge', label: 'Bridge (CLI)' },
      { id: 'cross-provider', label: 'Cross-Provider Routing' },
    ],
  },
];

/* ─── Page ────────────────────────────────────── */

type TryLiveOpener = (tab: PlaygroundTab, provider?: string) => void;
const TryLiveContext = createContext<TryLiveOpener | null>(null);

export default function Docs() {
  const [active, setActive] = useState('overview');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<PlaygroundTab | undefined>(undefined);
  const [drawerProvider, setDrawerProvider] = useState<string | undefined>(undefined);

  const openDrawer = useCallback<TryLiveOpener>((tab, provider) => {
    setDrawerTab(tab);
    setDrawerProvider(provider);
    setDrawerOpen(true);
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  return (
    <TryLiveContext.Provider value={openDrawer}>
    <div className="docs-layout">
      <nav className="docs-nav">
        {categories.map((cat) => (
          <div key={cat.label} className="docs-nav-group">
            <div className="docs-nav-category">{cat.label}</div>
            {cat.items.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`docs-nav-link ${active === item.id ? 'active' : ''}`}
                onClick={() => setActive(item.id)}
              >
                {item.label}
              </a>
            ))}
          </div>
        ))}
      </nav>

      <main className="docs-content">
        <div className="docs-hero">
          <span className="docs-hero-label">Documentation</span>
          <h1>Byoky Docs</h1>
          <GitHubStarButton repo="MichaelLod/byoky" />
          <p>
            Everything you need to integrate Byoky into your app &mdash; from
            quickstart to API reference.
          </p>
          <AiPromptCTA />
        </div>

        <DocsCards />

        <Overview />
        <WhereAppsConnect />
        <Installation />
        <Quickstart />
        <DevSandbox />
        <SdkReference />
        <SessionApi />
        <ProvidersSection />
        <Streaming />
        <ToolUse />
        <StructuredOutputSection />
        <Vision />
        <ListModels />
        <Errors />
        <Limits />
        <BackendRelay />
        <Bridge />
        <CrossProviderRouting />
      </main>

      <style>{docsStyles}</style>
    </div>
    <DocsPlayground open={drawerOpen} tab={drawerTab} provider={drawerProvider} onClose={closeDrawer} />
    </TryLiveContext.Provider>
  );
}

/* ─── Cards grid ──────────────────────────────── */

function DocsCards() {
  return (
    <div className="docs-cards-area">
      {categories.map((cat) => (
        <div key={cat.label}>
          <h3 className="docs-cards-heading">{cat.label}</h3>
          <div className="docs-cards-grid">
            {cat.items.map((item) => (
              <a key={item.id} href={`#${item.id}`} className="docs-card">
                {item.label}
              </a>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ─── Sections ─────────────────────────────────── */

function Overview() {
  return (
    <Section id="overview" title="Overview">
      <p>
        Byoky is the MetaMask for API keys. Users keep their AI API keys in an encrypted wallet on
        their own device. Your app connects to the wallet the way a dapp connects to MetaMask: it
        asks for access, the user approves, and your app gets a proxied session that routes requests
        through the wallet. Your app never sees the keys.
      </p>

      <h3>How it works</h3>
      <Code lang="text">{`Your App → SDK (createFetch) → Content Script → Extension → LLM API
                                                    ↑
                                          Keys stay here. Always.`}</Code>

      <p>
        Pass the session&apos;s <code>fetch</code> and key to the provider SDK you already use; the
        rest of your code stays the same. Streaming, vision, tool use and inline images and PDFs
        all work through the wallet. Apps can call inference and model-list endpoints only (see{' '}
        <a href="#allowed-endpoints" style={{ color: 'var(--phosphor)' }}>Allowed endpoints</a>).
        Sessions auto-reconnect if the extension restarts.
      </p>

      <p>
        <strong>No servers.</strong> Byoky doesn&apos;t run anything between your app, the wallet
        and the provider. There are no accounts, no cloud sync and no relay service to configure
        &mdash; the wallet talks only to the AI providers the user has added. Keys move between
        devices only when the user exports and imports a password-protected <code>.byoky</code>{' '}
        backup.
      </p>

      <h3>Security</h3>
      <ul>
        <li>
          Keys are encrypted with AES-256-GCM under a key derived from the user&apos;s master
          password, which nobody can reset.
        </li>
        <li>
          The wallet locks itself when it hasn&apos;t been used for a while: after 20 minutes in the
          extension and 15 on the phones, unless the user chooses 5 minutes, 1 hour or 4 hours. A
          longer time takes the master password. Requests your app makes to a locked wallet fail
          until the user unlocks it.
        </li>
        <li>
          On iPhone and Android the user can turn on unlocking with Face ID, Touch ID or a
          fingerprint. The phone&apos;s secure hardware then holds the unlock secret and releases it
          only to the faces and fingers set up at that time. The master password still works, and is
          required at least every 14 days, to export keys and to change the address a key is sent to.
        </li>
      </ul>
    </Section>
  );
}

function WhereAppsConnect() {
  return (
    <Section id="where-apps-connect" title="Where Apps Connect">
      <p>
        Every integration path ends at a wallet on the user&apos;s own device. Each wallet serves the
        apps on that device &mdash; there is no pairing between a phone and a desktop, and no Byoky
        server in between. Users who want the same keys on several devices move them with a
        password-protected <code>.byoky</code> backup file.
      </p>

      <table className="docs-table">
        <thead>
          <tr>
            <th>App runs in&hellip;</th>
            <th>Connects through</th>
            <th>Keys live in</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Desktop browser (Chrome, Firefox)</td>
            <td>Byoky browser extension</td>
            <td>the extension</td>
          </tr>
          <tr>
            <td>Safari on iPhone / iPad</td>
            <td>Byoky Safari extension (included with the iOS app)</td>
            <td>the Safari extension</td>
          </tr>
          <tr>
            <td>Byoky&apos;s in-wallet browser (iOS, Android)</td>
            <td>injected wallet bridge (<code>window.__byoky__</code>) &mdash; open any https app by URL</td>
            <td>the mobile app</td>
          </tr>
          <tr>
            <td>CLI tools and desktop apps</td>
            <td><code>@byoky/bridge</code> (localhost) &rarr; native messaging</td>
            <td>the extension</td>
          </tr>
          <tr>
            <td>Your backend</td>
            <td><code>@byoky/sdk/server</code> over your own WebSocket &rarr; user&apos;s browser</td>
            <td>the extension</td>
          </tr>
        </tbody>
      </table>

      <h3>Web apps</h3>
      <p>
        The same SDK code works in all three web environments: the desktop extension, the iOS
        Safari extension, and the in-wallet browser of the iOS and Android apps. They expose the same
        page protocol (the in-wallet browser injects the same <code>window.__byoky__</code> bridge and
        message protocol as the extension), so <code>byoky.connect()</code> and{' '}
        <code>session.createFetch()</code> need no changes. On a phone without the Safari extension, users can open your app&apos;s URL in
        the Byoky app&apos;s built-in browser &mdash; the connect modal points them there.
      </p>
      <p>
        On iOS these are two separate wallets: the Safari extension keeps its own keys (added in
        its popup), and the iOS app&apos;s keys serve its in-wallet browser. They don&apos;t share
        credentials.
      </p>
      <Code lang="text">{`Browser apps   → SDK (createFetch) → Content Script → Extension → LLM API
Safari (iOS)   → SDK (createFetch) → Safari Extension → LLM API
In-wallet apps → SDK (createFetch) → Native bridge → iOS / Android app → LLM API`}</Code>

      <h3>CLI tools and desktop apps</h3>
      <p>
        Tools that run outside a browser talk HTTP to <code>@byoky/bridge</code> on localhost, which
        hands each request to the extension over native messaging. See{' '}
        <a href="#bridge" style={{ color: 'var(--phosphor)' }}>Bridge</a>, and the{' '}
        <a href="/openclaw" style={{ color: 'var(--phosphor)' }}>OpenClaw</a>,{' '}
        <a href="/coding-tools" style={{ color: 'var(--phosphor)' }}>coding tools</a>,{' '}
        <a href="/claude-code" style={{ color: 'var(--phosphor)' }}>Claude Code</a> and{' '}
        <a href="/hermes-agent" style={{ color: 'var(--phosphor)' }}>Hermes</a> guides.
      </p>

      <h3>Your backend</h3>
      <p>
        When your server needs to make the LLM call, the user&apos;s browser relays it through the
        wallet over a WebSocket server <em>you</em> run. See{' '}
        <a href="#backend-relay" style={{ color: 'var(--phosphor)' }}>Backend Relay</a>.
      </p>
    </Section>
  );
}

function Installation() {
  return (
    <Section id="installation" title="Installation">
      <h3>Install the SDK</h3>
      <Code lang="bash">{`npm install @byoky/sdk`}</Code>

      <h3>Scaffold a new project</h3>
      <Code lang="bash">{`npx create-byoky-app my-app

# Choose a template:
#   1. AI Chat (Next.js)
#   2. Multi-Provider (Vite)
#   3. Backend Relay (Express)

# Or skip the prompts (CI, scripts):
npx create-byoky-app my-app --template chat   # chat | multi-provider | backend-relay`}</Code>

      <h3>User wallets</h3>
      <p>Your users need one of these installed:</p>
      <ul>
        <li><a href="https://chromewebstore.google.com/detail/byoky/igjohldpldlahcjmefdhlnbcpldlgmon" style={{ color: 'var(--phosphor)' }}>Chrome Extension</a></li>
        <li><a href="https://addons.mozilla.org/en-US/firefox/addon/byoky/" style={{ color: 'var(--phosphor)' }}>Firefox Extension</a></li>
        <li><a href="https://apps.apple.com/app/byoky/id6760779919" style={{ color: 'var(--phosphor)' }}>iOS App</a> (wallet + in-wallet browser, plus the Byoky Safari extension)</li>
        <li><a href="https://play.google.com/store/apps/details?id=com.byoky.app" style={{ color: 'var(--phosphor)' }}>Android App</a> (wallet + in-wallet browser)</li>
      </ul>
      <p>
        Each wallet serves the apps on its own device. See{' '}
        <a href="#where-apps-connect" style={{ color: 'var(--phosphor)' }}>Where Apps Connect</a>.
      </p>
    </Section>
  );
}

function Quickstart() {
  return (
    <Section id="quickstart" title="Quickstart">
      <p>Connect and make your first request in under a minute:</p>
      <Code lang="typescript" demo="chat" provider="anthropic">{`import Anthropic from '@anthropic-ai/sdk';
import { Byoky } from '@byoky/sdk';

const byoky = new Byoky();
const session = await byoky.connect({
  providers: [{ id: 'anthropic', required: true }],
  modal: true,  // built-in connect UI, with install guidance if no wallet is found
});

// Use the native Anthropic SDK — just swap in Byoky's fetch
const client = new Anthropic({
  apiKey: session.sessionKey,
  fetch: session.createFetch('anthropic'),
  dangerouslyAllowBrowser: true, // safe with Byoky: apiKey is a session token, not a key
});

const message = await client.messages.create({
  model: 'claude-sonnet-5-5',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Hello!' }],
});`}</Code>

      <p>
        That&apos;s it. Streaming, vision, tool use and multipart uploads to inference endpoints
        work unchanged. Storage APIs such as Files and Batches are blocked; see{' '}
        <a href="#allowed-endpoints" style={{ color: 'var(--phosphor)' }}>Allowed endpoints</a>.
      </p>

      <h3>Why dangerouslyAllowBrowser?</h3>
      <p>
        The official Anthropic and OpenAI SDKs refuse to run in a browser unless you pass{' '}
        <code>dangerouslyAllowBrowser: true</code>; without it their constructors throw. The guard
        exists because a real API key in page code can be read by anyone who opens the page. With
        Byoky, <code>apiKey</code> is <code>session.sessionKey</code>, a per-app session token that
        only works through the wallet the user approved. The real key never reaches the page, so the
        flag is safe here.
      </p>
    </Section>
  );
}

function DevSandbox() {
  return (
    <Section id="dev-sandbox" title="Dev Sandbox">
      <p>
        For local development and CI, the SDK can run without a wallet at all. Pass your own keys via{' '}
        <code>byoky.connectMock()</code> and the returned session behaves exactly like a real one
        &mdash; same <code>createFetch</code>, same provider IDs &mdash; except requests go straight
        to the upstream provider.
      </p>

      <p>
        <strong>This is a development convenience, not a security boundary.</strong> The SDK refuses
        to construct a mock session when <code>NODE_ENV=production</code>. Never ship code that
        relies on it.
      </p>

      <h3>From an environment variable</h3>
      <p>
        Set <code>BYOKY_DEV_KEYS</code> to a comma-separated list of <code>provider:key</code> pairs.
        Works in Node.js (CI, scripts, server-side tests):
      </p>
      <Code lang="bash">{`# .env.local or shell
BYOKY_DEV_KEYS=anthropic:sk-ant-...,openai:sk-...`}</Code>
      <Code lang="typescript">{`import { Byoky } from '@byoky/sdk';

const session = await new Byoky().connectMock();

// Use the session exactly like a real one
import Anthropic from '@anthropic-ai/sdk';
const client = new Anthropic({
  apiKey: session.sessionKey,
  fetch: session.createFetch('anthropic'),
});`}</Code>

      <h3>With explicit keys</h3>
      <p>
        For unit tests, browser dev, or cases where the env var isn&apos;t available:
      </p>
      <Code lang="typescript">{`const session = await new Byoky().connectMock({
  keys: {
    anthropic: process.env.ANTHROPIC_API_KEY!,
    openai:    process.env.OPENAI_API_KEY!,
  },
});`}</Code>

      <h3>Local providers (Ollama, LM Studio, Azure)</h3>
      <p>
        Providers without a fixed upstream host accept a per-provider <code>baseUrl</code>:
      </p>
      <Code lang="typescript">{`const session = await new Byoky().connectMock({
  keys: { ollama: 'ollama' }, // local servers usually accept any value
  baseUrls: {
    ollama: 'http://localhost:11434',
  },
});`}</Code>

      <h3>Caveats</h3>
      <ul>
        <li><code>session.createRelay()</code> throws &mdash; relays go through a real wallet.</li>
        <li><code>session.getUsage()</code> always returns zeros &mdash; no metering happens.</li>
        <li>Cross-provider routing and group rebinding are not simulated.</li>
        <li>The auth header convention is fixed per provider (<code>x-api-key</code> for Anthropic, query <code>?key=</code> for Gemini, <code>Authorization: Bearer</code> for everyone else).</li>
      </ul>
    </Section>
  );
}

function SdkReference() {
  return (
    <Section id="sdk" title="Byoky Client">
      <h3>Constructor</h3>
      <Code lang="typescript">{`import { Byoky } from '@byoky/sdk';

const byoky = new Byoky({
  timeout: 60000, // how long connect() waits for the wallet to answer (ms)
  requestTimeout: 600000, // how long a proxied request waits for response headers (ms)
});`}</Code>

      <Prop name="timeout" type="number">
        Milliseconds to wait for the wallet to respond to a connect request. Defaults to{' '}
        <code>60000</code>.
      </Prop>
      <Prop name="requestTimeout" type="number">
        Milliseconds a request made with <code>createFetch</code> waits for the response headers
        before it is stopped (in the wallet and upstream) and rejects with <code>PROXY_ERROR</code>.
        A non-streaming response sends its headers only once generation is done, so keep this above
        your longest generation. Defaults to <code>600000</code> (10 minutes); <code>0</code> waits
        forever.
      </Prop>

      <h3>byoky.connect(options)</h3>
      <p>
        Connect to the user&apos;s Byoky wallet: the browser extension, the iOS Safari extension, or
        the in-wallet browser of the iOS and Android apps (they all expose the same page protocol).
        Returns a <code>ByokySession</code>.
      </p>
      <Code lang="typescript" demo="session">{`const session = await byoky.connect({
  // Which providers your app needs
  providers: [
    { id: 'anthropic', required: true },
    { id: 'openai', required: false },
  ],

  // Show the built-in connect modal (wallet detection + install guidance)
  modal: true,
});`}</Code>

      <Prop name="providers" type="ProviderRequirement[]">
        List of providers your app needs. <code>required: true</code> marks one your app can&apos;t
        work without: the wallet points it out in the approval prompt, but the connection still
        succeeds when the user has no key for it. After connecting, check{' '}
        <code>session.providers[id]?.available</code>.
      </Prop>
      <Prop name="capabilities" type="string[]">
        Optional list of capabilities your app intends to use, passed through to the wallet with the
        connect request.
      </Prop>
      <Prop name="modal" type="boolean | ModalOptions">
        Show the built-in connect modal. While the wallet asks the user for approval, the modal shows
        a waiting state. If no wallet is installed, it shows &ldquo;Byoky wallet not found&rdquo; with
        an install link for the user&apos;s browser, an &ldquo;I&apos;ve installed it&rdquo; button that
        re-checks, and a hint that on a phone the page can be opened in the Byoky app&apos;s built-in
        browser. Pass <code>ModalOptions</code> to customise it.
      </Prop>
      <Code lang="typescript">{`interface ModalOptions {
  container?: HTMLElement;      // mount point (defaults to document.body)
  theme?: {
    accentColor?: string;       // default '#7C3AED'
    backgroundColor?: string;   // default '#100D16'
    textColor?: string;         // default '#ECE8F4'
    borderRadius?: string;      // default '0px'
  };
}`}</Code>
      <p>
        By default the modal uses Byoky&apos;s dark violet look with square corners. Raised
        surfaces, borders and secondary text follow your <code>backgroundColor</code> and{' '}
        <code>textColor</code>, so a light theme works as well as a dark one; set both together.
      </p>
      <p>
        Without <code>modal</code>, <code>connect()</code> throws a <code>ByokyError</code> with code{' '}
        <code>WALLET_NOT_INSTALLED</code> when no wallet is present (and opens the store page for the
        user&apos;s browser, if there is one). <code>USER_REJECTED</code> means the user declined in
        the wallet or the approval timed out. With <code>modal: true</code>, closing the modal
        rejects with <code>WALLET_NOT_INSTALLED</code> when no wallet was found, and otherwise with
        a plain <code>Error(&apos;User cancelled&apos;)</code>.
      </p>

      <h3>byoky.tryReconnect()</h3>
      <p>
        Silently reconnect to an existing session for the current origin. Checks the wallet&apos;s
        live session first, then the session persisted in <code>sessionStorage</code>. Returns{' '}
        <code>null</code> if nothing is restorable. Good first call on every page load.
      </p>
      <Code lang="typescript" demo="session">{`const session = await byoky.tryReconnect();
if (session) {
  // Restored — ready to make requests
}`}</Code>

      <h3>byoky.reconnect(savedResponse)</h3>
      <p>
        Restore a session from a <code>ConnectResponse</code> you stored yourself. Store the whole
        object (<code>sessionKey</code>, <code>proxyUrl</code> and <code>providers</code>), not just
        the key. Returns <code>null</code> if the wallet no longer recognises it.
      </p>
      <Code lang="typescript">{`const saved = JSON.parse(localStorage.getItem('byoky-session') ?? 'null');
const session = saved ? await byoky.reconnect(saved) : null;`}</Code>

      <h3>byoky.connectMock(options)</h3>
      <p>
        Development only: returns a session that calls providers directly with keys you supply. See{' '}
        <a href="#dev-sandbox" style={{ color: 'var(--phosphor)' }}>Dev Sandbox</a>.
      </p>

      <h3>Utilities</h3>
      <Code lang="typescript">{`import { isExtensionInstalled, getStoreUrl } from '@byoky/sdk';

// True when a Byoky wallet is present on this page
// (extension, iOS Safari extension, or in-wallet browser)
if (isExtensionInstalled()) { ... }

// Get the store URL for the user's browser
const url = getStoreUrl(); // Chrome Web Store, Firefox Add-ons, etc.`}</Code>
    </Section>
  );
}

function SessionApi() {
  return (
    <Section id="session" title="Session API">
      <p>
        A <code>ByokySession</code> is returned by <code>connect()</code>,{' '}
        <code>tryReconnect()</code>, <code>reconnect()</code>, or <code>connectMock()</code>. It
        provides everything you need to make API calls through the wallet.
      </p>
      <p>
        Connecting again on the same <code>Byoky</code> instance replaces the session it returned
        before. The old session still makes requests, but what the wallet reports on its own (a
        revoked session, changed providers, Byoky reloading) reaches only the new one. The old
        session&apos;s own requests can still fire its callbacks: <code>onDisconnect</code> when a
        request finds Byoky reloaded or the expired session can&apos;t be renewed, and{' '}
        <code>onProvidersUpdated</code> when a request renews it. Register your callbacks on every
        session you get.
      </p>

      <h3>session.createFetch(providerId)</h3>
      <p>
        Returns a <code>fetch</code> function that proxies requests through the wallet for the given
        provider. Use it as a drop-in replacement with any provider SDK.
      </p>
      <Code lang="typescript" demo="chat" provider="anthropic">{`// Anthropic
const client = new Anthropic({
  apiKey: session.sessionKey,
  fetch: session.createFetch('anthropic'),
  dangerouslyAllowBrowser: true,
});

// OpenAI
const client = new OpenAI({
  apiKey: session.sessionKey,
  fetch: session.createFetch('openai'),
  dangerouslyAllowBrowser: true,
});

// Or raw fetch
const fetch = session.createFetch('anthropic');
const res = await fetch('https://api.anthropic.com/v1/messages', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
  body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 1024, messages: [...] }),
});`}</Code>
      <p>
        It takes an <code>AbortSignal</code> like the real <code>fetch</code>: aborting before the
        response headers rejects with the signal&apos;s reason, aborting later errors the body, and
        either way the wallet stops the upstream call. Cancelling the response body (
        <code>res.body.cancel()</code>, <code>reader.cancel()</code>, or leaving a{' '}
        <code>for await</code> loop early) also stops the wallet&apos;s upstream call, as with{' '}
        <code>fetch</code>. An abort also ends the wait while an expired session is renewed.
        Request bodies can be strings, bytes,{' '}
        <code>Blob</code>s, <code>FormData</code>, <code>URLSearchParams</code> or streams, and
        binary responses such as audio arrive byte for byte.
      </p>

      <h3>session.listModels(providerId)</h3>
      <p>
        List the models the user&apos;s credential can access for a provider. See{' '}
        <a href="#list-models" style={{ color: 'var(--phosphor)' }}>Model Discovery</a>.
      </p>

      <h3>session.createRelay(wsUrl)</h3>
      <p>
        Open a WebSocket relay channel to <em>your own</em> server so your backend can make LLM calls
        through this session. Requires <code>wss://</code> (or <code>ws://</code> on localhost). See{' '}
        <a href="#backend-relay" style={{ color: 'var(--phosphor)' }}>Backend Relay</a>.
      </p>

      <h3>session.disconnect()</h3>
      <p>
        Disconnect the session. The wallet revokes all access, and the session&apos;s relays close.
        The session is done afterwards: its fetches reject with <code>NO_SESSION</code> and{' '}
        <code>createRelay()</code> throws, so call <code>connect()</code> for a new one. A second{' '}
        <code>disconnect()</code> does nothing.
      </p>

      <h3>session.isConnected()</h3>
      <p>Returns <code>true</code> if the session is still valid.</p>

      <h3>session.getUsage()</h3>
      <p>Get token usage stats for this session.</p>
      <Code lang="typescript" demo="session">{`interface SessionUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  byProvider: Record<string, {
    requests: number;
    inputTokens: number;
    outputTokens: number;
  }>;
}

const usage = await session.getUsage();
// { requests: 42, inputTokens: 15000, outputTokens: 8000,
//   byProvider: { anthropic: { requests: 42, inputTokens: 15000, outputTokens: 8000 } } }`}</Code>

      <h3>session.onDisconnect(callback)</h3>
      <p>Register a callback for when the user revokes this session from the wallet.</p>

      <h3>session.onProvidersUpdated(callback)</h3>
      <p>
        Register a callback for when provider availability changes &mdash; e.g. the user adds a
        credential, revokes one, or swaps the provider group bound to your app (cross-provider
        routing). The callback receives the new <code>session.providers</code> record.
      </p>

      <h3>Session properties</h3>
      <Code lang="typescript">{`session.sessionKey  // string — use as apiKey in provider SDKs
session.proxyUrl    // deprecated — internal transport marker, don't rely on it
session.providers   // Record<ProviderId, ProviderStatus>

interface ProviderStatus {
  // true: the wallet can serve this provider, with a credential of its
  //       own or by routing it to another provider the user set up.
  // false: it can't right now; createFetch(id) requests will fail.
  available: boolean;

  // Always 'api_key'. ('oauth', a Claude setup token, only from
  // wallets before 1.3.0.)
  authMethod: 'api_key' | 'oauth';
}`}</Code>
      <p>
        Check <code>session.providers[id]?.available</code> before calling a provider, and use{' '}
        <code>?.</code>: a provider the wallet can&apos;t serve may be missing from the record.{' '}
        <code>available: true</code> doesn&apos;t mean a direct key: the user may route your app to
        another provider (see{' '}
        <a href="#cross-provider" style={{ color: 'var(--phosphor)' }}>Cross-Provider Routing</a>).
        When the user adds a credential or changes routing, <code>onProvidersUpdated</code> fires
        with the new record.
      </p>
    </Section>
  );
}

function ProvidersSection() {
  return (
    <Section id="providers" title="Providers">
      <p>All providers work with <code>createFetch(providerId)</code>:</p>
      <div className="docs-providers-grid">
        {[
          ['anthropic', 'Anthropic (Claude)'],
          ['openai', 'OpenAI (GPT)'],
          ['gemini', 'Google Gemini'],
          ['mistral', 'Mistral'],
          ['cohere', 'Cohere'],
          ['xai', 'xAI (Grok)'],
          ['deepseek', 'DeepSeek'],
          ['perplexity', 'Perplexity'],
          ['groq', 'Groq'],
          ['together', 'Together AI'],
          ['fireworks', 'Fireworks AI'],
          ['openrouter', 'OpenRouter'],
          ['azure_openai', 'Azure OpenAI'],
          ['ollama', 'Ollama (local)'],
          ['lm_studio', 'LM Studio (local)'],
        ].map(([id, name]) => (
          <div key={id} className="docs-provider-row">
            <code>{id}</code>
            <span>{name}</span>
          </div>
        ))}
      </div>

      <h3>Wire-format families</h3>
      <p>
        Providers fall into one of four wire-format families. Two providers in the same family speak
        the same API surface and are byte-for-byte interchangeable; crossing families requires the
        wallet&apos;s translation layer (see{' '}
        <a href="#cross-provider" style={{ color: 'var(--phosphor)' }}>Cross-Provider Routing</a>).
      </p>
      <div className="docs-providers-grid">
        {[
          ['anthropic', 'anthropic'],
          ['openai', 'openai, mistral, xai, deepseek, perplexity, groq, together, fireworks, openrouter, azure_openai, ollama, lm_studio'],
          ['gemini', 'gemini'],
          ['cohere', 'cohere'],
        ].map(([family, members]) => (
          <div key={family} className="docs-provider-row">
            <code>{family}</code>
            <span>{members}</span>
          </div>
        ))}
      </div>

      <h3>Capability matrix</h3>
      <p>
        What each family supports natively at the wire-format level. Capabilities below this baseline
        depend on the specific model — e.g. Cohere&apos;s Command A drops vision.
        Always check the provider&apos;s docs for the exact model you target.
      </p>
      <table className="docs-table">
        <thead>
          <tr>
            <th>Family</th>
            <th>Streaming</th>
            <th>Tool use</th>
            <th>Vision</th>
            <th>JSON mode</th>
            <th>Reasoning</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><code>anthropic</code></td>
            <td>✓</td>
            <td>✓</td>
            <td>✓</td>
            <td>✓ <span className="docs-table-note">(output_config.format)</span></td>
            <td>✓</td>
          </tr>
          <tr>
            <td><code>openai</code></td>
            <td>✓</td>
            <td>✓</td>
            <td>✓</td>
            <td>✓ <span className="docs-table-note">(json_schema, json_object)</span></td>
            <td>✓</td>
          </tr>
          <tr>
            <td><code>gemini</code></td>
            <td>✓</td>
            <td>✓</td>
            <td>✓</td>
            <td>✓ <span className="docs-table-note">(responseMimeType)</span></td>
            <td>✓</td>
          </tr>
          <tr>
            <td><code>cohere</code></td>
            <td>✓</td>
            <td>✓</td>
            <td>—</td>
            <td>✓ <span className="docs-table-note">(json_object, json_schema)</span></td>
            <td>✓</td>
          </tr>
        </tbody>
      </table>

      <h3>Local providers</h3>
      <p>
        <code>ollama</code> and <code>lm_studio</code> point at a user-run loopback server (default
        <code> http://localhost:11434</code> for Ollama, <code>http://localhost:1234</code> for LM
        Studio). The wallet stores the per-credential base URL alongside the API key — your app code
        doesn&apos;t need to know which port. Both expose an OpenAI-compatible chat surface, so they
        belong to the <code>openai</code> wire-format family.
      </p>
      <p>
        Your app can call these providers, and <code>azure_openai</code>, on the registry&apos;s
        placeholder host: <code>https://YOUR_RESOURCE.openai.azure.com/...</code> for Azure, or the
        default localhost port for Ollama and LM Studio. Every wallet sends such a request to the
        credential&apos;s own endpoint, so <code>listModels()</code> works for Azure and for local
        servers on another port or on <code>127.0.0.1</code>.
      </p>
    </Section>
  );
}

function Streaming() {
  return (
    <Section id="streaming" title="Streaming">
      <p>
        Every provider&apos;s streaming format works unchanged through <code>createFetch</code>. The
        proxy forwards response chunks over a persistent port &mdash; no buffering, no polling, no
        special flags on your end.
      </p>

      <h3>With a provider SDK</h3>
      <p>The easiest path &mdash; the SDK handles SSE parsing for you:</p>
      <Code lang="typescript">{`import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: session.sessionKey,
  fetch: session.createFetch('anthropic'),
  dangerouslyAllowBrowser: true,
});

const stream = client.messages.stream({
  model: 'claude-sonnet-5-5',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Write a haiku.' }],
});

const output = document.querySelector('#output')!;
for await (const event of stream) {
  if (event.type === 'content_block_delta'
    && event.delta.type === 'text_delta') {
    output.textContent += event.delta.text;
  }
}`}</Code>

      <h3>With raw fetch</h3>
      <p>
        If you prefer to call the HTTP API directly, parse SSE from the returned{' '}
        <code>response.body</code>:
      </p>
      <Code lang="typescript">{`const fetch = session.createFetch('anthropic');
const res = await fetch('https://api.anthropic.com/v1/messages', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  },
  body: JSON.stringify({
    model: 'claude-sonnet-5-5',
    max_tokens: 1024,
    stream: true,
    messages: [{ role: 'user', content: 'Hello!' }],
  }),
});

const output = document.querySelector('#output')!;
const reader = res.body!.getReader();
const decoder = new TextDecoder();
let buf = '';
read: while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  const lines = buf.split('\\n');
  buf = lines.pop() || '';
  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const event = JSON.parse(line.slice(6));
    if (event.type === 'message_stop') break read;
    if (event.type === 'content_block_delta'
      && event.delta.type === 'text_delta') {
      output.textContent += event.delta.text;
    }
  }
}`}</Code>
      <p>
        OpenAI-compatible providers (OpenAI, Groq, DeepSeek, xAI, Mistral, Together, Fireworks,
        Perplexity, OpenRouter) stream <code>choices[0].delta.content</code> in the same SSE
        envelope. Gemini uses <code>streamGenerateContent</code>.
      </p>
    </Section>
  );
}

function ToolUse() {
  return (
    <Section id="tool-use" title="Tool Use">
      <p>
        Tool use (a.k.a. function calling) works unchanged through the proxy. Define tools, let the
        model call them, execute locally, feed results back &mdash; loop until the model stops
        asking for tools.
      </p>

      <h3>Anthropic format</h3>
      <Code lang="typescript">{`const fetch = session.createFetch('anthropic');
const tools = [{
  name: 'get_weather',
  description: 'Get current weather for a city',
  input_schema: {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
  },
}];

const messages: Array<Record<string, unknown>> = [
  { role: 'user', content: "What's the weather in Tokyo?" },
];

for (let round = 0; round < 5; round++) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5',
      max_tokens: 1024,
      tools,
      messages,
    }),
  });
  const data = await res.json();
  const toolCalls = data.content.filter((b: any) => b.type === 'tool_use');
  if (toolCalls.length === 0) {
    console.log(data.content.find((b: any) => b.type === 'text')?.text);
    break;
  }
  const results = toolCalls.map((tc: any) => ({
    type: 'tool_result',
    tool_use_id: tc.id,
    content: JSON.stringify(runTool(tc.name, tc.input)),
  }));
  messages.push({ role: 'assistant', content: data.content });
  messages.push({ role: 'user', content: results });
}`}</Code>

      <h3>OpenAI-compatible format</h3>
      <p>
        Used by OpenAI, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Perplexity, and
        OpenRouter. Tools are wrapped in <code>{`{ type: 'function', function: { ... } }`}</code>,
        and the model returns <code>choices[0].message.tool_calls</code>:
      </p>
      <Code lang="typescript">{`const fetch = session.createFetch('openai');
const tools = [{
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Get current weather for a city',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    },
  },
}];

const messages: Array<Record<string, unknown>> = [
  { role: 'user', content: "What's the weather in Tokyo?" },
];

for (let round = 0; round < 5; round++) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'gpt-5.5', tools, messages }),
  });
  const data = await res.json();
  const msg = data.choices[0].message;
  if (!msg.tool_calls?.length) { console.log(msg.content); break; }
  messages.push(msg);
  for (const tc of msg.tool_calls) {
    const args = JSON.parse(tc.function.arguments);
    messages.push({
      role: 'tool',
      tool_call_id: tc.id,
      content: JSON.stringify(runTool(tc.function.name, args)),
    });
  }
}`}</Code>
    </Section>
  );
}

function StructuredOutputSection() {
  return (
    <Section id="structured-output" title="Structured Output">
      <p>
        Get typed JSON back from any OpenAI-compatible provider, plus Anthropic. Two modes exist:
        OpenAI&apos;s strict <code>json_schema</code> (enforced by the model), and the looser{' '}
        <code>json_object</code> mode supported by most OpenAI-compatible providers.
      </p>

      <h3>OpenAI strict schema</h3>
      <Code lang="typescript">{`const fetch = session.createFetch('openai');
const res = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'gpt-5.5',
    messages: [{ role: 'user', content: 'Extract: "Jane, jane@acme.co, Acme"' }],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'contact',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            name:    { type: 'string' },
            email:   { type: 'string' },
            company: { type: 'string' },
          },
          required: ['name', 'email', 'company'],
          additionalProperties: false,
        },
      },
    },
  }),
});

const data = await res.json();
const contact = JSON.parse(data.choices[0].message.content);`}</Code>

      <h3>json_object (Groq, DeepSeek, Mistral, Together, Fireworks, OpenRouter, xAI)</h3>
      <Code lang="typescript">{`body: JSON.stringify({
  model: 'llama-3.3-70b-versatile',
  messages: [{ role: 'user', content: 'Return JSON with keys name, email.' }],
  response_format: { type: 'json_object' },
});`}</Code>

      <h3>Anthropic</h3>
      <p>
        Claude takes a JSON schema in <code>output_config.format</code> (structured outputs, Claude
        4.5 and later, and Opus 4.1). A routed request carries it over: an OpenAI{' '}
        <code>json_schema</code>, a Gemini <code>responseSchema</code> or a Cohere{' '}
        <code>json_schema</code> reaches Claude as structured outputs.
      </p>
      <Code lang="typescript">{`const res = await fetch('https://api.anthropic.com/v1/messages', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  },
  body: JSON.stringify({
    model: 'claude-sonnet-5-5',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'Extract: "Jane, jane@acme.co"' }],
    output_config: {
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: { name: { type: 'string' }, email: { type: 'string' } },
          required: ['name', 'email'],
          additionalProperties: false,
        },
      },
    },
  }),
});
const data = await res.json();
// Claude may think first: take the text block, not simply the first one.
const contact = JSON.parse(data.content.find((block) => block.type === 'text').text);`}</Code>
    </Section>
  );
}

function Vision() {
  return (
    <Section id="vision" title="Vision">
      <p>
        Image inputs work through the proxy just like text. Anthropic, OpenAI, and Gemini each take
        a different wire format &mdash; the payload pattern below matches what ships in the{' '}
        <a href="/demo" style={{ color: 'var(--phosphor)' }}>demo</a>.
      </p>

      <h3>Convert a File to base64</h3>
      <Code lang="typescript">{`async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}`}</Code>

      <h3>Anthropic</h3>
      <Code lang="typescript">{`body: JSON.stringify({
  model: 'claude-sonnet-5-5',
  max_tokens: 1024,
  messages: [{
    role: 'user',
    content: [
      {
        type: 'image',
        source: { type: 'base64', media_type: file.type, data: base64 },
      },
      { type: 'text', text: 'What is in this image?' },
    ],
  }],
});`}</Code>

      <h3>OpenAI</h3>
      <Code lang="typescript">{`body: JSON.stringify({
  model: 'gpt-5.5',
  messages: [{
    role: 'user',
    content: [
      {
        type: 'image_url',
        image_url: { url: \`data:\${file.type};base64,\${base64}\` },
      },
      { type: 'text', text: 'What is in this image?' },
    ],
  }],
});`}</Code>

      <h3>Gemini</h3>
      <Code lang="typescript">{`body: JSON.stringify({
  contents: [{
    role: 'user',
    parts: [
      { inline_data: { mime_type: file.type, data: base64 } },
      { text: 'What is in this image?' },
    ],
  }],
});`}</Code>
    </Section>
  );
}

function ListModels() {
  return (
    <Section id="list-models" title="Model Discovery">
      <p>
        Build a model picker that reflects what the user actually has access to. Calling{' '}
        <code>session.listModels(providerId)</code> hits each provider&apos;s discovery endpoint
        through the proxy and returns a normalized list. For local providers (Ollama, LM Studio)
        this is the only way to know what the user has installed.
      </p>

      <Code lang="typescript">{`const models = await session.listModels('anthropic');
// → [
//     { id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5',
//       contextWindow: 1_000_000, capabilities: { vision: true, reasoning: true }, raw: {...} },
//     { id: 'claude-haiku-5-5', ... },
//   ]

// Build a <select> from it
const options = models.map(m => ({
  value: m.id,
  label: m.displayName ?? m.id,
}));`}</Code>

      <h3>Returned shape</h3>
      <Prop name="id" type="string">Exact model ID to pass in chat requests.</Prop>
      <Prop name="providerId" type="string">Provider this model is hosted on.</Prop>
      <Prop name="displayName" type="string?">Human-readable label, when the provider supplies one.</Prop>
      <Prop name="contextWindow" type="number?">Max input context in tokens, when known.</Prop>
      <Prop name="capabilities" type="Partial&lt;ModelCapabilities&gt;?">Best-effort flags ({`vision, tools, reasoning, structuredOutput`}). Some providers omit these — undefined means unknown, not unsupported.</Prop>
      <Prop name="raw" type="unknown">Full provider payload for advanced consumers.</Prop>

      <h3>Per-provider behaviour</h3>
      <table className="docs-table">
        <thead>
          <tr><th>Provider</th><th>Endpoint hit</th><th>Notes</th></tr>
        </thead>
        <tbody>
          <tr><td><code>openai</code>, <code>mistral</code>, <code>xai</code>, <code>lm_studio</code></td><td><code>/v1/models</code></td><td>OpenAI-compatible <code>{`{data:[...]}`}</code> shape</td></tr>
          <tr><td><code>openrouter</code></td><td><code>/api/v1/models</code></td><td>OpenAI-compatible shape</td></tr>
          <tr><td><code>groq</code></td><td><code>/openai/v1/models</code></td><td>OpenAI-compatible shape</td></tr>
          <tr><td><code>deepseek</code></td><td><code>/models</code></td><td>OpenAI-compatible shape</td></tr>
          <tr><td><code>fireworks</code></td><td><code>/inference/v1/models</code></td><td>OpenAI-compatible shape</td></tr>
          <tr><td><code>anthropic</code></td><td><code>/v1/models</code></td><td>Includes capabilities (<code>vision</code>, <code>thinking</code>, <code>structured_outputs</code>)</td></tr>
          <tr><td><code>gemini</code></td><td><code>/v1beta/models</code></td><td>Filters out embedding-only models; strips the <code>models/</code> prefix from IDs</td></tr>
          <tr><td><code>cohere</code></td><td><code>/v1/models</code></td><td>Filters to chat-capable models; reads <code>features</code> for capabilities</td></tr>
          <tr><td><code>together</code></td><td><code>/v1/models</code></td><td>Returns a plain array (no <code>data</code> wrapper) — handled transparently</td></tr>
          <tr><td><code>azure_openai</code></td><td><code>/openai/models?api-version=...</code></td><td>Returns deployments rather than upstream model IDs</td></tr>
          <tr><td><code>ollama</code></td><td><code>/api/tags</code></td><td>Lists what the user has <code>ollama pull</code>&apos;d locally</td></tr>
          <tr><td><code>perplexity</code></td><td>—</td><td>No public endpoint; returns a hardcoded Sonar list</td></tr>
        </tbody>
      </table>

      <h3>Failure modes</h3>
      <p>
        <code>listModels</code> can throw a <code>ByokyError</code> with one of these codes:
      </p>
      <ul>
        <li><code>PROVIDER_UNAVAILABLE</code> — the provider id is unknown, the wallet has no credential that can serve it, or its models endpoint returned 404/405.</li>
        <li><code>INVALID_KEY</code> — the provider itself rejected the credential (401/403).</li>
        <li><code>RATE_LIMITED</code> — the provider returned 429.</li>
        <li>The wallet&apos;s own code when the wallet answered rather than the provider, e.g. <code>SESSION_EXPIRED</code>, <code>WALLET_LOCKED</code> or <code>QUOTA_EXCEEDED</code>.</li>
        <li><code>PROXY_ERROR</code> — anything else (transport failure, malformed response).</li>
      </ul>
      <p>
        Defensive callers should fall back to a hardcoded list. The <a href="/demo" style={{ color: 'var(--phosphor)' }}>demo</a> shows the pattern.
      </p>
    </Section>
  );
}

function Errors() {
  return (
    <Section id="errors" title="Error Handling">
      <p>
        Errors from upstream providers surface with their original HTTP status and body &mdash; so{' '}
        <code>response.status</code> and the usual <code>{`{ error: { message } }`}</code> body
        shape work the same as hitting the provider directly. A provider&apos;s own 401 or 429
        carries no Byoky code: check <code>res.status</code> (and the provider&apos;s{' '}
        <code>Retry-After</code> header) as you would without Byoky.
      </p>

      <p>
        The wallet adds its own errors on top. On a <code>createFetch</code> request they arrive as
        an HTTP status with <code>{`{ error: { code, message } }`}</code> in the JSON body;{' '}
        <code>connect()</code> and <code>listModels()</code> throw a <code>ByokyError</code> with
        the same <code>code</code>. The table lists the codes apps can receive and what to do
        about each. The mobile wallets send a few codes of their own; handle a code you don&apos;t
        recognise by its HTTP status.
      </p>

      <table className="docs-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Meaning</th>
            <th>What to do</th>
          </tr>
        </thead>
        <tbody>
          {[
            ['WALLET_NOT_INSTALLED', <>No Byoky wallet (extension, iOS Safari extension, or in-wallet browser) was detected when <code>connect()</code> ran. With <code>modal: true</code>, it is also what <code>connect()</code> rejects with when the user closes the &ldquo;wallet not found&rdquo; dialog.</>, <>Show an install prompt — <code>getStoreUrl()</code> returns the right link per browser. Or pass <code>modal: true</code> and let the SDK do it.</>],
            ['USER_REJECTED', 'The user denied the connect request in the wallet, or the approval timed out.', <>Do not auto-retry. Wait for an explicit user action before calling <code>connect()</code> again. With <code>modal: true</code> the modal shows the failure with a Try Again button; if the user closes it, <code>connect()</code> rejects with a plain <code>Error(&apos;User cancelled&apos;)</code> that has no code.</>],
            ['PROVIDER_UNAVAILABLE', <>The wallet has no credential (and no routing group) that can serve this provider (HTTP 403). From <code>listModels()</code>: the provider has no model-list endpoint, or it answered 404/405.</>, 'Tell the user which provider you need; deep-link them into the wallet to add a credential.'],
            ['SESSION_EXPIRED', 'The session key is unknown or past its expiry (HTTP 401): the user revoked the app, the wallet locked, or 24 hours passed.', <><code>createFetch</code> first renews the session (a silent check, then a full connect: the wallet asks to unlock or approve, and a trusted site is approved silently) and retries, also for sessions restored with <code>tryReconnect()</code> or <code>reconnect()</code>. The 401 reaches your app only when that fails, and <code>onDisconnect</code> fires; call <code>byoky.connect()</code> again.</>],
            ['NO_SESSION', <>A silent reconnect found no live session for this origin, or a call went through a session after <code>session.disconnect()</code>.</>, <>Expected on first visit. Fall back to <code>connect()</code> when the user is ready.</>],
            ['RATE_LIMITED', <>Byoky&apos;s own connect throttle: this origin asked for a new session more than 10 times in 60 seconds. <code>err.details.retryAfter</code> gives the seconds to wait. <code>listModels()</code> also throws it when the provider answers 429.</>, <>Wait <code>retryAfter</code> seconds before calling <code>connect()</code> again. A provider&apos;s 429 on a <code>createFetch</code> request is not this code (see above).</>],
            ['QUOTA_EXCEEDED', 'A spending cap the user set for your app in the wallet ran out (HTTP 429).', 'Do not retry. Surface a "budget exhausted" UI — the user can raise the cap in their wallet.'],
            ['ENDPOINT_NOT_ALLOWED', <>The request went to an endpoint outside the inference allowlist, such as the Files, Batches or Assistants APIs (HTTP 403). See <a href="#allowed-endpoints" style={{ color: 'var(--phosphor)' }}>Allowed endpoints</a>.</>, 'Not retryable. Send the content inline in the inference request instead.'],
            ['WALLET_LOCKED', 'The wallet is locked (HTTP 423).', 'Ask the user to unlock their wallet, then retry.'],
            ['INVALID_URL', <>The request URL isn&apos;t on the provider&apos;s registered host, e.g. <code>api.mistral.ai</code> for <code>mistral</code> (HTTP 403).</>, <>Fix the URL: use the provider&apos;s official API host with <code>createFetch(id)</code>.</>],
            ['ROUTING_UNSUPPORTED', 'The user routed your app to another provider, and only chat requests can be routed; a model list or token count can\'t (HTTP 400).', 'Fall back, e.g. to a hardcoded model list.'],
            ['UNSUPPORTED_FEATURE', <>A routed request uses something the destination can&apos;t do, such as a stored OpenAI conversation or several replies per request; the message names it (HTTP 400). See <a href="#cross-provider" style={{ color: 'var(--phosphor)' }}>Cross-Provider Routing</a>.</>, 'Leave the feature out when it isn\'t needed, or tell the user which provider your app needs.'],
            ['TRANSLATION_NOT_SUPPORTED', 'A request routed to another provider family had a binary or multipart body, which translation can\'t convert (HTTP 400).', 'Send a JSON body, or ask the user to route your app to the provider you call.'],
            ['TRANSLATION_FAILED', 'The wallet couldn\'t translate a routed request or response between provider formats (HTTP 502).', 'Surface the message; the request may use a feature the destination provider lacks.'],
            ['SWAP_FAILED', 'The wallet couldn\'t point a routed request at the provider the user chose (HTTP 502).', 'Surface the message and ask the user to check the routing group in their wallet.'],
            ['BRIDGE_UNAVAILABLE', 'Only from wallets before 1.3.0: the user\'s credential is a Claude setup token, which Byoky no longer supports (HTTP 503).', 'Ask the user to update Byoky and add an Anthropic API key.'],
            ['BRIDGE_ERROR', 'Only from wallets before 1.3.0: a request with a Claude setup token failed (HTTP 502), or was over 20 MB (HTTP 413).', 'Ask the user to update Byoky and add an Anthropic API key.'],
            ['ORIGIN_MISMATCH', 'A request came from a different origin than the page that connected (HTTP 403). Sessions belong to one origin.', 'Connect from the page that makes the requests.'],
            ['ORIGIN_UNSUPPORTED', <><code>connect()</code> ran in a sandboxed frame or a page with an opaque origin (a <code>data:</code> URL, for example), which can&apos;t hold a session.</>, 'Connect from a normal https page (or localhost).'],
            ['INVALID_REQUEST', <>The wallet rejected malformed <code>connect()</code> options, e.g. a provider entry without a string <code>id</code>, or more than 32 providers.</>, <>Fix the options: <code>providers</code> is a list of <code>{`{ id, required? }`}</code>.</>],
            ['WALLET_RELOADED', <>Byoky was updated or reloaded while this page was open, so the page lost its line to the wallet. Requests get HTTP 503 and <code>connect()</code> rejects with it; the session&apos;s <code>onDisconnect</code> fires.</>, 'Ask the user to reload the page. Retrying without a reload fails the same way.'],
            ['EXTENSION_ERROR', <>The wallet&apos;s line closed in the middle of a request, before it answered: Byoky was reloaded or updated, or its background stopped, while <code>connect()</code> or <code>session.getUsage()</code> waited. Both reject with it. A page already cut off when it asks gets <code>WALLET_RELOADED</code> instead.</>, 'Safe to retry once. If Byoky was reloaded, the retry fails with WALLET_RELOADED: ask the user to reload the page.'],
            ['INVALID_KEY', <>Only from <code>listModels()</code>: the models endpoint answered 401 or 403. Proxied requests never carry it; a provider&apos;s 401 reaches you as the provider sent it.</>, 'Prompt the user to check the credential in their wallet.'],
            ['TOKEN_EXPIRED', 'Reserved; no wallet sends it.', 'Nothing to handle. On a 401 from the provider, ask the user to replace the key in their wallet.'],
            ['PROXY_ERROR', <>Generic proxy-layer failure: the provider couldn&apos;t be reached, the extension crashed, a native message was dropped (HTTP 502), or a request got no response headers within <code>requestTimeout</code>.</>, 'Safe to retry once. Surface a generic error if it repeats.'],
            ['RELAY_CONNECTION_FAILED', <>Server side, from <code>handleConnection()</code>: the browser&apos;s relay socket closed, or sent no <code>relay:hello</code> within <code>helloTimeout</code>.</>, <>Catch it in your <code>connection</code> listener (an unhandled rejection ends the Node process) and drop that socket. Check the relay URL the page passes to <code>session.createRelay()</code>.</>],
            ['RELAY_DISCONNECTED', <>Server side: the browser went away mid-request (user closed the tab, network drop). Relay fetches and their response bodies reject with it.</>, <>Catch it like any failed fetch. The page reopens the relay with <code>session.createRelay(url)</code>.</>],
            ['UNKNOWN', 'Anything that doesn\'t map to a specific code (last-resort fallback).', 'Log the original message and surface a generic error. Treat as transient.'],
          ].map(([code, meaning, action]) => (
            <tr key={code as string}>
              <td><code>{code}</code></td>
              <td>{meaning}</td>
              <td>{action}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Handling quota errors</h3>
      <p>
        When the user has set a spending cap for your app in their wallet and it runs out, requests
        fail with HTTP 429 and <code>code: 'QUOTA_EXCEEDED'</code>. A cap is a number of tokens, or
        dollars per calendar month, which the wallet estimates from list prices. Under a dollar cap,
        requests whose price the wallet doesn&apos;t know are refused the same way: models it has no
        price for, images, and options that cost extra, such as a priority service tier. The message
        says what it was, or when a monthly cap starts again. Surface this to the user rather than
        retrying:
      </p>
      <Code lang="typescript">{`const fetch = session.createFetch('anthropic');
const res = await fetch(url, { method: 'POST', headers, body });

if (!res.ok) {
  const body = await res.json().catch(() => null);
  const code = body?.error?.code;

  if (res.status === 429 && code === 'QUOTA_EXCEEDED') {
    showQuotaExhaustedUI();
    return;
  }
  if (code === 'SESSION_EXPIRED') {
    await byoky.connect({ providers: [...], modal: true });
    return;
  }
  throw new Error(body?.error?.message ?? \`HTTP \${res.status}\`);
}`}</Code>

      <h3>Listening for session lifecycle</h3>
      <Code lang="typescript">{`session.onDisconnect(() => {
  // The user revoked access from the wallet, or the session expired.
  // Prompt them to reconnect before the next request.
  showReconnectBanner();
});

session.onProvidersUpdated((providers) => {
  // A credential was added/removed, or the user changed routing.
  // Refresh your UI's model picker.
  setAvailable(Object.entries(providers)
    .filter(([, v]) => v.available)
    .map(([id]) => id));
});`}</Code>
    </Section>
  );
}

function Limits() {
  return (
    <Section id="limits" title="Limits & Quotas">
      <p>
        Byoky enforces a small set of guardrails at the wallet and bridge layers. Most apps will
        never hit them — but knowing the numbers up front saves a debugging round-trip.
      </p>

      <h3>Connection rate limits</h3>
      <p>
        The wallet rate-limits how often a single origin can ask for a new session, per the table
        below. Over the limit, <code>connect()</code> throws a <code>ByokyError</code> with code{' '}
        <code>RATE_LIMITED</code> and <code>details.retryAfter</code> in seconds. The cap resets on
        a sliding 60-second window; reconnecting to a live session doesn&apos;t count.
      </p>
      <table className="docs-table">
        <thead>
          <tr>
            <th>Operation</th>
            <th>Limit</th>
            <th>Window</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Connect requests per origin</td>
            <td><code>10</code></td>
            <td>60 seconds</td>
          </tr>
        </tbody>
      </table>
      <p>
        Provider-side rate limits are separate from this cap. A provider&apos;s{' '}
        <code>HTTP 429</code> reaches your app as the provider sent it, with its own body and{' '}
        <code>Retry-After</code> header and no Byoky code, so check <code>res.status</code>.
      </p>

      <h3 id="allowed-endpoints">Allowed endpoints</h3>
      <p>
        An app that connects with the SDK, in the page or through a backend relay, can only make
        inference calls through the wallet. This keeps one app from reading what another app
        stored under the same key. Every wallet (extension, iOS, Android) applies the same rule:
      </p>
      <ul>
        <li>
          <strong>POST</strong> to inference endpoints: chat completions, completions, responses,
          messages (and token counting), embeddings, moderations, audio speech, transcription and
          translation, image generation, edits and variations, Gemini&apos;s <code>generateContent</code>,{' '}
          <code>streamGenerateContent</code>, <code>countTokens</code> and embedding actions,
          Cohere&apos;s chat, embed and rerank, and Ollama&apos;s generate, chat and show.
        </li>
        <li>
          <strong>GET</strong> for model lists only (<code>/models</code> and{' '}
          <code>/models/&#123;id&#125;</code>), plus Ollama&apos;s <code>/api/tags</code> and{' '}
          <code>/api/version</code>.
        </li>
      </ul>
      <p>
        Everything else gets HTTP 403 with <code>code: &apos;ENDPOINT_NOT_ALLOWED&apos;</code>: the
        Files and Uploads APIs, Batches, fine-tuning, Assistants, Threads, Vector stores,
        Gemini&apos;s <code>cachedContents</code>, Realtime, and organization, project and key
        management, as well as any <code>DELETE</code>, <code>PUT</code> or <code>PATCH</code>.
        Send images, PDFs and other content inline (base64) in the inference request instead of
        uploading them first. The bridge for CLI tools doesn&apos;t apply this rule.
      </p>

      <h3>Session lifetime</h3>
      <ul>
        <li>
          Session expiry is set by the wallet on approval. Treat it as opaque — listen for{' '}
          <code>session.onDisconnect()</code> rather than tracking time yourself.
        </li>
        <li>
          <code>byoky.tryReconnect()</code> silently restores a previous session within the same
          tab. Useful as the first call on every page load.
        </li>
        <li>
          A backend relay (<code>session.createRelay()</code>) lives as long as the user&apos;s tab
          keeps its WebSocket open. Listen with <code>relay.onClose()</code> and reopen when needed.
        </li>
      </ul>

      <h3>Request body size</h3>
      <ul>
        <li>
          <strong>Backend relay:</strong> a request your server sends through{' '}
          <code>@byoky/sdk/server</code> may be at most <strong>1 MB</strong> once serialized
          (URL, headers and body together). Above that, <code>client.createFetch()</code> throws a{' '}
          <code>ByokyError</code> with code <code>PROXY_ERROR</code> and the message{' '}
          &ldquo;Request too large for the relay&rdquo;. Inline images count at their base64
          size (a third larger than the file), so an image over about 750 KB doesn&apos;t fit.
          Responses aren&apos;t capped: they stream back in pieces.
        </li>
        <li>
          <strong>Bridge</strong> (CLI / desktop): <code>@byoky/bridge</code> caps a single
          request body at <strong>10 MB</strong>. Larger bodies fail with a{' '}
          <code>413 Payload Too Large</code> at the proxy.
        </li>
        <li>
          <strong>In-page <code>createFetch</code>:</strong> no cap of its own; the provider&apos;s
          request limit applies. Very large bodies still add some latency.
        </li>
      </ul>

      <h3>What is <em>not</em> capped</h3>
      <ul>
        <li>Token usage — billed and metered by the upstream provider, not Byoky (unless the user sets a spending cap for your app).</li>
        <li>Concurrent requests per session — bounded only by the user&apos;s connection.</li>
        <li>Number of providers per session — request as many as the app actually needs.</li>
        <li>Number of connected apps per wallet.</li>
      </ul>
    </Section>
  );
}

function BackendRelay() {
  return (
    <Section id="backend-relay" title="Backend Relay">
      <p>
        Need LLM calls from your server? The user&apos;s browser relays them through the wallet over
        a WebSocket <strong>you</strong> host. Your backend never sees the API key, and no Byoky
        server is involved.
      </p>

      <Code lang="text">{`Your backend ←WebSocket (your server)→ User's browser ←→ Byoky extension → LLM API`}</Code>

      <h3>Frontend</h3>
      <Code lang="typescript" demo="relay" provider="anthropic">{`import { Byoky } from '@byoky/sdk';

const session = await new Byoky().connect({
  providers: [{ id: 'anthropic', required: true }],
  modal: true,
});

// Open relay so your backend can make calls through this session
const relay = session.createRelay('wss://your-app.com/ws/relay');`}</Code>

      <p>
        Each request your backend sends over the relay may be at most 1 MB serialized; larger
        ones throw <code>PROXY_ERROR</code> before they are sent. See{' '}
        <a href="#limits" style={{ color: 'var(--phosphor)' }}>Limits &amp; Quotas</a>.
      </p>

      <h3>Backend (Node.js)</h3>
      <Code lang="typescript">{`import { ByokyServer } from '@byoky/sdk/server';

const byoky = new ByokyServer();

wss.on('connection', async (ws) => {
  try {
    const client = await byoky.handleConnection(ws);
    const fetch = client.createFetch('anthropic');

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        max_tokens: 1024,
        messages: [{ role: 'user', content: 'Hello!' }],
      }),
    });
  } catch (err) {
    // The browser never said hello, or the tab closed mid-request.
    console.error('[relay]', err);
  }
});`}</Code>

      <p>
        Keep the <code>try</code>/<code>catch</code>. <code>handleConnection()</code> rejects with{' '}
        <code>RELAY_CONNECTION_FAILED</code> when the browser closes the socket or stays silent
        instead of sending its <code>relay:hello</code> (after at most <code>helloTimeout</code>,
        10 seconds by default). Relay fetches, and their response bodies, reject with{' '}
        <code>RELAY_DISCONNECTED</code> when the browser goes away mid-request, and with the
        wallet&apos;s error when the wallet refuses. An unhandled rejection in an async{' '}
        <code>connection</code> listener ends the Node process, so one closed tab would take your
        backend down.
      </p>
    </Section>
  );
}

function Bridge() {
  return (
    <Section id="bridge" title="Bridge (CLI / Desktop)">
      <p>
        CLI tools and desktop apps route API calls through the bridge &mdash; a local HTTP proxy
        that relays requests to the extension via native messaging.
      </p>

      <Code lang="text">{`CLI App → HTTP → Bridge (localhost:19280) → Native Messaging → Extension → LLM API`}</Code>

      <h3>Start a tool</h3>
      <Code lang="bash">{`npm install -g @byoky/bridge
byoky-bridge run codex                 # or claude, opencode
byoky-bridge run -- python agent.py    # any program that uses the OpenAI, Anthropic or Google SDK
byoky-bridge run --use gpt-6-luna claude   # Claude Code, answered by GPT-6 Luna`}</Code>
      <p>
        <code>run</code> registers the bridge, asks for approval in the wallet and starts the program
        with the address and a key in its environment. It changes no files. Each named tool is an
        app of its own in the wallet, with its own group and cap. If the wallet locks while the
        program runs, its next request waits until the user has unlocked. See the{' '}
        <a href="/coding-tools" style={{ color: 'var(--phosphor)' }}>coding tools guide</a>.
      </p>
      <p>
        <code>--use</code> has another model answer the tool, of any provider the wallet has a key
        for. The wallet shows it chosen in the approval, and the user confirms. Name the provider
        when Byoky can&apos;t know it: <code>--use openrouter/qwen/qwen3-coder</code>.
      </p>

      <h3>Set a tool up yourself</h3>
      <Code lang="bash">{`npm install -g @byoky/bridge
byoky-bridge install   # register native messaging host (macOS, Linux)
byoky-bridge connect   # approve a session, start the proxy on 127.0.0.1:19280

# more than one provider:
byoky-bridge connect --providers anthropic,openai`}</Code>

      <h3>Usage</h3>
      <p>
        Installing registers the bridge but doesn&apos;t start the proxy. <code>byoky-bridge
        connect</code> opens a browser tab, you approve the session in the wallet, and the
        extension starts the proxy on <code>127.0.0.1:19280</code>. CLI tools then make HTTP
        requests to <code>http://127.0.0.1:19280/&#123;provider&#125;/</code>, which the bridge
        forwards to the extension. The OpenClaw plugin runs this connect step itself when you log
        in, for a bridge of its own on <code>127.0.0.1:19283</code>: each port is a separate
        bridge with its own session, so OpenClaw and a tool on 19280 run side by side, each with
        its own spending cap and routing group.
      </p>
      <p>
        The proxy comes back on its own when the browser recycles the extension&apos;s service
        worker, as long as the session is valid and the wallet is unlocked. Run{' '}
        <code>byoky-bridge connect</code> again after a browser restart, after the wallet locks,
        or when the session expires (24 hours). A client that gets <code>ECONNREFUSED
        127.0.0.1:19280</code> is the sign that the proxy isn&apos;t running: run{' '}
        <code>byoky-bridge connect</code>.
      </p>
      <p>
        Every request must carry the bridge token, so other programs on the machine can&apos;t
        spend the user&apos;s keys. <code>byoky-bridge token</code> prints it; send it wherever
        your client puts an API key (<code>x-api-key</code>, <code>Authorization: Bearer</code>,{' '}
        <code>x-goog-api-key</code> or <code>api-key</code>). Without it the bridge answers 401.
      </p>
      <Code lang="bash">{`export ANTHROPIC_BASE_URL=http://127.0.0.1:19280/anthropic
export ANTHROPIC_API_KEY=$(byoky-bridge token)`}</Code>
    </Section>
  );
}

function CrossProviderRouting() {
  return (
    <Section id="cross-provider" title="Cross-Provider Routing">
      <p>
        Users can route your app&apos;s requests through a different provider than what your code
        targets. For example, your app calls <code>anthropic</code> but the user routes it through{' '}
        <code>openai</code> &mdash; the wallet transparently translates request/response bodies and
        SSE streams.
      </p>

      <Code lang="text">{`Your App (Anthropic SDK) → Wallet (translates) → OpenAI API
                                  ↕
              Anthropic ↔ OpenAI ↔ Gemini ↔ Cohere`}</Code>

      <h3>How it works</h3>
      <ol>
        <li>User creates groups in their wallet (e.g. &quot;Claude&quot;, &quot;GPT&quot;)</li>
        <li>Each group is pinned to a specific credential and provider</li>
        <li>Dragging an app between groups reroutes its traffic</li>
        <li>Request bodies, response bodies, and SSE streams are translated on the fly</li>
      </ol>

      <p>
        <strong>No code changes required.</strong> Your app keeps calling its preferred SDK; the
        wallet handles the translation. Live sessions reroute automatically.
      </p>

      <h3>Backup keys</h3>
      <p>
        A user can give a group a backup: another key, or another provider with a model. When the
        group&apos;s own key is refused, out of credit or over its limit, or its provider is down
        (HTTP 401, 402, 403, 429 or 5xx, or no connection), the wallet sends the same request to the
        backup before your app has seen anything. Your app gets one ordinary reply, in the format it
        asked in, and needs no change. Once a reply has begun, the wallet never switches: a stream that
        breaks off is reported as broken. If the backup fails too, your app gets the first error.
      </p>

      <h3>OpenAI&apos;s Responses API</h3>
      <p>
        Both of OpenAI&apos;s APIs can be routed: Chat Completions and Responses. Streaming, tools
        (free-form ones too), images, files and structured output come along:
      </p>
      <Code lang="typescript">{`const client = new OpenAI({
  apiKey: session.sessionKey,
  fetch: session.createFetch('openai'),
  dangerouslyAllowBrowser: true,
});

// Answered by whichever model the user's group is set to.
const response = await client.responses.create({
  model: 'gpt-5.5',
  store: false,
  input: [{ role: 'user', content: 'Hello!' }],
});
console.log(response.output_text);`}</Code>
      <p>
        What lives on OpenAI&apos;s servers can&apos;t move with your app. A routed request that uses
        one of these gets HTTP 400 with <code>UNSUPPORTED_FEATURE</code> and a message naming it:
      </p>
      <ul>
        <li>Stored state: <code>previous_response_id</code>, <code>conversation</code>, <code>item_reference</code>, stored prompts and <code>background</code>. Send the whole conversation in <code>input</code> instead, and it works everywhere.</li>
        <li>Built-in tools: file search, code interpreter, computer use and remote MCP servers.</li>
      </ul>
      <p>
        Web search and image generation are left out instead, and the model is told that it doesn&apos;t
        have them. Only a request that forces one is refused.
      </p>
      <p>
        On the user&apos;s own OpenAI key, with no group routing your app, a request goes out exactly as
        you wrote it, those features included. The wallet also picks the API a model needs: OpenAI takes
        tools for GPT-6 with its reasoning on only through Responses, so a routed request goes there,
        and your app reads the answer in the format it asked in. The wallet asks OpenAI not to store
        requests it translates.
      </p>
    </Section>
  );
}

/* ─── Components ───────────────────────────────── */

function AiPromptCTA({
  title = 'Building with an AI assistant?',
  subtitle = 'Copy the setup prompt, paste into Claude, ChatGPT, or Cursor, and start building with a Byoky-aware model.',
  buttonLabel = 'Copy prompt for AI',
}: {
  title?: string;
  subtitle?: string;
  buttonLabel?: string;
} = {}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AI_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard denied — fall through silently */
    }
  };

  return (
    <div className="docs-ai-cta">
      <div className="docs-ai-cta-text">
        <div className="docs-ai-cta-title">
          <span className="docs-ai-cta-spark" aria-hidden>✦</span>
          {title}
        </div>
        <div className="docs-ai-cta-subtitle">{subtitle}</div>
      </div>
      <button
        type="button"
        className={`docs-ai-cta-btn ${copied ? 'copied' : ''}`}
        onClick={copy}
      >
        {copied ? (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M5 13l4 4L19 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Copied
          </>
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
              <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="2" />
              <path d="M5 15V5a2 2 0 0 1 2-2h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            {buttonLabel}
          </>
        )}
      </button>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="docs-section">
      <h2>{title}</h2>
      <div className="docs-section-body">{children}</div>
    </section>
  );
}

function highlightCode(code: string, lang: string): string {
  if (lang === 'text') return code.replace(/</g, '&lt;');

  let html = code.replace(/</g, '&lt;');

  // Two rules make these regex passes safe from self-mangling:
  //   1. Emit via data-tk="…" (not class="tk-…") so the `class` keyword regex
  //      can't match its own output attributes.
  //   2. Run the string pass FIRST in every lang so later passes don't
  //      accidentally match the quoted attribute values we just emitted
  //      (e.g. `"comment"` in `data-tk="comment"`).
  if (lang === 'bash') {
    html = html.replace(/(&#39;[^&#]*&#39;|"[^"]*")/g, '<span data-tk="string">$1</span>');
    html = html.replace(/(#[^\n<]*)/g, '<span data-tk="comment">$1</span>');
    html = html.replace(/^(\$)/gm, '<span data-tk="keyword">$1</span>');
    html = html.replace(/(\s)(--?\w[\w-]*)/g, '$1<span data-tk="value">$2</span>');
    html = html.replace(/(✓)/g, '<span data-tk="value">$1</span>');
    return html;
  }

  // TypeScript / JavaScript
  html = html.replace(/(&#39;[^&#]*&#39;|'[^']*'|"[^"]*"|`[^`]*`)/g, '<span data-tk="string">$1</span>');
  html = html.replace(/(\/\/[^\n<]*)/g, '<span data-tk="comment">$1</span>');
  html = html.replace(/\b(import|from|export|const|let|var|function|async|await|new|return|if|else|true|false|null|undefined|void|type|interface|class|extends|implements|typeof|as)\b/g, '<span data-tk="keyword">$1</span>');
  html = html.replace(/\b([A-Z][a-zA-Z0-9]+)\b/g, '<span data-tk="type">$1</span>');
  html = html.replace(/\b(\d+)\b/g, '<span data-tk="value">$1</span>');

  return html;
}

type DemoSlug = 'chat' | 'structured' | 'tools' | 'relay' | 'session';

function Code({
  lang,
  demo,
  provider,
  children,
}: {
  lang: string;
  demo?: DemoSlug;
  provider?: string;
  children: string;
}) {
  const html = highlightCode(children, lang);
  const openDrawer = useContext(TryLiveContext);
  return (
    <div className="docs-code">
      {demo ? (
        <button
          type="button"
          className="docs-code-try"
          onClick={() => openDrawer?.(demo, provider)}
        >
          <span>Try it live</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M5 12h14M13 5l7 7-7 7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : lang !== 'text' ? (
        <div className="docs-code-lang">{lang}</div>
      ) : null}
      <pre><code dangerouslySetInnerHTML={{ __html: html }} /></pre>
    </div>
  );
}

function Prop({ name, type, children }: { name: string; type: string; children: React.ReactNode }) {
  return (
    <div className="docs-prop">
      <div className="docs-prop-header">
        <code className="docs-prop-name">{name}</code>
        <span className="docs-prop-type">{type}</span>
      </div>
      <div className="docs-prop-desc">{children}</div>
    </div>
  );
}

/* ─── Styles ───────────────────────────────────── */

const docsStyles = `
.docs-layout {

  display: flex;
  max-width: 1100px;
  margin: 0 auto;
  padding: 116px 20px 80px;
  gap: 48px;
}

/* ── Sidebar ── */

.docs-nav {
  position: sticky;
  top: 92px;
  width: 200px;
  flex-shrink: 0;
  align-self: flex-start;
  max-height: calc(100vh - 100px);
  overflow-y: auto;
}

.docs-nav-group {
  margin-bottom: 24px;
}

.docs-nav-category {
  font-family: var(--font-code);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--dim);
  margin-bottom: 8px;
  padding-left: 2px;
}

.docs-nav-link {
  display: block;
  padding: 5px 0 5px 2px;
  font-size: 14px;
  color: var(--fog);
  text-decoration: none;
  transition: color 0.15s;
  border-left: 2px solid transparent;
  padding-left: 12px;
  margin-left: -2px;
}

.docs-nav-link:hover {
  color: var(--bone);
}

.docs-nav-link.active {
  color: var(--phosphor);
  border-left-color: var(--violet);
}

/* ── Content ── */

.docs-content {
  flex: 1;
  min-width: 0;
}

/* ── Hero ── */

.docs-hero {
  margin-bottom: 48px;
  padding-bottom: 40px;
  border-bottom: 1px solid var(--seam);
}

.docs-hero-label {
  display: inline-block;
  font-family: var(--font-code);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.16em;
  color: var(--phosphor);
  margin-bottom: 12px;
}

.docs-hero-label::before {
  content: '> ';
}

.docs-hero h1 {
  font-size: 44px;
  margin-bottom: 14px;
}

.docs-hero p {
  font-size: 17px;
  color: var(--fog);
  line-height: 1.6;
  max-width: 560px;
}

/* ── AI prompt CTA ── */

.docs-ai-cta {
  margin-top: 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 18px 22px;
  background: var(--crypt);
  border: 1px solid var(--seam);
}

.docs-ai-cta-text {
  min-width: 0;
}

.docs-ai-cta-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bone);
  margin-bottom: 4px;
}

.docs-ai-cta-spark {
  color: var(--phosphor);
  font-size: 14px;
}

.docs-ai-cta-subtitle {
  font-size: 13.5px;
  color: var(--fog);
  line-height: 1.5;
}

.docs-ai-cta-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  background: var(--violet);
  color: #FFFFFF;
  border: 1px solid transparent;
  font-family: var(--font-display);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;
  transition: background 0.15s, transform 0.1s;
}

.docs-ai-cta-btn:hover {
  background: var(--violet-hover);
}

.docs-ai-cta-btn:active {
  transform: translateY(1px);
}

.docs-ai-cta-btn.copied {
  background: transparent;
  border-color: var(--signal);
  color: var(--signal);
}

@media (max-width: 640px) {
  .docs-ai-cta {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }
  .docs-ai-cta-btn {
    justify-content: center;
  }
}

/* ── Cards ── */

.docs-cards-area {
  margin-bottom: 56px;
  padding-bottom: 48px;
  border-bottom: 1px solid var(--seam);
}

.docs-cards-area > div + div {
  margin-top: 32px;
}

.docs-cards-heading {
  font-size: 14px;
  margin-bottom: 12px;
  color: var(--bone);
}

.docs-cards-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.docs-card {
  display: block;
  padding: 16px 20px;
  border: 1px solid var(--seam);
  background: var(--crypt);
  color: var(--bone);
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  transition: border-color 0.2s, background 0.2s;
}

.docs-card:hover {
  border-color: var(--violet);
  background: var(--ash);
}

/* ── Sections ── */

.docs-section {
  margin-bottom: 56px;
  scroll-margin-top: 80px;
}

.docs-section h2 {
  font-size: 26px;
  margin-bottom: 16px;
  color: var(--bone);
}

.docs-section h3 {
  font-size: 16px;
  margin-top: 28px;
  margin-bottom: 10px;
  color: var(--bone);
  scroll-margin-top: 80px;
  /* Headings like session.onProvidersUpdated(callback) have no break
     opportunity and would widen the page on a phone. */
  overflow-wrap: anywhere;
}

.docs-section-body {
  color: var(--fog);
  font-size: 15px;
  line-height: 1.7;
}

.docs-section-body p {
  margin-bottom: 12px;
}

.docs-section-body code {
  background: var(--ash);
  padding: 2px 6px;
  font-size: 13px;
  color: var(--phosphor);
}

.docs-section-body ul,
.docs-section-body ol {
  padding-left: 20px;
  margin: 8px 0 16px;
}

.docs-section-body li {
  margin-bottom: 6px;
}

/* ── Code blocks ── */

.docs-code {
  position: relative;
  background: var(--ink);
  border: 1px solid var(--seam);
  margin: 14px 0 20px;
  overflow-x: auto;
}

.docs-code-lang {
  position: absolute;
  top: 8px;
  right: 12px;
  font-family: var(--font-code);
  font-size: 11px;
  color: var(--dim);
  text-transform: uppercase;
  letter-spacing: 0.12em;
}

.docs-code-try {
  position: absolute;
  top: 8px;
  right: 10px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px 4px 11px;
  background: var(--violet);
  color: #FFFFFF;
  border: none;
  font-family: var(--font-code);
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.15s, transform 0.1s;
}

.docs-code-try:hover {
  background: var(--violet-hover);
}

.docs-code-try:active {
  transform: translateY(1px);
}

.docs-code-try svg {
  transition: transform 0.15s;
}

.docs-code-try:hover svg {
  transform: translateX(2px);
}

.docs-code pre {
  margin: 0;
  padding: 18px 20px;
  font-family: var(--font-code);
  font-size: 13px;
  line-height: 1.7;
  color: var(--bone);
}

.docs-code code {
  background: none !important;
  padding: 0 !important;
  color: inherit !important;
  font-size: inherit;
}

/* ── Syntax highlighting ── */

[data-tk="keyword"] { color: var(--phosphor); }
[data-tk="string"] { color: var(--signal); }
[data-tk="type"] { color: var(--lilac); }
[data-tk="comment"] { color: var(--dim); font-style: italic; }
[data-tk="value"] { color: var(--amber); }

/* ── Props ── */

.docs-prop {
  border-left: 2px solid var(--seam-strong);
  padding: 8px 0 8px 14px;
  margin: 8px 0;
}

.docs-prop-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.docs-prop-name {
  font-weight: 600;
  font-size: 14px;
  overflow-wrap: anywhere;
}

.docs-prop-type {
  font-size: 12px;
  color: var(--dim);
  font-family: var(--font-code);
  overflow-wrap: anywhere;
}

.docs-prop-desc {
  font-size: 14px;
  color: var(--fog);
  line-height: 1.5;
}

/* ── Providers grid ── */

.docs-providers-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 6px;
  margin: 12px 0 20px;
}

.docs-provider-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  background: var(--crypt);
  border: 1px solid var(--seam);
  font-size: 14px;
}

.docs-provider-row code {
  font-size: 12px;
  color: var(--phosphor);
  background: var(--ash);
  padding: 2px 6px;
}

.docs-provider-row span {
  color: var(--fog);
}

.docs-table {
  width: 100%;
  border-collapse: collapse;
  margin: 12px 0 20px;
  font-size: 14px;
}

.docs-table th,
.docs-table td {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--seam);
  vertical-align: top;
}

.docs-table th {
  font-family: var(--font-code);
  font-weight: 500;
  color: var(--fog);
  background: var(--ash);
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.docs-table tbody tr:last-child td {
  border-bottom: none;
}

.docs-table td code {
  font-size: 12px;
  color: var(--phosphor);
  background: var(--ash);
  padding: 2px 6px;
  white-space: nowrap;
}

.docs-table-note {
  color: var(--fog);
  font-size: 12px;
}

/* ── Responsive ── */

@media (max-width: 768px) {
  .docs-layout {
    flex-direction: column;
    gap: 24px;
    padding-top: 120px;
  }
  .docs-nav {
    position: static;
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    max-height: none;
  }
  .docs-nav-group {
    margin-bottom: 12px;
  }
  .docs-nav-link {
    border-left: none;
    padding-left: 0;
    margin-left: 0;
  }
  .docs-hero h1 {
    font-size: 32px;
  }
  .docs-cards-grid {
    grid-template-columns: 1fr;
  }
  .docs-table {
    display: block;
    overflow-x: auto;
  }
}

/* ── Drawer ── */

.docs-drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(7, 6, 10, 0.72);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease;
  z-index: 99;
}

.docs-drawer-backdrop.docs-drawer-backdrop-open {
  opacity: 1;
  pointer-events: auto;
}

.docs-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(560px, 100vw);
  background: var(--void);
  border-left: 1px solid var(--seam-strong);
  transform: translateX(100%);
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
  z-index: 100;
  display: flex;
  flex-direction: column;
  font-family: inherit;
}

.docs-drawer.docs-drawer-open {
  transform: translateX(0);
}

.docs-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--seam);
  flex-shrink: 0;
}

.docs-drawer-title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: var(--font-code);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--bone);
}

.docs-drawer-dot {
  width: 7px;
  height: 7px;
  background: var(--dim);
}

.docs-drawer-dot[data-connected='true'] {
  background: var(--signal);
}

.docs-drawer-disconnect {
  margin-left: 10px;
  padding: 3px 10px;
  background: transparent;
  border: 1px solid var(--seam-strong);
  font-family: var(--font-code);
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--fog);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.docs-drawer-disconnect:hover {
  border-color: var(--dim);
  color: var(--bone);
}

.docs-drawer-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  background: transparent;
  border: none;
  color: var(--fog);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.docs-drawer-close:hover {
  background: var(--ash);
  color: var(--bone);
}

.docs-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 18px;
}

.docs-drawer-body .playground {
  border: none;
  margin: 0;
}

.docs-drawer-demo {
  min-height: auto !important;
  background: transparent !important;
  display: block !important;
  font-size: 14px;
}

/* Connect card inside drawer */

.docs-drawer-connect {
  max-width: 420px;
  margin: 8px auto;
  padding: 8px 4px;
}

.docs-drawer-connect h3 {
  font-size: 20px;
  margin: 0 0 10px;
  color: var(--bone);
}

.docs-drawer-connect p {
  font-size: 14px;
  line-height: 1.6;
  color: var(--fog);
  margin: 0 0 18px;
}

.docs-drawer-connect-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 48px;
  padding: 0 18px;
  background: var(--violet);
  color: #FFFFFF;
  border: none;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;
  transition: background 0.15s, transform 0.1s;
}

.docs-drawer-connect-btn:hover:not(:disabled) {
  background: var(--violet-hover);
}

.docs-drawer-connect-btn:active:not(:disabled) {
  transform: translateY(1px);
}

.docs-drawer-connect-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.docs-drawer-error {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 14px;
  padding: 10px 12px;
  background: rgba(248, 113, 113, 0.1);
  border: 1px solid rgba(248, 113, 113, 0.4);
  color: var(--alarm);
  font-size: 13px;
  line-height: 1.5;
}

.docs-drawer-error button {
  background: transparent;
  border: none;
  color: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.docs-drawer-features {
  list-style: none;
  padding: 0;
  margin: 16px 0 24px;
}

.docs-drawer-features li {
  position: relative;
  padding: 5px 0 5px 22px;
  font-size: 13.5px;
  color: var(--fog);
}

.docs-drawer-features li::before {
  content: '✓';
  position: absolute;
  left: 0;
  color: var(--phosphor);
  font-weight: 700;
}

.docs-drawer-install {
  padding-top: 16px;
  border-top: 1px solid var(--seam);
  font-size: 13px;
  color: var(--dim);
}

.docs-drawer-install-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.docs-drawer-install-links a {
  display: inline-block;
  padding: 5px 10px;
  background: var(--ash);
  border: 1px solid var(--seam);
  color: var(--fog);
  font-family: var(--font-code);
  font-size: 12px;
  text-decoration: none;
  transition: background 0.15s, color 0.15s;
}

.docs-drawer-install-links a:hover {
  background: var(--seam);
  color: var(--bone);
}
`;
