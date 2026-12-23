import { describe, it, expect } from 'vitest';
import '../../../src/translate/index.js';
import { openaiAdapter } from '../../../src/translate/adapters/openai.js';
import type { TranslationContext } from '../../../src/translate/types.js';
import type { IRRequest, IRStreamEvent } from '../../../src/translate/ir.js';

function ctx(overrides: Partial<TranslationContext> = {}): TranslationContext {
  return {
    srcFamily: 'openai',
    dstFamily: 'openai',
    srcModel: 'gpt-5.4',
    dstModel: 'gpt-5.4',
    isStreaming: false,
    requestId: 'req-test',
    ...overrides,
  };
}

describe('openaiAdapter.parseRequest', () => {
  it('separates role:system messages into IR top-level system', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          { role: 'system', content: 'part one' },
          { role: 'system', content: 'part two' },
          { role: 'user', content: 'hi' },
        ],
      }),
    );
    expect(ir.system).toEqual([{ text: 'part one' }, { text: 'part two' }]);
    expect(ir.messages).toHaveLength(1);
    expect(ir.messages[0].role).toBe('user');
  });

  it('lifts role:developer messages into IR system', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          { role: 'developer', content: 'Only answer in French.' },
          { role: 'user', content: 'Hello' },
        ],
      }),
    );
    expect(ir.system).toEqual([{ text: 'Only answer in French.' }]);
    expect(ir.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }]);
  });

  it('ignores stop: null and empty stop strings', () => {
    const parse = (stop: unknown) =>
      openaiAdapter.parseRequest(JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], stop }));
    expect(parse(null).stopSequences).toBeUndefined();
    expect(parse('').stopSequences).toBeUndefined();
    expect(parse([null, '']).stopSequences).toBeUndefined();
    expect(parse([null, 'x']).stopSequences).toEqual(['x']);
    expect(parse('END').stopSequences).toEqual(['END']);
    // Whitespace-only stops are real ones for every family but Anthropic,
    // whose serializer drops them (R2-03).
    expect(parse(['\n', '  ']).stopSequences).toEqual(['\n', '  ']);
  });

  it('keeps system and developer messages in their original order', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          { role: 'developer', content: [{ type: 'text', text: 'one' }] },
          { role: 'system', content: 'two' },
          { role: 'user', content: 'hi' },
          { role: 'developer', content: 'three' },
        ],
      }),
    );
    expect(ir.system).toEqual([{ text: 'one' }, { text: 'two' }, { text: 'three' }]);
    expect(ir.messages).toHaveLength(1);
  });

  it('maps role:tool messages into tool_result blocks on next user turn', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Tokyo"}' } }] },
          { role: 'tool', tool_call_id: 't1', content: '{"temp":18}' },
          { role: 'user', content: 'thanks' },
        ],
      }),
    );
    // assistant with tool_use + user with tool_result + text
    expect(ir.messages).toHaveLength(2);
    const assistant = ir.messages[0];
    expect(assistant.role).toBe('assistant');
    expect(assistant.content[0]).toEqual({
      type: 'tool_use',
      id: 't1',
      name: 'get_weather',
      input: { city: 'Tokyo' },
    });
    const user = ir.messages[1];
    expect(user.role).toBe('user');
    expect(user.content[0]).toEqual({
      type: 'tool_result',
      toolUseId: 't1',
      content: { kind: 'text', text: '{"temp":18}' },
    });
    expect(user.content[1]).toEqual({ type: 'text', text: 'thanks' });
  });

  it('packs trailing tool messages into a standalone user turn', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          { role: 'user', content: 'look it up' },
          { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 't1', content: 'answer' },
        ],
      }),
    );
    expect(ir.messages).toHaveLength(3);
    expect(ir.messages[2].role).toBe('user');
    expect(ir.messages[2].content[0].type).toBe('tool_result');
  });

  it('parses image_url content parts into IR image blocks', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'what is this' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
            ],
          },
        ],
      }),
    );
    const blocks = ir.messages[0].content;
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toEqual({
      type: 'image',
      source: { kind: 'base64', mediaType: 'image/png', data: 'abc' },
    });
  });

  it('parses response_format json_schema into IR json_schema', () => {
    const ir = openaiAdapter.parseRequest(
      JSON.stringify({
        messages: [{ role: 'user', content: 'x' }],
        response_format: { type: 'json_schema', json_schema: { name: 'r', schema: { type: 'object' } } },
      }),
    );
    expect(ir.responseFormat).toEqual({ type: 'json_schema', schema: { type: 'object' }, name: 'r' });
  });
});

