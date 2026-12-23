import { readFileSync } from 'node:fs';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import {
  createStreamTranslator,
  createTranslationContext,
  translateErrorResponse,
  translateRequest,
  translateResponse,
} from '../../../src/translate/index.js';
import type { TranslationContext } from '../../../src/translate/index.js';

const URL_RESPONSES = 'https://api.openai.com/v1/responses';
const URL_CHAT = 'https://api.openai.com/v1/chat/completions';
const URL_MESSAGES = 'https://api.anthropic.com/v1/messages';

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/openai-responses/${name}`, import.meta.url), 'utf8');

type Json = Record<string, any>;

function context(src: string, dst: string, dstModel: string, url: string, body: Json): TranslationContext {
  const ctx = createTranslationContext({
    srcProviderId: src, dstProviderId: dst, dstModel, url, body: JSON.stringify(body),
    srcModel: body.model, isStreaming: body.stream === true, requestId: 'r1',
  });
  if (!ctx) throw new Error('no context');
  return ctx;
}

/** A Responses app's request, as it reaches Claude. */
function toClaude(body: Json): Json {
  return JSON.parse(translateRequest(context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, body), JSON.stringify(body)));
}

/** A Claude app's request with tools, as it reaches GPT-6 Luna on the Responses API. */
function toLuna(body: Json): Json {
  return JSON.parse(translateRequest(context('anthropic', 'openai', 'gpt-6-luna', URL_MESSAGES, body), JSON.stringify(body)));
}

const WEATHER = { type: 'function', name: 'get_weather', description: 'Weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } };
const CLAUDE_WEATHER = { name: 'get_weather', description: 'Weather', input_schema: WEATHER.parameters };
const CLAUDE_APP = { model: 'claude-sonnet-5-6', max_tokens: 2000, tools: [CLAUDE_WEATHER], messages: [{ role: 'user', content: 'Weather in Vienna?' }] };

/** Claude's stream: thinking, a sentence, a call. */
const claudeStream = (tool: { name: string; json: string[] }, stop = 'tool_use') => [
  { type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-6', usage: { input_tokens: 20, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Look it ' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'up.' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'CLAUDESIG' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'One ' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'moment.' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: tool.name, input: {} } },
  ...tool.json.map((partial_json) => ({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json } })),
  { type: 'content_block_stop', index: 2 },
  { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 30 } },
  { type: 'message_stop' },
].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

/** What the app gets for `upstream`, fed in pieces of `size` characters. */
function streamed(ctx: TranslationContext, upstream: string, size = upstream.length): string {
  const t = createStreamTranslator(ctx);
  let out = '';
  for (let i = 0; i < upstream.length; i += size) out += t.process(upstream.slice(i, i + size));
  return out + t.flush();
}

const events = (sse: string): Json[] => sse.split('\n\n').filter(Boolean).map((f) => JSON.parse(f.slice(f.indexOf('data:') + 5)));

/** OpenAI's own SDK, answered with `body`. */
const sdk = (body: string, type: string, status = 200) => new OpenAI({
  apiKey: 'x', maxRetries: 0, fetch: async () => new Response(body, { status, headers: { 'content-type': type } }),
});

describe('a Responses app routed to another provider: the request', () => {
  it('sends the conversation, instructions and settings', () => {
    const out = toClaude({
      model: 'gpt-5.5', instructions: 'Be brief.', max_output_tokens: 500, tools: [WEATHER], tool_choice: 'auto', parallel_tool_calls: false,
      store: false, include: ['reasoning.encrypted_content'], prompt_cache_key: 'k', client_metadata: { a: 'b' },
      input: [
        { role: 'developer', content: 'Answer in German.' },
        { role: 'user', content: [{ type: 'input_text', text: 'Weather in Vienna and Graz?' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Moment.' }] },
        { type: 'function_call', call_id: 'c1', name: 'get_weather', arguments: '{"city":"Vienna"}' },
        { type: 'function_call', call_id: 'c2', name: 'get_weather', arguments: '{"city":"Graz"}' },
        { type: 'function_call_output', call_id: 'c1', output: '18' },
        { type: 'function_call_output', call_id: 'c2', output: [{ type: 'input_text', text: '17' }] },
        { role: 'user', content: 'And Linz?' },
      ],
    });
    expect(out.system).toBe('Be brief.\n\nAnswer in German.');
    expect(out.max_tokens).toBe(500);
    expect(out.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
    expect(out.tools).toEqual([{ name: 'get_weather', description: 'Weather', input_schema: WEATHER.parameters }]);
    expect(out.messages.map((m: Json) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(out.messages[1].content.map((b: Json) => b.type)).toEqual(['text', 'tool_use', 'tool_use']);
    expect(out.messages[2].content.map((b: Json) => b.tool_use_id ?? b.text)).toEqual(['c1', 'c2', 'And Linz?']);
  });

  it('takes a plain string, images, files and a schema', () => {
    expect(toClaude({ model: 'gpt-5.5', input: 'hi' }).messages).toEqual([{ role: 'user', content: 'hi' }]);
    const out = toClaude({
      model: 'gpt-5.5',
      input: [{ role: 'user', content: [
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' },
        { type: 'input_file', filename: 'a.pdf', file_data: 'data:application/pdf;base64,BBBB' },
        { type: 'input_file', file_url: 'https://example.com/b.pdf' },
      ] }],
      text: { format: { type: 'json_schema', name: 'x', strict: true, schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false } } },
    });
    expect(out.messages[0].content.map((b: Json) => [b.type, b.source.type])).toEqual([['image', 'base64'], ['document', 'base64'], ['document', 'url']]);
    expect(out.output_config.format.type).toBe('json_schema');
  });

  it('puts a tool\'s result right after its call when the user spoke in between', () => {
    const out = toClaude({ model: 'gpt-5.5', tools: [WEATHER], input: [
      { role: 'user', content: 'Weather?' },
      { type: 'function_call', call_id: 'c1', name: 'get_weather', arguments: '{}' },
      { role: 'user', content: 'Quick please' },
      { type: 'function_call_output', call_id: 'c1', output: '18' },
    ] });
    expect(out.messages[2].content.map((b: Json) => b.type)).toEqual(['tool_result', 'text']);
  });

  it('leaves room for a long answer: agents never name a limit', () => {
    expect(toClaude({ model: 'gpt-5.5', input: 'hi' }).max_tokens).toBe(32_000);
  });

  it('goes to a provider with Chat Completions only', () => {
    const body = { model: 'gpt-5.5', instructions: 'Be brief.', tools: [WEATHER], input: 'hi', stream: true };
    const ctx = context('openai', 'groq', 'llama-3.3-70b-versatile', URL_RESPONSES, body);
    expect([ctx.srcDialect, ctx.dstDialect]).toEqual(['openai-responses', 'openai']);
    const out = JSON.parse(translateRequest(ctx, JSON.stringify(body)));
    expect(out.messages).toEqual([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }]);
    expect(out.tools[0]).toEqual({ type: 'function', function: { name: 'get_weather', description: 'Weather', parameters: WEATHER.parameters } });
  });

  it.each([
    ['previous_response_id', { previous_response_id: 'resp_1' }],
    ['conversation', { conversation: 'conv_1' }],
    ['background', { background: true }],
    ['prompt', { prompt: { id: 'pmpt_1' } }],
    ['web_search', { tools: [{ type: 'web_search' }], tool_choice: { type: 'web_search' } }],
    ['file_search', { tools: [{ type: 'file_search', vector_store_ids: ['v'] }] }],
    ['code_interpreter', { tools: [{ type: 'code_interpreter', container: { type: 'auto' } }] }],
    ['mcp', { tools: [{ type: 'mcp', server_url: 'https://example.com' }] }],
    ['item_reference', { input: [{ type: 'item_reference', id: 'msg_1' }] }],
    ['compaction', { input: [{ type: 'compaction', encrypted_content: 'x' }] }],
  ])('refuses %s by name', (name, extra) => {
    const run = () => toClaude({ model: 'gpt-5.5', input: 'hi', ...extra });
    expect(run).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_FEATURE' }));
    expect(run).toThrow(name);
  });

  // Codex offers it with every request.
  it('leaves out a web search the model may use, and tells it so', () => {
    const out = toClaude({ model: 'gpt-5.5', instructions: 'Be brief.', input: 'hi', tools: [WEATHER, { type: 'web_search', external_web_access: false }, { type: 'image_generation' }] });
    expect(out.tools.map((t: Json) => t.name)).toEqual(['get_weather']);
    expect(out.system).toBe('Be brief.\n\nNot available in this conversation: web search and image generation. If the task needs it, say so.');
    expect(toClaude({ model: 'gpt-5.5', input: 'hi', tools: [{ type: 'web_search' }] })).not.toHaveProperty('tools');
  });

  it('allows the empty forms of those fields, and past calls of OpenAI\'s own tools', () => {
    const out = toClaude({ model: 'gpt-5.5', previous_response_id: null, conversation: null, background: false, tools: [],
      input: [{ role: 'user', content: 'a' }, { type: 'web_search_call', id: 'ws_1' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] });
    expect(out.messages).toHaveLength(3);
  });
});

describe('Codex\'s tools (recorded from codex-cli 0.179.0)', () => {
  const PATCH = { type: 'custom', name: 'apply_patch', description: 'Edits files.', format: { type: 'grammar', syntax: 'lark', definition: 'start: begin_patch' } };
  const SPAWN = { type: 'function', name: 'spawn_agent', strict: false, parameters: { type: 'object', properties: { message: { type: 'string', encrypted: true } } } };
  const LITE = {
    model: 'gpt-6-luna', stream: true,
    input: [
      { type: 'additional_tools', role: 'developer', tools: [
        { type: 'namespace', name: 'functions', description: '', tools: [PATCH, { ...WEATHER, name: 'wait' }] },
        { type: 'namespace', name: 'collaboration', tools: [SPAWN] },
        { type: 'namespace', name: 'mcp__docs__', tools: [{ ...WEATHER, name: 'wait' }] },
      ] },
      { role: 'user', content: 'Fix it' },
      { type: 'custom_tool_call', call_id: 'c1', name: 'apply_patch', input: '*** Begin Patch' },
      { type: 'custom_tool_call_output', call_id: 'c1', output: 'ok' },
      { type: 'function_call', call_id: 'c2', namespace: 'collaboration', name: 'spawn_agent', arguments: '{"message":"go"}' },
      { type: 'function_call_output', call_id: 'c2', output: 'started' },
      { type: 'agent_message', author: '/root/a', recipient: '/root', content: [{ type: 'encrypted_content', encrypted_content: 'All done.' }] },
    ],
  };

  it('are declared to the other provider as plain functions', () => {
    const out = toClaude(LITE);
    expect(out.tools.map((t: Json) => t.name)).toEqual(['apply_patch', 'wait', 'collaboration__spawn_agent', 'mcp__docs__wait']);
    expect(out.tools[0].input_schema.required).toEqual(['input']);
    expect(out.tools[0].input_schema.properties.input.description).toContain('start: begin_patch');
    expect(JSON.stringify(out.tools)).not.toContain('encrypted');
    expect(out.messages[1].content[0]).toEqual({ type: 'tool_use', id: 'c1', name: 'apply_patch', input: { input: '*** Begin Patch' } });
    expect(out.messages[3].content[0].name).toBe('collaboration__spawn_agent');
    expect(out.messages[4].content[1].text).toBe('Message from /root/a:\nAll done.');
  });

  it('refuses a message between agents that only OpenAI can decrypt', () => {
    const message = { type: 'agent_message', author: '/root', content: [{ type: 'encrypted_content', encrypted_content: `gAAAA${'x'.repeat(60)}==` }] };
    expect(() => toClaude({ ...LITE, input: [message] })).toThrow('encrypted');
  });

  it('come back as the calls Codex declared', () => {
    const ctx = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, LITE);
    const patch = '*** Begin Patch\n+"hi"\n*** End Patch';
    const json = JSON.stringify({ input: patch });
    const out = events(streamed(ctx, claudeStream({ name: 'apply_patch', json: [json.slice(0, 9), json.slice(9)] }), 7));
    const call = out.find((e) => e.type === 'response.output_item.done' && e.item.type === 'custom_tool_call')?.item;
    expect(call).toMatchObject({ call_id: 'toolu_1', name: 'apply_patch', input: patch });
    expect(call).not.toHaveProperty('namespace');
    expect(out.filter((e) => e.type === 'response.custom_tool_call_input.delta').map((e) => e.delta).join('')).toBe(patch);

    const spawn = events(streamed(ctx, claudeStream({ name: 'collaboration__spawn_agent', json: ['{"message":', '"go"}'] })));
    expect(spawn.at(-1)!.response.output.at(-1)).toMatchObject({ type: 'function_call', name: 'spawn_agent', namespace: 'collaboration', arguments: '{"message":"go"}' });
  });

  it('includes a tool search the app runs itself, and what it found', () => {
    const body = { model: 'gpt-5.5', tools: [{ type: 'tool_search', execution: 'client', description: 'Finds tools', parameters: { type: 'object', properties: { query: { type: 'string' } } } }],
      input: [
        { role: 'user', content: 'x' },
        { type: 'tool_search_call', call_id: 's1', execution: 'client', arguments: { query: 'docs' } },
        { type: 'tool_search_output', call_id: 's1', status: 'completed', execution: 'client', tools: [{ type: 'namespace', name: 'mcp__docs', tools: [{ ...WEATHER, name: 'read', defer_loading: true }] }] },
      ] };
    const out = toClaude(body);
    expect(out.tools.map((t: Json) => t.name)).toEqual(['tool_search', 'mcp__docs__read']);
    expect(out.messages[2].content[0].content).toBe('Found and now available: mcp__docs__read');
    const ctx = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, body);
    const reply = events(streamed(ctx, claudeStream({ name: 'tool_search', json: ['{"query":"a"}'] })));
    expect(reply.at(-1)!.response.output.at(-1)).toMatchObject({ type: 'tool_search_call', execution: 'client', call_id: 'toolu_1', arguments: { query: 'a' } });
  });

  it('keeps long and clashing names apart', () => {
    const long = 'x'.repeat(70);
    const out = toClaude({ model: 'gpt-5.5', input: 'hi', tools: [
      { ...WEATHER, name: 'a__b' }, { type: 'namespace', name: 'a', tools: [{ ...WEATHER, name: 'b' }] },
      { ...WEATHER, name: `${long}1` }, { ...WEATHER, name: `${long}2` },
    ] });
    const names = out.tools.map((t: Json) => t.name);
    expect(new Set(names).size).toBe(4);
    expect(names.every((n: string) => n.length <= 64)).toBe(true);
  });
});

describe('a Responses app routed to another provider: the reply', () => {
  const body = { model: 'gpt-5.5', input: 'hi', tools: [WEATHER], stream: true };
  const ctx = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, body);
  const upstream = claudeStream({ name: 'get_weather', json: ['{"city":', '"Vienna"}'] });

  it.each([1, 13, 100_000])('OpenAI\'s SDK reads the stream (in pieces of %i)', async (size) => {
    const stream = sdk(streamed(ctx, upstream, size), 'text/event-stream').responses.stream({ model: 'gpt-5.5', input: 'hi' });
    const seen: string[] = [];
    for await (const event of stream) seen.push(event.type);
    const final = await stream.finalResponse();
    expect(seen[0]).toBe('response.created');
    expect(seen.filter((t) => /completed|incomplete|failed/.test(t))).toEqual(['response.completed']);
    expect(final.model).toBe('gpt-5.5');
    expect(final.output[1]).toMatchObject({ content: [{ type: 'output_text', text: 'One moment.' }] });
    expect(final.output.map((o) => o.type)).toEqual(['reasoning', 'message', 'function_call']);
    expect(final.output[2]).toMatchObject({ call_id: 'toolu_1', name: 'get_weather', arguments: '{"city":"Vienna"}' });
    expect(final.usage).toMatchObject({ input_tokens: 20, output_tokens: 30, total_tokens: 50 });
  });

  it('numbers its events, and names every item by one id', () => {
    const all = events(streamed(ctx, upstream));
    expect(all.map((e) => e.sequence_number)).toEqual(all.map((_, i) => i));
    for (const e of all.filter((x) => x.item_id)) {
      expect(all.find((x) => x.type === 'response.output_item.added' && x.output_index === e.output_index)!.item.id).toBe(e.item_id);
    }
    expect(all.at(-1)!.response.output.map((o: Json) => o.status ?? 'completed')).toEqual(['completed', 'completed', 'completed']);
  });

  it('OpenAI\'s SDK reads a whole reply', async () => {
    const reply = translateResponse(ctx, JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello' }], usage: { input_tokens: 3, output_tokens: 2 } }));
    const response = await sdk(reply, 'application/json').responses.create({ model: 'gpt-5.5', input: 'hi' });
    expect(response.output_text).toBe('Hello');
    expect(response.status).toBe('completed');
  });

  it('says when the answer was cut off', () => {
    const cut = events(streamed(ctx, claudeStream({ name: 'get_weather', json: ['{}'] }, 'max_tokens')));
    expect(cut.at(-1)).toMatchObject({ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } });
  });

  it('fails when the provider\'s stream breaks off, instead of passing half an answer as whole', () => {
    const broken = events(streamed(ctx, upstream.slice(0, upstream.indexOf('moment.'))));
    expect(broken.at(-1)).toMatchObject({ type: 'response.failed', response: { status: 'failed', error: { code: 'server_error' } } });
    expect(events(streamed(ctx, '')).map((e) => e.type)).toEqual(['response.created', 'response.in_progress', 'response.failed']);
  });

  it('passes an error on in OpenAI\'s form, whole and mid-stream', async () => {
    const error = translateErrorResponse(ctx, JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } }), 429)!;
    await expect(sdk(error, 'application/json', 429).responses.create({ model: 'gpt-5.5', input: 'hi' })).rejects.toMatchObject({ status: 429, type: 'rate_limit_error' });
    const mid = events(streamed(ctx, `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Busy' } })}\n\n`));
    expect(mid.at(-1)).toMatchObject({ type: 'response.failed', response: { error: { message: 'Busy' } } });
  });
});

