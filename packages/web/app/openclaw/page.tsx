import type { Metadata } from 'next';
import { InstallWithAI } from './InstallWithAI';

export const metadata: Metadata = {
  title: 'Run OpenClaw with Byoky — your keys stay in your wallet',
  description:
    'Use OpenClaw — the open-source AI agent CLI — with Claude, GPT, Gemini and 10 more providers. Power it with the API keys in your Byoky wallet, with a monthly cap in dollars. Keys never leave the wallet.',
  alternates: {
    canonical: '/openclaw',
  },
  openGraph: {
    title: 'Run OpenClaw with Byoky — your keys stay in your wallet',
    description:
      'Use OpenClaw with Claude, GPT, and Gemini through your Byoky wallet, on your own API keys. Up in 5 minutes.',
    url: 'https://byoky.com/openclaw',
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Run OpenClaw with Byoky — your keys stay in your wallet',
    description:
      'Use OpenClaw with Claude, GPT, and Gemini through your Byoky wallet, on your own API keys.',
  },
};

export default function OpenClawTutorial() {
  return (
    <div className="oc-page">
      <div className="container oc-container">
        <Hero />
        <VersionHint />
        <FreeCallout />
        <Step
          n={1}
          title="Install the Byoky wallet"
          subtitle="The browser extension holds your API keys and proxies every request."
        >
          <p>Pick your browser:</p>
          <div className="oc-install-grid">
            <a
              className="oc-install-card"
              href="https://chromewebstore.google.com/detail/byoky/igjohldpldlahcjmefdhlnbcpldlgmon"
              target="_blank"
              rel="noopener noreferrer"
            >
              <svg width="20" height="20" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#fff" stroke="#ddd" strokeWidth="1"/><path d="M24 8a16 16 0 0 1 13.86 8H24v0z" fill="#EA4335"/><path d="M37.86 16A16 16 0 0 1 24 40l6.93-12z" fill="#FBBC05"/><path d="M24 40A16 16 0 0 1 10.14 16l6.93 12z" fill="#34A853"/><path d="M10.14 16A16 16 0 0 1 24 8v8z" fill="#4285F4"/><circle cx="24" cy="24" r="6" fill="#fff"/><circle cx="24" cy="24" r="4" fill="#4285F4"/></svg>
              <span>Chrome</span>
            </a>
            <a
              className="oc-install-card"
              href="https://addons.mozilla.org/en-US/firefox/addon/byoky/"
              target="_blank"
              rel="noopener noreferrer"
            >
              <svg width="20" height="20" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#fff" stroke="#ddd" strokeWidth="1"/><path d="M38 18c-1-4-4-7-8-9 2 2 3 5 3 7 0 3-2 6-5 7-4 1-7-1-7-1s1 5 6 6c4 1 8-1 10-4 1-1 1-3 1-6z" fill="#FF7139"/><path d="M14 30c-1-3 0-6 2-9 1-2 3-3 5-4-2 2-3 4-2 7 0 2 2 4 4 5 3 1 6 0 7-2-1 3-4 6-8 6-3 1-6-1-8-3z" fill="#FF9500"/></svg>
              <span>Firefox</span>
            </a>
          </div>
          <p className="oc-note">
            Open the wallet, set a password, and you&apos;re ready. No accounts, no email.
            OpenClaw reaches the wallet through the local bridge and native messaging, so it
            needs the desktop browser extension.
          </p>
        </Step>

        <Step
          n={2}
          title="Add your API keys"
          subtitle="One is enough to start. OpenClaw can use every provider you add."
        >
          <p>
            In the wallet, choose <strong>Add credential</strong>, pick the provider and paste the
            key from its console.
          </p>
          <p className="oc-note oc-note-muted">
            Claude Pro and Max plans can&apos;t be used here:{' '}
            <a
              className="oc-link"
              href="https://code.claude.com/docs/en/legal-and-compliance"
              target="_blank"
              rel="noopener noreferrer"
            >Anthropic&apos;s terms</a>{' '}
            keep them to its own apps. If you added a setup token to Byoky before, replace it with an
            API key. Since version 1.3.0 the wallet doesn&apos;t use it any more.
          </p>
        </Step>

        <Step
          n={3}
          title="Install Byoky for OpenClaw"
          subtitle="One command installs the plugin and its bridge dependency."
        >
          <Code>{`openclaw plugins install @byoky/openclaw-plugin`}</Code>
          <p className="oc-note">
            The plugin registers all 15 Byoky providers with OpenClaw and
            pulls in <code>@byoky/bridge</code>, the tiny local HTTP proxy
            that lets OpenClaw talk to your wallet. The native messaging host
            is registered on the next step when you first connect — no extra
            command.
          </p>
          <InstallWithAI />
        </Step>

        <Step
          n={4}
          title="Connect OpenClaw to your wallet"
          subtitle="One command connects every provider you have in the wallet."
        >
          <Code>{`openclaw models auth login --provider byoky`}</Code>
          <p>
            First run: OpenClaw asks to register the native messaging host
            (press <strong>Enter</strong> to accept), then opens your browser
            so the wallet can approve the connection. Every provider you have
            in the wallet — Anthropic, OpenAI, Gemini, whatever — gets
            configured in one shot. The plugin also hands OpenClaw the bridge
            token from <code>~/.byoky-bridge/token</code>, which the bridge
            requires on every request, so there&apos;s no key to paste.
          </p>
          <p className="oc-note">
            Want just one provider? Use{' '}
            <code>--provider byoky-anthropic</code> (or{' '}
            <code>byoky-openai</code>, <code>byoky-gemini</code>,{' '}
            <code>byoky-xai</code>, etc.) instead.
          </p>
          <p>Verify the bridge:</p>
          <Code>
            {`curl -H "x-api-key: $(cat ~/.byoky-bridge/token)" http://127.0.0.1:19283/health
# → {"status":"ok","providers":["anthropic","openai",...]}`}
          </Code>
          <p className="oc-note oc-note-muted">
            Subsequent runs skip the browser tab if the bridge is already live
            — they just re-use the session.
          </p>
        </Step>

        <Step
          n={5}
          title="Pick your default model"
          subtitle="OpenClaw's onboarding picks a non-Byoky default. Point it at a Byoky model so chat works out of the box."
        >
          <Code>{`openclaw models set byoky-anthropic/claude-sonnet-5-5`}</Code>
          <p>
            Swap the model for whichever you actually have a key for:{' '}
            <code>byoky-openai/gpt-5.5</code>, <code>byoky-gemini/gemini-3.6-flash</code>,{' '}
            <code>byoky-xai/grok-3</code>, etc. <code>openclaw models list --all</code>{' '}
            shows every option.
          </p>
        </Step>

        <Step
          n={6}
          title="Use OpenClaw"
          subtitle="That's the whole setup. Run OpenClaw as you normally would — every LLM call routes through your wallet."
        >
          <p>
            Inside OpenClaw, the <code>/byoky</code> command shows bridge
            status and lists every connected provider:
          </p>
          <Code>{`/byoky`}</Code>
          <p>
            Token usage is tracked in your wallet&apos;s{' '}
            <strong>Sessions</strong> view.
          </p>
        </Step>

        <Troubleshooting />
        <Providers />
        <HowItWorks />
        <Closing />
      </div>

      <style>{styles}</style>
    </div>
  );
}

