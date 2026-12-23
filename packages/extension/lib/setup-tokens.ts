import { isRetired, type Credential } from '@byoky/core';
import type { WalletStorage, WalletUpgradeOptions } from './wallet-upgrade';

/**
 * Claude setup tokens, which Byoky used until 1.3.0. Anthropic's terms don't
 * let an app use or keep one for its users, so none is accepted, and those
 * already stored are deleted.
 */

/** What the user is told who tries to add one. */
export const SETUP_TOKEN_REFUSED = 'This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic\'s terms don\'t allow it. Use an API key from platform.claude.com.';

export function isSetupToken(secret: string): boolean {
  return secret.trimStart().startsWith('sk-ant-oat');
}

/**
 * Delete the stored tokens. Their entries stay without a secret: routing
 * still finds them, serves nothing, and says why (core's resolveRoute).
 * Takes no password. Resolves to whether there was anything to delete.
 */
export async function deleteSetupTokens(
  storage: WalletStorage,
  { exclusive = (fn) => fn() }: WalletUpgradeOptions = {},
): Promise<boolean> {
  return exclusive(async () => {
    const { credentials } = await storage.get(['credentials']);
    if (!Array.isArray(credentials)) return false;
    const stored = credentials as Credential[];
    const kept = stored.map((c) => (c && isRetired(c) ? withoutSecrets(c) : c));
    if (kept.every((c, i) => c === stored[i])) return false;
    await storage.set({ credentials: kept });
    return true;
  });
}

/** `entry` with only what the wallet shows of it; the same object when that is all it has. */
function withoutSecrets(entry: Credential): Credential {
  const { id, providerId, label, createdAt, lastUsedAt } = entry;
  const shown = { id, providerId, label, authMethod: 'oauth' as const, createdAt, ...(lastUsedAt !== undefined ? { lastUsedAt } : {}) };
  return Object.keys(entry).every((field) => field in shown) ? entry : shown;
}
