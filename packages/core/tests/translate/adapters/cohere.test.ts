import { describe, it, expect } from 'vitest';
import '../../../src/translate/index.js';
import { cohereAdapter } from '../../../src/translate/adapters/cohere.js';
import type { TranslationContext } from '../../../src/translate/types.js';
import type { IRRequest, IRStreamEvent } from '../../../src/translate/ir.js';

function ctx(overrides: Partial<TranslationContext> = {}): TranslationContext {
  return {
    srcFamily: 'cohere',
    dstFamily: 'cohere',
    srcModel: 'command-a-03-2025',
    dstModel: 'command-a-03-2025',
    isStreaming: false,
    requestId: 'req-test',
    ...overrides,
  };
}

describe('cohereAdapter.parseRequest', () => {
  it('maps role:system messages into IR top-level system', () => {
    const ir = cohereAdapter.parseRequest(
      JSON.stringify({
        model: 'command-a-03-2025',
        messages: [
          { role: 'system', content: 'Be terse.' },
          { role: 'user', content: 'hi' },
        ],
      }),
    );
    expect(ir.system).toEqual([{ text: 'Be terse.' }]);
  });

  it('maps p/k into topP/topK (Cohere\'s single-letter naming)', () => {
    const ir = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [{ role: 'user', content: 'x' }],
        p: 0.75,
        k: 40,
      }),
    );
    expect(ir.topP).toBe(0.75);
    expect(ir.topK).toBe(40);
  });

  it('parses tool_plan as a thinking block with toolPlanning=true', () => {
    const ir = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [
          {
            role: 'assistant',
            tool_plan: 'let me look that up',
            tool_calls: [
              {
                id: 't1',
                type: 'function',
                function: { name: 'get_weather', arguments: '{"city":"Tokyo"}' },
              },
            ],
            content: [],
          },
        ],
      }),
    );
    const blocks = ir.messages[0].content;
    expect(blocks[0]).toEqual({ type: 'thinking', text: 'let me look that up', toolPlanning: true });
    expect(blocks[1].type).toBe('tool_use');
  });

  it('parses tool_use arguments from JSON string into object', () => {
    const ir = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [
          {
            role: 'assistant',
            content: [],
            tool_calls: [
              { id: 't1', type: 'function', function: { name: 'fn', arguments: '{"x":1}' } },
            ],
          },
        ],
      }),
    );
    const tu = ir.messages[0].content[0];
    if (tu.type !== 'tool_use') throw new Error('expected tool_use');
    expect(tu.input).toEqual({ x: 1 });
  });

  it('maps tool_choice REQUIRED to IR any, NONE to IR none, absent to undefined', () => {
    const required = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [{ role: 'user', content: 'x' }],
        tool_choice: 'REQUIRED',
      }),
    );
    expect(required.toolChoice).toEqual({ type: 'any' });

    const none = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [{ role: 'user', content: 'x' }],
        tool_choice: 'NONE',
      }),
    );
    expect(none.toolChoice).toEqual({ type: 'none' });

    const auto = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [{ role: 'user', content: 'x' }],
      }),
    );
    expect(auto.toolChoice).toBeUndefined();
  });

  it('packs role:tool messages into the next user turn as tool_result blocks', () => {
    const ir = cohereAdapter.parseRequest(
      JSON.stringify({
        messages: [
          {
            role: 'assistant',
            content: [],
            tool_calls: [
              { id: 't1', type: 'function', function: { name: 'fn', arguments: '{}' } },
            ],
          },
          {
            role: 'tool',
            tool_call_id: 't1',
            content: [{ type: 'document', document: { data: '{"temp":18}' } }],
          },
          { role: 'user', content: 'thanks' },
        ],
      }),
    );
    expect(ir.messages).toHaveLength(2);
    const user = ir.messages[1];
    expect(user.role).toBe('user');
    expect(user.content[0]).toEqual({
      type: 'tool_result',
      toolUseId: 't1',
      content: { kind: 'text', text: '{"temp":18}' },
    });
  });
});

