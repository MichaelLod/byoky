import { describe, expect, it } from 'vitest';
import { createStreamTranslator, createTranslationContext, stopSequencesToCut, translateRequest, translateResponse } from '../../src/translate/index.js';
import type { ModelFamily, TranslationContext } from '../../src/translate/types.js';

// OpenAI's reasoning models refuse `stop` (400 "Unsupported parameter: 'stop'
// is not supported with this model", gpt-5.4-nano, 5.5, 6-luna and 6.3-astra,
// live 2026-12-22), and Cohere takes five sequences at most. Byoky then cuts
// the reply itself, where the provider would have.

const ctx = (srcFamily: ModelFamily, dstFamily: ModelFamily, over: Partial<TranslationContext> = {}): TranslationContext => ({
  srcFamily, dstFamily, srcModel: 'app-model', dstModel: 'gpt-5.5', dstProviderId: dstFamily, isStreaming: false, requestId: 'r', ...over,
});
const claudeApp = (stop_sequences: string[]) => JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 100, stop_sequences, messages: [{ role: 'user', content: 'Go' }] });
const sent = (c: TranslationContext, body: string) => JSON.parse(translateRequest(c, body)) as Record<string, unknown>;

describe('stop sequences the destination does not take', () => {
  it('OpenAI: left out for its reasoning models, at most four for the others', () => {
    const c = ctx('anthropic', 'openai');
    expect(sent(c, claudeApp(['END']))).not.toHaveProperty('stop');
    expect(stopSequencesToCut(c, claudeApp(['END']))).toEqual(['END']);

    const old = { ...c, dstModel: 'gpt-4.1' };
    expect(sent(old, claudeApp(['END'])).stop).toEqual(['END']);
    expect(stopSequencesToCut(old, claudeApp(['END']))).toBeUndefined();
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(sent(old, claudeApp(six)).stop).toEqual(six.slice(0, 4));
    expect(stopSequencesToCut(old, claudeApp(six))).toEqual(six);

    // Other hosts of the dialect have their own rules.
    const groq = { ...c, dstModel: 'openai/gpt-oss-120b', dstProviderId: 'groq' };
    expect(sent(groq, claudeApp(six)).stop).toEqual(six);
    expect(stopSequencesToCut(groq, claudeApp(six))).toBeUndefined();
  });

  it('Cohere and Gemini: at most five', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'];
    const cohere = ctx('anthropic', 'cohere', { dstModel: 'command-a-03-2025' });
    expect(sent(cohere, claudeApp(six)).stop_sequences).toEqual(six.slice(0, 5));
    expect(stopSequencesToCut(cohere, claudeApp(six))).toEqual(six);
    const gemini = ctx('anthropic', 'gemini', { dstModel: 'gemini-3.6-flash' });
    expect((sent(gemini, claudeApp(six)).generationConfig as { stopSequences: string[] }).stopSequences).toEqual(six.slice(0, 5));
    expect(stopSequencesToCut(gemini, claudeApp(['a']))).toBeUndefined();
  });

  it('Claude: a blank one', () => {
    const c = ctx('openai', 'anthropic', { dstModel: 'claude-sonnet-5-5' });
    const body = JSON.stringify({ model: 'gpt-5.5', stop: ['\n', 'END'], messages: [{ role: 'user', content: 'Go' }] });
    expect(sent(c, body).stop_sequences).toEqual(['END']);
    expect(stopSequencesToCut(c, body)).toEqual(['\n', 'END']);
  });

  it('nothing to cut without any, or in a body that is not a request', () => {
    const c = ctx('anthropic', 'openai');
    expect(stopSequencesToCut(c, claudeApp([]))).toBeUndefined();
    expect(stopSequencesToCut(c, '{"stop_sequences":')).toBeUndefined();
    expect(stopSequencesToCut(c, '')).toBeUndefined();
  });
});