describe('openaiAdapter.serializeRequest', () => {
  it('uses max_completion_tokens for reasoning destination models', () => {
    // gpt-5.4 is reasoning=true in the registry.
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      maxTokens: 256,
      temperature: 0.7,
    };
    const out = JSON.parse(openaiAdapter.serializeRequest(ctx({ dstModel: 'gpt-5.4' }), ir)) as Record<string, unknown>;
    expect(out.max_completion_tokens).toBe(256);
    expect(out.max_tokens).toBeUndefined();
    // temperature dropped for reasoning models
    expect(out.temperature).toBeUndefined();
  });

  it('uses max_tokens for non-reasoning destination models', () => {
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      maxTokens: 256,
      temperature: 0.7,
    };
    const out = JSON.parse(openaiAdapter.serializeRequest(ctx({ dstModel: 'gpt-unknown' }), ir)) as Record<string, unknown>;
    expect(out.max_tokens).toBe(256);
    expect(out.temperature).toBe(0.7);
  });

  it('sets stream_options.include_usage for streaming requests', () => {
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      stream: true,
    };
    const out = JSON.parse(openaiAdapter.serializeRequest(ctx(), ir)) as { stream_options?: { include_usage?: boolean } };
    expect(out.stream_options?.include_usage).toBe(true);
  });

  it('splits tool_result blocks into role:tool messages', () => {
    const ir: IRRequest = {
      system: [],
      messages: [
        {
          role: 'user',
          content: [
            { type: 'tool_result', toolUseId: 't1', content: { kind: 'text', text: '42' } },
            { type: 'text', text: 'ok' },
          ],
        },
      ],
    };
    const out = JSON.parse(openaiAdapter.serializeRequest(ctx(), ir)) as { messages: Array<{ role: string; content?: unknown; tool_call_id?: string }> };
    const roles = out.messages.map((m) => m.role);
    expect(roles).toContain('tool');
    expect(roles).toContain('user');
    const toolMsg = out.messages.find((m) => m.role === 'tool');
    expect(toolMsg?.tool_call_id).toBe('t1');
    expect(toolMsg?.content).toBe('42');
  });
});

describe('openaiAdapter round-trip', () => {
  it('parse → serialize → parse preserves chat + tools', () => {
    const original = JSON.stringify({
      model: 'gpt-5.4',
      messages: [
        { role: 'system', content: 'be terse' },
        { role: 'user', content: 'hi' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'weather tool',
            parameters: { type: 'object', properties: { city: { type: 'string' } } },
          },
        },
      ],
      tool_choice: 'auto',
    });
    const ir1 = openaiAdapter.parseRequest(original);
    const wire = openaiAdapter.serializeRequest(ctx({ dstModel: 'gpt-unknown' }), ir1);
    const ir2 = openaiAdapter.parseRequest(wire);
    expect(ir2.system).toEqual(ir1.system);
    expect(ir2.messages).toEqual(ir1.messages);
    expect(ir2.tools).toEqual(ir1.tools);
    expect(ir2.toolChoice).toEqual(ir1.toolChoice);
  });
});

