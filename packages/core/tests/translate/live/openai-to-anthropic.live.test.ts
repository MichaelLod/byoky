import { describe, it, expect } from 'vitest';
import {
  translateRequest,
  translateResponse,
  createStreamTranslator,
} from '../../../src/translate/index.js';
import type { TranslationContext } from '../../../src/translate/types.js';
import { COLOR_PROMPT, RED_PNG_B64 } from './red-image.js';

/**
 * Live OpenAI→Anthropic translation tests.
 *
 * The SDK believes it's calling OpenAI; byoky reroutes via group binding to
 * Anthropic. The test sends an OpenAI-shaped request, translates to
 * Anthropic shape, fetches Anthropic, translates the response back to
 * OpenAI shape, and verifies the SDK would receive a valid OpenAI reply.
 */

const KEY = process.env.ANTHROPIC_API_KEY?.trim();

const DST_MODEL = 'claude-haiku-4-5-20251001';
const SRC_MODEL = 'gpt-5.4-nano';

function ctx(overrides: Partial<TranslationContext> = {}): TranslationContext {
  return {
    srcFamily: 'openai',
    dstFamily: 'anthropic',
    srcModel: SRC_MODEL,
    dstModel: DST_MODEL,
    isStreaming: false,
    requestId: 'live-test',
    ...overrides,
  };
}

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';