/* ─── Sections ─────────────────────────────────── */

function Hero() {
  const products = [
    { name: 'Claude Code', icon: 'https://unpkg.com/@lobehub/icons-static-svg@latest/icons/claude.svg' },
    { name: 'Codex', icon: 'https://unpkg.com/@lobehub/icons-static-svg@latest/icons/openai.svg' },
    { name: 'Gemini CLI', icon: 'https://unpkg.com/@lobehub/icons-static-svg@latest/icons/gemini.svg' },
  ];

  return (
    <header className="oc-hero">
      <div className="oc-eyebrow">OpenClaw × Byoky</div>
      <h1>Run Claude Code in OpenClaw — on your own keys.</h1>
      <div style={{
        display: 'flex', gap: '16px', justifyContent: 'center',
        flexWrap: 'wrap', margin: '24px 0',
      }}>
        {products.map((p) => (
          <div key={p.name} style={{
            display: 'flex', alignItems: 'center', gap: '8px',
            fontSize: '15px', fontWeight: 600,
            color: 'var(--bone)',
          }}>
            <img className="provider-mark" src={p.icon} alt="" width={22} height={22} />
            {p.name}
          </div>
        ))}
      </div>
      <p className="oc-lede">
        Use the API keys in your wallet, with a cap on what they may cost.<br />
        Keys never leave the wallet.
      </p>
      <div className="oc-cta-row" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <a className="btn btn-primary" href="#step-1" style={{ minWidth: '220px', textAlign: 'center', justifyContent: 'center' }}>
          Start Setup
        </a>
        <span style={{ color: 'var(--dim)', fontSize: '13px' }}>or</span>
        <InstallWithAI />
      </div>
    </header>
  );
}