describe('cohereAdapter.serializeRequest', () => {
  it('emits p/k single-letter sampling params', () => {
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      topP: 0.5,
      topK: 10,
    };
    const out = JSON.parse(cohereAdapter.serializeRequest(ctx(), ir)) as { p?: number; k?: number };
    expect(out.p).toBe(0.5);
    expect(out.k).toBe(10);
  });

  it('emits tool_plan when thinking block has toolPlanning=true', () => {
    const ir: IRRequest = {
      system: [],
      messages: [
        {
          role: 'assistant',
          content: [
            { type: 'thinking', text: 'reasoning...', toolPlanning: true },
            { type: 'tool_use', id: 't1', name: 'fn', input: {} },
          ],
        },
      ],
    };
    const out = JSON.parse(cohereAdapter.serializeRequest(ctx(), ir)) as {
      messages: Array<{ role: string; tool_plan?: string; tool_calls?: unknown[] }>;
    };
    const assistant = out.messages[0];
    expect(assistant.tool_plan).toBe('reasoning...');
    expect(assistant.tool_calls).toBeDefined();
  });

  it('uses REQUIRED for any/tool and NONE for none; omits for auto', () => {
    const baseIR: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
    };
    const anyOut = JSON.parse(cohereAdapter.serializeRequest(ctx(), { ...baseIR, toolChoice: { type: 'any' } })) as { tool_choice?: string };
    expect(anyOut.tool_choice).toBe('REQUIRED');

    const noneOut = JSON.parse(cohereAdapter.serializeRequest(ctx(), { ...baseIR, toolChoice: { type: 'none' } })) as { tool_choice?: string };
    expect(noneOut.tool_choice).toBe('NONE');

    const autoOut = JSON.parse(cohereAdapter.serializeRequest(ctx(), { ...baseIR, toolChoice: { type: 'auto' } })) as { tool_choice?: string };
    expect(autoOut.tool_choice).toBeUndefined();
  });

  it('forces the only tool offered with REQUIRED, which is exact for one tool', () => {
    const extract = { name: 'extract', parameters: { type: 'object', properties: { a: { type: 'string' } } } };
    const ir: IRRequest = {
      system: [],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
      tools: [extract],
      toolChoice: { type: 'tool', name: 'extract' },
    };
    const out = JSON.parse(cohereAdapter.serializeRequest(ctx(), ir)) as { tool_choice?: string };
    expect(out.tool_choice).toBe('REQUIRED');
  });

  it('still refuses a named tool among several, or one that is not offered', () => {
    const tool = (name: string) => ({ name, parameters: { type: 'object', properties: {} } });
    const base: IRRequest = { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }] };
    expect(() =>
      cohereAdapter.serializeRequest(ctx(), { ...base, tools: [tool('a'), tool('b')], toolChoice: { type: 'tool', name: 'a' } }),
    ).toThrow(/forcing a specific tool/);
    expect(() =>
      cohereAdapter.serializeRequest(ctx(), { ...base, tools: [tool('b')], toolChoice: { type: 'tool', name: 'a' } }),
    ).toThrow(/forcing a specific tool/);
    expect(() => cohereAdapter.serializeRequest(ctx(), { ...base, toolChoice: { type: 'tool', name: 'a' } })).toThrow(
      /forcing a specific tool/,
    );
  });

  it('serializes tool_use.input as a JSON string in tool_calls.function.arguments', () => {
    const ir: IRRequest = {
      system: [],
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'fn', input: { x: 1 } }],
        },
      ],
    };
    const out = JSON.parse(cohereAdapter.serializeRequest(ctx(), ir)) as {
      messages: Array<{ tool_calls?: Array<{ function: { arguments: string } }> }>;
    };
    const args = out.messages[0].tool_calls![0].function.arguments;
    expect(typeof args).toBe('string');
    expect(JSON.parse(args)).toEqual({ x: 1 });
  });
});

