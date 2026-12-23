import type { Metadata } from 'next';
import { Code, guideStyles, Step } from '../components/guide';
import { InstallWithAI } from './InstallWithAI';

export const metadata: Metadata = {
  title: 'Run Claude Code with Byoky — your API key stays in your wallet',
  description:
    'Start Claude Code — Anthropic’s official CLI — with one command and your Byoky wallet behind it: your own API key, a monthly cap in dollars, and any provider’s models. The tool never sees your keys.',
  alternates: {
    canonical: '/claude-code',
  },
  openGraph: {
    title: 'Run Claude Code with Byoky — your API key stays in your wallet',
    description:
      'One command starts Claude Code with your Byoky wallet behind it: your own API key, a monthly cap, any provider’s models.',
    url: 'https://byoky.com/claude-code',
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Run Claude Code with Byoky — your API key stays in your wallet',
    description:
      'One command starts Claude Code with your Byoky wallet behind it: your own API key, a monthly cap, any provider’s models.',
  },
};

export default function ClaudeCodeTutorial() {
  return (
    <div className="oc-page">
      <div className="container oc-container">
        <Hero />
        <VersionHint />
        <FreeCallout />

        <Step
          n={1}
          title="Install the Byoky wallet"
          subtitle="The wallet holds your Anthropic API key and makes every request. Claude Code runs on your desktop, so the wallet needs to live in a desktop browser on the same machine."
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
          <p className="oc-note oc-note-muted">
            The iOS and Android wallets can&apos;t host Claude Code — the{' '}
            <code>claude</code> CLI and the Byoky Bridge need a computer (macOS,
            Linux or Windows) and the
            browser extension. The mobile wallets serve web apps on the
            phone itself.
          </p>
        </Step>

        <Step
          n={2}
          title="Add an Anthropic API key"
          subtitle="Create one in Anthropic's console and paste it into the wallet."
        >
          <p>
            Create a key on{' '}
            <a className="oc-link" href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">
              platform.claude.com
            </a>, then in the wallet choose <strong>Add credential</strong> and <strong>Anthropic</strong>.
            Anthropic bills it per use. A monthly cap for Claude Code in the wallet keeps that in check.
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
          title="Install Claude Code and the Byoky Bridge"
          subtitle="Claude Code is Anthropic's CLI. The Bridge is the tiny local proxy that sits between Claude Code and your wallet."
        >
          <Code>{`npm install -g @anthropic-ai/claude-code
npm install -g @byoky/bridge`}</Code>
          <InstallWithAI />
        </Step>

        <Step
          n={4}
          title="Start Claude Code"
          subtitle="One command. The first time, you approve it in the wallet."
        >
          <Code>{`byoky-bridge run claude`}</Code>
          <p>
            A browser tab opens. Click <strong>Connect wallet</strong> and approve Claude Code in the
            Byoky popup. The terminal then shows Claude Code as usual. Your own arguments go after
            it, as in <code>byoky-bridge run claude --model claude-sonnet-5-5</code>. If the wallet
            locks while you work, Claude Code waits, and goes on once you have unlocked it.
          </p>
          <p>
            Want another provider&apos;s model to answer? Name it, and confirm it in the wallet:
          </p>
          <Code>{`byoky-bridge run --use gpt-6-luna claude`}</Code>
          <p>
            In the wallet, Claude Code is an app of its own. Under <strong>Connected Apps</strong> you can
            change its key and model, give it a cap in dollars per month, or a backup key. More
            on that in <a className="oc-link" href="/coding-tools">coding tools</a>.
          </p>
        </Step>

        <Step
          n={5}
          title="Or set it up by hand"
          subtitle="If you want the plain claude command to use the wallet in every terminal."
        >
          <Code>{`byoky-bridge install   # once per computer, then restart the browser
byoky-bridge connect   # approve the session; again after a browser restart or a lock`}</Code>
          <p>
            The bridge now listens on <code>127.0.0.1:19280</code>, for as long as your browser runs.
          </p>
          <p>Verify it:</p>
          <Code>
            {`curl -H "x-api-key: $(byoky-bridge token)" http://127.0.0.1:19280/health
# → {"status":"ok","providers":["anthropic",...]}`}
          </Code>
          <p className="oc-note oc-note-muted">
            If <code>anthropic</code> is missing, the wallet has no Anthropic key yet: go back to
            step 2.
          </p>
          <p>Then point Claude Code at it:</p>
          <Code>{`export ANTHROPIC_BASE_URL=http://127.0.0.1:19280/anthropic
export ANTHROPIC_API_KEY=$(byoky-bridge token)
claude`}</Code>
          <p className="oc-note oc-note-muted">
            In PowerShell on Windows the two lines are{' '}
            <code>$env:ANTHROPIC_BASE_URL = &quot;http://127.0.0.1:19280/anthropic&quot;</code> and{' '}
            <code>$env:ANTHROPIC_API_KEY = byoky-bridge token</code>.
          </p>
          <p>
            Add the two <code>export</code> lines to <code>~/.zshrc</code> or{' '}
            <code>~/.bashrc</code> so new terminals pick them up. Use{' '}
            <code>ANTHROPIC_API_KEY</code> (not <code>AUTH_TOKEN</code>) — it&apos;s
            what Claude Code&apos;s first-run wizard checks to skip the OAuth
            login prompt. The key is the bridge token, a random secret stored
            in <code>~/.byoky-bridge/token</code>: the bridge refuses requests
            without it, so other programs on your machine can&apos;t spend your
            keys. It then strips the header and the wallet injects the real
            credential. Token usage shows up in the wallet&apos;s{' '}
            <strong>Connected Apps</strong>.
          </p>
          <p className="oc-note oc-note-muted">
            <strong>Fresh Claude Code install?</strong> The wizard may still
            show a brief theme picker — arrow-key through it and it&apos;ll land
            you in chat once it sees <code>ANTHROPIC_API_KEY</code>. If it still
            shows an OAuth URL to <code>platform.claude.com</code>, you have a
            stale <code>~/.claude.json</code> — delete it and re-run{' '}
            <code>claude</code>.
          </p>
          <p className="oc-note oc-note-muted">
            Model access error? Name one your key can use:{' '}
            <code>claude --model claude-sonnet-5-5</code>.
          </p>
        </Step>

        <Troubleshooting />
        <HowItWorks />
        <Closing />
      </div>

      <style>{guideStyles}</style>
    </div>
  );
}