describe('openaiAdapter stream parsing', () => {
  it('synthesizes content_block_start/stop around text deltas', () => {
    const parser = openaiAdapter.createStreamParser();
    const chunks = [
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}\n\n',
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"Hel"}}]}\n\n',
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"lo"}}]}\n\n',
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ];
    const events: IRStreamEvent[] = [];
    for (const c of chunks) events.push(...parser.process(c));
    events.push(...parser.flush());

    const types = events.map((e) => e.type);
    expect(types).toContain('message_start');
    expect(types).toContain('content_block_start');
    expect(types).toContain('text_delta');
    expect(types).toContain('content_block_stop');
    expect(types).toContain('message_delta');
    expect(types).toContain('message_stop');

    const text = events
      .filter((e): e is Extract<IRStreamEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    expect(text).toBe('Hello');
  });

  it('synthesizes tool_use block from streamed tool_calls deltas', () => {
    const parser = openaiAdapter.createStreamParser();
    const chunks = [
      'data: {"id":"c1","choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"t1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}\n\n',
      'data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"city\\":"}}]}}]}\n\n',
      'data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"Tokyo\\"}"}}]}}]}\n\n',
      'data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const events: IRStreamEvent[] = [];
    for (const c of chunks) events.push(...parser.process(c));
    events.push(...parser.flush());

    const toolStart = events.find((e) => e.type === 'content_block_start' && e.block.type === 'tool_use');
    expect(toolStart).toBeDefined();
    if (toolStart && toolStart.type === 'content_block_start' && toolStart.block.type === 'tool_use') {
      expect(toolStart.block.name).toBe('get_weather');
      expect(toolStart.block.id).toBe('t1');
    }

    const argsDeltas = events
      .filter((e): e is Extract<IRStreamEvent, { type: 'tool_input_delta' }> => e.type === 'tool_input_delta')
      .map((e) => e.partialJson)
      .join('');
    expect(argsDeltas).toContain('Tokyo');

    const msgDelta = events.find((e) => e.type === 'message_delta');
    expect(msgDelta).toBeDefined();
    if (msgDelta && msgDelta.type === 'message_delta') {
      expect(msgDelta.stopReason).toBe('tool_use');
    }
  });
});

describe('openaiAdapter.serializeRequest — reasoning models and max_completion_tokens', () => {
  const ir: IRRequest = {
    system: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    maxTokens: 1024,
    temperature: 0.3,
    topP: 0.9,
  };
  const serialize = (overrides: Partial<TranslationContext>) =>
    JSON.parse(openaiAdapter.serializeRequest(ctx(overrides), ir)) as Record<string, unknown>;

  it.each(['gpt-5-mini', 'gpt-5.5-pro', 'gpt-5.5-2026-04-01', 'o3', 'o4-mini'])(
    '%s gets max_completion_tokens and no sampling overrides',
    (dstModel) => {
      for (const dstProviderId of ['openai', undefined]) {
        const out = serialize({ dstModel, dstProviderId });
        expect(out.max_completion_tokens).toBe(1024);
        expect(out).not.toHaveProperty('max_tokens');
        expect(out).not.toHaveProperty('temperature');
        expect(out).not.toHaveProperty('top_p');
      }
    },
  );

  it('a non-reasoning model on OpenAI gets max_completion_tokens and keeps sampling', () => {
    const out = serialize({ dstModel: 'gpt-4.1', dstProviderId: 'openai' });
    expect(out.max_completion_tokens).toBe(1024);
    expect(out).not.toHaveProperty('max_tokens');
    expect(out.temperature).toBe(0.3);
    expect(out.top_p).toBe(0.9);
  });

  it('other hosts of the dialect keep max_tokens', () => {
    const out = serialize({ dstModel: 'llama-3.3-70b-versatile', dstProviderId: 'groq' });
    expect(out.max_tokens).toBe(1024);
    expect(out).not.toHaveProperty('max_completion_tokens');
    expect(out.temperature).toBe(0.3);
  });

  it('an OpenAI reasoning model behind OpenRouter keeps max_tokens but drops sampling', () => {
    const out = serialize({ dstModel: 'openai/gpt-5', dstProviderId: 'openrouter' });
    expect(out.max_tokens).toBe(1024);
    expect(out).not.toHaveProperty('max_completion_tokens');
    expect(out).not.toHaveProperty('temperature');
    expect(out).not.toHaveProperty('top_p');
  });

  it('an unknown provider with a non-reasoning model keeps max_tokens', () => {
    const out = serialize({ dstModel: 'gpt-4.1', dstProviderId: undefined });
    expect(out.max_tokens).toBe(1024);
    expect(out.temperature).toBe(0.3);
  });

  // R3-06: the name fallback stopped at gpt-5, so the GPT-5.6 and GPT-6
  // models (in OpenAI's model list, not in the registry) got max_tokens and
  // temperature, which they reject.
  it.each(['gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-5.6-luna', 'gpt-7', 'openai/gpt-6-luna'])(
    '%s is a reasoning model: max_completion_tokens and no sampling overrides',
    (dstModel) => {
      const out = serialize({ dstModel, dstProviderId: 'openai' });
      expect(out.max_completion_tokens).toBe(1024);
      expect(out).not.toHaveProperty('max_tokens');
      expect(out).not.toHaveProperty('temperature');
      expect(out).not.toHaveProperty('top_p');
    },
  );

  it.each(['gpt-4.1', 'gpt-4o', 'gpt-4.1-mini'])('%s keeps its sampling overrides', (dstModel) => {
    const out = serialize({ dstModel, dstProviderId: 'openai' });
    expect(out.temperature).toBe(0.3);
    expect(out.top_p).toBe(0.9);
  });

  it('gpt-oss on Groq is not held to the OpenAI reasoning rules', () => {
    const out = serialize({ dstModel: 'openai/gpt-oss-120b', dstProviderId: 'groq' });
    expect(out.max_tokens).toBe(1024);
    expect(out.temperature).toBe(0.3);
  });
});

