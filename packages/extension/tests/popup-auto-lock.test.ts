// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { bg, mount, run, typeInto, buttonByText, type Mounted } from './helpers/popup-harness';

// Settings > Security: the auto-lock time, and the password a longer one takes.

type Store = typeof import('../entrypoints/popup/store');
let useWalletStore: Store['useWalletStore'];
let App: typeof import('../entrypoints/popup/App').default;
let initial: ReturnType<Store['useWalletStore']['getState']>;

beforeAll(async () => {
  ({ useWalletStore } = await import('../entrypoints/popup/store'));
  App = (await import('../entrypoints/popup/App')).default;
  initial = useWalletStore.getState();
});

const PASSWORD = 'correct horse battery staple';
let view: Mounted | null = null;
/** What the fake background has stored. */
let minutes: number;

beforeEach(async () => {
  bg.reset();
  useWalletStore.setState(initial, true);
  document.body.innerHTML = '';
  minutes = 20;
  bg.handlers.getAutoLock = () => ({ minutes });
  // Like setAutoLock in background.ts: longer takes the password.
  bg.handlers.setAutoLock = (p: { minutes: number; password?: string }) => {
    if (p.minutes > minutes && !p.password) return { error: 'Enter your wallet password to lock later', passwordRequired: true };
    if (p.minutes > minutes && p.password !== PASSWORD) return { error: 'Incorrect wallet password' };
    minutes = p.minutes;
    return { success: true, minutes };
  };
  view = await mount(App);
  await run(() => useWalletStore.getState().navigate('settings'));
});

afterEach(() => {
  view?.unmount();
  view = null;
});

const select = () => view!.container.querySelector<HTMLSelectElement>('#auto-lock')!;
const dialog = () => view!.container.querySelector<HTMLElement>('[role=dialog]');

const choose = (value: number) => run(() => typeInto(select(), String(value)));

async function submit(password: string) {
  typeInto(dialog()!.querySelector<HTMLInputElement>('input[type=password]')!, password);
  await run(() => {});
  await run(() => dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
}

describe('the auto-lock time in Settings', () => {
  it('shows the current time among the four offered', () => {
    expect(view!.container.querySelector('label[for=auto-lock]')?.textContent).toBe('Lock after');
    expect([...select().options].map((o) => o.textContent)).toEqual(['5 minutes', '20 minutes', '1 hour', '4 hours']);
    expect(select().value).toBe('20');
  });

  it('sets a shorter time right away', async () => {
    await choose(5);
    expect(dialog()).toBeNull();
    expect(bg.payloads('setAutoLock')).toEqual([{ minutes: 5 }]);
    expect(select().value).toBe('5');
  });

  it('asks for the password before a longer time', async () => {
    await choose(240);
    expect(dialog()?.textContent).toContain('4 hours');
    // Nothing has changed yet, and the form is what counts as in use.
    expect(select().value).toBe('20');
    expect(minutes).toBe(20);
    expect(useWalletStore.getState().formsInUse).toBe(1);

    await submit(PASSWORD);
    expect(bg.payloads('setAutoLock').at(-1)).toEqual({ minutes: 240, password: PASSWORD });
    expect(dialog()).toBeNull();
    expect(select().value).toBe('240');
    expect(useWalletStore.getState().formsInUse).toBe(0);
  });

  it('keeps the time and says so when the password is wrong', async () => {
    await choose(60);
    await submit('not it');
    expect(dialog()!.querySelector('[role=alert]')?.textContent).toBe('Incorrect wallet password');
    const input = dialog()!.querySelector<HTMLInputElement>('input[type=password]')!;
    expect(input.value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(select().value).toBe('20');
    expect(minutes).toBe(20);
  });

  it('Cancel leaves the time as it was', async () => {
    await choose(60);
    await run(() => buttonByText(dialog()!, 'Cancel')!.click());
    expect(dialog()).toBeNull();
    expect(select().value).toBe('20');
    expect(minutes).toBe(20);
  });

  it('counts a lockout down in the dialog', async () => {
    bg.handlers.setAutoLock = (p: { password?: string }) => p.password
      ? { error: 'Too many attempts. Try again in 60s', lockedUntil: Date.now() + 60_000 }
      : { error: 'Enter your wallet password to lock later', passwordRequired: true };
    await choose(60);
    await submit('wrong');
    expect(dialog()!.querySelector('.error')?.textContent).toMatch(/^Too many attempts. Try again in (60|59)s$/);
    expect(dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);
    // The unlock and export forms count the same one down.
    expect(useWalletStore.getState().lockedUntil).toBeGreaterThan(Date.now());
  });

  it('says why a shorter time was refused', async () => {
    bg.handlers.setAutoLock = () => ({ error: 'Wallet is locked' });
    await choose(5);
    expect(view!.container.querySelector('#auto-lock-error')?.textContent).toBe('Wallet is locked');
    expect(select().value).toBe('20');
  });
});