describe('cohereAdapter.parseResponse', () => {
  it('parses a normal message response', () => {
    const ir = cohereAdapter.parseResponse(
      JSON.stringify({
        id: 'c1',
        finish_reason: 'COMPLETE',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Hi.' }],
        },
        usage: {
          tokens: { input_tokens: 5, output_tokens: 1 },
          billed_units: { input_tokens: 5, output_tokens: 1 },
        },
      }),
    );
    if ('error' in ir) throw new Error('expected success');
    expect(ir.content).toEqual([{ type: 'text', text: 'Hi.' }]);
    expect(ir.stopReason).toBe('end_turn');
    expect(ir.usage).toEqual({ inputTokens: 5, outputTokens: 1 });
  });

  it('parses tool_plan + tool_calls response', () => {
    const ir = cohereAdapter.parseResponse(
      JSON.stringify({
        id: 'c1',
        finish_reason: 'TOOL_CALL',
        message: {
          role: 'assistant',
          tool_plan: 'looking up weather',
          tool_calls: [
            { id: 't1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Tokyo"}' } },
          ],
          content: [],
        },
        usage: { tokens: { input_tokens: 5, output_tokens: 3 } },
      }),
    );
    if ('error' in ir) throw new Error('expected success');
    expect(ir.content[0]).toEqual({ type: 'thinking', text: 'looking up weather', toolPlanning: true });
    expect(ir.content[1].type).toBe('tool_use');
    expect(ir.stopReason).toBe('tool_use');
  });
});

describe('cohereAdapter round-trip', () => {
  it('parse → serialize → parse preserves simple chat', () => {
    const original = JSON.stringify({
      model: 'command-a-03-2025',
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'hi' },
      ],
      temperature: 0.3,
      max_tokens: 128,
    });
    const ir1 = cohereAdapter.parseRequest(original);
    const wire = cohereAdapter.serializeRequest(ctx(), ir1);
    const ir2 = cohereAdapter.parseRequest(wire);
    expect(ir2.system).toEqual(ir1.system);
    expect(ir2.messages).toEqual(ir1.messages);
    expect(ir2.temperature).toBe(ir1.temperature);
    expect(ir2.maxTokens).toBe(ir1.maxTokens);
  });
});