/* ─── Sections ─────────────────────────────────── */

function Hero() {
  return (
    <header className="oc-hero">
      <div className="oc-eyebrow">Claude Code × Byoky</div>
      <h1>Run Claude Code — with the keys in your wallet.</h1>
      <div style={{
        display: 'flex', gap: '16px', justifyContent: 'center',
        flexWrap: 'wrap', margin: '24px 0',
      }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: '8px',
          fontSize: '15px', fontWeight: 600, color: 'var(--bone)',
        }}>
          <img className="provider-mark" src="https://unpkg.com/@lobehub/icons-static-svg@latest/icons/claude.svg" alt="" width={22} height={22} />
          Claude Code
        </div>
      </div>
      <p className="oc-lede">
        One command, a monthly cap, any provider&apos;s models.<br />
        Claude Code never sees your keys.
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
        <code>byoky-bridge run</code> needs <code>@byoky/bridge@1.2.0+</code> and the Byoky extension{' '}
        <strong>v1.1.1+</strong>. Get the extension from the Chrome Web Store, or from the{' '}
        <a className="oc-link" href="https://github.com/MichaelLod/byoky/releases/latest">latest GitHub release</a>.
      </span>
    </div>
  );
}

function FreeCallout() {
  return (
    <div className="oc-paths">
      <div className="oc-paths-heading">Two ways to run Claude Code</div>
      <div className="oc-paths-grid">
        <div className="oc-path-card">
          <div className="oc-path-icon" aria-hidden>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" />
            </svg>
          </div>
          <h3>Your Anthropic API key</h3>
          <p>
            Keep the key in your wallet instead of your shell config. Claude
            Code calls it through the bridge and never sees it, and a cap in
            dollars stops it before the bill gets out of hand.
          </p>
          <p className="oc-path-tag">Pay-per-use, billed by Anthropic.</p>
        </div>
        <div className="oc-path-card">
          <div className="oc-path-icon" aria-hidden>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 3l4 4-4 4" />
              <path d="M21 7H7" />
              <path d="M7 21l-4-4 4-4" />
              <path d="M3 17h14" />
            </svg>
          </div>
          <h3>Another provider&apos;s model</h3>
          <p>
            Put Claude Code in a group with a GPT or Gemini model, and the
            wallet translates every request and reply. Claude Code works as
            before.
          </p>
          <p className="oc-path-tag">Any provider you have a key for.</p>
        </div>
      </div>
    </div>
  );
}

