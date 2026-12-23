import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  startBackground,
  walletStorage,
  senderFor,
  PASSWORD,
  type Harness,
} from './helpers/background-harness';

// The auto-lock time the user chooses (openspec: wallet-unlock). The idle
// timer runs on fake timers; storage and WebCrypto stay real.

const MINUTE = 60_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function wallet(extra: Record<string, unknown> = {}, opts: { firefox?: boolean } = {}): Promise<Harness> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const h = await startBackground({
    local: await walletStorage([{ id: 'a1', providerId: 'anthropic', key: 'sk-ant-1' }], extra),
    ...opts,
  });
  expect((await h.unlock()).success).toBe(true);
  return h;
}

const unlocked = async (h: Harness) => (await h.internal('isUnlocked')).unlocked as boolean;

/** Locks after exactly this many idle minutes, not a second sooner. */
async function expectLocksAfter(h: Harness, minutes: number) {
  await vi.advanceTimersByTimeAsync(minutes * MINUTE - 1_000);
  expect(await unlocked(h)).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await unlocked(h)).toBe(false);
}

describe('background: auto-lock time', () => {
  it('is 20 minutes for a wallet that never chose, as before', async () => {
    const h = await wallet();
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
    await expectLocksAfter(h, 20);
  });

  it('locks after 5 idle minutes once the user picks that, without a password', async () => {
    const h = await wallet();
    expect(await h.internal('setAutoLock', { minutes: 5 })).toEqual({ success: true, minutes: 5 });
    expect(h.local.data.autoLockMinutes).toBe(5);
    await expectLocksAfter(h, 5);
  });

  it('applies a stored choice from the start, also without session storage (Firefox)', async () => {
    const h = await wallet({ autoLockMinutes: 5 }, { firefox: true });
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 5 });
    await expectLocksAfter(h, 5);
  });

  it.each([
    ['a long time', 100_000],
    ['zero', 0],
    ['a listed number as text', '240'],
    ['infinity-like null', null],
    ['an object', { minutes: 240 }],
  ])('treats a tampered value as the default: %s', async (_name, stored) => {
    const h = await wallet({ autoLockMinutes: stored });
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
    await expectLocksAfter(h, 20);
  });

  it('refuses to set a time that is not offered, even with the password', async () => {
    const h = await wallet();
    for (const minutes of [0, 15, 241, '60', undefined]) {
      expect((await h.internal('setAutoLock', { minutes, password: PASSWORD })).error).toBeTruthy();
    }
    expect(h.local.data.autoLockMinutes).toBeUndefined();
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
  });

  it('takes the master password to make the time longer', async () => {
    const h = await wallet();
    const refused = await h.internal('setAutoLock', { minutes: 60 });
    expect(refused).toMatchObject({ passwordRequired: true });
    expect(refused.success).toBeUndefined();
    expect((await h.internal('setAutoLock', { minutes: 60, password: 'wrong' })).error).toBe('Incorrect wallet password');
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
    expect(h.local.data.autoLockMinutes).toBeUndefined();

    expect(await h.internal('setAutoLock', { minutes: 60, password: PASSWORD })).toEqual({ success: true, minutes: 60 });
    await expectLocksAfter(h, 60);
  });

  it('counts wrong passwords there towards the unlock lockout', async () => {
    const h = await wallet();
    for (let i = 0; i < 4; i++) await h.internal('setAutoLock', { minutes: 60, password: `wrong ${i}` });
    const fifth = await h.internal('setAutoLock', { minutes: 60, password: 'wrong 5' });
    expect(fifth.error).toMatch(/Too many attempts/);
    expect(fifth.lockedUntil).toBeGreaterThan(Date.now());
    // Even the right one, while the lockout lasts, here and on the unlock screen.
    expect((await h.internal('setAutoLock', { minutes: 60, password: PASSWORD })).error).toMatch(/Too many attempts/);
    await h.internal('lock');
    expect((await h.unlock()).error).toMatch(/Too many attempts/);
  });

  it('a restarted worker uses the chosen time', async () => {
    const h = await wallet();
    await h.internal('setAutoLock', { minutes: 5 });
    const idleFor = (minutes: number) => ({ ...h.session!.data, _lastActivity: Date.now() - minutes * MINUTE });

    const idledOut = await startBackground({ local: h.local.data, session: idleFor(6) });
    expect(await unlocked(idledOut)).toBe(false);

    const longer = await startBackground({ local: { ...h.local.data, autoLockMinutes: 240 }, session: idleFor(200) });
    expect(await unlocked(longer)).toBe(true);
    await expectLocksAfter(longer, 40);

    const tampered = await startBackground({ local: { ...h.local.data, autoLockMinutes: 9_999 }, session: idleFor(21) });
    expect(await unlocked(tampered)).toBe(false);
  });

  it('goes back to the default when the wallet is reset', async () => {
    const h = await wallet();
    await h.internal('setAutoLock', { minutes: 240, password: PASSWORD });
    await h.internal('resetWallet');
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
    expect(h.local.data.autoLockMinutes).toBeUndefined();
  });

  it('needs the unlocked wallet, and no web page can reach it', async () => {
    const h = await wallet();
    expect(await h.internal('setAutoLock', { minutes: 5 }, senderFor('https://app.example'))).toBeUndefined();
    await h.internal('lock');
    expect((await h.internal('setAutoLock', { minutes: 5 })).error).toBe('Wallet is locked');
    expect(await h.internal('getAutoLock')).toEqual({ minutes: 20 });
  });
});