describe('the reply is cut where the provider would have stopped', () => {
  const openAIReply = (content: string | null, tool_calls?: unknown[]) => JSON.stringify({
    id: 'x', object: 'chat.completion', model: 'gpt-5.5',
    choices: [{ index: 0, message: { role: 'assistant', content, ...(tool_calls ? { tool_calls } : {}) }, finish_reason: tool_calls ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 20 },
  });
  const claude = (stopSequences: string[], reply: string) =>
    JSON.parse(translateResponse(ctx('anthropic', 'openai', { stopSequences }), reply)) as { content: unknown[]; stop_reason: string; stop_sequence: string | null; usage: { output_tokens: number } };

  it('in a whole reply', () => {
    const r = claude(['\nObservation:', 'END'], openAIReply('Action: search\nObservation: made up\nEND'));
    expect(r).toMatchObject({ content: [{ type: 'text', text: 'Action: search' }], stop_reason: 'stop_sequence', stop_sequence: '\nObservation:' });
    // The tokens were used all the same.
    expect(r.usage.output_tokens).toBe(20);
    // The one that is complete first, even if another began earlier.
    expect(claude(['b c d', 'c'], openAIReply('a b c d'))).toMatchObject({ content: [{ type: 'text', text: 'a b ' }], stop_sequence: 'c' });
  });

  it('and is left alone without one', () => {
    expect(claude(['END'], openAIReply('All of it.'))).toMatchObject({ content: [{ type: 'text', text: 'All of it.' }], stop_reason: 'end_turn', stop_sequence: null });
  });

  it('drops a tool call that came after it', () => {
    const call = [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }];
    expect(claude(['END'], openAIReply('One END two', call))).toMatchObject({ content: [{ type: 'text', text: 'One ' }], stop_reason: 'stop_sequence' });
    expect(claude(['END'], openAIReply('One', call)).content).toHaveLength(2);
  });

  function stream(stopSequences: string[], parts: string[], src: ModelFamily = 'anthropic') {
    const frames = [
      ...parts.map((content) => ({ id: 'x', choices: [{ index: 0, delta: { content }, finish_reason: null }] })),
      { id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { id: 'x', choices: [], usage: { prompt_tokens: 5, completion_tokens: 20 } },
    ].map((f) => `data: ${JSON.stringify(f)}\n\n`).concat('data: [DONE]\n\n');
    const t = createStreamTranslator(ctx(src, 'openai', { stopSequences, isStreaming: true }));
    const out = frames.map((f) => t.process(f));
    return { out, all: out.join('') + t.flush() };
  }
  const events = (sse: string) => sse.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)) as Record<string, any>);
  const text = (sse: string) => events(sse).filter((e) => e.type === 'content_block_delta').map((e) => e.delta.text).join('');

  it('in a stream, also when the sequence comes in pieces', () => {
    const { all } = stream(['\nObservation:'], ['Action: se', 'arch\nObs', 'erva', 'tion: made', ' up']);
    expect(text(all)).toBe('Action: search');
    const ev = events(all);
    expect(ev.map((e) => e.type)).toEqual(expect.arrayContaining(['message_start', 'content_block_stop', 'message_delta', 'message_stop']));
    expect(ev.filter((e) => e.type === 'content_block_stop')).toHaveLength(1);
    expect(ev.find((e) => e.type === 'message_delta')).toMatchObject({ delta: { stop_reason: 'stop_sequence', stop_sequence: '\nObservation:' }, usage: { output_tokens: 20 } });
    expect(ev.at(-1)!.type).toBe('message_stop');
  });

  it('a stream holds back only what could be the start of one', () => {
    const { out, all } = stream(['###'], ['Hello #', '1 and #', '#', ' two']);
    expect(text(out[0])).toBe('Hello ');
    expect(text(out[1])).toBe('#1 and ');
    expect(text(out[2])).toBe('');
    expect(text(all)).toBe('Hello #1 and ## two');
    expect(events(all).find((e) => e.type === 'message_delta')!.delta.stop_reason).toBe('end_turn');
  });

  it('what was held back at the end still arrives', () => {
    expect(text(stream(['###'], ['Item ', '##']).all)).toBe('Item ##');
  });

  it('for an app of any family', () => {
    for (const src of ['gemini', 'cohere'] as const) {
      const { all } = stream(['END'], ['One E', 'ND two'], src);
      expect(all, src).toContain('One ');
      expect(all, src).not.toContain('two');
    }
  });
});

// Which of these requests are translated at all: tests/vectors/dialects.json.
describe('an OpenAI app whose group pins a model that refuses its stop sequences', () => {
  const app = {
    model: 'gpt-4.1', max_tokens: 9, temperature: 0.2, stop: ['END'], seed: 7, metadata: { run: 'a' },
    messages: [{ role: 'developer', content: 'Be brief' }, { role: 'user', content: 'Go', name: 'ann' }],
    response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: { type: 'object' } } },
  };
  const context = (dstModel: string, body: object) => createTranslationContext({
    srcProviderId: 'openai', dstProviderId: 'openai', srcModel: 'gpt-4.1', dstModel, isStreaming: false, requestId: 'r',
    url: 'https://api.openai.com/v1/chat/completions', body: JSON.stringify(body),
  })!;

  it('has its request sent with every other field it has', () => {
    const { stop: _stop, max_tokens: _max, temperature: _temperature, ...kept } = app;
    expect(sent(context('gpt-5.5', app), JSON.stringify(app))).toEqual({ ...kept, model: 'gpt-5.5', max_completion_tokens: 9 });
  });

  it('and with as many as the model takes', () => {
    const five = { ...app, stop: ['a', 'b', 'c', 'd', 'e'] };
    const c = context('gpt-4.1-mini', five);
    expect(sent(c, JSON.stringify(five))).toMatchObject({ model: 'gpt-4.1-mini', stop: ['a', 'b', 'c', 'd'], temperature: 0.2 });
    expect(c.stopSequences).toEqual(five.stop);
  });

  it('gets its reply cut there', () => {
    const reply = { id: 'x', model: 'gpt-5.5', choices: [{ index: 0, message: { role: 'assistant', content: 'One END two' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 20 } };
    expect(JSON.parse(translateResponse(context('gpt-5.5', app), JSON.stringify(reply)))).toMatchObject({
      object: 'chat.completion', model: 'gpt-4.1', usage: { completion_tokens: 20 },
      choices: [{ message: { content: 'One ' }, finish_reason: 'stop' }],
    });
  });
});
