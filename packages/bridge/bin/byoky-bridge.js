#!/usr/bin/env node

const command = process.argv[2];

const USAGE = `Usage: byoky-bridge <command>

Commands:
  install        Register native messaging host with browsers (--dev: also allow the unpacked build)
  uninstall      Remove native messaging registration
  status         Check registration status
  run <tool>     Start codex, claude or opencode with your wallet behind it
  run -- <cmd>   The same for any program that uses an OpenAI, Anthropic or Google SDK
  run --use <model> <tool>   Have that model answer it: run --use gpt-6-luna claude
  connect        Open browser, approve a session, start the HTTP proxy on :19280
  token          Print the bridge token clients send as their API key
  hermes-setup   Patch ~/.hermes/config.yaml so Hermes Agent routes through the bridge

The bridge runs automatically when called by the Byoky extension.
Use \`connect\` for tools you set up yourself, with \`token\` as their API key.`;

const isHelp = (arg) => arg === '--help' || arg === '-h';

// Asking a command for help must not run it: `install` and `hermes-setup`
// write files. `run` has its own, since a tool's --help is the tool's.
if (['install', 'uninstall', 'status', 'token', 'connect', 'hermes-setup'].includes(command) && process.argv.slice(3).some(isHelp)) {
  console.log(USAGE);
  process.exit(0);
}

