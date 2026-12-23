// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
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
const ORIGIN = 'https://chat.example';

beforeEach(() => {
  bg.reset();
  bg.state.credentials = [{ id: 'o1', providerId: 'openai', label: 'Work', authMethod: 'api_key', createdAt: 1 }];
  bg.state.sessions = [{
    id: 's1', sessionKey: 'k', appOrigin: ORIGIN, createdAt: Date.now(), expiresAt: Date.now() + 1e6,
    providers: [{ providerId: 'openai', credentialId: 'o1', available: true, authMethod: 'api_key' }],
    requestedProviders: ['openai'],
  }];
  bg.state.groups = [
    { id: 'default', name: 'Default', providerId: '', createdAt: 1 },
    { id: 'g1', name: 'Cheap', providerId: 'cohere', model: 'command-a-03-2025', createdAt: 2 },
  ];
  bg.handlers.setAppGroup = (p: { origin: string; groupId: string }) => {
    bg.state.appGroups = { ...bg.state.appGroups, [p.origin]: p.groupId };
    return { success: true };
  };
  useWalletStore.setState(initial, true);
  document.body.innerHTML = '';
});

afterEach(() => {
  view?.unmount();
  view = null;
});

async function openConnectedApps() {
  view = await mount(App);
  await run(() => useWalletStore.getState().navigate('connected-apps'));
  return view.container;
}

const groupSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>(`select[aria-label="Group for ${ORIGIN}"]`);

