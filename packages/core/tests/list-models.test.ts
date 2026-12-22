import { describe, it, expect } from 'vitest';
import {
  getListModelsEndpoint,
  getStaticModelsList,
  parseModelsList,
  chatModels,
  modelListRequest,
} from '../src/list-models.js';
import { MODELS } from '../src/models.js';

describe('getListModelsEndpoint', () => {
  it('maps each non-perplexity provider to a path', () => {
    const expected: Array<[string, string]> = [
      ['openai', '/v1/models'],
      ['anthropic', '/v1/models'],
      ['gemini', '/v1beta/models'],
      ['mistral', '/v1/models'],
      ['cohere', '/v1/models'],
      ['xai', '/v1/models'],
      ['deepseek', '/models'],
      ['groq', '/openai/v1/models'],
      ['together', '/v1/models'],
      ['fireworks', '/inference/v1/models'],
      ['openrouter', '/v1/models'],
      ['azure_openai', '/openai/models?api-version=2024-10-21'],
      ['ollama', '/api/tags'],
      ['lm_studio', '/v1/models'],
    ];
    for (const [providerId, path] of expected) {
      const ep = getListModelsEndpoint(providerId);
      expect(ep, providerId).not.toBeNull();
      expect(ep!.method).toBe('GET');
      expect(ep!.path).toBe(path);
    }
  });

  it('attaches anthropic-version header for anthropic', () => {
    const ep = getListModelsEndpoint('anthropic');
    expect(ep?.headers?.['anthropic-version']).toBe('2023-06-01');
  });

  it('returns null for perplexity (no endpoint)', () => {
    expect(getListModelsEndpoint('perplexity')).toBeNull();
  });

  it('returns null for unknown providers', () => {
    expect(getListModelsEndpoint('does-not-exist')).toBeNull();
  });
});

describe('getStaticModelsList — perplexity fallback', () => {
  it('returns the Sonar family with reasoning flags', () => {
    const list = getStaticModelsList('perplexity');
    expect(list.length).toBeGreaterThanOrEqual(5);
    const ids = list.map((m) => m.id);
    expect(ids).toContain('sonar');
    expect(ids).toContain('sonar-pro');
    expect(ids).toContain('sonar-reasoning');
    expect(ids).toContain('sonar-reasoning-pro');
    expect(ids).toContain('sonar-deep-research');
    for (const m of list) expect(m.providerId).toBe('perplexity');
    const reasoning = list.find((m) => m.id === 'sonar-reasoning');
    expect(reasoning?.capabilities?.reasoning).toBe(true);
  });

  it('returns an empty array for providers that have a real endpoint', () => {
    expect(getStaticModelsList('openai')).toEqual([]);
    expect(getStaticModelsList('anthropic')).toEqual([]);
  });
});