if (command === 'install' || command === 'uninstall' || command === 'status') {
  // CLI mode: manage native messaging registration
  const { install, uninstall, status } = await import('../dist/installer.js');

  console.log('Byoky Bridge\n');

  if (command === 'install') {
    // --extension-id <id> allows a custom extension instead of the Web Store
    // build; --dev also allows the unpacked build pinned in wxt.config.ts.
    const idIdx = process.argv.indexOf('--extension-id');
    const extensionId = idIdx !== -1 ? process.argv[idIdx + 1] : undefined;
    install({ extensionId, dev: process.argv.includes('--dev') });
  }
  else if (command === 'uninstall') uninstall();
  else if (command === 'status') status();
} else if (command === 'token') {
  // Print the bridge token (created on first use). Clients send it as their
  // API key, e.g. export ANTHROPIC_API_KEY=$(byoky-bridge token)
  const { loadOrCreateToken } = await import('../dist/token.js');
  console.log(loadOrCreateToken());
} else if (command === 'connect') {
  // Interactive mode: open a loopback page that connects the wallet and
  // tells the extension to start the HTTP proxy on 127.0.0.1:<port>.
  //
  //   byoky-bridge connect [--port 19280] [--providers anthropic] [--handshake-port 19281]
  //
  // Once the user approves the session, the bridge listens on :<port>
  // and stays up as long as the browser's extension service worker is
  // alive. Re-run the command to restart after a browser restart.
  const args = process.argv.slice(3);
  const opt = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    return args[i + 1];
  };
  const port = Number(opt('--port') ?? '19280');
  const providersArg = opt('--providers') ?? 'anthropic';
  const providers = providersArg.split(',').map((s) => s.trim()).filter(Boolean);
  // The approval page's port. Keep it the same between runs: the wallet
  // knows the app by it, with its spending cap and routing group.
  const handshakePort = Number(opt('--handshake-port') ?? '19281');

  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error('Invalid --port. Must be between 1024 and 65535.');
    process.exit(1);
  }
  if (!Number.isInteger(handshakePort) || handshakePort < 1024 || handshakePort > 65535 || handshakePort === port) {
    console.error('Invalid --handshake-port. Must be between 1024 and 65535 and differ from --port.');
    process.exit(1);
  }
  if (providers.length === 0) {
    console.error('--providers must list at least one provider (e.g. `anthropic`).');
    process.exit(1);
  }

  const { runConnect, formatConnectSummary } = await import('../dist/connect-mode.js');
  try {
    const result = await runConnect({ port, providers, handshakePort });
    console.log(formatConnectSummary(providers, result));
    process.exit(0);
  } catch (e) {
    console.error(`\n✗ ${(e && e.message) ? e.message : String(e)}`);
    process.exit(1);
  }
} else if (command === 'run') {
  // Start a tool with the wallet behind it.
  //
  //   byoky-bridge run codex [the tool's own arguments]
  //   byoky-bridge run -- python agent.py
  //   byoky-bridge run --use gpt-6-luna claude
  const args = process.argv.slice(3);
  const dev = args[0] === '--dev';
  if (dev) args.shift();
  let use;
  if (args[0] === '--use') [, use = ''] = args.splice(0, 2);
  else if (args[0]?.startsWith('--use=')) use = args.shift().slice('--use='.length);
  const [name, ...rest] = args;
  const { TOOLS, anyProgram, runTool } = await import('../dist/run-mode.js');
  const tool = name === '--' ? (rest.length > 0 ? anyProgram(rest.shift()) : undefined) : TOOLS.find((t) => t.id === name);
  if (!tool) {
    const help = isHelp(name);
    if (name && name !== '--' && !help) console.error(`Byoky doesn't know the tool "${name}". For any other program: byoky-bridge run -- ${name}\n`);
    (help ? console.log : console.error)(`Usage: byoky-bridge run [--use <model>] <tool> [arguments]
       byoky-bridge run [--use <model>] -- <command> [arguments]

--use has another model answer the tool, once you have approved it in the
wallet: gpt-6-luna, or with the provider, openrouter/qwen/qwen3-coder.

Tools:
${TOOLS.map((t) => `  ${t.id.padEnd(10)} ${t.name}`).join('\n')}`);
    process.exit(help ? 0 : 1);
  }
  try {
    const { ensureRegistered } = await import('../dist/installer.js');
    const registered = ensureRegistered({ dev });
    if (registered.length > 0) console.error(`Registered Byoky's bridge with ${registered.join(', ')}. If the page says it isn't installed, restart the browser once.`);
    process.exit(await runTool({ tool, args: rest, use, say: (message) => console.error(message) }));
  } catch (e) {
    console.error(`✗ ${(e && e.message) ? e.message : String(e)}`);
    process.exit(1);
  }
} else if (command === 'hermes-setup') {
  // Patch ~/.hermes/config.yaml so Hermes Agent routes through the byoky bridge.
  // Hermes's built-in `anthropic` provider goes direct to api.anthropic.com and
  // ignores ANTHROPIC_BASE_URL — routing has to live in `custom_providers`.
  //
  //   byoky-bridge hermes-setup [--port 19280] [--model claude-sonnet-4-6] [--config <path>]
  const args = process.argv.slice(3);
  const opt = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    return args[i + 1];
  };
  const port = Number(opt('--port') ?? '19280');
  const model = opt('--model');
  const configPath = opt('--config');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error('Invalid --port. Must be between 1024 and 65535.');
    process.exit(1);
  }
  const { runHermesSetup } = await import('../dist/hermes-setup.js');
  console.log('Byoky Bridge — Hermes setup\n');
  try {
    const result = runHermesSetup({ port, model, configPath });
    if (result.alreadyConfigured) {
      console.log(`✓ ${result.configPath} already routes through the bridge. Nothing to do.`);
    } else {
      console.log(`Patched ${result.configPath}:`);
      for (const c of result.changes) console.log(`  • ${c}`);
      if (result.backupPath) console.log(`\nBackup written to ${result.backupPath}`);
      console.log('\nSmoke-test:');
      console.log('  hermes chat -q "ping" -Q');
    }
    process.exit(0);
  } catch (e) {
    console.error(`✗ ${(e && e.message) ? e.message : String(e)}`);
    process.exit(1);
  }
} else if (!command || command === 'host') {
  // Native messaging host mode (called by browser)
  await import('../dist/host.js');
} else {
  console.log(USAGE);
}
