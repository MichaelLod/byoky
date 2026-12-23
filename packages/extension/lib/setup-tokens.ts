import { isRetired, type Credential } from '@byoky/core';
import { openCredentialSecret, type WalletStorage, type WalletUpgradeOptions } from './wallet-upgrade';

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

/** Set once a wallet's keys have been looked through: decrypting each takes a while. */
const CHECKED_KEY = 'setupTokensChecked';

/**
 * Delete the tokens an earlier version took as Anthropic API keys, which only
 * shows once they are decrypted. Their entries stay like those above.
 * Resolves to whether there were any.
 */
export async function deleteSavedAsKeys(
  storage: WalletStorage,
  password: string,
  { exclusive = (fn) => fn() }: WalletUpgradeOptions = {},
): Promise<boolean> {
  const read = async () => {
    const { credentials, [CHECKED_KEY]: checked } = await storage.get(['credentials', CHECKED_KEY]);
    return checked === true || !Array.isArray(credentials) ? [] : credentials as Credential[];
  };
  const tokens = new Set<string>();
  const keys = (await read()).filter((c) => c?.authMethod === 'api_key' && c.providerId === 'anthropic');
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (key.authMethod !== 'api_key') continue;
    // One that can't be read can't be sent either.
    const secret = await openCredentialSecret(key, 'encryptedKey', key.encryptedKey, password, true).catch(() => '');
    if (isSetupToken(secret)) tokens.add(key.id);
  }
  return exclusive(async () => {
    const stored = await read();
    if (stored.length === 0) return false;
    await storage.set({
      ...(tokens.size > 0 ? { credentials: stored.map((c) => (tokens.has(c.id) ? withoutSecrets(c) : c)) } : {}),
      [CHECKED_KEY]: true,
    });
    return tokens.size > 0;
  });
}

/** `entry` with only what the wallet shows of it; the same object when that is all it has. */
function withoutSecrets(entry: Credential): Credential {
  const { id, providerId, label, createdAt, lastUsedAt } = entry;
  const shown = { id, providerId, label, authMethod: 'oauth' as const, createdAt, ...(lastUsedAt !== undefined ? { lastUsedAt } : {}) };
  return Object.keys(entry).every((field) => field in shown) ? entry : shown;
}