function Troubleshooting() {
  const items: [string, React.ReactNode][] = [
    [
      'ECONNREFUSED 127.0.0.1:19280',
      <>
        The bridge proxy isn&apos;t listening yet. Run{' '}
        <code>byoky-bridge connect</code> — it opens a tab, waits for you to
        approve the session in the wallet, and starts the proxy on :19280.
        After a browser restart the proxy stops (the extension&apos;s service
        worker holds it open), so re-run the command to bring it back.
      </>,
    ],
    [
      'HTTP 401 "Missing or invalid bridge token"',
      <>
        <code>ANTHROPIC_API_KEY</code> isn&apos;t the bridge token in this
        shell. Run{' '}
        <code>export ANTHROPIC_API_KEY=$(byoky-bridge token)</code> and retry.
      </>,
    ],
    [
      '"invalid x-api-key" or "Invalid bearer token"',
      <>
        The key stored in your wallet is wrong or revoked. Grab a fresh one
        from <code>platform.claude.com</code> and paste it into the wallet.
      </>,
    ],
    [
      'Anthropic keeps returning 429 rate_limit_error',
      <>
        Your Anthropic key is being throttled upstream (the
        limit is on your Anthropic account, not on Byoky). Wait for the
        window to clear, switch to a smaller model, or give Claude Code&apos;s
        group a backup key: it answers while the first one is over its limit.
      </>,
    ],
    [
      'HTTP 401 "Byoky bridge session expired or revoked" mid-conversation',
      <>
        The wallet&apos;s 20-minute idle auto-lock fired while Claude Code
        was running — CLI traffic wasn&apos;t counting as wallet activity, so
        the timer ran out even during active sessions. <strong>Fixed in
        v0.9.10:</strong> bridge requests now reset the idle timer, and the
        bridge&apos;s authorized session key persists across MV3
        service-worker evictions. <strong>v0.9.13</strong> closes the last
        gap — when MV3 evicts the service worker mid-session, the bridge
        auto-restarts on the next keepalive tick instead of leaving Claude
        Code stuck on <code>ECONNREFUSED</code>. Update from the Chrome Web
        Store or Firefox Add-ons. On older builds the only workaround is
        clicking the wallet popup every ~15 minutes to reset the timer.
      </>,
    ],
    [
      '"provider not available in this session" after I added the key',
      <>
        The bridge snapshotted your providers before you added the Anthropic
        credential. Open the wallet popup, end the current session, and
        re-run <code>claude</code> — it will request a new session with the
        updated provider list.
      </>,
    ],
    [
      'The bridge works but Chrome won’t talk to it on my unpacked build',
      <>
        <code>byoky-bridge install</code> only lets the Web Store extension
        launch the bridge. For the unpacked build, run{' '}
        <code>byoky-bridge install --dev</code>, restart the browser, and
        reload the unpacked extension.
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
        The browser starts the bridge, so the bridge&apos;s error output goes
        to the browser: start Chrome from a terminal to see it there, or open
        Firefox&apos;s Browser Console. Errors from Anthropic come back to the
        client unchanged.
      </p>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="oc-section">
      <h2>How it works</h2>
      <Code>
        {`claude → HTTP → Bridge (localhost:19280/anthropic) → Extension → api.anthropic.com
                                                       ↑
                                              Keys live here. Always.`}
      </Code>
      <ol className="oc-list">
        <li>
          Claude Code CLI sends requests to{' '}
          <code>$ANTHROPIC_BASE_URL</code> — pointed at{' '}
          <code>http://127.0.0.1:19280/anthropic</code>.
        </li>
        <li>
          The bridge checks the bridge token in <code>x-api-key</code>,
          strips it, and forwards the request to your Byoky extension via
          native messaging.
        </li>
        <li>
          The extension puts in your real Anthropic key and makes the
          call. Your API key never leaves the extension.
        </li>
        <li>
          The streaming response flows back through the same path —
          Claude Code sees plain SSE, exactly as if it talked to{' '}
          <code>api.anthropic.com</code> directly.
        </li>
      </ol>
    </section>
  );
}

function Closing() {
  return (
    <section className="oc-closing">
      <h2>Ready to try it?</h2>
      <p>
        Install the wallet, add your API key, and you&apos;ll be running
        Claude Code through Byoky in under five minutes.
      </p>
      <div className="oc-cta-row">
        <a className="btn btn-primary" href="#step-1">
          Start setup
        </a>
        <a
          className="btn btn-secondary"
          href="https://github.com/MichaelLod/byoky/tree/main/packages/bridge"
          target="_blank"
          rel="noopener noreferrer"
        >
          Bridge on GitHub
        </a>
      </div>
    </section>
  );
}

/* ─── Components ────────────────────────────────── */
