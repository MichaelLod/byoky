// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { bg, mount, run, typeInto, buttonByText, type Mounted } from './helpers/popup-harness';
import { SETUP_TOKEN_REFUSED } from '../lib/setup-tokens';

type Store = typeof import('../entrypoints/popup/store');
let useWalletStore: Store['useWalletStore'];
let App: typeof import('../entrypoints/popup/App').default;
let initial: ReturnType<Store['useWalletStore']['getState']>;

beforeAll(async () => {
  ({ useWalletStore } = await import('../entrypoints/popup/store'));
  App = (await import('../entrypoints/popup/App')).default;
  initial = useWalletStore.getState();
});

let view: Mounted | null = null;

beforeEach(() => {
  bg.reset();
  useWalletStore.setState(initial, true);
  document.body.innerHTML = '';
});

afterEach(() => {
  view?.unmount();
  view = null;
});

async function openForm() {
  view = await mount(App);
  await run(() => useWalletStore.getState().openModal('add-credential'));
  return view.container;
}

const save = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[type=submit]')!;
async function fill(c: HTMLElement, selector: string, value: string) {
  typeInto(c.querySelector<HTMLInputElement>(selector)!, value);
  await run(() => {});
}

describe('add-credential Save says when it can work (F123)', () => {
  it('stays disabled without a label, and the label is required', async () => {
    const c = await openForm();
    expect(c.querySelector<HTMLInputElement>('#label')!.required).toBe(true);
    await fill(c, '#apiKey', 'sk-ant-api03-x');
    expect(save(c).disabled).toBe(true);
    await fill(c, '#label', '  ');
    expect(save(c).disabled).toBe(true);
    await fill(c, '#label', 'Personal');
    expect(save(c).disabled).toBe(false);
  });

  it('stays disabled without a key, except for a local server', async () => {
    const c = await openForm();
    await fill(c, '#label', 'Personal');
    expect(save(c).disabled).toBe(true);
    await fill(c, '#provider', 'ollama');
    expect(c.querySelector<HTMLInputElement>('#baseUrl')!.value).toBe('http://localhost:11434');
    expect(save(c).disabled).toBe(false);
    expect(c.querySelector<HTMLTextAreaElement>('#apiKey')!.required).toBe(false);
  });

  it('needs the endpoint for Azure', async () => {
    const c = await openForm();
    await fill(c, '#provider', 'azure_openai');
    await fill(c, '#label', 'Azure');
    await fill(c, '#apiKey', 'abc');
    expect(save(c).disabled).toBe(true);
    await fill(c, '#baseUrl', 'https://r.openai.azure.com');
    expect(save(c).disabled).toBe(false);
  });

  it('drops a stale error once the form is edited', async () => {
    bg.handlers.addCredential = () => ({ error: 'Base URL must use https://' });
    const c = await openForm();
    await fill(c, '#provider', 'azure_openai');
    await fill(c, '#label', 'Azure');
    await fill(c, '#apiKey', 'abc');
    await fill(c, '#baseUrl', 'http://bad.example');
    await run(() => save(c).click());
    expect(c.querySelector('.error')?.textContent).toBe('Base URL must use https://');

    await fill(c, '#baseUrl', '');
    expect(c.querySelector('.error')).toBeNull();
    expect(save(c).disabled).toBe(true);
  });
});

describe('a Claude setup token', () => {
  it('isn\'t offered, and the wallet says why it refuses one', async () => {
    bg.handlers.addCredential = () => ({ error: SETUP_TOKEN_REFUSED });
    const c = await openForm();
    expect(c.querySelector<HTMLSelectElement>('#provider')!.value).toBe('anthropic');
    expect(c.textContent).not.toMatch(/setup token|subscription/i);
    await fill(c, '#label', 'Plan');
    await fill(c, '#apiKey', 'sk-ant-oat01-x');
    await run(() => save(c).click());
    expect(c.querySelector('.error')?.textContent).toBe(SETUP_TOKEN_REFUSED);
    expect(c.querySelector('#apiKey')!.getAttribute('aria-invalid')).toBe('true');
  });

  const card = async (others: object[]) => {
    bg.state.credentials = [{ id: 't1', providerId: 'anthropic', label: 'Claude Max', authMethod: 'oauth', createdAt: 1 }, ...others];
    view = await mount(App);
    return view.container.querySelector<HTMLElement>('.credential-card')!;
  };
  const KEY = { id: 'a1', providerId: 'openai', label: 'GPT', authMethod: 'api_key', createdAt: 2 };

  it('from an earlier version is shown as no longer supported, with the way on', async () => {
    const old = await card([KEY]);
    expect(old.textContent).toContain('No longer supported');
    expect(old.textContent).toContain('Byoky no longer supports Claude subscriptions');
    expect(old.querySelector('.credential-usage-open')).toBeNull();
    expect(view!.container.textContent).toContain('1 key');
    await run(() => buttonByText(old, 'Add API key')!.click());
    expect(view!.container.querySelector<HTMLSelectElement>('#provider')!.value).toBe('anthropic');
  });

  it.each([
    ['other keys', [KEY], 'will use the other keys in this wallet, which may cost money'],
    ['no other key', [], 'have no key then'],
  ])('is removed only after a question that fits a wallet with %s', async (_name, others, says) => {
    const old = await card(others);
    await run(() => buttonByText(old, 'Remove')!.click());
    expect(old.textContent).toContain(says);
    expect(bg.actions()).not.toContain('removeCredential');
    await run(() => [...old.querySelectorAll('button')].filter((b) => b.textContent === 'Remove').at(-1)!.click());
    expect(bg.payloads('removeCredential')).toEqual([{ id: 't1' }]);
  });
});
