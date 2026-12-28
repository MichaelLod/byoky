// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { bg, mount, run, typeInto, buttonByText, type Mounted } from './helpers/popup-harness';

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

interface FakeApproval { id: string; appOrigin: string; providers: unknown; timestamp: number }

function approval(id: string, appOrigin: string, providers: unknown = [{ id: 'anthropic', required: false }]): FakeApproval {
  return { id, appOrigin, providers, timestamp: 1 };
}

/** The background's approve/reject: drop the request from the queue. */
function resolveQueued() {
  const drop = (p: { approvalId: string }) => {
    const before = bg.state.approvals.length;
    bg.state.approvals = (bg.state.approvals as FakeApproval[]).filter((a) => a.id !== p.approvalId);
    return before === bg.state.approvals.length
      ? { success: false, error: 'Approval not found' }
      : { success: true };
  };
  bg.handlers.approveConnect = drop;
  bg.handlers.rejectConnect = drop;
}

function trustBox(container: HTMLElement) {
  return container.querySelector<HTMLInputElement>('.approval-trust input[type=checkbox]')!;
}

beforeEach(() => {
  bg.reset();
  bg.state.credentials = [{ id: 'c1', providerId: 'anthropic', label: 'Personal', authMethod: 'api_key', createdAt: 1 }];
  useWalletStore.setState(initial, true);
  document.body.innerHTML = '';
  resolveQueued();
});

afterEach(() => {
  view?.unmount();
  view = null;
});

describe('trust checkbox is per request (F011)', () => {
  it('does not carry a tick over to the next queued origin after approve', async () => {
    bg.state.approvals = [approval('a1', 'http://127.0.0.1:5173'), approval('a2', 'http://localhost:3000')];
    view = await mount(App);
    const { container } = view;
    expect(useWalletStore.getState().currentPage).toBe('approval');

    await run(() => trustBox(container).click());
    expect(trustBox(container).checked).toBe(true);
    await run(() => buttonByText(container, 'Approve')!.click());

    expect(bg.payloads('approveConnect')[0]).toEqual({ approvalId: 'a1', trust: true });
    expect(container.querySelector('.approval-full-origin')?.textContent).toBe('http://localhost:3000');
    expect(trustBox(container).checked).toBe(false);

    await run(() => buttonByText(container, 'Approve')!.click());
    expect(bg.payloads('approveConnect')[1]).toEqual({ approvalId: 'a2', trust: false });
  });

  it('does not carry a tick over after reject either', async () => {
    bg.state.approvals = [approval('a1', 'http://127.0.0.1:5173'), approval('a2', 'http://localhost:3000')];
    view = await mount(App);
    const { container } = view;
    await run(() => trustBox(container).click());
    await run(() => buttonByText(container, 'Reject')!.click());
    expect(container.querySelector('.approval-full-origin')?.textContent).toBe('http://localhost:3000');
    expect(trustBox(container).checked).toBe(false);
  });
});

describe('approval headline names the full origin (F093)', () => {
  it('keeps the port and flags plain http', async () => {
    bg.state.approvals = [approval('a1', 'http://example.com:8080')];
    view = await mount(App);
    const { container } = view;
    expect(container.querySelector('.approval-origin')?.textContent).toBe('example.com:8080');
    expect(container.querySelector('.result-tag.alarm')?.textContent?.trim()).toBe('Not secure');
  });

  it('does not flag a loopback app', async () => {
    bg.state.approvals = [approval('a1', 'http://localhost:3000')];
    view = await mount(App);
    expect(view.container.querySelector('.approval-origin')?.textContent).toBe('localhost:3000');
    expect(view.container.querySelector('.result-tag.alarm')).toBeNull();
  });
});

describe('a plain-http site can\'t be trusted (F035)', () => {
  it('offers no Trust checkbox, says why, and approves without trust', async () => {
    bg.state.approvals = [approval('a1', 'http://insecure.example')];
    view = await mount(App);
    const { container } = view;
    expect(container.querySelector('.approval-trust')).toBeNull();
    expect(container.querySelector('.approval-trust-note')?.textContent).toContain("can't be trusted");
    await run(() => buttonByText(container, 'Approve')!.click());
    expect(bg.payloads('approveConnect')).toEqual([{ approvalId: 'a1', trust: false }]);
  });

  it.each(['https://app.example', 'http://localhost:3000', 'http://127.0.0.1:5173'])('offers it for %s', async (origin) => {
    bg.state.approvals = [approval('a1', origin)];
    view = await mount(App);
    expect(trustBox(view.container)).not.toBeNull();
    expect(view.container.querySelector('.approval-trust-note')).toBeNull();
  });
});