describe('parseModelsList — OpenAI-compatible {data:[...]}', () => {
  // Real-shape fixture matching api.openai.com/v1/models responses.
  const fixture = {
    object: 'list',
    data: [
      { id: 'gpt-5.4', object: 'model', created: 1_715_367_049, owned_by: 'system' },
      { id: 'gpt-5.4-mini', object: 'model', created: 1_721_172_741, owned_by: 'system' },
    ],
  };

  it('extracts ids from openai response', () => {
    const out = parseModelsList('openai', fixture);
    expect(out).toHaveLength(2);
    expect(out.map((m) => m.id)).toEqual(['gpt-5.4', 'gpt-5.4-mini']);
    expect(out[0].providerId).toBe('openai');
    expect(out[0].raw).toEqual(fixture.data[0]);
  });

  it('works the same for groq, deepseek, mistral, xai, fireworks, openrouter, lm_studio', () => {
    for (const pid of ['groq', 'deepseek', 'mistral', 'xai', 'fireworks', 'openrouter', 'lm_studio']) {
      const out = parseModelsList(pid, fixture);
      expect(out, pid).toHaveLength(2);
      expect(out[0].providerId, pid).toBe(pid);
    }
  });

  it('reads context_length / context_window / max_context_length when present', () => {
    const withCtx = {
      data: [
        { id: 'a', context_length: 32_000 },
        { id: 'b', context_window: 64_000 },
        { id: 'c', max_context_length: 128_000 },
      ],
    };
    const out = parseModelsList('openai', withCtx);
    expect(out.map((m) => m.contextWindow)).toEqual([32_000, 64_000, 128_000]);
  });

  it('reads display_name when present (mistral/together provide one)', () => {
    const out = parseModelsList('mistral', {
      data: [{ id: 'mistral-large', display_name: 'Mistral Large' }],
    });
    expect(out[0].displayName).toBe('Mistral Large');
  });

  it('skips entries with no id', () => {
    const out = parseModelsList('openai', {
      data: [{ id: 'real' }, { object: 'model' }, null, 42, { id: '' }],
    });
    expect(out.map((m) => m.id)).toEqual(['real']);
  });

  it('falls back to a plain array body (Together AI)', () => {
    const togetherFixture = [
      {
        id: 'meta-llama/Llama-3-70b-chat-hf',
        object: 'model',
        type: 'chat',
        display_name: 'Llama 3 70B Chat',
        context_length: 8192,
      },
    ];
    const out = parseModelsList('together', togetherFixture);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('meta-llama/Llama-3-70b-chat-hf');
    expect(out[0].displayName).toBe('Llama 3 70B Chat');
    expect(out[0].contextWindow).toBe(8192);
  });
});

describe('parseModelsList — Anthropic', () => {
  const fixture = {
    data: [
      {
        id: 'claude-sonnet-4-6',
        type: 'model',
        display_name: 'Claude Sonnet 4.6',
        created_at: '2026-04-09T00:00:00Z',
        max_input_tokens: 1_000_000,
        max_tokens: 64_000,
        capabilities: {
          vision: true,
          thinking: true,
          structured_outputs: true,
          batch: true,
        },
      },
      {
        id: 'claude-haiku-4-5',
        type: 'model',
        display_name: 'Claude Haiku 4.5',
        max_input_tokens: 200_000,
        max_tokens: 64_000,
        capabilities: { vision: true, thinking: false },
      },
    ],
    first_id: 'claude-sonnet-4-6',
    last_id: 'claude-haiku-4-5',
    has_more: false,
  };

  it('extracts id, displayName, contextWindow, capabilities', () => {
    const out = parseModelsList('anthropic', fixture);
    expect(out).toHaveLength(2);
    const sonnet = out[0];
    expect(sonnet.id).toBe('claude-sonnet-4-6');
    expect(sonnet.displayName).toBe('Claude Sonnet 4.6');
    expect(sonnet.contextWindow).toBe(1_000_000);
    expect(sonnet.capabilities?.vision).toBe(true);
    expect(sonnet.capabilities?.reasoning).toBe(true);
    expect(sonnet.capabilities?.structuredOutput).toBe(true);
    const haiku = out[1];
    expect(haiku.capabilities?.reasoning).toBe(false);
  });

  it('reads capabilities given as {supported}, as the API sends them since late 2026', () => {
    // GET /v1/models/claude-sonnet-5-6, 2026-12-22 (shortened).
    const [m] = parseModelsList('anthropic', { data: [{
      type: 'model', id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', max_input_tokens: 1_000_000,
      capabilities: {
        image_input: { supported: true }, structured_outputs: { supported: true },
        thinking: { supported: true, types: { adaptive: { supported: true }, disabled: { supported: false } } },
      },
    }] });
    expect(m.capabilities).toEqual({ vision: true, structuredOutput: true, reasoning: true });
  });

  it('preserves raw payload', () => {
    const out = parseModelsList('anthropic', fixture);
    expect(out[0].raw).toEqual(fixture.data[0]);
  });

  it('omits capabilities object when none of the known flags are present', () => {
    const out = parseModelsList('anthropic', {
      data: [{ id: 'claude-x', display_name: 'X' }],
    });
    expect(out[0].capabilities).toBeUndefined();
  });
});

