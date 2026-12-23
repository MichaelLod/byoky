/**
 * Security invariant tests.
 *
 * These tests codify the security properties established during the audit.
 * If any of these fail, a security regression has been introduced.
 *
 * They read source text, which a comment or a dead branch can satisfy. The
 * background's behaviour (lockout, lock, origin binding, allowances,
 * approvals) is tested by running it: packages/extension/tests/background*.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');

function readFile(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf-8');
}

describe('security invariants', () => {
  describe('content script', () => {
    const content = readFile('packages/extension/entrypoints/content.ts');

    it('uses exact hostname match for localhost (not startsWith)', () => {
      expect(content).not.toContain("startsWith('http://localhost')");
      expect(content).not.toContain('startsWith("http://localhost")');
      expect(content).toContain("hostname !== 'localhost'");
    });

    it('blocks IPv6 loopback bypass', () => {
      expect(content).toContain("[::1]");
    });

    it('validates proxy request message structure before forwarding', () => {
      expect(content).toContain("typeof data.requestId !== 'string'");
      expect(content).toContain("typeof data.sessionKey !== 'string'");
      expect(content).toContain("typeof data.url !== 'string'");
    });

    it('validates connect message structure before forwarding', () => {
      expect(content).toContain("typeof data.id !== 'string'");
    });

    it('has an action allowlist for BYOKY_INTERNAL_FROM_PAGE', () => {
      expect(content).toContain('ALLOWED_PAGE_ACTIONS');
    });

    it('allowlist does not include sensitive actions', () => {
      const match = content.match(/ALLOWED_PAGE_ACTIONS\s*=\s*\[([^\]]+)\]/);
      expect(match).not.toBeNull();
      const actions = match![1];
      expect(actions).not.toContain('unlock');
      expect(actions).not.toContain('lock');
      expect(actions).not.toContain('encryptValue');
      expect(actions).not.toContain('decryptValue');
      expect(actions).not.toContain('getCredentials');
      expect(actions).not.toContain('getSessions');
      expect(actions).not.toContain('addCredential');
      expect(actions).not.toContain('removeCredential');
      expect(actions).not.toContain('setupWallet');
      expect(actions).not.toContain('exportVault');
      expect(actions).not.toContain('importVault');
      expect(actions).not.toContain('approveConnect');
      expect(actions).not.toContain('rejectConnect');
      expect(actions).not.toContain('revokeSession');
      expect(actions).not.toContain('setAllowance');
      expect(actions).not.toContain('removeAllowance');
    });
  });

  describe('background script', () => {
    const bg = readFile('packages/extension/entrypoints/background.ts');

    it('imports validateProxyUrl', () => {
      expect(bg).toContain('validateProxyUrl');
    });

    it('calls validateProxyUrl before fetch with API keys', () => {
      // Every fetch that injects API keys must be preceded by validateProxyUrl.
      // The proxy paths fetch `translatedUrl`: the validated request URL, or
      // the destination URL built by rewriteProxyUrl.
      const fetchCalls = bg.match(/await fetch\((msg\.url|url|translatedUrl),/g) || [];
      expect(fetchCalls.length).toBeGreaterThan(0);
      const validateCalls = bg.match(/validateProxyUrl/g) || [];
      expect(validateCalls.length).toBeGreaterThanOrEqual(fetchCalls.length);
    });

    it('uses deny-by-default for the proxy port origin', () => {
      // A missing origin must deny rather than fall through, and the check
      // must be the whole condition (not `if (x && (...))`).
      expect(bg).toMatch(/\bif \(!portOrigin \|\| portOrigin !== session\.appOrigin\) \{/);
      expect(bg).not.toMatch(/portOrigin && portOrigin !== session\.appOrigin/);
    });

    it('takes the app origin from the browser-set sender, never from the message', () => {
      // Extension pages used to be able to declare an `appOrigin` on behalf
      // of an iframe they hosted. Nothing hosts apps any more, so no message
      // field may override the sender's origin.
      expect(bg).not.toContain('resolveAppOrigin');
      expect(bg).not.toContain('msg.appOrigin');
      expect(bg).not.toContain('message.appOrigin');
    });

    it('derives sender origins from the sending frame, never the top-level tab', () => {
      // sender.tab.url is the page embedding an iframe; using it would let
      // a frame act with its parent's origin.
      expect(bg).not.toMatch(/tab\??\.url/);
      expect(bg).toContain('const portOrigin = senderOrigin(port.sender);');
      const fn = bg.slice(bg.indexOf('function senderOrigin'), bg.indexOf('function resolveOrigin'));
      expect(fn).toContain('sender.url');
      expect(fn).toContain("origin !== 'null'");
    });

    it('only sends session notifications to frames of the session origin', () => {
      // Notifications carry the session key.
      expect(bg).not.toMatch(/for \(const port of notifyPorts\)/);
      const notify = bg.slice(bg.indexOf('function notifyOrigin'), bg.indexOf('function broadcastRevocation'));
      expect(notify).toContain('if (portOrigin !== origin) continue;');
      expect(bg).toContain("notifyOrigin(session.appOrigin, { type: 'BYOKY_SESSION_REVOKED'");
      expect(bg).toContain("notifyOrigin(session.appOrigin, { type: 'BYOKY_PROVIDERS_UPDATED'");
      expect(bg.match(/type: 'BYOKY_(SESSION_REVOKED|PROVIDERS_UPDATED)'/g)).toHaveLength(2);
    });

    it('requires the caller to own the session before starting the bridge proxy', () => {
      const section = bg.slice(bg.indexOf("case 'startBridgeProxy'"), bg.indexOf("case 'startOAuth'"));
      expect(section).toContain('resolveOrigin(sender) !== bridgeSession.appOrigin');
      expect(section.indexOf('appOrigin')).toBeLessThan(section.indexOf('return startBridgeProxy('));
    });

    it('does not follow redirects on proxied provider requests', () => {
      // Injected API key headers would otherwise follow a redirect off-host.
      // Every call that carries a key: apps' and tools' in lib/upstream.ts,
      // the wallet's own (model lists) in the background.
      const calls = (src: string) => src.match(/(?<![\w.])fetch\([\s\S]*?\}\);/g) || [];
      const upstream = calls(readFile('packages/extension/lib/upstream.ts'));
      expect(upstream).toHaveLength(1);
      const own = calls(bg);
      expect(own).toHaveLength(1);
      for (const call of [...upstream, ...own]) expect(call).toContain("redirect: 'error'");
    });

    it('re-verifies the wallet password before exporting keys', () => {
      const section = bg.slice(bg.indexOf("case 'exportVault'"), bg.indexOf("case 'importVault'"));
      const verify = section.indexOf('verifyPassword(currentPassword, stored.passwordHash');
      expect(verify).toBeGreaterThan(-1);
      // Checked before any key is decrypted, and throttled like unlock.
      expect(verify).toBeLessThan(section.indexOf('exportVaultFile('));
      expect(section).toContain('passwordLockoutError()');
      expect(section).toContain('recordPasswordFailure()');
    });

    it('retired-feature storage cleanup never targets wallet data', () => {
      const list = bg.match(/RETIRED_STORAGE_KEYS = \[([\s\S]*?)\];/);
      expect(list).not.toBeNull();
      for (const key of ['credentials', 'passwordHash', 'groups', 'appGroups', 'trustedSites', 'tokenAllowances', 'requestLog']) {
        expect(list![1]).not.toContain(`'${key}'`);
      }
      // The only prefix swept is the retired cloud-sync namespace.
      expect(bg).toContain("RETIRED_STORAGE_PREFIX = 'cloudVault.'");
    });

    it('strips sessionKey from getSessions response', () => {
      // getSessions should destructure and exclude sessionKey
      expect(bg).not.toMatch(/case 'getSessions':\s*\n\s*return \{ sessions: Array\.from\(sessions\.values\(\)\) \}/);
    });

    it('guards setupWallet against already-initialized wallets', () => {
      const setupSection = bg.slice(bg.indexOf("case 'setupWallet'"));
      expect(setupSection).toContain('passwordHash');
      expect(setupSection).toContain('already initialized');
    });

    it('validates origin on BYOKY_DISCONNECT', () => {
      const disconnectSection = bg.slice(
        bg.indexOf('BYOKY_DISCONNECT'),
        bg.indexOf('BYOKY_SESSION_STATUS'),
      );
      expect(disconnectSection).toContain('appOrigin');
    });

    it('has brute-force protection on unlock', () => {
      expect(bg).toContain('unlockFailures');
      expect(bg).toContain('unlockLockedUntil');
      // Verify actual lockout behavior: 5 failures triggers lock (exactly 5,
      // not 50 or 500)
      expect(bg).toMatch(/\bunlockFailures >= 5\)/);
      // Verify lockout uses exponential backoff
      expect(bg).toContain('Math.pow(2, exponent)');
    });

    it('scopes trusted site auto-approval to allowedProviders', () => {
      expect(bg).toContain('scopeProvidersForTrust');
      expect(bg).toContain('trustedSite.allowedProviders');
      // Must NOT auto-approve without allowedProviders
      expect(bg).not.toContain("trustedSites.some((s) => s.origin === origin)");
    });

    it('stores allowedProviders when trusting a site', () => {
      expect(bg).toContain('addTrustedSite(pending.approval.appOrigin, approvedProviderIds)');
    });

    it('clears sessions on wallet lock', () => {
      const lockSection = bg.slice(bg.indexOf("case 'lock'"), bg.indexOf("case 'isUnlocked'"));
      // A statement of its own, not behind a condition.
      expect(lockSection).toMatch(/^\s*sessions\.clear\(\);$/m);
      expect(lockSection).toMatch(/^\s*forgetBridgeSessions\(\);$/m);
    });

    it('has rate limiting on connect requests with cleanup', () => {
      expect(bg).toContain('checkConnectRateLimit');
      expect(bg).toContain('CONNECT_RATE_LIMIT');
      // Must clean up stale entries to prevent memory leak
      expect(bg).toContain('connectRateLimit.delete(key)');
    });

    it('has no OAuth sign-in flow that web pages could start', () => {
      // No provider has an oauthConfig; the dormant flow was reachable from
      // localhost pages, so it's gone along with the identity permission.
      expect(bg).not.toContain("'startOAuth'");
      expect(bg).not.toContain('launchWebAuthFlow');
    });

    it('lets web pages reach only the bridge actions', () => {
      expect(bg).toContain("const ALLOWED_CONTENT_ACTIONS = ['startBridgeProxy', 'checkBridge'];");
    });

    it('only proxies inference and model-listing endpoints for apps', () => {
      const proxySection = bg.slice(bg.indexOf("if (port.name !== 'byoky-proxy') return;"), bg.indexOf('// --- Helpers ---'));
      expect(proxySection).toContain('isAllowedProxyRequest(msg.method, msg.url)');
    });

    it('aborts the upstream request when the app or tab goes away', () => {
      const proxySection = bg.slice(bg.indexOf("if (port.name !== 'byoky-proxy') return;"), bg.indexOf('// --- Helpers ---'));
      expect(proxySection).toContain('upstreamAbort.abort()');
      // Handed to the call and to the backup's, which pass it to fetch.
      expect(proxySection).toMatch(/fetchWithBackup\([^;]*upstreamAbort\.signal, use\);/);
      const upstream = readFile('packages/extension/lib/upstream.ts');
      expect(upstream).toMatch(/return fetch\(upstream\.url, \{[^}]*\bsignal \}\);/);
      expect(upstream.match(/fetchUpstream\(\w+, signal\)/g)).toHaveLength(2);
    });

    it('keeps the idle lock across service worker restarts', () => {
      expect(bg).toContain('_lastActivity');
      expect(bg).toContain('lockIfIdle()');
    });

    it('wraps credential decryption in try-catch', () => {
      const fn = bg.slice(bg.indexOf('async function decryptCredentialKey'));
      expect(fn).toContain('try {');
      expect(fn).toContain('Failed to decrypt credential');
    });

    it('binds stored credential secrets to their record', () => {
      // Secrets are only read through openCredentialSecret, which checks the
      // record binding, and unbound ones only before the 1.1.2 upgrade.
      expect(bg).not.toMatch(/\bdecrypt\(/);
      const fn = bg.slice(bg.indexOf('async function decryptCredentialKey'), bg.indexOf('async function logRequest'));
      expect(fn).toContain('openCredentialSecret(');
      expect(fn).toContain('isLegacyPasswordHash(passwordHash)');
      // New keys are sealed with the record as additional authenticated data.
      const add = bg.slice(bg.indexOf("case 'addCredential'"), bg.indexOf("case 'renameCredential'"));
      expect(add).toContain('credentialAad(');
      expect(add).not.toMatch(/encrypt\(cleanValue, masterPassword\)/);
    });

    it('only honors and writes a signed trust state (trusted sites and revocations)', () => {
      // Reads go through the MAC check; writes are re-signed.
      expect(bg).not.toMatch(/as TrustedSite\[\]/);
      expect(bg).not.toMatch(/storage\.local\.set\(\{\s*(trustedSites|revokedOrigins)/);
      const get = bg.slice(bg.indexOf('async function getTrustState'), bg.indexOf('async function updateTrustState'));
      expect(get).toContain('readTrustState(');
      expect(get).toContain('if (!key) return emptyTrustState();');
      // A refused state (forged, or older than one already seen) is dropped
      // whole (fail closed) and the user told.
      expect(get).toContain('readTrustState(await browser.storage.local.get(TRUST_STATE_KEYS), key, trustEpochHighWater)');
      expect(get).toMatch(/if \(!read\.intact\) \{\s*const epoch = nextTrustEpoch\(read\.epoch\);\s*await browser\.storage\.local\.set\(await droppedTrustState\(key, epoch\)\);/);
      const update = bg.slice(bg.indexOf('async function updateTrustState'), bg.indexOf('async function addTrustedSite'));
      expect(update).toContain('signTrustState(');
      expect(update).toContain('read.intact ? { sites: read.sites, revoked: read.revoked } : emptyTrustState()');
      // Removing a trusted site re-signs the list, so it needs the unlocked wallet.
      const remove = bg.slice(bg.indexOf("case 'removeTrustedSite'"), bg.indexOf("case 'addTrustedSite'"));
      expect(remove).toContain("if (!masterPassword) return { error: 'Wallet is locked' };");
    });

    it('decides silent trust from the verified state, revocations included', () => {
      // No revocation list restored from unverified storage at start-up.
      expect(bg).not.toContain('restoreRevokedOrigins');
      expect(bg).not.toMatch(/revokedOrigins\.(has|add|delete)\(/);
      expect(bg.match(/silentTrustFor\(trust, /g)).toHaveLength(2);
      // (A failed read trusts nothing: emptyTrustState().)
      expect(bg.match(/const trust = await getTrustState\(\);|Promise\.all\(\[\s*getTrustState\(\)\.catch\(\(\) => emptyTrustState\(\)\),[^\]]*\]\)\.then\(\(\[trust, uses\]\) =>/g)).toHaveLength(2);
      // Nor does a trusted site get the model it proposes without being asked.
      expect(bg).toContain('const trustedSite = uses === false ? undefined : silentTrustFor(trust, origin);');
      // A revocation is recorded before the app is told its session is gone.
      const revoke = bg.slice(bg.indexOf("case 'revokeSession'"), bg.indexOf("case 'checkBridge'"));
      expect(revoke.indexOf('await recordRevocation(s.appOrigin)')).toBeGreaterThan(-1);
      expect(revoke.indexOf('await recordRevocation(s.appOrigin)')).toBeLessThan(revoke.indexOf('broadcastRevocation(s)'));
    });

    it('forgets the session\'s bridges on session revocation', () => {
      const revokeSection = bg.slice(bg.indexOf("case 'revokeSession'"), bg.indexOf("case 'checkBridge'"));
      expect(revokeSection).toContain('forgetBridgeSessions(key)');
    });

    it('forgets the session\'s bridges on disconnect', () => {
      const disconnectSection = bg.slice(
        bg.indexOf('BYOKY_DISCONNECT'),
        bg.indexOf('BYOKY_SESSION_STATUS'),
      );
      expect(disconnectSection).toContain('forgetBridgeSessions(sessionKey)');
    });

    it('pins each bridge to the session key it was started for', () => {
      const start = bg.indexOf('async function handleBridgeProxyRequest');
      const bridgeHandler = bg.slice(start, bg.indexOf('\n  }\n', start));
      expect(bridgeHandler).toContain('sessionKey !== authorizedBridges.get(conn.port)');
    });

    it('checks session expiry in handleBridgeProxyRequest', () => {
      const start = bg.indexOf('async function handleBridgeProxyRequest');
      const bridgeHandler = bg.slice(start, bg.indexOf('\n  }\n', start));
      expect(bridgeHandler).toContain('session.expiresAt < Date.now()');
      // A code the bridge turns into a 401 with the reconnect hint.
      expect(bridgeHandler).toContain("code: 'bridge_session_expired'");
    });

    it('checks allowance in handleBridgeProxyRequest', () => {
      const start = bg.indexOf('async function handleBridgeProxyRequest');
      const bridgeHandler = bg.slice(start, bg.indexOf('\n  }\n', start));
      expect(bridgeHandler).toContain('checkAndReserveAllowance');
    });

    it('checks allowance and reserves in one step on the page path', () => {
      const proxySection = bg.slice(bg.indexOf("if (port.name !== 'byoky-proxy') return;"), bg.indexOf('// --- Helpers ---'));
      expect(proxySection).toContain('await checkAndReserveAllowance(');
      expect(proxySection).not.toContain('reserveTokens(');
    });

    it('validates bridge proxy providerId against session providers', () => {
      const bridgeHandler = bg.slice(bg.indexOf('handleBridgeProxyRequest'));
      expect(bridgeHandler).toContain('Provider not available in this session');
      expect(bridgeHandler).toContain('p.providerId === providerId');
    });

    it('strips query params from request log URLs', () => {
      expect(bg).toContain('parsed.search');
      expect(bg).toContain('sanitizedUrl');
      // Verify the sanitized URL replaces the original
      const logSection = bg.slice(bg.indexOf('async function logRequest'));
      expect(logSection).toContain("parsed.search = ''");
      expect(logSection).toContain('url: sanitizedUrl');
    });

    it('validates session expiry before proxying', () => {
      // Main proxy path checks session.expiresAt
      expect(bg).toContain('session.expiresAt < Date.now()');
      // And deletes expired sessions
      expect(bg).toContain('sessions.delete(msg.sessionKey)');
    });

    it('uses deny-by-default for session status origin', () => {
      const statusSection = bg.slice(bg.indexOf('BYOKY_SESSION_STATUS'), bg.indexOf('BYOKY_SESSION_USAGE'));
      expect(statusSection).toContain("statusOrigin === 'unknown'");
      // Must deny when origin is unknown, not allow
      expect(statusSection).not.toContain("statusOrigin !== 'unknown' && statusOrigin !== session.appOrigin");
    });

    it('uses deny-by-default for session usage origin', () => {
      // Find the usage handler (starts with the type check)
      const usageStart = bg.indexOf("message.type === 'BYOKY_SESSION_USAGE'");
      const usageSection = bg.slice(usageStart, usageStart + 500);
      expect(usageSection).toContain("usageOrigin === 'unknown'");
      // Must deny when origin is unknown
      expect(usageSection).not.toContain("usageOrigin !== 'unknown' && usageOrigin !== session.appOrigin");
    });

    it('does not leak raw OAuth error responses', () => {
      // Should not include raw error body from provider
      expect(bg).not.toContain('Token exchange failed: ${err}');
    });

    it('does not leak raw error messages in any proxy responses', () => {
      // No proxy/bridge error path should expose raw Error.message to clients
      expect(bg).not.toContain("code: 'PROXY_ERROR', message: (error as Error).message");
      expect(bg).not.toContain("message: response.error ||");
    });
  });

  describe('proxy-utils', () => {
    const proxyUtils = readFile('packages/core/src/proxy-utils.ts');

    it('validateProxyUrl explicitly checks for HTTPS (http allowed only for local-loopback providers)', () => {
      // The helper isAllowedProtocol enforces https by default and carves
      // out http only when the provider is in LOCAL_HTTP_PROVIDERS AND the
      // hostname is a loopback address. All three substrings must be
      // present together, or the invariant is broken.
      expect(proxyUtils).toContain("u.protocol === 'https:'");
      expect(proxyUtils).toContain('LOCAL_HTTP_PROVIDERS');
      expect(proxyUtils).toContain('isLoopbackHost');
    });

    it('never lets a credential baseUrl override a fixed-host provider', () => {
      const resolver = proxyUtils.slice(proxyUtils.indexOf('export function resolveProviderBaseUrl'));
      expect(resolver).toContain('if (!provider.requiresCustomBaseUrl) return provider.baseUrl;');
      const validator = proxyUtils.slice(proxyUtils.indexOf('export function validateProxyUrl'));
      expect(validator).toContain('resolveProviderBaseUrl(providerId, overrideBaseUrl)');
      expect(proxyUtils).not.toContain('overrideBaseUrl ?? provider.baseUrl');
      const families = readFile('packages/core/src/translate/families.ts');
      expect(families).toContain('resolveProviderBaseUrl(dstProviderId, overrideBaseUrl)');
      expect(families).not.toContain('overrideBaseUrl ?? provider.baseUrl');
    });

    it('buildHeaders normalizes keys to lowercase', () => {
      expect(proxyUtils).toContain('key.toLowerCase()');
    });

    it('sanitizes token counts to non-negative integers', () => {
      expect(proxyUtils).toContain('sanitizeTokenCounts');
      expect(proxyUtils).toContain('Math.max(0');
      expect(proxyUtils).toContain('Number.isFinite');
    });

    it('buildHeaders uses an allow-list (auth headers, host, cookie, hop-by-hop are not forwardable)', () => {
      // The allow-list must exist and gate the forwarded set.
      expect(proxyUtils).toContain('FORWARDABLE_HEADERS');
      expect(proxyUtils).toMatch(/if \(!FORWARDABLE_HEADERS\.has\(lower\)\) continue;/);
      // None of the auth-header variants may appear in the allow-list literal.
      const allowListMatch = proxyUtils.match(/const FORWARDABLE_HEADERS = new Set\(\[([\s\S]*?)\]\);/);
      expect(allowListMatch).not.toBeNull();
      const allowList = allowListMatch![1];
      expect(allowList).not.toMatch(/['"]authorization['"]/);
      expect(allowList).not.toMatch(/['"]x-api-key['"]/);
      expect(allowList).not.toMatch(/['"]api-key['"]/);
      // Hop-by-hop / smuggling vectors must not be forwardable either.
      expect(allowList).not.toMatch(/['"]host['"]/);
      expect(allowList).not.toMatch(/['"]cookie['"]/);
      expect(allowList).not.toMatch(/['"]transfer-encoding['"]/);
      expect(allowList).not.toMatch(/['"]proxy-authorization['"]/);
    });

    it('buildHeaders rejects header values containing CR/LF (header-injection guard)', () => {
      expect(proxyUtils).toContain('hasControlChars');
      expect(proxyUtils).toMatch(/code === 0x0a \|\| code === 0x0d/);
    });
  });

  describe('crypto', () => {
    const crypto = readFile('packages/core/src/crypto.ts');

    it('uses constant-time comparison for password verification', () => {
      // Must NOT use Array.every (short-circuits)
      expect(crypto).not.toContain('originalHash.every');
      // Must use XOR-reduce
      expect(crypto).toContain('result |=');
    });

    it('uses 600K PBKDF2 iterations', () => {
      expect(crypto).toContain('600_000');
    });

    it('generates fresh IV and salt per encryption', () => {
      expect(crypto).toContain('crypto.getRandomValues(new Uint8Array(SALT_LENGTH))');
      expect(crypto).toContain('crypto.getRandomValues(new Uint8Array(IV_LENGTH))');
    });

    it('sets CryptoKey as non-extractable', () => {
      // deriveKey extractable param must be false, and not caller-controllable
      expect(crypto).toMatch(/deriveKey\(\s*\{[^}]+\}[\s\S]*?false\s*,/m);
      expect(crypto).not.toContain('extractable');
    });
  });

  describe('sdk', () => {
    const sdk = readFile('packages/sdk/src/byoky.ts');
    const proxyFetch = readFile('packages/sdk/src/proxy-fetch.ts');
    const detect = readFile('packages/sdk/src/detect.ts');

    it('uses window.location.origin instead of wildcard for postMessage', () => {
      // BYOKY_* messages carry session keys and request bodies. They must
      // go to the origin resolved by resolveMessageTarget, never to '*'.
      for (const src of [sdk, proxyFetch]) {
        expect(src).not.toContain("'*'");
        expect(src).toContain('resolveMessageTarget()');
      }
      const resolver = detect.slice(detect.indexOf('export async function resolveMessageTarget'));
      expect(resolver).toContain('window.location.origin');
      // Messages only ever go to this window, never to a parent frame.
      expect(detect).not.toContain('window.parent');
    });
  });

  describe('relay', () => {
    const relayClient = readFile('packages/sdk/src/relay-client.ts');

    it('enforces TLS via URL parsing (not startsWith)', () => {
      expect(relayClient).not.toContain("startsWith('wss://')");
      expect(relayClient).toContain("parsed.protocol === 'wss:'");
      expect(relayClient).toContain("parsed.hostname === 'localhost'");
    });

    it('sends a separate relayId instead of real sessionKey', () => {
      expect(relayClient).toContain('relayId');
      expect(relayClient).toContain('sessionId: relayId');
    });

    it('validates IPv6 loopback for WebSocket URLs', () => {
      expect(relayClient).toContain("[::1]");
    });
  });

  describe('bridge proxy', () => {
    const proxy = readFile('packages/bridge/src/proxy-server.ts');

    it('has no CORS headers', () => {
      expect(proxy).not.toContain('Access-Control-Allow-Origin');
    });

    it('validates Host header against DNS rebinding', () => {
      expect(proxy).toContain("hostWithoutPort !== '127.0.0.1'");
      expect(proxy).toContain("hostWithoutPort !== 'localhost'");
    });

    it('limits request body size', () => {
      expect(proxy).toContain('MAX_BODY_SIZE');
    });

    it('limits URI length', () => {
      expect(proxy).toContain('MAX_URI_LENGTH');
      expect(proxy).toContain('URI too long');
    });

    it('limits concurrent pending requests', () => {
      expect(proxy).toContain('MAX_PENDING_REQUESTS');
    });

    it('uses crypto.randomUUID for request IDs', () => {
      expect(proxy).toContain('crypto.randomUUID()');
    });

    it('pre-validates Content-Length header before reading body', () => {
      expect(proxy).toContain("content-length");
      expect(proxy).toContain('Payload too large');
    });

    it('strips set-cookie headers from proxy responses', () => {
      expect(proxy).toContain("delete headers['set-cookie']");
    });

    it('strips auth and cookie headers from forwarded requests', () => {
      expect(proxy).toContain("'authorization'");
      expect(proxy).toContain("'cookie'");
      expect(proxy).toContain("'proxy-authorization'");
    });
  });

  describe('bridge host', () => {
    const host = readFile('packages/bridge/src/host.ts');

    it('limits native message size', () => {
      expect(host).toContain('20_971_520');
    });
  });

  describe('extension manifest', () => {
    const manifest = readFile('packages/extension/wxt.config.ts');

    it('has explicit Content Security Policy', () => {
      expect(manifest).toContain('content_security_policy');
      expect(manifest).toContain("script-src 'self'");
      expect(manifest).toContain("object-src 'self'");
    });
  });

  describe('openclaw plugin', () => {
    const plugin = readFile('packages/openclaw-plugin/src/index.ts');

    it('has no CORS headers: only its own page may call the login server', () => {
      expect(plugin).not.toContain('Access-Control-Allow-Origin');
      expect(plugin).toContain('isFromPage(req, port)');
    });

    it('limits request body size', () => {
      expect(plugin).toContain('MAX_BODY_SIZE');
    });

    it('validates provider ID in buildAuthPage', () => {
      // The id must clear the allow-list before it reaches the page, and it
      // must be serialized rather than interpolated into the HTML.
      expect(plugin).toContain('VALID_PROVIDER_IDS');
      expect(plugin).toContain('VALID_PROVIDER_IDS.has(requestProviderId)');
      expect(plugin).toMatch(/JSON\.stringify\(\[\{ id: requestProviderId/);
      // Never interpolated raw into the returned markup.
      expect(plugin).not.toMatch(/\$\{requestProviderId\}/);
    });
  });

  describe('popup isolation', () => {
    const store = readFile('packages/extension/entrypoints/popup/store.ts');

    it('does not access browser.storage.local directly', () => {
      expect(store).not.toContain('browser.storage.local');
    });

    it('does not cache plaintext passwords', () => {
      expect(store).not.toContain('cachedPassword');
      expect(store).not.toContain('masterPassword');
    });

    it('does not import encrypt or decrypt from core', () => {
      // encrypt/decrypt should only happen in background
      const importLine = store.match(/from '@byoky\/core'/)?.[0];
      expect(store).not.toMatch(/import\s*\{[^}]*\bencrypt\b[^}]*\}\s*from\s*'@byoky\/core'/);
      expect(store).not.toMatch(/import\s*\{[^}]*\bdecrypt\b[^}]*\}\s*from\s*'@byoky\/core'/);
    });
  });

  describe('web security headers', () => {
    const nextConfig = readFile('packages/web/next.config.ts');
    const middleware = readFile('packages/web/middleware.ts');
    const layout = readFile('packages/web/app/layout.tsx');

    it('sets Content-Security-Policy with a per-response script nonce', () => {
      expect(middleware).toContain("response.headers.set('Content-Security-Policy', csp)");
      // Next.js takes the nonce for its inline scripts from the request header.
      expect(middleware).toContain("requestHeaders.set('Content-Security-Policy', csp)");
      expect(middleware).toContain("`script-src 'self' 'nonce-${nonce}'`");
      expect(middleware).toContain('crypto.getRandomValues');
      // Pages must render per request for the nonce to reach them.
      expect(layout).toContain("export const dynamic = 'force-dynamic'");
    });

    it('allows no inline script without the nonce', () => {
      const scriptSrc = middleware.match(/`script-src [^`]*`/);
      expect(scriptSrc).not.toBeNull();
      expect(scriptSrc![0]).not.toContain('unsafe-inline');
      expect(scriptSrc![0]).not.toContain('unsafe-eval');
      // A second, static CSP would have to allow the inline scripts itself.
      expect(nextConfig).not.toContain('Content-Security-Policy');
    });

    it('denies framing in the CSP', () => {
      expect(middleware).toContain("\"frame-ancestors 'none'\"");
    });

    it('sets X-Content-Type-Options', () => {
      expect(nextConfig).toContain('nosniff');
    });

    it('sets X-Frame-Options', () => {
      expect(nextConfig).toContain('DENY');
    });
  });
});