describe('a malformed request or record does not blank the popup (F076)', () => {
  // React reports errors caught by a boundary on the console.
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['an object id', [{ id: {} }]],
    ['a null entry', [null]],
    ['a string list', 'abc'],
    ['a number id', [{ id: 123 }]],
  ])('shows a request whose providers have %s', async (_label, providers) => {
    bg.state.approvals = [approval('a1', 'https://evil.example', providers)];
    view = await mount(App);
    const { container } = view;
    expect(container.querySelector('.approval-origin')?.textContent).toBe('evil.example');
    expect(buttonByText(container, 'Reject')).toBeDefined();
  });

  it('falls back to Reject and Lock when the approval page still throws', async () => {
    // appOrigin comes from the background, so this can't happen today; it
    // stands in for any render error on the approval page.
    bg.state.approvals = [{ id: 'a1', appOrigin: {}, providers: [], timestamp: 1 }];
    view = await mount(App);
    const { container } = view;
    expect(container.querySelector('.logo')).not.toBeNull();
    expect(container.textContent).toContain('Something went wrong showing this page.');

    await run(() => buttonByText(container, 'Reject the connection request')!.click());
    expect(bg.payloads('rejectConnect')).toEqual([{ approvalId: 'a1' }]);
    expect(useWalletStore.getState().currentPage).toBe('dashboard');
    expect(container.textContent).not.toContain('Something went wrong');
  });

  it('offers Lock when another page throws', async () => {
    bg.state.credentials = [{ id: 'c1', providerId: 'anthropic', label: { bad: true }, authMethod: 'api_key', createdAt: 1 }];
    bg.handlers.lock = () => ({ success: true });
    view = await mount(App);
    const { container } = view;
    expect(container.textContent).toContain('Something went wrong showing this page.');
    expect(buttonByText(container, 'Reject the connection request')).toBeUndefined();
    await run(() => buttonByText(container, 'Lock wallet')!.click());
    expect(bg.actions()).toContain('lock');
    expect(useWalletStore.getState().currentPage).toBe('unlock');
  });
});