describe('apps can be moved between groups without drag and drop (F055)', () => {
  it('each app card has a labelled Group select that moves the app', async () => {
    const container = await openConnectedApps();
    const select = groupSelect(container)!;
    expect(select.value).toBe('default');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Default', 'Cheap', 'A key and model…']);

    typeInto(select, 'g1');
    await run(() => {});

    expect(bg.payloads('setAppGroup')).toEqual([{ origin: ORIGIN, groupId: 'g1' }]);
    expect(groupSelect(container)!.value).toBe('g1');
  });

  it('still asks first when the target group\'s model lacks a feature the app used', async () => {
    bg.state.log = [{
      id: 'l1', sessionId: 's1', appOrigin: ORIGIN, providerId: 'openai', url: 'u', method: 'POST',
      status: 200, timestamp: Date.now(), usedCapabilities: { vision: true },
    }];
    const container = await openConnectedApps();
    typeInto(groupSelect(container)!, 'g1');
    await run(() => {});

    expect(container.textContent).toContain('Capability mismatch.');
    expect(bg.payloads('setAppGroup')).toEqual([]);
    expect(groupSelect(container)!.value).toBe('default');

    await run(() => buttonByText(container, 'Move anyway')!.click());
    expect(bg.payloads('setAppGroup')).toEqual([{ origin: ORIGIN, groupId: 'g1' }]);
  });

  // openspec model-catalog: "Unknown capabilities are shown as unknown".
  it('says it can\'t tell when Byoky doesn\'t know the group\'s model', async () => {
    bg.state.groups[1] = { id: 'g1', name: 'New', providerId: 'openai', model: 'gpt-9-nova', createdAt: 2 };
    const used = (usedCapabilities: Record<string, boolean>) => [{
      id: 'l1', sessionId: 's1', appOrigin: ORIGIN, providerId: 'openai', url: 'u', method: 'POST',
      status: 200, timestamp: Date.now(), usedCapabilities,
    }];
    bg.state.log = used({ tools: true });
    const container = await openConnectedApps();
    typeInto(groupSelect(container)!, 'g1');
    await run(() => {});

    expect(container.textContent).toContain('Unknown model.');
    expect(container.textContent).not.toContain('Capability mismatch.');
    expect(container.textContent!.replace(/\s+/g, ' ')).toContain('has used tool calling in past requests. Byoky doesn’t know gpt-9-nova in New yet, so it can’t tell whether the model supports that.');
    expect(bg.payloads('setAppGroup')).toEqual([]);
    await run(() => buttonByText(container, 'Move anyway')!.click());
    expect(bg.payloads('setAppGroup')).toEqual([{ origin: ORIGIN, groupId: 'g1' }]);
  });

  it('knows a model by OpenRouter\'s name', async () => {
    bg.state.groups[1] = { id: 'g1', name: 'Router', providerId: 'openrouter', model: 'openai/gpt-5.5', createdAt: 2 };
    bg.state.log = [{
      id: 'l1', sessionId: 's1', appOrigin: ORIGIN, providerId: 'openai', url: 'u', method: 'POST',
      status: 200, timestamp: Date.now(), usedCapabilities: { tools: true },
    }];
    const container = await openConnectedApps();
    typeInto(groupSelect(container)!, 'g1');
    await run(() => {});
    expect(container.textContent).not.toContain('Unknown model.');
    expect(bg.payloads('setAppGroup')).toEqual([{ origin: ORIGIN, groupId: 'g1' }]);
  });

  it('doesn\'t ask about an unknown model when the app only sent text', async () => {
    bg.state.groups[1] = { id: 'g1', name: 'New', providerId: 'openai', model: 'gpt-9-nova', createdAt: 2 };
    const container = await openConnectedApps();
    typeInto(groupSelect(container)!, 'g1');
    await run(() => {});
    expect(bg.payloads('setAppGroup')).toEqual([{ origin: ORIGIN, groupId: 'g1' }]);
  });

  it('shows no select while there is only the default group and no key', async () => {
    bg.state.groups = [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }];
    bg.state.credentials = [];
    const container = await openConnectedApps();
    expect(groupSelect(container)).toBeNull();
  });

  describe('a key and model of the app\'s own', () => {
    const KEYS = [
      { id: 'o1', providerId: 'openai', label: 'GPT', authMethod: 'api_key', createdAt: 1 },
      { id: 'd1', providerId: 'groq', label: 'Fast', authMethod: 'api_key', createdAt: 2 },
      { id: 't1', providerId: 'anthropic', label: 'Claude Max', authMethod: 'oauth', createdAt: 3 },
    ];
    const field = (c: HTMLElement, label: string) => {
      const found = [...c.querySelectorAll('label')].find((l) => l.textContent === label);
      return found ? document.getElementById(found.htmlFor) as (HTMLInputElement & HTMLSelectElement) : null;
    };
    async function choose() {
      bg.state.credentials = KEYS;
      const container = await openConnectedApps();
      typeInto(groupSelect(container)!, '');
      await run(() => {});
      return container;
    }

    it('is chosen on its card', async () => {
      bg.handlers.answerWith = () => ({ success: true });
      const c = await choose();
      expect(bg.payloads('setAppGroup')).toEqual([]);
      expect([...field(c, 'Key')!.options].map((o) => o.textContent)).toEqual(['GPT · OpenAI', 'Fast · Groq']);
      typeInto(field(c, 'Model')!, 'gpt-6-luna');
      await run(() => {});
      await run(() => buttonByText(c, 'Save')!.click());
      expect(bg.payloads('answerWith')).toEqual([{ origin: ORIGIN, answer: { credentialId: 'o1', model: 'gpt-6-luna' } }]);
      expect(field(c, 'Key')).toBeNull();
    });

    it('starts with what the app has now', async () => {
      bg.state.groups = [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g1', name: 'Fast', providerId: 'groq', model: 'some-model', createdAt: 2 }];
      bg.state.appGroups = { [ORIGIN]: 'g1' };
      const c = await choose();
      expect([field(c, 'Key')!.value, field(c, 'Model')!.value]).toEqual(['d1', 'some-model']);
    });

    it('needs a model for a provider the app asked for and has no key for', async () => {
      bg.state.sessions = [{ ...(bg.state.sessions[0] as object), providers: [], requestedProviders: ['anthropic'] }];
      const c = await choose();
      typeInto(field(c, 'Key')!, 'd1');
      await run(() => {});
      expect(buttonByText(c, 'Save')!.disabled).toBe(true);
      expect(c.textContent).toContain('Choose a model');
    });

    it('hides no error of the page once its app has disconnected', async () => {
      const c = await choose();
      bg.state.sessions = [];
      await run(() => useWalletStore.getState().refreshData());
      await run(() => useWalletStore.setState({ error: 'Group not found' }));
      expect(c.textContent).toContain('Group not found');
    });

    it('asks first when the model lacks a feature the app used', async () => {
      bg.handlers.answerWith = () => ({ success: true });
      bg.state.log = [{
        id: 'l1', sessionId: 's1', appOrigin: ORIGIN, providerId: 'openai', url: 'u', method: 'POST',
        status: 200, timestamp: Date.now(), usedCapabilities: { vision: true },
      }];
      const c = await choose();
      typeInto(field(c, 'Model')!, 'a-model-nobody-knows');
      await run(() => {});
      await run(() => buttonByText(c, 'Save')!.click());
      expect(c.textContent).toContain('Unknown model.');
      expect(bg.payloads('answerWith')).toEqual([]);
      await run(() => buttonByText(c, 'Move anyway')!.click());
      expect(bg.payloads('answerWith')).toHaveLength(1);
      expect(field(c, 'Key')).toBeNull();
    });

    it('keeps the form with the reason when it fails, and goes on Cancel', async () => {
      bg.handlers.answerWith = () => ({ error: 'Wallet is locked' });
      const c = await choose();
      await run(() => buttonByText(c, 'Save')!.click());
      expect(c.textContent).toContain('Wallet is locked');
      expect(field(c, 'Key')).not.toBeNull();
      await run(() => buttonByText(c, 'Cancel')!.click());
      expect(field(c, 'Key')).toBeNull();
      expect(groupSelect(c)!.value).toBe('default');
    });
  });

  it('pressing the select does not start dragging the card', async () => {
    const container = await openConnectedApps();
    const card = container.querySelector<HTMLElement>('.connected-app-card')!;
    groupSelect(container)!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const drag = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.assign(drag, { dataTransfer: { setData: () => {}, effectAllowed: '' } });
    card.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);

    card.querySelector<HTMLElement>('.card-title')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const drag2 = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.assign(drag2, { dataTransfer: { setData: () => {}, effectAllowed: '' } });
    card.dispatchEvent(drag2);
    expect(drag2.defaultPrevented).toBe(false);
  });
});