describe('openaiAdapter.serializeRequest — tools on models that reason', () => {
  const tools: IRRequest['tools'] = [{ name: 'get_weather', parameters: { type: 'object', properties: {} } }];
  const ir: IRRequest = {
    system: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    maxTokens: 64,
    temperature: 0.3,
    tools,
  };
  const serialize = (overrides: Partial<TranslationContext>, request: IRRequest = ir) =>
    JSON.parse(openaiAdapter.serializeRequest(ctx(overrides), request)) as Record<string, unknown>;

  // OpenAI's Chat Completions takes function tools from GPT-5.6 on only with
  // reasoning_effort 'none' (live: 400 "Function tools with reasoning_effort
  // are not supported for gpt-6-luna in /v1/chat/completions" without it).
  it.each(['gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-terra', 'gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6.4-luna', 'gpt-6.4-terra'])(
    '%s gets reasoning_effort none, and with it its sampling overrides',
    (dstModel) => {
      for (const dstProviderId of ['openai', 'azure_openai', undefined]) {
        const out = serialize({ dstModel, dstProviderId });
        expect(out.reasoning_effort).toBe('none');
        expect(out.temperature).toBe(0.3);
        expect(out.max_completion_tokens).toBe(64);
        expect(out.tools).toHaveLength(1);
      }
    },
  );

  it('leaves the reasoning of a GPT-6 model alone without tools', () => {
    const out = serialize({ dstModel: 'gpt-6-luna', dstProviderId: 'openai' }, { ...ir, tools: undefined });
    expect(out).not.toHaveProperty('reasoning_effort');
    expect(out).not.toHaveProperty('temperature');
  });

  it('leaves gpt-5.5 reasoning with tools (it takes both)', () => {
    const out = serialize({ dstModel: 'gpt-5.5', dstProviderId: 'openai' });
    expect(out).not.toHaveProperty('reasoning_effort');
    expect(out).not.toHaveProperty('temperature');
  });

  // gpt-6.3-astra live 2026-12-22: no 'none', no tools. The last three don't
  // exist: a newer Astra or Sol is taken to follow its line.
  it.each([
    'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-astra-2026-09-01', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.2-astra-healthcare',
    'gpt-6.3-astra', 'gpt-6.4-astra', 'gpt-6.3-sol', 'gpt-7-astra',
  ])(
    'refuses tools for %s, which has no reasoning_effort none, with a clear error',
    (dstModel) => {
      expect(() => serialize({ dstModel, dstProviderId: 'openai' })).toThrow(
        expect.objectContaining({ name: 'TranslationError', code: 'UNSUPPORTED_FEATURE', message: expect.stringContaining('Responses API') }),
      );
    },
  );

  it('does not hold other hosts to OpenAI\'s Chat Completions rule', () => {
    const out = serialize({ dstModel: 'openai/gpt-6-astra', dstProviderId: 'openrouter' });
    expect(out).not.toHaveProperty('reasoning_effort');
    expect(out.tools).toHaveLength(1);
  });
});