describe('parseModelsList — Gemini', () => {
  const fixture = {
    models: [
      {
        name: 'models/gemini-2.5-pro',
        version: '001',
        displayName: 'Gemini 2.5 Pro',
        description: 'Best model for complex tasks',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens'],
        thinking: true,
      },
      {
        name: 'models/gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
      },
      {
        name: 'models/text-embedding-004',
        displayName: 'Text Embedding 004',
        supportedGenerationMethods: ['embedContent'],
      },
    ],
  };

  it('strips the "models/" prefix from id', () => {
    const out = parseModelsList('gemini', fixture);
    const ids = out.map((m) => m.id);
    expect(ids).toContain('gemini-2.5-pro');
    expect(ids).toContain('gemini-2.5-flash');
  });

  it('filters out non-chat models (embedding, etc.)', () => {
    const out = parseModelsList('gemini', fixture);
    expect(out.map((m) => m.id)).not.toContain('text-embedding-004');
  });

  it('reads inputTokenLimit as contextWindow and thinking as reasoning', () => {
    const out = parseModelsList('gemini', fixture);
    const pro = out.find((m) => m.id === 'gemini-2.5-pro')!;
    expect(pro.contextWindow).toBe(1_048_576);
    expect(pro.capabilities?.reasoning).toBe(true);
  });
});

describe('parseModelsList — Cohere', () => {
  const fixture = {
    models: [
      {
        name: 'command-a-03-2025',
        endpoints: ['chat', 'generate'],
        context_length: 256_000,
        features: ['tools'],
        is_deprecated: false,
      },
      {
        name: 'command-r-plus',
        endpoints: ['chat'],
        context_length: 128_000,
        features: ['tools', 'vision'],
      },
      {
        name: 'embed-english-v3.0',
        endpoints: ['embed'],
        context_length: 512,
      },
    ],
  };

  it('extracts name as id and context_length as contextWindow', () => {
    const out = parseModelsList('cohere', fixture);
    const cmd = out.find((m) => m.id === 'command-a-03-2025')!;
    expect(cmd).toBeDefined();
    expect(cmd.contextWindow).toBe(256_000);
    expect(cmd.capabilities?.tools).toBe(true);
  });

  it('reads vision feature as capabilities.vision', () => {
    const out = parseModelsList('cohere', fixture);
    const rplus = out.find((m) => m.id === 'command-r-plus')!;
    expect(rplus.capabilities?.vision).toBe(true);
    expect(rplus.capabilities?.tools).toBe(true);
  });

  it('filters out non-chat endpoints (embed-only)', () => {
    const out = parseModelsList('cohere', fixture);
    expect(out.map((m) => m.id)).not.toContain('embed-english-v3.0');
  });
});

describe('parseModelsList — Ollama', () => {
  const fixture = {
    models: [
      {
        name: 'llama3.2:3b',
        model: 'llama3.2:3b',
        modified_at: '2026-04-15T22:50:35Z',
        size: 2_019_393_189,
        digest: 'abc123def456',
        details: {
          format: 'gguf',
          family: 'llama',
          families: ['llama'],
          parameter_size: '3.2B',
          quantization_level: 'Q4_K_M',
        },
      },
      {
        name: 'qwen2.5:7b-instruct',
        model: 'qwen2.5:7b-instruct',
        modified_at: '2026-03-20T10:00:00Z',
        size: 4_700_000_000,
        digest: 'def789',
      },
    ],
  };

  it('extracts model tags from /api/tags', () => {
    const out = parseModelsList('ollama', fixture);
    expect(out).toHaveLength(2);
    expect(out.map((m) => m.id)).toEqual(['llama3.2:3b', 'qwen2.5:7b-instruct']);
  });

  it('uses the tag as both id and displayName', () => {
    const out = parseModelsList('ollama', fixture);
    expect(out[0].id).toBe(out[0].displayName);
  });

  it('preserves the raw entry for advanced consumers', () => {
    const out = parseModelsList('ollama', fixture);
    expect(out[0].raw).toEqual(fixture.models[0]);
  });
});