/** The full response: JSON for non-streaming, raw SSE text for streaming. */
async function callAnthropic(anthropicBody: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const response = await fetch(ANTHROPIC_API_URL, {
    method: 'POST',
    headers: {
      'x-api-key': KEY!,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: anthropicBody,
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  // For streaming we still buffer the entire response — the test rewrites
  // chunks all at once after, so we don't need true streaming here.
  const body = await response.text();
  return { status: response.status, headers, body };
}

describe.skipIf(!KEY)(`live openai→anthropic — non-streaming chat`, () => {
  it('translates a simple chat turn end-to-end', async () => {
    const c = ctx();
    const openAIRequest = {
      model: SRC_MODEL,
      messages: [{ role: 'user', content: 'Reply with exactly the word "ok" and nothing else.' }],
      max_tokens: 10,
    };

    const anthropicBody = translateRequest(c, JSON.stringify(openAIRequest));
    const { status, body: anthropicText } = await callAnthropic(anthropicBody);
    expect(status).toBe(200);

    const translated = translateResponse(c, anthropicText);
    const parsed = JSON.parse(translated) as {
      object: string;
      model: string;
      choices: Array<{
        message: { role: string; content: string | null; tool_calls?: unknown };
        finish_reason: string;
      }>;
      usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    };

    expect(parsed.object).toBe('chat.completion');
    expect(parsed.model).toBe(SRC_MODEL);
    expect(parsed.choices).toHaveLength(1);
    expect(parsed.choices[0].message.role).toBe('assistant');
    expect((parsed.choices[0].message.content ?? '').length).toBeGreaterThan(0);
    expect(['stop', 'length', 'tool_calls']).toContain(parsed.choices[0].finish_reason);
    expect(parsed.usage.prompt_tokens).toBeGreaterThan(0);
    expect(parsed.usage.completion_tokens).toBeGreaterThan(0);
    expect(parsed.usage.total_tokens).toBe(parsed.usage.prompt_tokens + parsed.usage.completion_tokens);
  }, 30_000);
});

describe.skipIf(!KEY)(`live openai→anthropic — streaming chat`, () => {
  it('translates an SSE stream end-to-end', async () => {
    const c = ctx({ isStreaming: true });
    const openAIRequest = {
      model: SRC_MODEL,
      messages: [{ role: 'user', content: 'Count to three. One word per response.' }],
      max_tokens: 30,
      stream: true,
    };

    const anthropicBody = translateRequest(c, JSON.stringify(openAIRequest));
    const { status, headers, body: rawSSE } = await callAnthropic(anthropicBody);
    expect(status).toBe(200);
    expect(headers['content-type'] ?? '').toContain('text/event-stream');

    // Feed the entire buffered SSE body through the translator in one shot
    // (the stream translator handles arbitrary buffering boundaries internally).
    const streamer = createStreamTranslator(c);
    let translated = streamer.process(rawSSE);
    translated += streamer.flush();

    // Parse the OpenAI-style SSE output: each frame is `data: <json>\n\n` or `data: [DONE]`.
    const dataLines = translated.split('\n').filter((l) => l.startsWith('data: '));
    const chunks: Array<Record<string, unknown> | '[DONE]'> = dataLines.map((l) => {
      const payload = l.slice(6);
      return payload === '[DONE]' ? '[DONE]' : (JSON.parse(payload) as Record<string, unknown>);
    });

    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks[chunks.length - 1]).toBe('[DONE]');

    // Find the role-establishing chunk
    const firstChunk = chunks.find((c) => c !== '[DONE]') as Record<string, unknown>;
    expect(firstChunk.object).toBe('chat.completion.chunk');
    expect(firstChunk.model).toBe(SRC_MODEL);

    // Concatenate all content deltas — should yield non-empty text.
    const text = (chunks.filter((c) => c !== '[DONE]') as Array<Record<string, unknown>>)
      .map((c) => {
        const choices = c.choices as Array<{ delta?: { content?: string } }> | undefined;
        return choices?.[0]?.delta?.content;
      })
      .filter((t): t is string => typeof t === 'string')
      .join('');
    expect(text.length).toBeGreaterThan(0);

    // Last non-DONE chunk has finish_reason and (if include_usage worked) usage.
    const lastChunkBeforeDone = (chunks.filter((c) => c !== '[DONE]') as Array<Record<string, unknown>>).pop();
    expect(lastChunkBeforeDone).toBeDefined();
    const usage = (lastChunkBeforeDone as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage;
    expect(usage).toBeDefined();
    expect(usage!.prompt_tokens).toBeGreaterThan(0);
    expect(usage!.completion_tokens).toBeGreaterThan(0);
  }, 30_000);
});

describe.skipIf(!KEY)(`live openai→anthropic — vision (image)`, () => {
  it('translates an image request end-to-end', async () => {
    const c = ctx();
    const openAIRequest = {
      model: SRC_MODEL,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: COLOR_PROMPT },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${RED_PNG_B64}` } },
          ],
        },
      ],
      max_tokens: 20,
    };

    const anthropicBody = translateRequest(c, JSON.stringify(openAIRequest));
    // The translated body must contain the base64 data (image survived translation).
    expect(anthropicBody).toContain(RED_PNG_B64);

    const { status, body: anthropicText } = await callAnthropic(anthropicBody);
    expect(status).toBe(200);

    const translated = translateResponse(c, anthropicText);
    const parsed = JSON.parse(translated) as {
      object: string;
      model: string;
      choices: Array<{
        message: { role: string; content: string | null };
        finish_reason: string;
      }>;
    };

    expect(parsed.object).toBe('chat.completion');
    expect(parsed.model).toBe(SRC_MODEL);
    expect(parsed.choices).toHaveLength(1);
    expect(parsed.choices[0].message.role).toBe('assistant');
    expect((parsed.choices[0].message.content ?? '').toLowerCase()).toContain('red');
  }, 30_000);
});

describe.skipIf(!KEY)(`live openai→anthropic — tool use`, () => {
  it('translates a tool-use round trip', async () => {
    const c = ctx();
    const openAIRequest = {
      model: SRC_MODEL,
      messages: [{ role: 'user', content: 'Use the get_weather tool to look up the weather for Tokyo.' }],
      max_tokens: 200,
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'Get the current weather for a city.',
            parameters: {
              type: 'object',
              properties: { city: { type: 'string', description: 'City name' } },
              required: ['city'],
            },
          },
        },
      ],
      tool_choice: 'auto',
    };

    const anthropicBody = translateRequest(c, JSON.stringify(openAIRequest));
    const { status, body: anthropicText } = await callAnthropic(anthropicBody);
    expect(status).toBe(200);

    const translated = translateResponse(c, anthropicText);
    const parsed = JSON.parse(translated) as {
      object: string;
      choices: Array<{
        message: {
          role: string;
          content: string | null;
          tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
        };
        finish_reason: string;
      }>;
    };

    expect(parsed.object).toBe('chat.completion');
    const choice = parsed.choices[0];
    expect(choice.message.role).toBe('assistant');
    expect(choice.message.tool_calls).toBeDefined();
    expect(choice.message.tool_calls!.length).toBeGreaterThan(0);
    const tc = choice.message.tool_calls![0];
    expect(tc.type).toBe('function');
    expect(tc.function.name).toBe('get_weather');
    expect(tc.id).toBeTruthy();
    const args = JSON.parse(tc.function.arguments) as { city?: string };
    expect(args.city).toBeTruthy();
    expect(choice.finish_reason).toBe('tool_calls');
  }, 30_000);
});
