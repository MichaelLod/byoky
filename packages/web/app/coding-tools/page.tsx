import type { Metadata } from 'next';
import { Code, guideStyles, Step } from '../components/guide';

const title = 'Run Codex, Claude Code and OpenCode with Byoky';
const description =
  'One command starts your coding tool with your Byoky wallet behind it: your own API keys, any provider’s models and a spending cap per tool. No config files to edit.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/coding-tools' },
  openGraph: { title, description, url: 'https://byoky.com/coding-tools', type: 'article' },
  twitter: { card: 'summary_large_image', title, description },
};

const TOOLS = [
  ['Codex', 'byoky-bridge run codex'],
  ['Claude Code', 'byoky-bridge run claude'],
  ['OpenCode', 'byoky-bridge run opencode'],
  ['Any other program', 'byoky-bridge run -- python agent.py'],
];

export default function CodingToolsGuide() {
  return (
    <div className="oc-page">
      <div className="container oc-container">
        <header className="oc-hero">
          <div className="oc-eyebrow">On this computer</div>
          <h1>Your coding tools, on your own keys.</h1>
          <p className="oc-lede">
            One command starts Codex, Claude Code or OpenCode with your wallet behind it.<br />
            You pick the model and the cap for each. The tool never sees your API keys.
          </p>
          <div className="oc-cta-row" style={{ justifyContent: 'center' }}>
            <a className="btn btn-primary" href="#step-1">Start setup</a>
          </div>
        </header>

        <div className="oc-version-hint" role="note">
          <span>
            Needs the Byoky extension <strong>1.2.0</strong> or later in a desktop browser,{' '}
            <code>@byoky/bridge</code> 1.2.0 or later (1.3.0 of both for <code>--use</code> and on Windows), and Node.js 22, on macOS, Linux or Windows.
          </span>
        </div>

        <Step n={1} title="Put a key in your wallet" subtitle="Any provider will do, not only the one your tool was made for.">
          <p>
            Install Byoky from the{' '}
            <a className="oc-link" href="https://chromewebstore.google.com/detail/byoky/igjohldpldlahcjmefdhlnbcpldlgmon">Chrome Web Store</a>{' '}
            or{' '}
            <a className="oc-link" href="https://addons.mozilla.org/en-US/firefox/addon/byoky/">Firefox Add-ons</a>,
            create a wallet and add an API key.
          </p>
        </Step>

        <Step n={2} title="Start your tool" subtitle="The first time, a page opens in your browser and asks you to approve the tool.">
          <Code>{`npm install -g @byoky/bridge
byoky-bridge run codex`}</Code>
          <p>Anything after the name goes to the tool as you wrote it:</p>
          <Code>{`byoky-bridge run codex exec "fix the failing test"
byoky-bridge run claude --model claude-sonnet-5-6`}</Code>
          <div>
            <table className="oc-table">
              <thead><tr><th>Tool</th><th>Command</th></tr></thead>
              <tbody>
                {TOOLS.map(([name, command]) => (
                  <tr key={name}><td>{name}</td><td><code>{command}</code></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="oc-note oc-note-muted">
            Other programs work if they read their address and key from the variables that the
            OpenAI, Anthropic and Google SDKs use, such as <code>OPENAI_BASE_URL</code>.
          </p>
        </Step>

        <Step n={3} title="Pick its model and its cap" subtitle="Each tool is an app of its own in your wallet.">
          <p>Codex can run on Claude, and Claude Code on GPT. Name the model when you start the tool:</p>
          <Code>{`byoky-bridge run --use gpt-6-luna claude
byoky-bridge run --use claude-opus-5-5 codex
byoky-bridge run --use openrouter/qwen/qwen3-coder opencode`}</Code>
          <p>
            The wallet shows that model in its approval, and you confirm it. You can also pick any of
            your keys and a model right there, and change them under <strong>Connected Apps</strong>{' '}
            while the tool runs. The wallet translates between the providers.
          </p>
          <p>
            Give the tool a cap in dollars per month too, on its card in the wallet. When it is reached the wallet stops the
            tool&apos;s requests, whatever the tool does. The amounts are estimates from list prices.
          </p>
          <p>
            A group can also have a backup key. It answers when the first one is over its limit or its
            provider is down, and the tool carries on.
          </p>
        </Step>

        <section className="oc-section">
          <h2>Good to know</h2>
          <ul className="oc-list">
            <li>
              <strong>Nothing of your tool&apos;s is changed.</strong> The command sets what the tool
              needs for this run only. Started without it, the tool works as before.
            </li>
            <li>
              <strong>A locked wallet pauses the tool.</strong> When the wallet has locked, or you
              restarted the browser, the tool&apos;s next request waits while a page asks you to unlock.
              Then the request is sent.
            </li>
            <li>
              <strong>The tool gets a key that only works while it runs</strong>, and only on this
              computer. Your API keys stay in the wallet.
            </li>
            <li>
              <strong>Web search inside Codex</strong> runs on OpenAI&apos;s servers, so it isn&apos;t
              there when Codex uses another provider&apos;s model.
            </li>
          </ul>
        </section>

        <section className="oc-section">
          <h2>If something doesn&apos;t work</h2>
          <div className="oc-option-card">
            <strong>The page says the bridge isn&apos;t installed</strong>
            <p>The browser looks for it when it starts. Restart the browser once, then run the command again.</p>
          </div>
          <div className="oc-option-card">
            <strong>The page opened in a browser without Byoky</strong>
            <p>Copy its address into the browser that has your wallet. The command is still waiting.</p>
          </div>
          <div className="oc-option-card">
            <strong>A desktop app ignores it</strong>
            <p>
              Apps started from the Dock or a menu don&apos;t get what the command sets. Set those up by hand
              with <a className="oc-link" href="/docs#bridge"><code>byoky-bridge connect</code></a>.
            </p>
          </div>
        </section>

        <section className="oc-section">
          <h2>More guides</h2>
          <p>
            <a className="oc-link" href="/claude-code">Claude Code, step by step</a>,{' '}
            <a className="oc-link" href="/openclaw">OpenClaw</a> and{' '}
            <a className="oc-link" href="/hermes-agent">Hermes</a>.
          </p>
        </section>
      </div>
      <style>{guideStyles}</style>
    </div>
  );
}
