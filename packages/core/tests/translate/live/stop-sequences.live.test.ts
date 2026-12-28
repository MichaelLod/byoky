import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import {
  buildHeaders, createStreamTranslator, createTranslationContext, needsTranslation, rewriteProxyUrl, rewriteRequestModel, translateRequest, translateResponse,
} from '../../../src/index.js';

/**
 * An OpenAI app whose group pins a model that refuses `stop`, against the
 * real OpenAI: the refusal itself, and the reply Byoky ends in its place.
 * Costs well under a cent per run. A provider that is overloaded or out of
 * quota (429, 5xx) skips the case.
 */

const KEY = process.env.OPENAI_API_KEY;
const URL = 'https://api.openai.com/v1/chat/completions';
const PINNED = 'gpt-5.4-nano';
const ask = { model: 'gpt-4.1', stop: ['four'], messages: [{ role: 'user' as const, content: 'Write exactly this, in lower case and nothing else: one two three four five six' }] };

const send = (body: string) => fetch(rewriteProxyUrl('openai', PINNED, false)!, {
  method: 'POST', headers: buildHeaders('openai', { 'content-type': 'application/json' }, KEY!, 'api_key'), body,
});

describe.concurrent.skipIf(!KEY)('stop sequences a pinned OpenAI model refuses', () => {
  it('are refused when they are sent', { timeout: 60_000 }, async (t) => {
    const res = await send(rewriteRequestModel({ dstProviderId: 'openai', dstModel: PINNED, url: URL }, JSON.stringify(ask)));
    if (res.status === 429 || res.status >= 500) t.skip();
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("'stop' is not supported");
  });

  it.for([false, true])('end the reply all the same (streamed: %s)', { timeout: 60_000 }, async (stream, t) => {
    const client = new OpenAI({
      apiKey: 'x', maxRetries: 0,
      fetch: async (_url, init) => {
        const body = String(init!.body);
        const routed = { srcProviderId: 'openai', dstProviderId: 'openai', dstModel: PINNED, url: URL, body };
        expect(needsTranslation(routed)).toBe(true);
        const ctx = createTranslationContext({ ...routed, srcModel: ask.model, isStreaming: stream, requestId: 'live' })!;
        const res = await send(translateRequest(ctx, body));
        const text = await res.text();
        if (res.status === 429 || res.status >= 500) t.skip(`${res.status} ${text.slice(0, 120)}`);
        if (!res.ok) return new Response(text, { status: res.status, headers: { 'content-type': 'application/json' } });
        if (!stream) return new Response(translateResponse(ctx, text), { headers: { 'content-type': 'application/json' } });
        const translator = createStreamTranslator(ctx);
        return new Response(translator.process(text) + translator.flush(), { headers: { 'content-type': 'text/event-stream' } });
      },
    });
    const reply = stream
      ? await client.chat.completions.stream({ ...ask }).finalChatCompletion()
      : await client.chat.completions.create({ ...ask });
    expect(reply.choices[0].message.content?.trim()).toBe('one two three');
    expect(reply.choices[0].finish_reason).toBe('stop');
  });
});