describe('cohereAdapter stream parsing', () => {
  it('emits the full event sequence for a plain text turn', () => {
    const parser = cohereAdapter.createStreamParser();
    const chunks = [
      'data: {"type":"message-start","id":"c1","delta":{"message":{"role":"assistant"}}}\n\n',
      'data: {"type":"content-start","index":0,"delta":{"message":{"content":{"type":"text","text":""}}}}\n\n',
      'data: {"type":"content-delta","index":0,"delta":{"message":{"content":{"text":"Hel"}}}}\n\n',
      'data: {"type":"content-delta","index":0,"delta":{"message":{"content":{"text":"lo"}}}}\n\n',
      'data: {"type":"content-end","index":0}\n\n',
      'data: {"type":"message-end","delta":{"finish_reason":"COMPLETE","usage":{"tokens":{"input_tokens":3,"output_tokens":2}}}}\n\n',
    ];
    const events: IRStreamEvent[] = [];
    for (const c of chunks) events.push(...parser.process(c));
    events.push(...parser.flush());

    const types = events.map((e) => e.type);
    expect(types).toEqual([
      'message_start',
      'content_block_start',
      'text_delta',
      'text_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ]);

    const text = events
      .filter((e): e is Extract<IRStreamEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    expect(text).toBe('Hello');
  });

  it('emits thinking block for tool-plan-delta frames', () => {
    const parser = cohereAdapter.createStreamParser();
    const chunks = [
      'data: {"type":"message-start","id":"c1","delta":{"message":{"role":"assistant"}}}\n\n',
      'data: {"type":"tool-plan-delta","delta":{"message":{"tool_plan":"looking"}}}\n\n',
      'data: {"type":"tool-plan-delta","delta":{"message":{"tool_plan":" up"}}}\n\n',
      'data: {"type":"tool-call-start","index":0,"delta":{"message":{"tool_calls":{"id":"t1","type":"function","function":{"name":"get_weather"}}}}}\n\n',
      'data: {"type":"tool-call-delta","index":0,"delta":{"message":{"tool_calls":{"function":{"arguments":"{\\"city\\""}}}}}\n\n',
      'data: {"type":"tool-call-delta","index":0,"delta":{"message":{"tool_calls":{"function":{"arguments":":\\"Tokyo\\"}"}}}}}\n\n',
      'data: {"type":"tool-call-end","index":0}\n\n',
      'data: {"type":"message-end","delta":{"finish_reason":"TOOL_CALL","usage":{"tokens":{"input_tokens":5,"output_tokens":10}}}}\n\n',
    ];
    const events: IRStreamEvent[] = [];
    for (const c of chunks) events.push(...parser.process(c));
    events.push(...parser.flush());

    // Expect: message_start, content_block_start(thinking toolPlanning), thinking_delta*2,
    // content_block_stop (thinking), content_block_start(tool_use), tool_input_delta*2,
    // content_block_stop (tool_use), message_delta, message_stop
    const thinkingStart = events.find((e) => e.type === 'content_block_start' && e.block.type === 'thinking');
    expect(thinkingStart).toBeDefined();
    if (thinkingStart && thinkingStart.type === 'content_block_start' && thinkingStart.block.type === 'thinking') {
      expect(thinkingStart.block.toolPlanning).toBe(true);
    }

    const thinkingDeltas = events
      .filter((e): e is Extract<IRStreamEvent, { type: 'thinking_delta' }> => e.type === 'thinking_delta')
      .map((e) => e.text)
      .join('');
    expect(thinkingDeltas).toBe('looking up');

    const toolStart = events.find((e) => e.type === 'content_block_start' && e.block.type === 'tool_use');
    expect(toolStart).toBeDefined();

    const toolArgs = events
      .filter((e): e is Extract<IRStreamEvent, { type: 'tool_input_delta' }> => e.type === 'tool_input_delta')
      .map((e) => e.partialJson)
      .join('');
    expect(toolArgs).toContain('Tokyo');

    const mdlt = events.find((e) => e.type === 'message_delta');
    if (mdlt && mdlt.type === 'message_delta') {
      expect(mdlt.stopReason).toBe('tool_use');
    }
  });

  it('forwards stream errors via message-end finish_reason:ERROR', () => {
    const parser = cohereAdapter.createStreamParser();
    parser.process('data: {"type":"message-start","id":"c1","delta":{"message":{"role":"assistant"}}}\n\n');
    const events = parser.process('data: {"type":"message-end","delta":{"finish_reason":"ERROR","error":"oops"}}\n\n');
    const err = events.find((e) => e.type === 'error');
    expect(err).toBeDefined();
    if (err && err.type === 'error') {
      expect(err.error.message).toBe('oops');
    }
  });
});

describe('cohereAdapter.serializeRequest — parameter ranges', () => {
  const base: IRRequest = { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }] };
  const serialize = (extra: Partial<IRRequest>, dstModel = 'command-a-03-2025') =>
    JSON.parse(cohereAdapter.serializeRequest(ctx({ dstModel }), { ...base, ...extra })) as Record<string, unknown>;

  it('clamps p into 0.01–0.99', () => {
    expect(serialize({ topP: 1 }).p).toBe(0.99);
    expect(serialize({ topP: 0 }).p).toBe(0.01);
    expect(serialize({ topP: 0.5 }).p).toBe(0.5);
  });

  it('sends k as an integer in 0–500', () => {
    expect(serialize({ topK: 1000 }).k).toBe(500);
    expect(serialize({ topK: 40.6 }).k).toBe(41);
  });

  it('sends thinking only with a budget above 0', () => {
    const model = 'command-a-reasoning-08-2025';
    expect(serialize({ thinking: { enabled: true, budgetTokens: 0 } }, model)).not.toHaveProperty('thinking');
    expect(serialize({ thinking: { enabled: true } }, model)).not.toHaveProperty('thinking');
    expect(serialize({ thinking: { enabled: true, budgetTokens: 2048 } }, model).thinking).toEqual({
      type: 'enabled',
      token_budget: 2048,
    });
  });
});

// What api.cohere.com refuses, by kind of model (every 400 seen live on
// 2026-12-22 with Command A, Command A Reasoning and Command A Plus).
describe('cohereAdapter — reasoning and non-reasoning models', () => {
  const REASONING = ['command-a-plus-05-2026', 'command-a-reasoning-08-2025', 'command-a-plus-09-2027'];
  const PLAIN = ['command-a-03-2025', 'command-r-08-2024', 'command-a-translate-08-2025'];
  const tool = (name: string) => ({ name, parameters: { type: 'object', properties: {} } });
  const user = { role: 'user' as const, content: [{ type: 'text' as const, text: 'Weather in Vienna?' }] };
  const call = { type: 'tool_use' as const, id: 't1', name: 'get_weather', input: { city: 'Vienna' } };
  const result = { role: 'user' as const, content: [{ type: 'tool_result' as const, toolUseId: 't1', content: { kind: 'text' as const, text: '12 degrees' } }] };
  type Wire = {
    messages: Array<{ role: string; content?: unknown; tool_plan?: string; tool_calls?: unknown[] }>;
    tools?: unknown[]; tool_choice?: string; thinking?: unknown; max_tokens?: number;
  };
  const send = (dstModel: string, ir: Partial<IRRequest>) =>
    JSON.parse(cohereAdapter.serializeRequest(ctx({ dstModel, dstProviderId: 'cohere' }), { system: [], messages: [user], maxTokens: 500, ...ir })) as Wire;

  // "messages with non-empty 'tool_calls' cannot contain content items of type 'text'"
  it('sends what the assistant said before a tool call as a message of its own', () => {
    const said = { type: 'text' as const, text: 'I look it up.' };
    const calling = { role: 'assistant', tool_calls: [expect.objectContaining({ id: 't1' })] };
    const between = (model: string, content: IRRequest['messages'][number]['content']) =>
      send(model, { messages: [user, { role: 'assistant', content }, result] }).messages.slice(1, -1);
    for (const model of [...PLAIN, ...REASONING]) {
      expect(between(model, [said, call]), model).toEqual([{ role: 'assistant', content: [said] }, calling]);
      expect(between(model, [call]), model).toEqual([calling]);
    }

    // A Cohere app's own plan. Command A Plus: "`tool plan` cannot be used with this model."
    const plan = { type: 'thinking' as const, text: 'I look it up.', toolPlanning: true };
    for (const model of PLAIN) expect(between(model, [plan, call]), model).toEqual([{ ...calling, tool_plan: 'I look it up.' }]);
    for (const model of REASONING) expect(between(model, [plan, call]), model).toEqual([{ role: 'assistant', content: [said] }, calling]);
  });

  // "thinking content is not allowed in chat history for non-reasoning models"
  it('sends earlier thinking only to a model that reasons', () => {
    const thinking = { type: 'thinking' as const, text: 'Hm.' };
    const text = { type: 'text' as const, text: 'Rain.' };
    const sent = (model: string, content: IRRequest['messages'][number]['content']) =>
      send(model, { messages: [user, { role: 'assistant', content }, user] }).messages.slice(1, -1);
    const calling = { role: 'assistant', tool_calls: [expect.objectContaining({ id: 't1' })] };
    const wire = { type: 'thinking', thinking: 'Hm.' };

    expect(sent('command-a-03-2025', [thinking, text])).toEqual([{ role: 'assistant', content: [text] }]);
    expect(sent('command-a-03-2025', [thinking, text, call])).toEqual([{ role: 'assistant', content: [text] }, calling]);
    expect(sent('command-a-03-2025', [thinking, call])).toEqual([calling]);
    expect(sent('command-a-plus-05-2026', [thinking, text])).toEqual([{ role: 'assistant', content: [wire, text] }]);
    expect(sent('command-a-plus-05-2026', [thinking, text, call])).toEqual([{ role: 'assistant', content: [wire, text] }, calling]);
    expect(sent('command-a-plus-05-2026', [thinking, call])).toEqual([{ ...calling, content: [wire] }]);
  });

  // "must have non-empty content or tool calls"
  it('leaves out an assistant message with nothing left in it', () => {
    const messages = [user, { role: 'assistant' as const, content: [{ type: 'thinking' as const, text: 'Hm.' }] }, user];
    expect(send('command-a-03-2025', { messages }).messages.map((m) => m.role)).toEqual(['user', 'user']);
    expect(send('command-a-03-2025', { messages: [user, { role: 'assistant', content: [{ type: 'text', text: '' }] }, user] }).messages).toHaveLength(2);
  });

  // "`thinking` parameter is not supported with the specified model."
  it('asks only a model that reasons for thinking', () => {
    const thinking = { enabled: true, budgetTokens: 200 };
    for (const model of PLAIN) expect(send(model, { thinking }), model).not.toHaveProperty('thinking');
    for (const model of REASONING) expect(send(model, { thinking }).thinking, model).toEqual({ type: 'enabled', token_budget: 200 });
  });

  // "tool_choice is not supported for this model"
  it('asks for a forced tool in words where tool_choice is refused', () => {
    const tools = [tool('get_weather'), tool('save_note')];
    for (const model of REASONING) {
      const any = send(model, { tools, toolChoice: { type: 'any' }, system: [{ text: 'Be brief.' }] });
      expect(any, model).not.toHaveProperty('tool_choice');
      expect(any.tools).toHaveLength(2);
      expect(any.messages[0]).toEqual({ role: 'system', content: expect.stringMatching(/^Be brief\.\n\nYou must call one of the provided tools/) });
      // Named among several: refused elsewhere for want of a way to say it.
      const named = send(model, { tools, toolChoice: { type: 'tool', name: 'save_note' } });
      expect(named.messages[0].content).toContain('You must call the save_note tool');
      // No tool may be called: none is offered.
      const none = send(model, { tools, toolChoice: { type: 'none' } });
      expect(none).not.toHaveProperty('tools');
      expect(none).not.toHaveProperty('tool_choice');
      expect(send(model, { toolChoice: { type: 'any' } }).messages).toHaveLength(1);
    }
    expect(send('command-a-03-2025', { tools, toolChoice: { type: 'any' } }).tool_choice).toBe('REQUIRED');
  });

  it('streams a reasoning model\'s thoughts as thinking, not as text', () => {
    const parser = cohereAdapter.createStreamParser();
    const frame = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
    const events = parser.process([
      frame({ type: 'message-start', id: 'm', delta: { message: { role: 'assistant' } } }),
      frame({ type: 'content-start', index: 0, delta: { message: { content: { type: 'thinking', thinking: '' } } } }),
      frame({ type: 'content-delta', index: 0, delta: { message: { content: { thinking: 'Hm.' } } } }),
      frame({ type: 'content-end', index: 0 }),
      frame({ type: 'content-start', index: 1, delta: { message: { content: { type: 'text', text: '' } } } }),
      frame({ type: 'content-delta', index: 1, delta: { message: { content: { text: 'Rain.' } } } }),
      frame({ type: 'content-end', index: 1 }),
    ].join(''));
    expect(events.slice(1)).toEqual([
      { type: 'content_block_start', index: 0, block: { type: 'thinking' } },
      { type: 'thinking_delta', index: 0, text: 'Hm.' },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, block: { type: 'text' } },
      { type: 'text_delta', index: 1, text: 'Rain.' },
      { type: 'content_block_stop', index: 1 },
    ]);
  });
});