describe('openaiAdapter — refusals', () => {
  it('parseResponse surfaces message.refusal as text with stopReason refusal', () => {
    const ir = openaiAdapter.parseResponse(
      JSON.stringify({
        id: 'c1',
        choices: [{ index: 0, message: { role: 'assistant', content: null, refusal: "I'm sorry, I can't help." }, finish_reason: 'stop' }],
      }),
    );
    expect(ir).toMatchObject({
      content: [{ type: 'text', text: "I'm sorry, I can't help." }],
      stopReason: 'refusal',
    });
  });

  it('the stream parser surfaces delta.refusal and ends with stopReason refusal', () => {
    const parser = openaiAdapter.createStreamParser();
    const events = [
      ...parser.process(
        'data: {"id":"c1","choices":[{"index":0,"delta":{"role":"assistant","content":null,"refusal":""}}]}\n\n' +
          'data: {"id":"c1","choices":[{"index":0,"delta":{"refusal":"I\'m sorry"}}]}\n\n' +
          'data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
      ),
      ...parser.flush(),
    ];
    expect(events.filter((e) => e.type === 'text_delta')).toEqual([{ type: 'text_delta', index: 0, text: "I'm sorry" }]);
    expect(events.find((e) => e.type === 'message_delta')).toMatchObject({ stopReason: 'refusal' });
  });
});

describe('openaiAdapter.serializeRequest — models by another name', () => {
  const send = (over: Partial<TranslationContext>, ir: Partial<IRRequest>) =>
    JSON.parse(openaiAdapter.serializeRequest(ctx({ dstProviderId: 'openai', ...over }), {
      system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], ...ir,
    } as IRRequest)) as Record<string, any>;
  const tools = [{ name: 'f', description: '', inputSchema: { type: 'object' } }] as unknown as IRRequest['tools'];

  it('a fine-tuned model follows the rules of the one it was made from', () => {
    expect(send({ dstModel: 'ft:o4-mini-2025-04-16:acme::a' }, { temperature: 0.2 })).not.toHaveProperty('temperature');
    expect(send({ dstModel: 'ft:gpt-6-luna:acme::a' }, { tools }).reasoning_effort).toBe('none');
    expect(send({ dstModel: 'ft:gpt-4.1-mini-2025-04-14:acme::a' }, { temperature: 0.2, maxTokens: 9 })).toMatchObject({ temperature: 0.2, model: 'ft:gpt-4.1-mini-2025-04-14:acme::a' });
  });

  it('OpenRouter\'s Claude and Gemini models get the images a tool returned', () => {
    const messages: IRRequest['messages'] = [
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'f', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 't', content: { kind: 'blocks', blocks: [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'AAAA' } }] } }] },
    ];
    for (const dstModel of ['anthropic/claude-sonnet-5.5', 'google/gemini-3.6-flash']) {
      const wire = JSON.stringify(send({ dstProviderId: 'openrouter', dstModel }, { messages }));
      expect(wire, dstModel).toContain('data:image/png;base64,AAAA');
      expect(wire, dstModel).not.toContain('image omitted');
    }
    expect(JSON.stringify(send({ dstProviderId: 'openrouter', dstModel: 'meta-llama/llama-4' }, { messages }))).toContain('image omitted');
  });

  // "Invalid value for 'content': expected a string, got null."
  it('leaves out an assistant turn with nothing OpenAI can read', () => {
    const messages: IRRequest['messages'] = [
      { role: 'user', content: [{ type: 'text', text: 'a' }] },
      { role: 'assistant', content: [{ type: 'thinking', text: 'Hm.' }] },
      { role: 'user', content: [{ type: 'text', text: 'b' }] },
    ];
    expect(send({}, { messages }).messages.map((m: { role: string }) => m.role)).toEqual(['user', 'user']);
  });
});