describe('approval says which key will serve each provider (F092)', () => {
  function tags(container: HTMLElement) {
    return [...container.querySelectorAll('.approval-provider-row')].map((row) => [
      row.querySelector('span')?.textContent,
      row.querySelector('.result-tag')?.textContent,
    ]);
  }

  it('an anthropic-only wallet asked for openai says the Anthropic key is used', async () => {
    bg.state.approvals = [approval('a1', 'https://app.example', [{ id: 'openai' }, { id: 'anthropic' }, { id: 'ollama' }])];
    view = await mount(App);
    // A request meant for a local server is never auto-routed to a cloud
    // key (R2-01), even though Ollama speaks the OpenAI dialect.
    expect(tags(view.container)).toEqual([
      ['OpenAI', 'Uses your Anthropic key (translated)'],
      ['Anthropic', 'Key ready'],
      ['Ollama (local)', 'No key'],
    ]);
  });

  it('names a same-family swap set by the app\'s group', async () => {
    bg.state.credentials = [{ id: 'o1', providerId: 'openai', label: 'Work', authMethod: 'api_key', createdAt: 1 }];
    bg.state.groups = [
      { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
      { id: 'g1', name: 'Cheap', providerId: 'openai', createdAt: 2 },
    ];
    bg.state.appGroups = { 'https://app.example': 'g1' };
    bg.state.approvals = [approval('a1', 'https://app.example', [{ id: 'groq', required: true }])];
    view = await mount(App);
    expect(tags(view.container)).toEqual([['Groq', 'Routed to OpenAI · required']]);
  });

  it('says No key when the app\'s group binds a provider without a key', async () => {
    bg.state.groups = [
      { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
      { id: 'g1', name: 'Gemini only', providerId: 'gemini', model: 'gemini-2.5-pro', createdAt: 2 },
    ];
    bg.state.appGroups = { 'https://app.example': 'g1' };
    bg.state.approvals = [approval('a1', 'https://app.example', [{ id: 'openai' }])];
    view = await mount(App);
    // A group is explicit routing intent: no silent fallback to the Anthropic key.
    expect(tags(view.container)).toEqual([['OpenAI', 'No key']]);
  });

  // R2-10: the popup had its own copy of the routing order, in which a pin
  // that no longer resolves fell through to any key of the provider, while
  // the background (core resolveRoute) leaves the provider unavailable.
  it.each([
    ['a key that is gone', 'a-gone'],
    ['another provider\'s key', 'o1'],
  ])('says No key when the app\'s group pins %s', async (_label, credentialId) => {
    bg.state.credentials = [
      { id: 'a1', providerId: 'anthropic', label: 'Personal', authMethod: 'api_key', createdAt: 1 },
      { id: 'o1', providerId: 'openai', label: 'Work', authMethod: 'api_key', createdAt: 2 },
    ];
    bg.state.groups = [
      { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
      { id: 'g1', name: 'Pinned', providerId: 'anthropic', credentialId, createdAt: 2 },
    ];
    bg.state.appGroups = { 'https://app.example': 'g1' };
    bg.state.approvals = [approval('a1', 'https://app.example', [{ id: 'anthropic', required: true }])];
    view = await mount(App);
    expect(tags(view.container)).toEqual([['Anthropic', 'No key · required']]);
  });
});

describe('approval lists each provider once (F069)', () => {
  const rows = (container: HTMLElement) => [...container.querySelectorAll('.approval-provider-row')].map((row) => [
    row.querySelector('span')?.textContent,
    row.querySelector('.result-tag')?.textContent,
  ]);

  it('an app that names no providers sees one row per provider, not per key', async () => {
    bg.state.credentials = [
      { id: 'a1', providerId: 'anthropic', label: 'Personal', authMethod: 'api_key', createdAt: 1 },
      { id: 'a2', providerId: 'anthropic', label: 'Work', authMethod: 'api_key', createdAt: 2 },
      { id: 'o1', providerId: 'openai', label: 'Work', authMethod: 'api_key', createdAt: 3 },
    ];
    bg.state.approvals = [approval('a1', 'https://app.example', [])];
    view = await mount(App);
    expect(rows(view.container)).toEqual([['Anthropic', 'Key ready'], ['OpenAI', 'Key ready']]);
  });

  it('a provider the app names twice is one row, required if either says so', async () => {
    bg.state.approvals = [approval('a1', 'https://app.example', [
      { id: 'anthropic' }, { id: 'openai' }, { id: 'anthropic', required: true },
    ])];
    view = await mount(App);
    expect(rows(view.container)).toEqual([['Anthropic', 'Key ready · required'], ['OpenAI', 'Uses your Anthropic key (translated)']]);
  });
});

describe('approval page never dead-ends (F051)', () => {
  it.each(['sessionChanged', 'approvalsChanged', 'usageUpdated'])(
    'goes back to the dashboard when the queue empties elsewhere (%s)',
    async (action) => {
      bg.state.approvals = [approval('a1', 'https://app.example')];
      view = await mount(App);
      expect(useWalletStore.getState().currentPage).toBe('approval');
      expect(view.container.querySelector('nav')).toBeNull();

      bg.state.approvals = [];
      await bg.broadcast(action);

      expect(useWalletStore.getState().currentPage).toBe('dashboard');
      expect(view.container.querySelector('nav')).not.toBeNull();
    },
  );

  it('approving a timed-out request says it expired and offers a way back', async () => {
    bg.state.approvals = [approval('a1', 'https://app.example')];
    view = await mount(App);
    const { container } = view;
    bg.state.approvals = [];   // the background dropped it after 120 s

    await run(() => buttonByText(container, 'Approve')!.click());

    expect(useWalletStore.getState().currentPage).toBe('approval');
    expect(container.querySelector('.error')?.textContent).toBe(
      'The request from app.example expired. Ask the app to connect again.',
    );
    await run(() => buttonByText(container, 'Back to wallet')!.click());
    expect(useWalletStore.getState().currentPage).toBe('dashboard');
    expect(container.querySelector('nav')).not.toBeNull();
  });

  it('names the expired request when another one is still queued', async () => {
    bg.state.approvals = [approval('a1', 'https://first.example'), approval('a2', 'https://second.example')];
    view = await mount(App);
    const { container } = view;
    bg.state.approvals = [approval('a2', 'https://second.example')];

    await run(() => buttonByText(container, 'Approve')!.click());

    expect(container.querySelector('.error')?.textContent).toContain('The request from first.example expired');
    expect(container.querySelector('.approval-origin')?.textContent).toBe('second.example');
  });

  it('shows other approve errors as they are', async () => {
    bg.state.approvals = [approval('a1', 'https://app.example')];
    bg.handlers.approveConnect = () => ({ success: false, error: 'Wallet is locked' });
    view = await mount(App);
    await run(() => buttonByText(view!.container, 'Approve')!.click());
    expect(view.container.querySelector('.error')?.textContent).toBe('Wallet is locked');
  });

  it('rejecting a request that is already gone just moves on', async () => {
    bg.state.approvals = [approval('a1', 'https://app.example')];
    view = await mount(App);
    bg.state.approvals = [];
    await run(() => buttonByText(view!.container, 'Reject')!.click());
    expect(useWalletStore.getState().error).toBeNull();
    expect(useWalletStore.getState().currentPage).toBe('dashboard');
  });
});

describe('choosing what answers the app', () => {
  const KEYS = [
    { id: 'c1', providerId: 'anthropic', label: 'Personal', authMethod: 'api_key', createdAt: 1 },
    { id: 'o1', providerId: 'openai', label: 'GPT', authMethod: 'api_key', createdAt: 2 },
    { id: 'q1', providerId: 'deepseek', label: 'Deep', authMethod: 'api_key', createdAt: 3 },
    { id: 't1', providerId: 'openai', label: 'Old', authMethod: 'oauth', createdAt: 0 },
  ];
  const GROUPS = [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g1', name: 'Cheap', providerId: 'openai', model: 'gpt-6-luna', createdAt: 2 }];
  const field = (c: HTMLElement, label: string) => {
    const found = [...c.querySelectorAll('label')].find((l) => l.textContent === label);
    return found ? document.getElementById(found.htmlFor) as (HTMLInputElement & HTMLSelectElement) : null;
  };
  const set = async (c: HTMLElement, label: string, value: string) => { typeInto(field(c, label)!, value); await run(() => {}); };
  const routes = (c: HTMLElement) => [...c.querySelectorAll('.approval-provider-row')].map((r) => r.textContent);
  const approveButton = (c: HTMLElement) => buttonByText(c, 'Approve')!;

  async function open(extra: Record<string, unknown> = {}) {
    bg.state.credentials = KEYS;
    bg.state.groups = GROUPS;
    bg.state.approvals = [{ ...approval('a1', 'http://127.0.0.1:19281'), ...extra }];
    view = await mount(App);
    return view.container;
  }

  it('starts with what the app asks for, and sends no choice then', async () => {
    const c = await open();
    expect([...field(c, 'Answered by')!.options].map((o) => o.textContent)).toEqual(['What the app asks for', 'Cheap · gpt-6-luna', 'A key and model…']);
    expect(field(c, 'Answered by')!.value).toBe('default');
    expect(field(c, 'Key')).toBeNull();
    await run(() => approveButton(c).click());
    expect(bg.payloads('approveConnect')).toEqual([{ approvalId: 'a1', trust: false }]);
  });

  it('shows what a group does before it is approved', async () => {
    const c = await open();
    expect(routes(c)).toEqual(['AnthropicKey ready']);
    await set(c, 'Answered by', 'g1');
    expect(routes(c)).toEqual(['AnthropicUses your OpenAI key (translated)']);
    await run(() => approveButton(c).click());
    expect(bg.payloads('approveConnect')).toEqual([{ approvalId: 'a1', trust: false, answer: { groupId: 'g1' } }]);
  });

  it('takes a key and a model, and waits for a model where there is no default', async () => {
    const c = await open();
    await set(c, 'Answered by', '');
    expect([...field(c, 'Key')!.options].map((o) => o.value)).toEqual(['c1', 'o1', 'q1']);
    await set(c, 'Key', 'q1');
    const needsModel = c.textContent!.includes('Choose a model');
    expect(approveButton(c).disabled).toBe(needsModel);
    expect(needsModel).toBe(true);
    await set(c, 'Model', 'deepseek-chat');
    expect(c.textContent).not.toContain('Choose a model');
    await run(() => approveButton(c).click());
    expect(bg.payloads('approveConnect')).toEqual([{ approvalId: 'a1', trust: false, answer: { credentialId: 'q1', model: 'deepseek-chat' } }]);
  });

  it('has the model an app proposes chosen, with its key', async () => {
    const c = await open({ suggestedModel: 'openai/gpt-5.5' });
    expect(c.textContent).toContain('It asks to be answered by gpt-5.5 from OpenAI. That is up to you.');
    expect([field(c, 'Answered by')!.value, field(c, 'Key')!.value, field(c, 'Model')!.value]).toEqual(['', 'o1', 'gpt-5.5']);
    expect(routes(c)).toEqual(['AnthropicUses your OpenAI key (translated)']);
    await set(c, 'Answered by', 'default');
    await run(() => approveButton(c).click());
    expect(bg.payloads('approveConnect')).toEqual([{ approvalId: 'a1', trust: false }]);
  });

  it.each([
    ['gemini-4-carbon', 'you have no key for Google Gemini'],
    ['who-knows', 'a model Byoky doesn\'t know'],
  ])('says when it can\'t have it: %s', async (suggestedModel, says) => {
    const c = await open({ suggestedModel });
    expect(c.textContent).toContain(says);
    expect(field(c, 'Answered by')!.value).toBe('default');
  });

  describe('names what steps in when the key can\'t answer', () => {
    const LOCAL = { id: 'l1', providerId: 'ollama', label: 'Mac', authMethod: 'api_key', createdAt: 4 };
    const OWN = { id: 'g2', name: 'Claude Code', providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5', backup: { providerId: 'anthropic', credentialId: 'c1', model: 'claude-opus-5-5' }, createdAt: 3 };
    async function openOwn(extra: Record<string, unknown> = {}, keys = KEYS) {
      bg.state.credentials = [...keys, LOCAL];
      bg.state.groups = [...GROUPS, OWN];
      bg.state.appGroups = { 'http://127.0.0.1:19281': 'g2' };
      bg.state.approvals = [{ ...approval('a1', 'http://127.0.0.1:19281'), ...extra }];
      view = await mount(App);
      return view.container;
    }

    it('in its group, and with another key', async () => {
      const c = await openOwn();
      expect(c.textContent).toContain('Backup: Personal (claude-opus-5-5)');
      await set(c, 'Answered by', 'g1');
      expect(c.textContent).not.toContain('Personal (claude-opus-5-5)');
      await set(c, 'Answered by', '');
      await set(c, 'Key', 'q1');
      expect(c.textContent).toContain('Backup: Personal (claude-opus-5-5)');
    });

    it('and that a cloud backup goes with a model on the computer', async () => {
      const c = await openOwn({ suggestedModel: 'ollama/qwen3:8b' });
      expect(field(c, 'Key')!.value).toBe('l1');
      expect(c.textContent).toContain('Its backup, Personal (claude-opus-5-5), is removed, so that prompts stay on this device.');
    });

    it('also when the backup\'s key is gone', async () => {
      const c = await openOwn({ suggestedModel: 'ollama/qwen3:8b' }, KEYS.filter((k) => k.id !== 'c1'));
      expect(c.textContent).toContain('Its backup is removed, so that prompts stay on this device.');
    });
  });

  it('doesn\'t choose a proposal again that the user has answered', async () => {
    const c = await open({ suggestedModel: 'openai/gpt-5.5', suggestionAnswered: true });
    expect(field(c, 'Answered by')!.value).toBe('default');
  });

  it('says that an app proposes a model to a wallet with no key at all', async () => {
    bg.state.credentials = [];
    bg.state.groups = [GROUPS[0]];
    bg.state.approvals = [{ ...approval('a1', 'https://a.example'), suggestedModel: 'gpt-5.5' }];
    view = await mount(App);
    expect(view.container.textContent).toContain('you have no key for OpenAI');
    expect(field(view.container, 'Answered by')).toBeNull();
  });

  it('isn\'t there for a wallet with neither a key nor a group', async () => {
    bg.state.credentials = [KEYS[3]];
    bg.state.groups = [GROUPS[0]];
    bg.state.approvals = [approval('a1', 'https://a.example')];
    view = await mount(App);
    expect(field(view.container, 'Answered by')).toBeNull();
  });
});

describe('two refreshes at once', () => {
  it('show what the later one found, also when it is done first', async () => {
    bg.state.approvals = [];
    view = await mount(App);
    let finishFirst!: () => void;
    bg.handlers.getPendingApprovals = () => new Promise((resolve) => {
      finishFirst = () => resolve({ approvals: [approval('a1', 'https://app.example')] });
    });
    const first = useWalletStore.getState().refreshData();
    delete bg.handlers.getPendingApprovals;
    await run(() => useWalletStore.getState().refreshData());
    expect(useWalletStore.getState().pendingApprovals).toEqual([]);
    finishFirst();
    await run(() => first);
    expect(useWalletStore.getState().pendingApprovals).toEqual([]);
  });
});