describe('cohereAdapter.shapeRequestForModel — a Cohere app pinned to another Cohere model', () => {
  const shape = (dstModel: string, body: Record<string, unknown>) => {
    cohereAdapter.shapeRequestForModel!(body, { dstModel, dstProviderId: 'cohere' });
    return body;
  };
  const user = { role: 'user', content: 'Weather?' };
  const calls = [{ id: 't1', type: 'function', function: { name: 'f', arguments: '{}' } }];

  it('fits a request to a model that reasons', () => {
    expect(shape('command-a-plus-05-2026', {
      model: 'command-a-plus-05-2026', max_tokens: 9_999_999, thinking: { type: 'disabled' }, tools: [{ type: 'function' }], tool_choice: 'REQUIRED',
      messages: [user, { role: 'assistant', tool_plan: 'I look.', tool_calls: calls }],
    })).toEqual({
      model: 'command-a-plus-05-2026', max_tokens: 64_000, tools: [{ type: 'function' }],
      messages: [
        { role: 'system', content: expect.stringContaining('You must call one of the provided tools') },
        user,
        { role: 'assistant', content: [{ type: 'text', text: 'I look.' }] },
        { role: 'assistant', tool_calls: calls },
      ],
    });
    expect(shape('command-a-plus-05-2026', { tools: [{}], tool_choice: 'NONE', messages: [user] })).toEqual({ messages: [user] });
    // Command A Reasoning can turn it off.
    expect(shape('command-a-reasoning-08-2025', { thinking: { type: 'disabled' }, messages: [user] })).toHaveProperty('thinking');
  });

  it('fits a request to one that does not', () => {
    expect(shape('command-a-03-2025', {
      thinking: { type: 'enabled', token_budget: 100 }, tool_choice: 'REQUIRED', tools: [{}],
      messages: [
        user, { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm.' }, { type: 'text', text: 'Rain.' }] },
        user, { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm.' }], tool_calls: calls },
        user, { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm.' }] },
      ],
    })).toEqual({
      tool_choice: 'REQUIRED', tools: [{}],
      messages: [user, { role: 'assistant', content: [{ type: 'text', text: 'Rain.' }] }, user, { role: 'assistant', content: [], tool_calls: calls }, user],
    });
  });
});

describe('cohereAdapter — a Cohere app routed elsewhere', () => {
  it('keeps what the assistant said when it is a plain string', () => {
    const ir = cohereAdapter.parseRequest(JSON.stringify({
      model: 'command-a-03-2025',
      messages: [{ role: 'user', content: 'My name is Ann.' }, { role: 'assistant', content: 'Hello Ann!' }, { role: 'assistant', content: '' }, { role: 'user', content: 'Who am I?' }],
    }));
    expect(ir.messages[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Hello Ann!' }] });
    expect(ir.messages[2]).toEqual({ role: 'assistant', content: [] });
  });

  it('gets the text first when Claude thought without saying what', () => {
    const wire = JSON.parse(cohereAdapter.serializeResponse(ctx(), {
      id: 'm', content: [{ type: 'thinking', text: '' }, { type: 'text', text: 'Rain.' }], stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 2 },
    }));
    expect(wire.message.content).toEqual([{ type: 'text', text: 'Rain.' }]);
  });

  // As Command A Plus numbers its own (live 2026-12-22).
  it('streams text blocks and tool calls each counted from 0', () => {
    const events: IRStreamEvent[] = [
      { type: 'message_start', id: 'm', usage: {} },
      { type: 'content_block_start', index: 0, block: { type: 'thinking' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, block: { type: 'text' } },
      { type: 'text_delta', index: 1, text: 'I look.' },
      { type: 'content_block_stop', index: 1 },
      ...[2, 3].flatMap((index): IRStreamEvent[] => [
        { type: 'content_block_start', index, block: { type: 'tool_use', id: `t${index}`, name: 'f' } },
        { type: 'tool_input_delta', index, partialJson: '{}' },
        { type: 'content_block_stop', index },
      ]),
    ];
    const frames = cohereAdapter.createStreamSerializer(ctx()).process(events).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as { type: string; index?: number });
    expect(frames.filter((f) => f.index !== undefined).map((f) => `${f.type} ${f.index}`)).toEqual([
      'content-start 0', 'content-delta 0', 'content-end 0',
      'tool-call-start 0', 'tool-call-delta 0', 'tool-call-end 0',
      'tool-call-start 1', 'tool-call-delta 1', 'tool-call-end 1',
    ]);
  });
});

// "'text' field must not be empty"
it('cohereAdapter sends no empty text', () => {
  const wire = JSON.parse(cohereAdapter.serializeRequest(ctx(), {
    system: [], messages: [{ role: 'user', content: [{ type: 'text', text: '' }, { type: 'text', text: 'Hi' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Yes?' }] }, { role: 'user', content: [{ type: 'text', text: '' }] }],
  } as IRRequest));
  expect(wire.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  expect(JSON.stringify(wire.messages[0])).not.toContain('""');
});