function VersionHint() {
  return (
    <div className="oc-version-hint" role="note">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
      <span>
        Requires the Byoky browser extension <strong>v0.9.0+</strong> for{' '}
        <a
          className="oc-link"
          href="https://chromewebstore.google.com/detail/byoky/igjohldpldlahcjmefdhlnbcpldlgmon"
          target="_blank"
          rel="noopener noreferrer"
        >Chrome</a>
        {' '}or{' '}
        <a
          className="oc-link"
          href="https://addons.mozilla.org/en-US/firefox/addon/byoky/"
          target="_blank"
          rel="noopener noreferrer"
        >Firefox</a>
        .
      </span>
    </div>
  );
}

function FreeCallout() {
  return (
    <div className="oc-paths">
      <div className="oc-paths-heading">What powers OpenClaw</div>
      <div className="oc-paths-grid">
        <div className="oc-path-card">
          <div className="oc-path-icon" aria-hidden>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" />
            </svg>
          </div>
          <h3>The API keys in your wallet</h3>
          <p>
            Any of the 13 cloud providers you&apos;ve added to Byoky — Anthropic,
            OpenAI, Gemini, xAI and more. OpenClaw calls them through your
            wallet, so the keys never land in a config file on disk.
          </p>
          <p className="oc-path-tag">You pay your provider directly. Byoky runs no servers.</p>
        </div>
        <div className="oc-path-card">
          <div className="oc-path-icon" aria-hidden>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 6v6l4 2" />
            </svg>
          </div>
          <h3>A cap and a backup</h3>
          <p>
            In the wallet, OpenClaw is an app like any other. Give it a cap in
            dollars per month, so an agent left running can&apos;t run up the
            bill, and a backup key for when the first one is over its limit.
          </p>
          <p className="oc-path-tag">Set per app, enforced in the wallet.</p>
        </div>
      </div>
    </div>
  );
}

function Troubleshooting() {
  const items: [string, React.ReactNode][] = [
    [
      'Chat hangs on "..." forever',
      <>
        The bridge session got out of sync with the extension (happens after a
        browser restart or wallet re-lock). Re-run{' '}
        <code>openclaw models auth login --provider byoky</code> — plugin 0.7.7+
        detects this and forces a fresh wallet connection.
      </>,
    ],
    [
      'HTTP 401 "Missing or invalid bridge token"',
      <>
        OpenClaw&apos;s Byoky providers don&apos;t carry the current bridge
        token (setups from older plugin versions sent a placeholder). Re-run{' '}
        <code>openclaw models auth login --provider byoky</code> to write it.
      </>,
    ],
    [
      '"No API key found for provider \\"openai\\""',
      <>
        OpenClaw is still pointing at the direct <code>openai</code> plugin's
        default. Run <code>openclaw models set byoky-anthropic/claude-sonnet-5-5</code>{' '}
        (or another Byoky model) to fix. Optionally{' '}
        <code>openclaw plugins disable openai</code> if you never plan to use
        it directly.
      </>,
    ],
    [
      '"invalid x-api-key" from Anthropic (or OpenAI)',
      <>
        The key saved in your wallet is wrong or revoked. Grab a fresh one from{' '}
        the provider&apos;s console and paste it into the wallet.
      </>,
    ],
    [
      'I added a key to the wallet but the chat still says "provider not available"',
      <>
        The bridge snapshotted your providers before you added the key. Re-run{' '}
        <code>openclaw models auth login --provider byoky</code> to refresh
        the session with the updated provider list.
      </>,
    ],
    [
      'Fixed the bad credential, but OpenClaw still won\u2019t use that provider',
      <>
        After a credential fails (bad key, expired token, rate limit), OpenClaw
        puts the provider profile in an in-memory cooldown that persists until
        the gateway restarts. Restart it with{' '}
        <code>openclaw gateway restart</code> and try again.
      </>,
    ],
    [
      'Anthropic keeps returning 429 rate_limit_error',
      <>
        Your Anthropic key is being throttled upstream
        (the limit is on your Anthropic account, not on Byoky). Switch the chat
        model to a non-Anthropic Byoky provider, or wait for the window to
        clear.
      </>,
    ],
  ];
  return (
    <section className="oc-section">
      <h2>If something doesn&apos;t work</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {items.map(([q, a], i) => (
          <div className="oc-option-card" key={i}>
            <strong>{q}</strong>
            <p style={{ margin: '6px 0 0', fontSize: '14px', lineHeight: 1.55 }}>{a}</p>
          </div>
        ))}
      </div>
      <p className="oc-note oc-note-muted">
        Inside OpenClaw, <code>/byoky</code> prints bridge status and connected providers.
        <code>openclaw logs --follow</code> shows the raw errors if you need to dig deeper.
      </p>
    </section>
  );
}