describe('group errors are shown, not swallowed (F122)', () => {
  const nameInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[placeholder="e.g. Engineering"]')!;
  const saveButton = (c: HTMLElement) => buttonByText(c.querySelector('.card')!, 'Save')!;

  it('Save stays disabled until the group has a name', async () => {
    const container = await openConnectedApps();
    await run(() => buttonByText(container, '+ New group')!.click());
    expect(saveButton(container).disabled).toBe(true);
    typeInto(nameInput(container), '   ');
    await run(() => {});
    expect(saveButton(container).disabled).toBe(true);
    typeInto(nameInput(container), '  Fast  ');
    await run(() => {});
    expect(saveButton(container).disabled).toBe(false);
    bg.handlers.createGroup = () => ({ group: { id: 'g2' } });
    await run(() => saveButton(container).click());
    expect((bg.payloads('createGroup')[0] as { name: string }).name).toBe('Fast');
  });

  it('shows why the background refused a new group, and clears it on Cancel', async () => {
    bg.handlers.createGroup = () => ({ error: 'A group with this name already exists' });
    const container = await openConnectedApps();
    await run(() => buttonByText(container, '+ New group')!.click());
    typeInto(nameInput(container), 'Default');
    await run(() => {});
    await run(() => saveButton(container).click());

    const form = container.querySelector('.card')!;
    expect(form.querySelector('.error')?.textContent).toBe('A group with this name already exists');
    expect(container.querySelectorAll('.error')).toHaveLength(1);

    await run(() => buttonByText(form, 'Cancel')!.click());
    expect(container.querySelector('.error')).toBeNull();
    expect(useWalletStore.getState().error).toBeNull();
  });

  it('shows a failed edit in the edit form', async () => {
    bg.handlers.updateGroup = () => ({ error: 'Group name must be 1-200 characters' });
    const container = await openConnectedApps();
    await run(() => buttonByText(container, 'Edit')!.click());
    await run(() => buttonByText(container, 'Save')!.click());
    expect(container.querySelector('.group-section .error')?.textContent).toBe('Group name must be 1-200 characters');
  });

  it('leaves an add-credential error to the sheet', async () => {
    bg.handlers.addCredential = () => ({ error: 'Invalid key' });
    const container = await openConnectedApps();
    await run(() => useWalletStore.getState().openModal('add-credential'));
    await run(() => useWalletStore.getState().addApiKey('anthropic', 'Personal', 'sk-ant-x'));
    expect([...container.querySelectorAll('.error')].map((e) => e.textContent)).toEqual(['Invalid key']);
    expect(container.querySelector('[role=dialog] .error')).not.toBeNull();
  });

  it('shows delete and move errors at the top', async () => {
    bg.handlers.deleteGroup = () => ({ error: 'Wallet is locked' });
    const container = await openConnectedApps();
    await run(() => buttonByText(container, 'Delete')!.click());
    await run(() => buttonByText(container.querySelector('.inline-confirm')!, 'Delete')!.click());
    expect(container.querySelector('.error')?.textContent).toBe('Wallet is locked');

    bg.handlers.setAppGroup = () => ({ error: 'Group not found' });
    typeInto(groupSelect(container)!, 'g1');
    await run(() => {});
    expect(container.querySelector('.error')?.textContent).toBe('Group not found');
  });
});

