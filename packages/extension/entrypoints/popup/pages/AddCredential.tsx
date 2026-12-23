import { useState, type FormEvent } from 'react';
import { useWalletStore } from '../store';
import { PROVIDERS } from '@byoky/core';
import { ProviderIcon } from '../components/ProviderIcon';
import { FormError } from '../components/FormError';

const providerOptions = Object.values(PROVIDERS);

const LOCAL_PROVIDER_DEFAULT_BASE_URL: Record<string, string> = {
  ollama: 'http://localhost:11434',
  lm_studio: 'http://localhost:1234',
};

// Keys must never reach a spellchecker (Chrome's enhanced spell check sends
// text to Google) or an autocorrect dictionary.
const SECRET_INPUT_PROPS = {
  spellCheck: false,
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
} as const;

export function AddCredential() {
  const { addApiKey, closeModal, error, submitting, clearError } = useWalletStore();
  const [providerId, setProviderId] = useState('anthropic');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  const provider = PROVIDERS[providerId];
  const isLocalProvider = providerId === 'ollama' || providerId === 'lm_studio';
  const requiresBaseUrl = provider?.requiresCustomBaseUrl === true;

  function handleProviderChange(id: string) {
    setProviderId(id);
    clearError();
    // Swap in the new provider's loopback default (or clear the field), but
    // keep a URL the user typed themselves.
    if (!baseUrl || Object.values(LOCAL_PROVIDER_DEFAULT_BASE_URL).includes(baseUrl)) {
      setBaseUrl(LOCAL_PROVIDER_DEFAULT_BASE_URL[id] ?? '');
    }
  }

  const cleanKey = apiKey.replace(/\s+/g, '');
  const cleanBaseUrl = baseUrl.trim().replace(/\/$/, '');
  // Local providers run unauthenticated, so their key may be empty.
  const keyRequired = !isLocalProvider;
  const canSubmit =
    label.trim() !== '' &&
    (!requiresBaseUrl || cleanBaseUrl !== '') &&
    (!keyRequired || cleanKey !== '');

  // An error is about the last attempt; editing the form makes it stale.
  function edited<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      if (error) clearError();
    };
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || !canSubmit) return;

    addApiKey(providerId, label.trim(), cleanKey, cleanBaseUrl || undefined);
  }

  const apiKeyHints: Record<string, string> = {
    anthropic: 'platform.claude.com',
    openai: 'platform.openai.com',
    gemini: 'aistudio.google.com',
    mistral: 'console.mistral.ai',
    cohere: 'dashboard.cohere.com',
    xai: 'console.x.ai',
    deepseek: 'platform.deepseek.com',
    perplexity: 'docs.perplexity.ai',
    groq: 'console.groq.com',
    together: 'api.together.ai',
    fireworks: 'fireworks.ai/account',
    openrouter: 'openrouter.ai/keys',
    azure_openai: 'portal.azure.com',
  };
  const apiKeyHint = apiKeyHints[providerId] ?? 'your provider console';

  // The field the background's error is about (the endpoint, or the key), so
  // it can be marked; "Wallet is locked" is about neither.
  const errorField = !error ? null : /base url/i.test(error) ? 'baseUrl' : /key|token/i.test(error) ? 'apiKey' : null;
  const fieldError = (field: 'baseUrl' | 'apiKey') => ({
    'aria-invalid': errorField === field,
    'aria-describedby': errorField === field ? 'add-credential-error' : undefined,
  });

  return (
    <div>
      <p className="page-subtitle">
        Add a credential for {provider?.name ?? 'an LLM provider'}.
      </p>

      {error && <FormError id="add-credential-error">{error}</FormError>}

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="provider">Provider</label>
          <div className="provider-field">
            <div className="provider-icon-box">
              <ProviderIcon providerId={providerId} size={22} />
            </div>
            <select
              id="provider"
              value={providerId}
              onChange={(e) => handleProviderChange(e.target.value)}
            >
              {providerOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="label">Label</label>
          <input
            id="label"
            type="text"
            value={label}
            onChange={(e) => edited(setLabel)(e.target.value)}
            placeholder='e.g., "Personal" or "Work"'
            required
          />
        </div>

        {requiresBaseUrl && (
          <>
            <div className="form-group">
              <label htmlFor="baseUrl">
                {providerId === 'azure_openai' ? 'Endpoint URL' : 'Server URL'}
              </label>
              <input
                id="baseUrl"
                type="text"
                value={baseUrl}
                onChange={(e) => edited(setBaseUrl)(e.target.value)}
                {...fieldError('baseUrl')}
                required
                placeholder={
                  LOCAL_PROVIDER_DEFAULT_BASE_URL[providerId] ??
                  (providerId === 'azure_openai'
                    ? 'https://your-resource.openai.azure.com'
                    : '')
                }
              />
              <p className="form-hint">
                {providerId === 'ollama'
                  ? 'Where your Ollama server is running. Make sure `ollama serve` is active.'
                  : providerId === 'lm_studio'
                  ? 'Where your LM Studio server is running. Start the "Local Server" in LM Studio.'
                  : 'Your Azure OpenAI resource endpoint.'}
              </p>
            </div>
            {isLocalProvider && (
              <div className="warning-note" style={{ marginTop: '10px', marginBottom: '12px' }}>
                <strong>The server must be running.</strong> The wallet calls it
                directly, so this credential only works while it's up.{' '}
                {providerId === 'ollama' ? (
                  <>
                    Ollama also has to allow this extension's origin:
                    <code style={{ display: 'block', marginTop: '6px', wordBreak: 'break-all' }}>
                      OLLAMA_ORIGINS={window.location.origin} ollama serve
                    </code>
                  </>
                ) : (
                  <>Turn on CORS in LM Studio's server settings (or run <code>lms server start --cors</code>).</>
                )}
              </div>
            )}
          </>
        )}

        <div className="form-group">
          <label htmlFor="apiKey">
            API Key{isLocalProvider ? ' (optional)' : ''}
          </label>
          <textarea
            id="apiKey"
            value={apiKey}
            onChange={(e) => edited(setApiKey)(e.target.value)}
            {...SECRET_INPUT_PROPS}
            {...fieldError('apiKey')}
            required={keyRequired}
            placeholder={
              providerId === 'anthropic' ? 'sk-ant-api03-...'
              : providerId === 'openai' ? 'sk-...'
              : isLocalProvider ? 'Leave blank if your server has no auth'
              : 'Your API key'
            }
            rows={isLocalProvider ? 2 : 3}
          />
          {!isLocalProvider && (
            <p className="form-hint">
              Get your API key from{' '}
              <a
                href={`https://${apiKeyHint}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hint-link"
              >
                {apiKeyHint}
              </a>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={closeModal}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting || !canSubmit}>
            {submitting ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