function Providers() {
  const rows: [string, string, string, string][] = [
    ['Anthropic', 'byoky-anthropic', 'Claude Opus 5.6, Sonnet 5.6, Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2, Fable 5.1, Opus 4.7, Sonnet 4.6, Haiku 4.5', 'claude'],
    ['OpenAI', 'byoky-openai', 'GPT-5.5, GPT-6.3 Astra, GPT-6.1 Terra, GPT-6.2 Astra, GPT-6.2 Sol, GPT-6 Astra, GPT-6 Luna, GPT-5.4, GPT-5.4 mini, GPT-5.4 nano', 'openai'],
    ['Google Gemini', 'byoky-gemini', 'Gemini 3.6 Flash, 3.8 Flash, Gemini Carbon, Neon, Helium, Hydrogen (2.5 Pro and 2.5 Flash for past users)', 'gemini'],
    ['xAI', 'byoky-xai', 'Grok 3, Grok 3 Mini', 'grok'],
    ['DeepSeek', 'byoky-deepseek', 'DeepSeek V3, R1', 'deepseek'],
    ['Mistral', 'byoky-mistral', 'Mistral Large', 'mistral'],
    ['Groq', 'byoky-groq', 'Llama 3.3 70B', 'groq'],
    ['Cohere', 'byoky-cohere', 'Set model manually', 'cohere'],
    ['Perplexity', 'byoky-perplexity', 'Set model manually', 'perplexity'],
    ['Together AI', 'byoky-together', 'Set model manually', 'together'],
    ['Fireworks AI', 'byoky-fireworks', 'Set model manually', 'fireworks'],
    ['OpenRouter', 'byoky-openrouter', 'Set model manually', 'openrouter'],
    ['Azure OpenAI', 'byoky-azure_openai', 'Set your deployment name as the model', 'azureai'],
    ['Ollama', 'byoky-ollama', 'Set model manually', 'ollama'],
    ['LM Studio', 'byoky-lm_studio', 'Set model manually', 'lmstudio'],
  ];
  return (
    <section className="oc-section">
      <h2>Available providers</h2>
      <p>The plugin registers all {rows.length} Byoky providers with OpenClaw:</p>
      <div className="oc-table">
        <div className="oc-table-head">
          <span>Provider</span>
          <span>OpenClaw ID</span>
          <span>Models</span>
        </div>
        {rows.map(([name, id, models, icon]) => (
          <div className="oc-table-row" key={id}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <img className="provider-mark" src={`https://unpkg.com/@lobehub/icons-static-svg@latest/icons/${icon}.svg`} alt="" width={16} height={16} />
              {name}
            </span>
            <code>{id}</code>
            <span className="oc-table-models">{models}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="oc-section">
      <h2>How it works</h2>
      <Code>
        {`OpenClaw → HTTP → Bridge (localhost:19283) → Native Messaging → Extension → LLM API
                                                                ↑
                                                       Keys live here. Always.`}
      </Code>
      <ol className="oc-list">
        <li>The plugin registers each Byoky provider in OpenClaw, pointing at <code>http://127.0.0.1:19283/&lt;provider&gt;</code>. That bridge is OpenClaw&apos;s own: Claude Code&apos;s, from <code>byoky-bridge connect</code>, runs beside it on 19280 with its own session.</li>
        <li>OpenClaw sends an LLM request to the local bridge, with the bridge token as its API key.</li>
        <li>The bridge checks the token and relays the request to your Byoky extension via native messaging.</li>
        <li>The extension injects the real API key and calls the provider directly.</li>
        <li>The response streams back through the same path.</li>
      </ol>
      <p>
        Everything runs on your machine. No Byoky server sits anywhere in the
        path.
      </p>
    </section>
  );
}

function Closing() {
  return (
    <section className="oc-closing">
      <h2>Ready to try it?</h2>
      <p>
        Install the wallet, add a key, and you&apos;ll be running Claude or GPT
        inside OpenClaw in under five minutes.
      </p>
      <div className="oc-cta-row">
        <a className="btn btn-primary" href="#step-1">
          Start setup
        </a>
        <a
          className="btn btn-secondary"
          href="https://github.com/MichaelLod/byoky/tree/main/packages/openclaw-plugin"
          target="_blank"
          rel="noopener noreferrer"
        >
          Plugin on GitHub
        </a>
      </div>
    </section>
  );
}

/* ─── Components ────────────────────────────────── */

function Step({
  n,
  title,
  subtitle,
  highlight,
  children,
}: {
  n: number;
  title: string;
  subtitle: string;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={`step-${n}`} className={`oc-step ${highlight ? 'oc-step-highlight' : ''}`}>
      <div className="oc-step-head">
        <span className="oc-step-num">{n}</span>
        <div>
          <h2>{title}</h2>
          <p className="oc-step-sub">{subtitle}</p>
        </div>
      </div>
      <div className="oc-step-body">{children}</div>
    </section>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="oc-code">
      <code>{children}</code>
    </pre>
  );
}

/* ─── Styles ────────────────────────────────────── */

const styles = `
.oc-page {
  color: var(--bone);
}

.oc-container {
  max-width: 820px;
  padding-top: 132px;
  padding-bottom: 96px;
}

/* ── Hero ── */
.oc-hero { margin-bottom: 56px; text-align: center; }
.oc-eyebrow {
  display: inline-block;
  font-family: var(--font-code);
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--fog);
  background: var(--crypt);
  border: 1px solid var(--seam);
  padding: 6px 12px;
  margin-bottom: 22px;
}
.oc-hero h1 {
  font-size: 48px;
  line-height: 1.02;
  margin: 0 0 18px;
}
.oc-hero-sub-line { color: var(--bone); }
.oc-grad {
  color: var(--phosphor);
}
.oc-lede {
  font-size: 17px;
  line-height: 1.65;
  color: var(--fog);
  max-width: 680px;
  margin: 0 0 28px;
}
.oc-cta-row { display: flex; gap: 12px; flex-wrap: wrap; }
.oc-hero-ai {
  margin: 24px auto 0;
  max-width: 640px;
  text-align: left;
}

/* ── Install with AI CTA ── */
.oc-ai-cta {
  margin-top: 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 20px;
  background: var(--crypt);
  border: 1px solid var(--seam);
}
.oc-ai-cta-text { min-width: 0; }
.oc-ai-cta-title {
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
.oc-ai-cta-spark { color: var(--phosphor); font-size: 14px; }
.oc-ai-cta-subtitle {
  font-size: 13.5px;
  color: var(--fog);
  line-height: 1.5;
}
.oc-ai-cta-btn {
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
.oc-ai-cta-btn:hover { background: var(--violet-hover); }
.oc-ai-cta-btn:active { transform: translateY(1px); }
.oc-ai-cta-btn.copied { background: transparent; border-color: var(--signal); color: var(--signal); }
@media (max-width: 640px) {
  .oc-ai-cta { flex-direction: column; align-items: stretch; gap: 14px; }
  .oc-ai-cta-btn { justify-content: center; }
}

/* ── Version hint ── */
.oc-version-hint {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: -32px auto 40px;
  max-width: 680px;
  padding: 12px 16px;
  background: rgba(251, 191, 36, 0.08);
  border: 1px solid rgba(251, 191, 36, 0.3);
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--fog);
}
.oc-version-hint svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--amber);
}
.oc-version-hint strong { color: var(--bone); }

/* ── Two credential paths ── */
.oc-paths {
  margin-bottom: 64px;
}
.oc-paths-heading {
  font-family: var(--font-code);
  font-size: 12px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--dim);
  margin-bottom: 12px;
  padding-left: 2px;
}
.oc-paths-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.oc-path-card {
  padding: 22px 22px 18px;
  background: var(--crypt);
  border: 1px solid var(--seam-strong);
  display: flex;
  flex-direction: column;
}
.oc-path-card h3 {
  font-size: 16px;
  margin: 0 0 8px;
  color: var(--bone);
}
.oc-path-card p {
  font-size: 14px;
  line-height: 1.6;
  color: var(--fog);
  margin: 0 0 10px;
}
.oc-path-card strong { color: var(--bone); }
.oc-path-card code {
  font-family: var(--font-mono), monospace;
  font-size: 12px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}
.oc-path-icon {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--seam-strong);
  color: var(--phosphor);
  margin-bottom: 14px;
}
.oc-path-tag {
  margin-top: auto !important;
  padding-top: 6px;
  font-size: 12px !important;
  color: var(--dim) !important;
}

/* ── Sub-card (alternative inside a step) ── */
.oc-option-card {
  padding: 12px 16px;
  background: var(--crypt);
  border: 1px solid var(--seam);
  font-size: 14px;
  line-height: 1.5;
  color: var(--fog);
}
.oc-option-card strong { color: var(--bone); }
.oc-option-card code {
  background: var(--ash);
  padding: 2px 6px;
  font-size: 13px;
}

.oc-sub-card {
  margin-top: 22px;
  padding: 18px 20px 14px;
  border: 1px dashed var(--seam-strong);
  background: transparent;
}
.oc-sub-card-head {
  font-family: var(--font-code);
  font-size: 12px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--phosphor);
  margin-bottom: 10px;
}
.oc-sub-card p {
  font-size: 14px;
  line-height: 1.6;
  margin: 10px 0;
}

/* ── Overview ── */
.oc-overview { margin-bottom: 64px; }
.oc-overview h2 {
  font-size: 22px;
  margin: 0 0 18px;
}
.oc-overview-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}
.oc-overview-card {
  position: relative;
  padding: 18px 18px 16px;
  border: 1px solid var(--seam);
  background: var(--crypt);
}
.oc-overview-num {
  position: absolute;
  top: 14px;
  right: 16px;
  font-size: 24px;
  font-weight: 500;
  color: var(--seam-strong);
  font-family: var(--font-mono), monospace;
  line-height: 1;
}
.oc-overview-card h3 {
  font-size: 15px;
  margin: 0 0 6px;
  color: var(--bone);
  padding-right: 32px;
}
.oc-overview-card p {
  font-size: 13px;
  color: var(--fog);
  margin: 0;
  line-height: 1.5;
}

/* ── Steps ── */
.oc-step {
  margin-bottom: 12px;
  padding: 28px 28px 24px;
  border: 1px solid var(--seam);
  background: var(--crypt);
  scroll-margin-top: 100px;
}
.oc-step-highlight {
  border-color: var(--violet);
  background: var(--crypt);
}
.oc-step-head {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 18px;
}
.oc-step-num {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--void);
  border: 1px solid var(--seam-strong);
  color: var(--phosphor);
  font-weight: 500;
  font-size: 15px;
  font-family: var(--font-mono), monospace;
}
.oc-step-highlight .oc-step-num {
  background: var(--violet);
  border-color: var(--violet);
  color: #FFFFFF;
}
.oc-step-head h2 {
  font-size: 21px;
  margin: 0 0 6px;
  line-height: 1.25;
  color: var(--bone);
}
.oc-step-sub {
  margin: 0;
  font-size: 14px;
  color: var(--fog);
  line-height: 1.55;
}
.oc-step-body { font-size: 15px; line-height: 1.65; color: var(--fog); }
.oc-step-body p { margin: 12px 0; }
.oc-step-body strong { color: var(--bone); }
.oc-step-body code {
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}

/* ── Install card grid (step 1) ── */
.oc-install-grid {
  display: flex;
  gap: 10px;
  margin: 14px 0 6px;
  flex-wrap: wrap;
}
.oc-install-card {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border: 1px solid var(--seam);
  background: var(--ash);
  text-decoration: none;
  color: var(--bone);
  transition: border-color 0.15s;
}
.oc-install-card:hover {
  border-color: var(--violet);
}
.oc-install-card span {
  font-family: var(--font-code);
  font-weight: 500;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.oc-install-card small {
  font-family: var(--font-code);
  color: var(--dim);
  font-size: 11px;
}

/* ── Lists ── */
.oc-list {
  margin: 12px 0;
  padding-left: 22px;
}
.oc-list li {
  margin-bottom: 8px;
  line-height: 1.6;
}
.oc-link {
  color: var(--phosphor);
  text-decoration: underline;
  text-decoration-color: var(--seam-strong);
  text-underline-offset: 3px;
}
.oc-link:hover { text-decoration-color: var(--violet); }
.oc-note {
  font-size: 14px;
  color: var(--fog);
  margin: 14px 0 0;
  line-height: 1.6;
}
.oc-note-muted { color: var(--dim); font-size: 13px; }

.oc-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  vertical-align: middle;
}
.oc-dot-online {
  background: var(--signal);
}

/* ── Code blocks ── */
.oc-code {
  background: var(--ink) !important;
  border: 1px solid var(--seam) !important;
  padding: 16px 18px;
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  line-height: 1.7;
  color: var(--bone) !important;
  overflow-x: auto;
  margin: 14px 0;
}
.oc-code code { background: none !important; padding: 0; color: inherit !important; font-size: inherit; }

/* ── Generic section ── */
.oc-section {
  margin-top: 16px;
  margin-bottom: 8px;
}
.oc-section h2 {
  font-size: 24px;
  margin: 0 0 12px;
  color: var(--bone);
}
.oc-section p {
  font-size: 15px;
  line-height: 1.65;
  color: var(--fog);
  margin: 12px 0;
}
.oc-section code {
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}
.oc-section .oc-list { color: var(--fog); }

/* ── Provider table ── */
.oc-table {
  border: 1px solid var(--seam);
  overflow: hidden;
  background: var(--crypt);
  margin: 16px 0;
}
.oc-table-head,
.oc-table-row {
  display: grid;
  grid-template-columns: 1.2fr 1.4fr 2fr;
  gap: 12px;
  padding: 12px 16px;
  font-size: 13px;
  align-items: center;
}
.oc-table-head {
  background: var(--ash);
  font-family: var(--font-code);
  font-weight: 500;
  color: var(--fog);
  text-transform: uppercase;
  font-size: 11px;
  letter-spacing: 0.1em;
}
.oc-table-row {
  border-top: 1px solid var(--seam);
  color: var(--fog);
}
.oc-table-row code {
  font-family: var(--font-mono), monospace;
  color: var(--phosphor);
  background: var(--ash);
  padding: 2px 6px;
  font-size: 12px;
  width: fit-content;
}
.oc-table-models { font-size: 13px; }

/* ── Closing ── */
.oc-closing {
  margin-top: 12px;
  padding: 36px 32px;
  border: 1px solid var(--seam);
  background: var(--crypt);
  text-align: center;
}
.oc-closing h2 {
  font-size: 26px;
  margin: 0 0 10px;
  color: var(--bone);
}
.oc-closing p {
  color: var(--fog);
  font-size: 15px;
  margin: 0 auto 22px;
  max-width: 460px;
  line-height: 1.6;
}
.oc-closing .oc-cta-row { justify-content: center; }

/* ── Responsive ── */
@media (max-width: 720px) {
  .oc-container { padding-top: 100px; padding-bottom: 64px; }
  .oc-hero h1 { font-size: 34px; }
  .oc-lede { font-size: 16px; }
  .oc-overview-grid,
  .oc-install-grid,
  .oc-paths-grid { grid-template-columns: 1fr; }
  .oc-step { padding: 22px 20px; }
  .oc-step-head h2 { font-size: 19px; }
  .oc-table-head,
  .oc-table-row { grid-template-columns: 1fr; gap: 4px; }
  .oc-table-head { display: none; }
  .oc-table-row { padding: 14px 16px; }
  .oc-closing { padding: 28px 22px; }
}
`;
