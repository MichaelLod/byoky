/**
 * Coding tools that `byoky-bridge run` starts, by the port of their approval
 * page: the address the wallet knows them by (TOOLS in the bridge's
 * run-mode.ts, which a test compares this with; the OpenClaw plugin's
 * CALLBACK_PORT). The name is shown next to the address, never instead of
 * it: another program on this computer could use the port.
 */
export const LOCAL_TOOLS: Readonly<Record<string, string>> = {
  19281: 'Claude Code',
  19282: 'OpenClaw',
  19285: 'Codex',
  19287: 'OpenCode',
  19291: 'Local program',
};

/** The tool at `url`, if it is one of them. */
export function localToolName(url: URL): string | undefined {
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return undefined;
  return Object.hasOwn(LOCAL_TOOLS, url.port) ? LOCAL_TOOLS[url.port] : undefined;
}