describe('a request OpenAI serves only on its Responses API', () => {
  it('goes there, unstored, with the reasoning left on', () => {
    const out = toLuna({ ...CLAUDE_APP, system: 'Be brief.', temperature: 0.3, tool_choice: { type: 'any' } });
    expect(out).toEqual({
      model: 'gpt-6-luna', store: false, include: ['reasoning.encrypted_content'], instructions: 'Be brief.', max_output_tokens: 2000,
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'Weather in Vienna?' }] }],
      tools: [{ type: 'function', name: 'get_weather', description: 'Weather', parameters: WEATHER.parameters, strict: false }],
      tool_choice: 'required',
    });
  });

  it('keeps a Chat Completions app\'s own settings', () => {
    const body = {
      model: 'gpt-5.5', messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 5, reasoning_effort: 'high', verbosity: 'low', service_tier: 'flex',
      prompt_cache_key: 'k', parallel_tool_calls: false, tools: [{ type: 'function', function: { name: 'f', strict: true, parameters: { type: 'object', properties: {}, additionalProperties: false } } }],
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: { type: 'object' } } },
    };
    const out = JSON.parse(translateRequest(context('openai', 'openai', 'gpt-6.3-astra', URL_CHAT, body), JSON.stringify(body)));
    expect(out).toMatchObject({
      model: 'gpt-6.3-astra', reasoning: { effort: 'high' }, service_tier: 'flex', prompt_cache_key: 'k', parallel_tool_calls: false,
      // The least this API takes.
      max_output_tokens: 16,
      text: { verbosity: 'low', format: { type: 'json_schema', name: 'answer', strict: true } },
    });
    expect(out.tools[0].strict).toBe(true);
  });

  it('refuses several replies per request', () => {
    const body = { model: 'gpt-5.5', n: 2, messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', function: { name: 'f' } }] };
    expect(() => translateRequest(context('openai', 'openai', 'gpt-6.3-astra', URL_CHAT, body), JSON.stringify(body))).toThrow('n > 1');
  });

  it('sends a tool\'s pictures and files with its result', () => {
    const out = toLuna({ ...CLAUDE_APP, messages: [
      ...CLAUDE_APP.messages,
      { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${'a'.repeat(80)}`, name: 'get_weather', input: { city: 'Vienna' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${'a'.repeat(80)}`, content: [
        { type: 'text', text: 'A map' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      ] }] },
    ] });
    expect(out.input[1]).toMatchObject({ type: 'function_call', name: 'get_weather', arguments: '{"city":"Vienna"}' });
    expect(out.input[1].call_id.length).toBeLessThanOrEqual(64);
    expect(out.input[2].call_id).toBe(out.input[1].call_id);
    expect(out.input[2].output).toEqual([{ type: 'input_text', text: 'A map' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }]);
  });
});

