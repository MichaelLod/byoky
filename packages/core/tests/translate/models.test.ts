import { describe, it, expect } from 'vitest';
import {
  MODELS,
  DEFAULT_MODELS,
  PRICES_CHECKED,
  findModel,
  getModel,
  priceFor,
  maxOutputFor,
  capMaxTokens,
  modelsForProvider,
  modelsForFamily,
  capabilityGaps,
  detectAppCapabilities,
  capabilityLabel,
  EMPTY_CAPABILITY_SET,
  type CapabilitySet,
  type ModelEntry,
} from '../../src/models.js';
import type { RequestLogEntry } from '../../src/types.js';
import type { IRRequest } from '../../src/translate/ir.js';
import { anthropicAdapter } from '../../src/translate/adapters/anthropic.js';
import { autoRouteModelFor } from '../../src/routing.js';
import { needsResponsesApi } from '../../src/translate/adapters/openai-models.js';
import { openaiAdapter } from '../../src/translate/adapters/openai.js';

describe('MODELS', () => {
  it('contains the documented Anthropic frontier models', () => {
    const ids = MODELS.map((m) => m.id);
    expect(ids).toContain('claude-opus-5-5');
    expect(ids).toContain('claude-sonnet-5-5');
    expect(ids).toContain('claude-haiku-5-5');
    expect(ids).toContain('claude-fable-5-2');
    expect(ids).toContain('claude-fable-5-1');
    expect(ids).toContain('claude-opus-4-7');
    expect(ids).toContain('claude-sonnet-4-6');
    expect(ids).toContain('claude-haiku-4-5-20251001');
  });

  it('contains the Gemini model Google points new projects to', () => {
    expect(getModel('gemini-3.8-flash')?.family).toBe('gemini');
  });

  it('defaults Gemini to 3.6 Flash, which answers (3.8 Flash failed every call on 2 Nov 2026)', () => {
    expect(DEFAULT_MODELS.gemini).toBe('gemini-3.6-flash');
    expect(getModel('gemini-3.6-flash')).toMatchObject({ family: 'gemini', maxOutput: 65_536, contextWindow: 1_048_576 });
  });

  it('has no shut-down models', () => {
    // Requests to these fail at the provider (checked 2026-11-01).
    const shutDown = [
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-opus-4-1-20250805',
      'claude-3-7-sonnet-20250219',
      'claude-3-5-haiku-20241022',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-3.1-flash-lite-preview',
    ];
    const ids = MODELS.map((m) => m.id);
    for (const id of shutDown) expect(ids, id).not.toContain(id);
  });

  it('dates every deprecation and names its replacement', () => {
    const deprecated = MODELS.filter((m) => m.deprecated);
    expect(deprecated.map((m) => m.id)).toContain('gpt-5.4-nano');
    for (const m of deprecated) {
      expect(m.deprecated!.shutdown, m.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(m.deprecated!.replacement, m.id).not.toBe('');
    }
  });

  it('has GPT-6 Astra and Luna as OpenAI documents them', () => {
    // Model pages checked 2026-11-01: 1,050,000 context, 128K output, text and
    // image in; both answered a Chat Completions call (Luna with an image).
    for (const id of ['gpt-6-astra', 'gpt-6-luna']) {
      const m = getModel(id);
      expect(m, id).toMatchObject({ providerId: 'openai', family: 'openai', contextWindow: 1_050_000, maxOutput: 128_000 });
      expect(m?.capabilities, id).toMatchObject({ reasoning: true, vision: true, streaming: true, structuredOutput: true });
    }
    // Chat Completions takes Luna's tools with reasoning off, and never
    // Astra's; the wallet sends both to the Responses API.
    expect(getModel('gpt-6-luna')).toMatchObject({ capabilities: { tools: true }, chatTools: 'reasoning-off' });
    expect(getModel('gpt-6-astra')).toMatchObject({ capabilities: { tools: true, toolChoice: true, parallelToolCalls: true }, chatTools: 'never' });
    expect(capabilityGaps({ ...EMPTY_CAPABILITY_SET, tools: true }, getModel('gpt-6-astra')!)).toEqual([]);
  });

  it('has GPT-6.2 Astra and Sol as OpenAI documents them', () => {
    // Model pages checked 2026-12-08: 1,050,000 context, 128,000 output,
    // text and image in. Live the same day: both answered a Chat Completions
    // call and a json_schema one, refused max_completion_tokens 128001, and
    // took no tools there (no reasoning_effort 'none'). On the Responses API
    // 6.2 Sol called one with its reasoning on (2026-12-23).
    for (const id of ['gpt-6.2-astra', 'gpt-6.2-sol']) {
      const m = getModel(id);
      expect(m, id).toMatchObject({ providerId: 'openai', family: 'openai', contextWindow: 1_050_000, maxOutput: 128_000 });
      expect(m?.capabilities, id).toMatchObject({
        reasoning: true, vision: true, streaming: true, structuredOutput: true,
        tools: true, toolChoice: true, parallelToolCalls: true,
      });
      expect(m?.chatTools, id).toBe('never');
    }
  });

  it('has GPT-6.3 Astra and GPT-6.1 Terra as OpenAI documents them', () => {
    // Model pages and live calls 2026-12-22. Astra: like 6.2 Astra, no
    // reasoning_effort 'none', so no tools on Chat Completions. Terra takes
    // them with reasoning off, like Luna.
    for (const id of ['gpt-6.3-astra', 'gpt-6.1-terra']) {
      expect(getModel(id), id).toMatchObject({ providerId: 'openai', family: 'openai', contextWindow: 1_050_000, maxOutput: 128_000 });
    }
    expect(getModel('gpt-6.3-astra')?.capabilities).toMatchObject({ reasoning: true, vision: true, structuredOutput: true, tools: true, toolChoice: true });
    expect(getModel('gpt-6.3-astra')?.chatTools).toBe('never');
    expect(getModel('gpt-6.1-terra')).toMatchObject({ capabilities: { tools: true }, chatTools: 'reasoning-off' });
  });

  it('marks how Chat Completions takes each model\'s tools, as the OpenAI serializer does', () => {
    const ir: IRRequest = {
      system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }], maxTokens: 100,
      tools: [{ name: 'f', parameters: { type: 'object', properties: {} } }],
    };
    for (const m of modelsForFamily('openai').filter((m) => m.capabilities.tools)) {
      const send = () => JSON.parse(openaiAdapter.serializeRequest(
        { srcFamily: 'anthropic', dstFamily: 'openai', dstModel: m.id, dstProviderId: 'openai', isStreaming: false, requestId: 'r' }, ir,
      )) as { reasoning_effort?: string };
      if (m.chatTools === 'never') expect(send, m.id).toThrow('Responses API');
      else expect(send().reasoning_effort === 'none', m.id).toBe(m.chatTools === 'reasoning-off');
      // The wallets go around both.
      expect(needsResponsesApi(m.id, 'openai', { tools: true }), m.id).toBe(m.chatTools !== undefined);
      expect(needsResponsesApi(m.id, 'openai', { tools: false }), m.id).toBe(false);
    }
  });

  it('has Claude Opus 5.6 and Sonnet 5.6 as Anthropic\'s models API describes them', () => {
    // GET /v1/models/<id> on 2026-12-22: max_input_tokens 1000000, max_tokens
    // 128000. Live the same day: a forced tool choice is a 400 on both.
    for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
      expect(getModel(id), id).toMatchObject({ providerId: 'anthropic', family: 'anthropic', contextWindow: 1_000_000, maxOutput: 128_000 });
      expect(getModel(id)?.capabilities.toolChoice, id).toBe(false);
    }
  });

  it('has Claude Fable 5.2 as Anthropic\'s models API describes it', () => {
    // GET /v1/models/claude-fable-5-2 on 2026-12-08: max_input_tokens
    // 1000000, max_tokens 128000 (and max_tokens 128001 is a 400).
    expect(getModel('claude-fable-5-2')).toMatchObject({
      providerId: 'anthropic', family: 'anthropic', displayName: 'Claude Fable 5.2', contextWindow: 1_000_000, maxOutput: 128_000,
    });
  });

  it('marks the Claude models that reject a forced tool choice', () => {
    expect(getModel('claude-opus-5-5')?.capabilities.toolChoice).toBe(false);
    expect(getModel('claude-sonnet-5-5')?.capabilities.toolChoice).toBe(false);
    expect(getModel('claude-fable-5-1')?.capabilities.toolChoice).toBe(false);
    expect(getModel('claude-fable-5-2')?.capabilities.toolChoice).toBe(false);
    expect(getModel('claude-haiku-5-5')?.capabilities.toolChoice).toBe(true);
  });

  it('agrees with the Anthropic serializer on forced tool choice', () => {
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      maxTokens: 100,
      tools: [{ name: 'f', parameters: { type: 'object', properties: {} } }],
      toolChoice: { type: 'tool', name: 'f' },
    };
    for (const m of modelsForFamily('anthropic')) {
      const out = JSON.parse(
        anthropicAdapter.serializeRequest(
          { srcFamily: 'openai', dstFamily: 'anthropic', srcModel: 'gpt-5.5', dstModel: m.id, isStreaming: false, requestId: 'r' },
          ir,
        ),
      ) as { tool_choice?: { type: string } };
      expect(out.tool_choice?.type === 'tool', m.id).toBe(m.capabilities.toolChoice);
    }
  });

  it('contains the documented OpenAI frontier models', () => {
    const ids = MODELS.map((m) => m.id);
    expect(ids).toContain('gpt-5.4');
    expect(ids).toContain('gpt-5.4-mini');
    expect(ids).toContain('gpt-5.4-nano');
  });

  it('marks which models take images', () => {
    // gpt-5.4-nano takes images on Chat Completions (checked live 2026-11-01).
    expect(getModel('gpt-5.4-nano')?.capabilities.vision).toBe(true);
    expect(getModel('command-a-03-2025')?.capabilities.vision).toBe(false);
  });

  it('every entry has a non-zero context window and max output', () => {
    for (const m of MODELS) {
      expect(m.contextWindow).toBeGreaterThan(0);
      expect(m.maxOutput).toBeGreaterThan(0);
    }
  });

  it('every entry declares its family', () => {
    const valid = new Set(['anthropic', 'openai', 'gemini', 'cohere']);
    for (const m of MODELS) {
      expect(valid.has(m.family)).toBe(true);
    }
  });
});