describe('parseModelsList — error / edge cases', () => {
  it('returns [] for an unknown provider', () => {
    expect(parseModelsList('does-not-exist', { data: [{ id: 'x' }] })).toEqual([]);
  });

  it('returns [] for malformed body shapes (object missing the expected key)', () => {
    expect(parseModelsList('gemini', {})).toEqual([]);
    expect(parseModelsList('anthropic', { unrelated: true })).toEqual([]);
    expect(parseModelsList('cohere', { not_models: [] })).toEqual([]);
  });

  it('returns [] for null / undefined / non-objects', () => {
    expect(parseModelsList('openai', null)).toEqual([]);
    expect(parseModelsList('openai', undefined)).toEqual([]);
    expect(parseModelsList('openai', 'unexpected string')).toEqual([]);
  });
});

// What the providers listed on 2026-12-22 (ids only).
const LISTED: Record<string, string> = {
  openai: `chat-latest gpt-5-search-api gpt-5-search-api-2025-10-14 gpt-5.1 gpt-5.1-2025-11-13 gpt-5.2 gpt-5.2-2025-12-11 gpt-5.2-pro
    gpt-5.3-codex gpt-5.4 gpt-5.4-2026-03-05 gpt-5.4-mini gpt-5.4-mini-2026-03-17 gpt-5.4-nano gpt-5.4-nano-2026-03-17 gpt-5.4-pro
    gpt-5.5 gpt-5.5-2026-04-23 gpt-5.5-pro gpt-5.6-luna gpt-5.6-sol gpt-5.6-terra gpt-6-astra gpt-6-luna gpt-6-sol gpt-6.1-sol
    gpt-6.1-terra gpt-6.2-astra gpt-6.2-sol gpt-6.3-astra text-embedding-3-small whisper-1 tts-1-hd omni-moderation-latest
    gpt-4o-transcribe gpt-4o-mini-tts gpt-image-2 gpt-realtime gpt-audio dall-e-3 sora-2 gpt-3.5-turbo-instruct babbage-002`,
  gemini: `gemini-2.5-flash-preview-tts gemma-4-31b-it gemini-flash-latest gemini-pro-latest gemini-2.5-pro gemini-2.5-flash
    gemini-2.5-flash-lite gemini-2.5-flash-image gemini-3.1-pro-preview gemini-3-pro-image nano-banana-pro-preview gemini-3.5-flash
    gemini-omni-1.2-flash gemini-3.5-transcribe gemini-3.6-flash gemini-3.8-flash gemini-4-argon gemini-4-carbon lyria-4
    gemini-3.8-flash-tts gemini-robotics-er-2-preview gemini-2.5-computer-use-preview-10-2025 gemini-transcribe-1
    antigravity-preview-latest deep-research-preview-04-2026 genie-4`,
  anthropic: `claude-sonnet-5-6 claude-opus-5-6 claude-fable-5-2 claude-haiku-5-5 claude-sonnet-5-5 claude-opus-5-5 claude-fable-5-1
    claude-opus-5 claude-sonnet-5 claude-fable-5 claude-opus-4-8 claude-opus-4-7 claude-sonnet-4-6 claude-opus-4-6
    claude-opus-4-5-20251101 claude-haiku-4-5-20251001`,
};
const listed = (providerId: string) => LISTED[providerId].split(/\s+/).map((id) => ({
  id,
  providerId,
  raw: { id, ...(providerId === 'gemini' && id !== 'genie-4' ? { supportedGenerationMethods: ['generateContent', 'countTokens'] } : {}) },
}));