describe('real replies of OpenAI\'s Responses API (recorded 2026-12-23)', () => {
  const claude = (stream = true) => context('anthropic', 'openai', 'gpt-6-luna', URL_MESSAGES, { ...CLAUDE_APP, stream });
  const chatBody = { model: 'gpt-5.5', stream: true, messages: [{ role: 'user', content: 'x' }], tools: [{ type: 'function', function: { name: 'get_weather' } }] };

  it('read whole', () => {
    expect(JSON.parse(translateResponse(claude(), fixture('text.json')))).toMatchObject({ content: [{ type: 'text', text: 'Hello from Vienna.' }], stop_reason: 'end_turn', model: 'claude-sonnet-5-6' });
    expect(JSON.parse(translateResponse(claude(), fixture('tool-call.json')))).toMatchObject({ content: [{ type: 'tool_use', name: 'get_weather', input: { city: 'Vienna' } }], stop_reason: 'tool_use' });
    expect(JSON.parse(translateResponse(claude(), fixture('incomplete.json'))).stop_reason).toBe('max_tokens');
    const reasoned = JSON.parse(translateResponse(claude(), fixture('reasoning.json')));
    expect(reasoned.content.map((b: Json) => b.type)).toEqual(['thinking', 'tool_use']);
    expect(reasoned.content[0].signature).toMatch(/^byoky:openai:gAAAA/);
    expect(reasoned.usage.output_tokens).toBeGreaterThan(0);
    expect(JSON.parse(translateErrorResponse(claude(), fixture('error.json'), 400)!)).toEqual({ type: 'error', error: { type: 'invalid_request_error', message: 'Unsupported parameter: \'temperature\' is not supported with this model.' } });
  });

  it.each([1, 37, 100_000])('read as a stream by a Claude app (in pieces of %i)', (size) => {
    const text = events(streamed(claude(), fixture('text.sse'), size));
    expect(text.filter((e) => e.delta?.type === 'text_delta').map((e) => e.delta.text).join('')).toBe('Hello from Vienna.');
    expect(text.at(-1)!.type).toBe('message_stop');

    const reasoned = events(streamed(claude(), fixture('reasoning.sse'), size));
    const starts = reasoned.filter((e) => e.type === 'content_block_start');
    expect(starts.map((e) => [e.index, e.content_block.type])).toEqual([[0, 'thinking'], [1, 'tool_use']]);
    expect(reasoned.filter((e) => e.type === 'content_block_stop')).toHaveLength(2);
    expect(reasoned.find((e) => e.delta?.type === 'signature_delta')!.delta.signature).toMatch(/^byoky:openai:gAAAA/);
    expect(JSON.parse(reasoned.filter((e) => e.delta?.type === 'input_json_delta').map((e) => e.delta.partial_json).join(''))).toEqual({ city: 'Vienna' });
    expect(reasoned.find((e) => e.type === 'message_delta')!.delta.stop_reason).toBe('tool_use');

    const cut = events(streamed(claude(), fixture('incomplete.sse'), size));
    expect(cut.find((e) => e.type === 'message_delta')!.delta.stop_reason).toBe('max_tokens');
  });

  it('read by OpenAI\'s SDK as Chat Completions', async () => {
    const ctx = context('openai', 'openai', 'gpt-6-luna', URL_CHAT, chatBody);
    expect([ctx.srcDialect, ctx.dstDialect]).toEqual(['openai', 'openai-responses']);
    const stream = sdk(streamed(ctx, fixture('reasoning.sse'), 50), 'text/event-stream').chat.completions.stream(chatBody as never);
    const final = await stream.finalChatCompletion();
    expect(final.choices[0].finish_reason).toBe('tool_calls');
    expect(final.choices[0].message.tool_calls![0]).toMatchObject({ function: { name: 'get_weather', arguments: '{"city":"Vienna"}' } });
  });

  it('end the app\'s reply at its stop sequence, which this API doesn\'t take', () => {
    const body = { ...CLAUDE_APP, stop_sequences: [' from'], stream: true };
    const ctx = context('anthropic', 'openai', 'gpt-6-luna', URL_MESSAGES, body);
    expect(JSON.parse(translateRequest(ctx, JSON.stringify(body)))).not.toHaveProperty('stop');
    const out = events(streamed(ctx, fixture('text.sse')));
    expect(out.filter((e) => e.delta?.text).map((e) => e.delta.text).join('')).toBe('Hello');
    expect(out.find((e) => e.type === 'message_delta')!.delta).toEqual({ stop_reason: 'stop_sequence', stop_sequence: ' from' });
  });
});