describe('DEFAULT_MODELS', () => {
  it('never names a deprecated model', () => {
    for (const id of Object.values(DEFAULT_MODELS)) expect(getModel(id)?.deprecated, id).toBeUndefined();
  });

  it('points at registered models for each family', () => {
    expect(getModel(DEFAULT_MODELS.anthropic)).toBeDefined();
    expect(getModel(DEFAULT_MODELS.openai)).toBeDefined();
    expect(getModel(DEFAULT_MODELS.gemini)).toBeDefined();
    expect(getModel(DEFAULT_MODELS.cohere)).toBeDefined();
  });

  it('default per family belongs to that family', () => {
    expect(getModel(DEFAULT_MODELS.anthropic)?.family).toBe('anthropic');
    expect(getModel(DEFAULT_MODELS.openai)?.family).toBe('openai');
    expect(getModel(DEFAULT_MODELS.gemini)?.family).toBe('gemini');
    expect(getModel(DEFAULT_MODELS.cohere)?.family).toBe('cohere');
  });
});

describe('priceFor', () => {
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

  it('follows a price that changes on a date', () => {
    // "$0.75 through December 31, 2026. $1.50 starting January 1, 2027."
    expect(priceFor('gemini-3.6-flash', day('2026-12-31'))).toMatchObject({ input: 0.75, output: 3.75, cacheRead: 0.075 });
    expect(priceFor('gemini-3.6-flash', day('2027-01-01'))).toMatchObject({ input: 1.5, output: 7.5, cacheRead: 0.15 });
  });

  it('follows a price that depends on the prompt\'s size', () => {
    // Haiku 5.5: "for prompts up to 100,000 tokens" and "over 100,000 tokens".
    expect(priceFor('claude-haiku-5-5', day('2026-12-22'), 100_000)).toMatchObject({ input: 0.1, output: 0.5 });
    expect(priceFor('claude-haiku-5-5', day('2026-12-22'), 100_001)).toMatchObject({ input: 0.5, output: 2.5 });
    expect(priceFor('gpt-6.3-astra', day('2026-12-22'), 272_001)).toMatchObject({ input: 16, cacheRead: 0.8, output: 60 });
  });

  it('has none for a model it doesn\'t know or whose price isn\'t published', () => {
    expect(priceFor('claude-galaxy-9000', day('2026-12-22'))).toBeUndefined();
    expect(priceFor('command-a-03-2025', day('2026-12-22'))).toBeUndefined();
  });

  it('every listed price is complete, and its first row holds from any date and prompt size', () => {
    for (const m of MODELS.filter((m) => m.prices)) {
      expect(m.prices![0].from, m.id).toBeUndefined();
      expect(m.prices![0].abovePromptTokens, m.id).toBeUndefined();
      for (const p of m.prices!) {
        expect(p.input, m.id).toBeGreaterThan(0);
        expect(p.output, m.id).toBeGreaterThan(p.input);
        expect(p.cacheRead, m.id).toBeLessThan(p.input);
        if (p.from) expect(p.from, m.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
    expect([...new Set(MODELS.filter((m) => !m.prices).map((m) => m.providerId))]).toEqual(['cohere']);
    for (const date of Object.values(PRICES_CHECKED)) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('findModel', () => {
  it('knows a model by OpenRouter\'s name too', () => {
    expect(findModel('claude-sonnet-5-5')?.id).toBe('claude-sonnet-5-5');
    expect(findModel('openai/gpt-5.5')?.id).toBe('gpt-5.5');
    expect(findModel('anthropic/claude-sonnet-5.5')?.id).toBe('claude-sonnet-5-5');
    expect(findModel('anthropic/claude-haiku-4.5')?.id).toBe('claude-haiku-4-5-20251001');
    expect(findModel('google/gemini-3.6-flash')?.id).toBe('gemini-3.6-flash');
    expect(findModel(autoRouteModelFor('openrouter')!)).toBeDefined();
  });

  it('knows a fine-tuned model by the one it was made from', () => {
    expect(findModel('ft:gpt-5.4-mini-2026-03-17:acme:support:abc')?.id).toBe('gpt-5.4-mini');
    expect(findModel('ft:gpt-9-nova:acme::abc')).toBeUndefined();
  });

  it('doesn\'t claim to know what it can\'t', () => {
    expect(findModel('mistralai/mistral-large')).toBeUndefined();
    expect(findModel('openai/gpt-9-nova')).toBeUndefined();
    expect(findModel('openai/gpt-5.5:batch')).toBeUndefined();
    // Never takes tools on OpenAI's Chat Completions; how OpenRouter serves it isn't known.
    expect(findModel('gpt-6.3-astra')?.capabilities.tools).toBe(true);
    expect(findModel('openai/gpt-6.3-astra')).toBeUndefined();
  });
});

describe('getModel', () => {
  it('returns the entry for a known id', () => {
    const m = getModel('claude-sonnet-4-6');
    expect(m).toBeDefined();
    expect(m?.providerId).toBe('anthropic');
  });

  it('returns undefined for unknown ids', () => {
    expect(getModel('claude-galaxy-9000')).toBeUndefined();
  });
});

describe('modelsForProvider', () => {
  it('returns only entries for the given provider', () => {
    const list = modelsForProvider('anthropic');
    expect(list.length).toBeGreaterThan(0);
    for (const m of list) expect(m.providerId).toBe('anthropic');
  });

  it('returns empty for providers with no registered models', () => {
    expect(modelsForProvider('groq')).toEqual([]);
  });
});

describe('modelsForFamily', () => {
  it('groups by family across providers', () => {
    const total =
      modelsForFamily('anthropic').length +
      modelsForFamily('openai').length +
      modelsForFamily('gemini').length +
      modelsForFamily('cohere').length;
    expect(total).toBe(MODELS.length);
  });
});

describe('capabilityGaps', () => {
  const gpt54 = getModel('gpt-5.4')!;
  // A text-only model of the same family, so only vision differs.
  const textOnly: ModelEntry = { ...gpt54, id: 'text-only-model', capabilities: { ...gpt54.capabilities, vision: false } };

  it('returns empty when used capabilities are a subset of model capabilities', () => {
    const used: CapabilitySet = { tools: true, vision: false, structuredOutput: false, reasoning: false };
    expect(capabilityGaps(used, gpt54)).toEqual([]);
  });

  it('flags vision when used by app but unsupported by model', () => {
    const used: CapabilitySet = { tools: false, vision: true, structuredOutput: false, reasoning: false };
    expect(capabilityGaps(used, textOnly)).toEqual(['vision']);
    expect(capabilityGaps(used, getModel('command-a-03-2025')!)).toEqual(['vision']);
  });

  it('does not flag structured outputs for any registry model: every family takes a JSON schema', () => {
    // Claude output_config.format, Gemini responseJsonSchema, OpenAI json_schema,
    // Cohere json_object + json_schema (command-a-03-2025 live 2026-11-02: 200).
    const used: CapabilitySet = { tools: false, vision: false, structuredOutput: true, reasoning: false };
    for (const model of MODELS) expect(capabilityGaps(used, model), model.id).toEqual([]);
  });

  it('does not flag capabilities the app never used', () => {
    expect(capabilityGaps(EMPTY_CAPABILITY_SET, textOnly)).toEqual([]);
  });
});

describe('detectAppCapabilities', () => {
  function entry(used?: CapabilitySet): RequestLogEntry {
    return {
      id: 'x',
      sessionId: 's',
      appOrigin: 'http://example',
      providerId: 'anthropic',
      url: 'https://api.anthropic.com/v1/messages',
      method: 'POST',
      status: 200,
      timestamp: 0,
      ...(used ? { usedCapabilities: used } : {}),
    };
  }

  it('returns all-false for an empty list', () => {
    expect(detectAppCapabilities([])).toEqual(EMPTY_CAPABILITY_SET);
  });

  it('OR-merges capabilities across entries', () => {
    const merged = detectAppCapabilities([
      entry({ tools: true, vision: false, structuredOutput: false, reasoning: false }),
      entry({ tools: false, vision: true, structuredOutput: false, reasoning: false }),
      entry({ tools: false, vision: false, structuredOutput: false, reasoning: true }),
    ]);
    expect(merged).toEqual({ tools: true, vision: true, structuredOutput: false, reasoning: true });
  });

  it('ignores entries without usedCapabilities', () => {
    expect(detectAppCapabilities([entry(), entry()])).toEqual(EMPTY_CAPABILITY_SET);
  });
});

describe('capabilityLabel', () => {
  it('returns a human label for each key', () => {
    expect(capabilityLabel('tools')).toMatch(/tool/i);
    expect(capabilityLabel('vision')).toMatch(/image/i);
    expect(capabilityLabel('structuredOutput')).toMatch(/structured/i);
    expect(capabilityLabel('reasoning')).toMatch(/reasoning/i);
  });
});

describe('maxOutputFor / capMaxTokens', () => {
  it('knows the limits behind OpenRouter\'s names and of fine-tuned models', () => {
    expect(capMaxTokens(128_000, 'anthropic/claude-haiku-4.5', 'openrouter')).toBe(64_000);
    expect(maxOutputFor('openai/gpt-6.3-astra', 'openrouter')).toBe(maxOutputFor('gpt-6.3-astra'));
    expect(maxOutputFor('ft:gpt-5.4-mini-2026-03-17:acme::a', 'openai')).toBe(maxOutputFor('gpt-5.4-mini'));
    // Another host's model of that name may have another limit.
    expect(maxOutputFor('anthropic/claude-haiku-4.5', 'together')).toBeUndefined();
  });

  it('knows registry models, OpenRouter\'s openai/ ids, and nothing else', () => {
    expect(maxOutputFor('command-a-03-2025')).toBe(8_000);
    expect(maxOutputFor('openai/gpt-5.4', 'openrouter')).toBe(128_000);
    expect(maxOutputFor('openai/gpt-5.4', 'openai')).toBeUndefined();
    expect(maxOutputFor('some-local-model')).toBeUndefined();
  });

  it('caps only above the max output of a known model', () => {
    expect(capMaxTokens(32_000, 'command-a-03-2025')).toBe(8_000);
    expect(capMaxTokens(4_000, 'command-a-03-2025')).toBe(4_000);
    expect(capMaxTokens(1_000_000, 'some-local-model')).toBe(1_000_000);
  });
});