describe('the group editor offers the key\'s own models', () => {
  const options = (c: HTMLElement) => [...c.querySelectorAll<HTMLOptionElement>('datalist option')].map((o) => o.value);
  const modelInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[list]')!;
  const hint = (c: HTMLElement) => document.getElementById(modelInput(c).getAttribute('aria-describedby')!)!.textContent;

  async function openNewGroup() {
    const container = await openConnectedApps();
    await run(() => buttonByText(container, '+ New group')!.click());
    await run(() => {});
    return container;
  }

  it('lists what the provider lists for the key', async () => {
    bg.handlers.listKeyModels = () => ({ models: [{ id: 'gpt-5.5', displayName: 'GPT-5.5' }, { id: 'gpt-9-nova', displayName: 'gpt-9-nova' }] });
    const container = await openNewGroup();
    expect(bg.payloads('listKeyModels')).toEqual([{ providerId: 'openai', credentialId: null }]);
    expect(options(container)).toEqual(['gpt-5.5', 'gpt-9-nova']);

    typeInto(modelInput(container), 'gpt-9-nova');
    await run(() => {});
    expect(hint(container)).toContain('Byoky doesn’t know this model yet');
    typeInto(modelInput(container), 'gpt-5.5');
    await run(() => {});
    expect(hint(container)).toContain('GPT-5.5: 1000K ctx');
  });

  it('asks again for a pinned key, and keeps Byoky\'s list when there is none', async () => {
    bg.state.credentials = [
      { id: 'o1', providerId: 'openai', label: 'Work', authMethod: 'api_key', createdAt: 1 },
      { id: 'o2', providerId: 'openai', label: 'Home', authMethod: 'api_key', createdAt: 2 },
    ];
    bg.handlers.listKeyModels = (p: { credentialId: string | null }) =>
      ({ models: p.credentialId === 'o2' ? [{ id: 'ft:mine', displayName: 'ft:mine' }] : null });
    const container = await openNewGroup();
    expect(options(container)).toContain('gpt-6.3-astra');

    const credential = [...container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'o2'))!;
    typeInto(credential, 'o2');
    await run(() => {});
    expect(bg.payloads('listKeyModels')).toEqual([{ providerId: 'openai', credentialId: null }, { providerId: 'openai', credentialId: 'o2' }]);
    expect(options(container)).toEqual(['ft:mine']);
  });

  it('doesn\'t ask for a provider the wallet has no key for', async () => {
    const container = await openNewGroup();
    const provider = [...container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'anthropic'))!;
    typeInto(provider, 'anthropic');
    await run(() => {});
    expect(bg.payloads('listKeyModels')).toHaveLength(1);
    expect(options(container)).toContain('claude-sonnet-5-6');
  });
});

