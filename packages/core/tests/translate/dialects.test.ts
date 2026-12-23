import { describe, expect, it } from 'vitest';
import '../../src/translate/mobile-entry.js';
import { createTranslationContext, isChatCompletionsEndpoint, needsTranslation, registeredFamilies } from '../../src/translate/index.js';
import vectors from '../vectors/dialects.json';

interface Bridge {
  buildTranslationContext(...args: Array<string | boolean>): string;
  needsTranslation(src: string, dst: string, model: string, url: string, body: string): boolean;
  rewriteTranslatedUrl(ctx: string, base?: string): string | null;
  rewriteSwappedUrl(src: string, url: string, dst: string, model: string, stream: boolean, base?: string): string | null;
  tryTranslateRequest(ctx: string, body: string): string;
}
const bridge = (globalThis as unknown as { BYOKY_TRANSLATE: Bridge }).BYOKY_TRANSLATE;
type Vector = { src: string; dst: string; model: string; url: string; body: { model: string; stream?: boolean }; baseUrl?: string; to?: string };

describe('which API a routed request goes to (shared vectors)', () => {
  it.each(vectors.translated)('$name', (v) => {
    const body = JSON.stringify(v.body);
    const stream = (v as Vector).body.stream === true;
    const request = { srcProviderId: v.src, dstProviderId: v.dst, dstModel: v.model, url: v.url, body };
    expect(createTranslationContext({ ...request, isStreaming: stream, requestId: 'r' })).toMatchObject({ srcDialect: v.srcDialect, dstDialect: v.dstDialect });
    expect(needsTranslation(request)).toBe(true);
    expect(bridge.needsTranslation(v.src, v.dst, v.model, v.url, body)).toBe(true);
    const ctx = bridge.buildTranslationContext(v.src, v.dst, v.body.model, v.model, stream, 'r', body, v.url);
    expect(bridge.rewriteTranslatedUrl(ctx, (v as Vector).baseUrl ?? '')).toBe(v.to);
    expect(JSON.parse(bridge.tryTranslateRequest(ctx, body))).toHaveProperty('body');
  });

  it.each(vectors.untranslated)('$name stays as it is', (v) => {
    const { src, dst, model, url, baseUrl, to } = v as Vector;
    expect(bridge.needsTranslation(src, dst, model, url, JSON.stringify(v.body))).toBe(false);
    if (to) expect(bridge.rewriteSwappedUrl(src, url, dst, model, false, baseUrl ?? '')).toBe(to);
  });
});

describe('OpenAI\'s two APIs', () => {
  it('are both chat endpoints of its family, which stays one', () => {
    expect(isChatCompletionsEndpoint('openai', 'https://api.openai.com/v1/responses')).toBe(true);
    expect(isChatCompletionsEndpoint('openai', 'https://api.openai.com/v1/responses/input_tokens')).toBe(false);
    expect(isChatCompletionsEndpoint('anthropic', 'https://api.anthropic.com/v1/responses')).toBe(false);
    expect(registeredFamilies().sort()).toEqual(['anthropic', 'cohere', 'gemini', 'openai']);
  });

  it('a request that can\'t be translated is named for the app', () => {
    const body = JSON.stringify({ model: 'gpt-5.5', input: 'hi', previous_response_id: 'resp_1' });
    const ctx = bridge.buildTranslationContext('openai', 'anthropic', 'gpt-5.5', 'claude-sonnet-5-6', false, 'r', body, 'https://api.openai.com/v1/responses');
    expect(JSON.parse(bridge.tryTranslateRequest(ctx, body))).toEqual({ error: { code: 'UNSUPPORTED_FEATURE', message: expect.stringContaining('previous_response_id') } });
  });
});