describe('chatModels — what a group can be pinned to', () => {
  const ids = (providerId: string) => chatModels(listed(providerId)).map((m) => m.id);

  it('OpenAI: GPT chat models, without snapshots, Pro, Codex, search, audio, images', () => {
    expect(ids('openai').slice(0, 2)).toEqual(['gpt-5.5', 'gpt-6.3-astra']);
    expect([...ids('openai')].sort()).toEqual([
      'chat-latest', 'gpt-5.1', 'gpt-5.2', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5.5', 'gpt-5.6-luna', 'gpt-5.6-sol',
      'gpt-5.6-terra', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra',
    ]);
  });

  it('OpenAI: a model the user fine-tuned', () => {
    // Its own name can hold any word ("research", "audio").
    const ft = ['ft:gpt-5.4-mini-2026-03-17:acme::abc123', 'ft:gpt-5.4-mini:acme-research:audio-pro:a', 'ft:babbage-002:acme::x'].map((id) => ({ id, providerId: 'openai', raw: { id } }));
    expect(chatModels(ft).map((m) => m.id)).toEqual(ft.slice(0, 2).map((m) => m.id));
  });

  it('asks for every model at once where the provider sends pages', () => {
    // Defaults: Anthropic 20, Cohere 20, Gemini 50.
    expect(modelListRequest('anthropic')?.path).toBe('/v1/models?limit=1000');
    expect(modelListRequest('cohere')?.path).toBe('/v1/models?page_size=1000');
    expect(modelListRequest('gemini')?.path).toBe('/v1beta/models?pageSize=1000');
    expect(modelListRequest('openai')?.path).toBe('/v1/models');
    expect(modelListRequest('azure_openai')).toBeNull();
    expect(modelListRequest('perplexity')).toBeNull();
  });

  it('Gemini: models that answer in text', () => {
    expect([...ids('gemini')].sort()).toEqual([
      'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-3.1-pro-preview', 'gemini-3.5-flash', 'gemini-3.6-flash',
      'gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-flash-latest', 'gemini-pro-latest', 'gemma-4-31b-it',
    ]);
  });

  it('Anthropic: all of them, the ones Byoky knows first', () => {
    const known = MODELS.filter((m) => m.providerId === 'anthropic').map((m) => m.id);
    expect(ids('anthropic')).toHaveLength(16);
    expect(ids('anthropic').slice(0, known.length)).toEqual(known);
    // Known by its dated id: kept.
    expect(ids('anthropic')).toContain('claude-haiku-4-5-20251001');
  });

  it('reads the provider\'s own fields where it has them', () => {
    const pick = (providerId: string, entries: Array<Record<string, unknown>>) =>
      chatModels(entries.map((raw) => ({ id: String(raw.id), providerId, raw }))).map((m) => m.id);
    expect(pick('mistral', [{ id: 'mistral-large-latest', capabilities: { completion_chat: true } }, { id: 'codestral-x', capabilities: { completion_chat: false } }]))
      .toEqual(['mistral-large-latest']);
    expect(pick('together', [{ id: 'a/chat', type: 'chat' }, { id: 'b/pic', type: 'image' }])).toEqual(['a/chat']);
    expect(pick('openrouter', [
      { id: 'x/text', architecture: { output_modalities: ['text'] } }, { id: 'x/pic', architecture: { output_modalities: ['image'] } },
    ])).toEqual(['x/text']);
    expect(pick('groq', [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'meta-llama/llama-guard-4-12b' }]))
      .toEqual(['llama-3.3-70b-versatile']);
    // A local server: whatever the user installed.
    expect(pick('ollama', [{ id: 'llama3:8b' }, { id: 'nomic-embed-text:latest' }])).toEqual(['llama3:8b']);
  });
});