describe('reasoning across the turns of a tool loop', () => {
  const thinkingBack = (signature: string) => ({ ...CLAUDE_APP, messages: [
    ...CLAUDE_APP.messages,
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm', signature }, { type: 'tool_use', id: 't1', name: 'get_weather', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '18' }] },
  ] });

  it('gives OpenAI its own reasoning back unchanged', () => {
    const first = JSON.parse(translateResponse(context('anthropic', 'openai', 'gpt-6-luna', URL_MESSAGES, CLAUDE_APP), fixture('reasoning.json')));
    const encrypted = JSON.parse(fixture('reasoning.json')).output[0].encrypted_content;
    expect(toLuna(thinkingBack(first.content[0].signature)).input[1]).toEqual({ type: 'reasoning', summary: [], encrypted_content: encrypted });
  });

  it('leaves out reasoning another provider wrote, both ways', () => {
    expect(toLuna(thinkingBack('CLAUDESIG')).input.map((i: Json) => i.type ?? i.role)).toEqual(['user', 'function_call', 'function_call_output']);
    // The app is moved from OpenAI to a Claude key in the middle of its conversation.
    const ctx = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, { model: 'gpt-5.5' });
    const responses = { model: 'gpt-5.5', input: [{ role: 'user', content: 'x' }, { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'gAAAAx' }, { role: 'assistant', content: 'y' }, { role: 'user', content: 'z' }] };
    expect(translateRequest(ctx, JSON.stringify(responses))).not.toContain('gAAAA');
  });

  it('gives Claude its own thinking back to the letter, through a Responses app', () => {
    const body = { model: 'gpt-5.5', input: 'hi', tools: [WEATHER], stream: true };
    const ctx = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, body);
    const output = events(streamed(ctx, claudeStream({ name: 'get_weather', json: ['{}'] }))).at(-1)!.response.output;
    const next = toClaude({ ...body, input: [{ role: 'user', content: 'hi' }, ...output, { type: 'function_call_output', call_id: 'toolu_1', output: '18' }] });
    expect(next.messages[1].content[0]).toEqual({ type: 'thinking', thinking: 'Look it up.', signature: 'CLAUDESIG' });
    expect(next.messages[1].content.map((b: Json) => b.type)).toEqual(['thinking', 'text', 'tool_use']);
  });

  it('is nothing a Chat Completions app sees', () => {
    const body = { model: 'gpt-5.5', messages: [{ role: 'user', content: 'x' }], tools: [{ type: 'function', function: { name: 'get_weather' } }] };
    const reply = translateResponse(context('openai', 'openai', 'gpt-6-luna', URL_CHAT, body), fixture('reasoning.json'));
    expect(reply).not.toContain('gAAAA');
    expect(JSON.parse(reply).choices[0].message.tool_calls).toHaveLength(1);
  });
});