describe('a group\'s backup', () => {
  const field = (c: HTMLElement, label: string) => {
    const found = [...c.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label));
    return found ? document.getElementById(found.htmlFor) as (HTMLInputElement & HTMLSelectElement) | null : null;
  };
  const save = (c: HTMLElement) => buttonByText(c, 'Save')!;

  async function editGroup(group: Record<string, unknown>) {
    bg.state.credentials = [
      { id: 'a1', providerId: 'anthropic', label: 'Work', authMethod: 'api_key', createdAt: 1 },
      { id: 'o1', providerId: 'openai', label: 'GPT', authMethod: 'api_key', createdAt: 1 },
      { id: 'd1', providerId: 'deepseek', label: 'Deep', authMethod: 'api_key', createdAt: 1 },
      { id: 'a2', providerId: 'anthropic', label: 'Private', authMethod: 'api_key', createdAt: 2 },
      { id: 'oat', providerId: 'anthropic', label: 'Plan', authMethod: 'oauth', createdAt: 3 },
      { id: 'l1', providerId: 'ollama', label: 'Local', authMethod: 'api_key', createdAt: 4 },
    ];
    bg.state.groups = [{ id: 'default', name: 'Default', providerId: '', createdAt: 1 }, { id: 'g1', name: 'Main', createdAt: 2, ...group }];
    bg.handlers.updateGroup = () => ({ group: bg.state.groups[1] });
    const container = await openConnectedApps();
    await run(() => buttonByText(container, 'Edit')!.click());
    return container;
  }
  const saved = () => (bg.payloads('updateGroup').at(-1) as { patch: { backup?: unknown } }).patch;

  it('offers the other API keys, the same provider\'s first', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1' });
    expect([...field(c, 'Backup key')!.options].map((o) => o.textContent))
      .toEqual(['No backup', 'Private · Anthropic', 'GPT · OpenAI', 'Deep · DeepSeek', 'Local · Ollama (local)']);
    expect(field(c, 'Backup model')).toBeNull();
    typeInto(field(c, 'Backup key')!, 'a2');
    await run(() => {});
    await run(() => save(c).click());
    expect(saved().backup).toEqual({ providerId: 'anthropic', credentialId: 'a2' });
  });

  it('wants a model where nothing else can choose one', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1' });
    typeInto(field(c, 'Backup key')!, 'd1');
    await run(() => {});
    expect(save(c).disabled).toBe(true);
    typeInto(field(c, 'Backup model')!, 'deepseek-chat');
    await run(() => {});
    await run(() => save(c).click());
    expect(saved().backup).toEqual({ providerId: 'deepseek', credentialId: 'd1', model: 'deepseek-chat' });
  });

  it('asks before a local group\'s prompts may leave the device', async () => {
    const c = await editGroup({ providerId: 'ollama', model: 'llama3.3' });
    typeInto(field(c, 'Backup key')!, 'o1');
    await run(() => {});
    expect(c.textContent).toContain('prompts leave this device and go to OpenAI');
    expect(save(c).disabled).toBe(true);
    await run(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await run(() => save(c).click());
    expect(saved().backup).toEqual({ providerId: 'openai', credentialId: 'o1' });
  });

  it('asks about it again when a group with a backup moves to this device', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1', backup: { providerId: 'openai', credentialId: 'o1' } });
    typeInto(field(c, 'Provider')!, 'ollama');
    await run(() => {});
    expect(c.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    expect(save(c).disabled).toBe(true);
  });

  it('keeps the answer for a group that was local when it was saved', async () => {
    const c = await editGroup({ providerId: 'ollama', model: 'llama3.3', backup: { providerId: 'openai', credentialId: 'o1' } });
    expect(c.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    expect(save(c).disabled).toBe(false);
  });

  it('names the model another key of the same provider will use', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1', model: 'claude-opus-5-6' });
    typeInto(field(c, 'Backup key')!, 'a2');
    await run(() => {});
    expect(c.textContent).toContain('Leave empty for claude-opus-5-6.');
    typeInto(field(c, 'Default model')!, '');
    await run(() => {});
    expect(c.textContent).toContain('Leave empty for the model the app asks for.');
  });

  it('is left alone by other edits, and removed on request', async () => {
    const backup = { providerId: 'openai', credentialId: 'o1', model: 'gpt-5.5' };
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1', backup });
    expect(c.textContent).toContain('Backup: GPT (gpt-5.5)');
    expect(field(c, 'Backup model')!.value).toBe('gpt-5.5');
    await run(() => save(c).click());
    expect(saved()).not.toHaveProperty('backup');
    await run(() => buttonByText(c, 'Edit')!.click());
    typeInto(field(c, 'Backup key')!, '');
    await run(() => {});
    await run(() => save(c).click());
    expect(saved().backup).toBeNull();
  });

  it('says when its key is gone', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'a1', backup: { providerId: 'openai', credentialId: 'deleted' } });
    expect(c.textContent).toContain('Backup: its key is no longer in your wallet');
    expect(c.textContent).toContain('Pick another one.');
    await run(() => save(c).click());
    expect(saved()).not.toHaveProperty('backup');
  });

  it('isn\'t offered to a group on what is left of a setup token, which can stay but not be picked', async () => {
    const c = await editGroup({ providerId: 'anthropic', credentialId: 'oat' });
    expect(field(c, 'Backup key')).toBeNull();
    const options = () => [...field(c, 'Credential')!.options].map((o) => o.textContent);
    expect(options()).toEqual(['Any Anthropic credential', 'Work', 'Private', 'Plan · No longer supported']);
    typeInto(field(c, 'Credential')!, 'a2');
    await run(() => {});
    expect(options()).toEqual(['Any Anthropic credential', 'Work', 'Private']);
    expect(field(c, 'Backup key')).not.toBeNull();
  });
});