// Live 2026-12-23: OpenAI caches a repeated prompt by itself, Claude only when asked.
describe('an agent\'s prompt on Claude', () => {
  const agent = { model: 'gpt-5.5', input: 'hi', tools: [WEATHER] };
  it('is cached, but not a request that is likely the only one of its kind', () => {
    expect(toClaude(agent).cache_control).toEqual({ type: 'ephemeral' });
    expect(toClaude({ model: 'gpt-5.5', input: 'hi' })).not.toHaveProperty('cache_control');
    expect(toClaude({ ...agent, tool_choice: 'none' })).not.toHaveProperty('cache_control');
    expect(toClaude({ ...agent, tool_choice: { type: 'function', name: 'get_weather' } })).not.toHaveProperty('cache_control');
  });

  const usage = { input_tokens: 2, cache_creation_input_tokens: 400, cache_read_input_tokens: 12_000, output_tokens: 9 };
  const reply = JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', content: [{ type: 'text', text: 'a' }], usage });
  const stream = [
    { type: 'message_start', message: { id: 'm', model: 'x', usage: { ...usage, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { input_tokens: 2, output_tokens: 9 } },
    { type: 'message_stop' },
  ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

  it('is counted whole, with its cached part', () => {
    const counted = { input_tokens: 12_402, input_tokens_details: { cached_tokens: 12_000 }, output_tokens: 9, total_tokens: 12_411 };
    const responses = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_RESPONSES, { ...agent, stream: true });
    expect(JSON.parse(translateResponse(responses, reply)).usage).toMatchObject(counted);
    expect(events(streamed(responses, stream)).at(-1)!.response.usage).toMatchObject(counted);
    const chat = context('openai', 'anthropic', 'claude-sonnet-5-6', URL_CHAT, { model: 'gpt-5.5', messages: [], stream: true });
    const chatUsage = { prompt_tokens: 12_402, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 12_000 } };
    expect(JSON.parse(translateResponse(chat, reply)).usage).toMatchObject(chatUsage);
    expect(streamed(chat, stream)).toContain('"prompt_tokens":12402');
  });

  it('is counted for a Claude app as Claude counts it', () => {
    const ctx = context('anthropic', 'openai', 'gpt-6-luna', URL_MESSAGES, { ...CLAUDE_APP, stream: true });
    const cached = (name: string) => fixture(name).replace(/"cached_tokens": ?0/g, '"cached_tokens":20').replace(/"input_tokens": ?\d+/g, '"input_tokens":52');
    expect(JSON.parse(translateResponse(ctx, cached('tool-call.json'))).usage).toMatchObject({ input_tokens: 32, cache_read_input_tokens: 20 });
    expect(events(streamed(ctx, cached('tool-call.sse'))).find((e) => e.type === 'message_delta')!.usage).toMatchObject({ input_tokens: 32, cache_read_input_tokens: 20 });
  });
});

describe('the user id of a Claude app', () => {
  it('goes along when it fits, and is left out when Responses would refuse it', () => {
    expect(toLuna({ ...CLAUDE_APP, metadata: { user_id: 'u'.repeat(64) } }).user).toBe('u'.repeat(64));
    // Claude Code's: 176 characters.
    expect(toLuna({ ...CLAUDE_APP, metadata: { user_id: 'u'.repeat(65) } })).not.toHaveProperty('user');
  });
});
