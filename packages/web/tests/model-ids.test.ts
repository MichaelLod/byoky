import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DEFAULT_MODELS, MODELS, getModel } from '@byoky/core/models';
import { demoModels, openRouterName } from '../app/components/demo-models';

// Model ids the site must not tell anyone to use: shut down at the
// provider, so requests fail, or deprecated with a shutdown date. Checked
// 2026-11-01 against the deprecation pages:
//   platform.claude.com/docs/en/about-claude/model-deprecations
//   developers.openai.com/api/docs/deprecations
//   ai.google.dev/gemini-api/docs/deprecations
//   docs.cohere.com/docs/deprecations
// An entry matches the id and its dated snapshots, not longer ids.
const OFF_LIMITS: Record<string, string> = {
  'claude-sonnet-4-5': 'deprecated, retires 2026-11-30; use claude-sonnet-5-5',
  'claude-sonnet-4-20250514': 'retired 2026-06-15',
  'claude-opus-4-20250514': 'retired 2026-06-15',
  'claude-opus-4-1': 'retired 2026-08-05',
  'claude-3-7-sonnet': 'retired 2026-02-19',
  'claude-3-5-sonnet': 'retired 2025-10-28',
  'claude-3-5-haiku': 'retired 2026-02-19',
  'claude-3-opus': 'retired 2026-01-05',
  'gpt-4o': 'deprecated, shutdown 2027-01-14',
  'gpt-4o-mini': 'deprecated, shutdown 2027-01-14',
  'gpt-4.1': 'deprecated, shutdown 2027-01-14',
  'gpt-5-mini': 'deprecated, shutdown 2026-12-11',
  'gpt-5.4-nano': 'deprecated, shutdown 2027-04-01',
  'gemini-2.0-flash': 'shut down 2026-06-01',
  'gemini-3-pro-preview': 'shut down 2026-03-09',
  'gemini-3.1-flash-lite-preview': 'shut down 2026-05-25',
  'command-r-plus': 'the alias of command-r-plus-04-2024, deprecated 2025-09-15',
};

const appDir = join(__dirname, '..', 'app');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(tsx?|mdx?)$/.test(entry.name) ? [path] : [];
  });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('site model ids', () => {
  it('name no shut-down or deprecated models', () => {
    const hits: string[] = [];
    for (const file of sourceFiles(appDir)) {
      const text = readFileSync(file, 'utf-8');
      for (const [id, why] of Object.entries(OFF_LIMITS)) {
        if (new RegExp(`(?<![\\w.-])${escape(id)}(?![\\w.]|-(?!\\d{8}\\b|\\d{4}-\\d{2}-\\d{2}\\b))`).test(text)) {
          hits.push(`${relative(appDir, file)}: ${id} (${why})`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});

// Everything people copy a model name from, or that sends one: all of it
// names only models of core's list (openspec model-catalog: one list for all
// of Byoky). A model that goes leaves the list, and this names the files.
const ROOT = join(__dirname, '../../..');
const PUBLIC = [
  'README.md', 'INSTALL.md',
  'packages/web/app', 'packages/create-byoky-app/templates', 'packages/create-byoky-app/README.md',
  'packages/bridge/src', 'packages/bridge/README.md', 'packages/sdk/src', 'packages/sdk/README.md',
  'packages/openclaw-plugin/src', 'packages/openclaw-plugin/README.md',
];
// Named, but not offered.
const MENTIONED: Record<string, string> = {
  'gpt-oss-120b': 'an open model other hosts serve',
};

function filesUnder(path: string): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (/\.\w+$/.test(path)) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const sub = join(path, entry.name);
    if (entry.isDirectory()) return filesUnder(sub);
    return /\.(tsx?|mdx?|json|html|tpl)$/.test(entry.name) ? [join(ROOT, sub)] : [];
  });
}

const MODEL_NAME = /(?<![\w-])(?:claude-(?:opus|sonnet|haiku|fable|mythos|\d)[\w.-]*\w|gpt-\d[\w.-]*\w|gemini-\d[\w.-]*\w|command-[ar][\w-]*-\d{2}-\d{4})/g;

describe('one model list for everything public', () => {
  const files = PUBLIC.flatMap(filesUnder);

  it('finds the files', () => {
    for (const path of PUBLIC) expect(filesUnder(path).length, path).toBeGreaterThan(0);
  });

  it('every model named is one Byoky knows, and not deprecated', () => {
    const unknown: string[] = [];
    let named = 0;
    for (const file of files) {
      for (const [name] of readFileSync(file, 'utf-8').matchAll(MODEL_NAME)) {
        // "gpt-5.x" in a comment, and OpenRouter's claude-sonnet-5.5.
        if (/\.x$/.test(name) || name in MENTIONED) continue;
        named++;
        const entry = getModel(name.startsWith('claude-') ? name.replace(/(\d)\.(\d)/, '$1-$2') : name);
        if (!entry || entry.deprecated) unknown.push(`${relative(ROOT, file)}: ${name}${entry ? ' (deprecated)' : ''}`);
      }
    }
    expect(named).toBeGreaterThan(30);
    expect([...new Set(unknown)]).toEqual([]);
  });
});

describe('demoModels', () => {
  it('starts with the model routing uses, and leaves deprecated ones out', () => {
    for (const provider of ['anthropic', 'openai', 'gemini', 'cohere'] as const) {
      const ids = demoModels(provider);
      expect(ids[0]).toBe(DEFAULT_MODELS[provider]);
      expect([...ids].sort()).toEqual(MODELS.filter((m) => m.providerId === provider && !m.deprecated).map((m) => m.id).sort());
    }
  });

  it('offers the tool demo only models that take its tools', () => {
    // It sends no reasoning_effort, which GPT-6 needs for tools.
    expect(demoModels('openai', 'tools')).toEqual(['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini']);
  });

  it('names models as OpenRouter does', () => {
    expect(openRouterName('claude-sonnet-5-5')).toBe('anthropic/claude-sonnet-5.5');
    expect(openRouterName('gpt-5.5')).toBe('openai/gpt-5.5');
    expect(openRouterName('gemini-3.6-flash')).toBe('google/gemini-3.6-flash');
    expect(demoModels('perplexity')).toContain('sonar');
    expect(demoModels('nope')).toEqual([]);
  });
});
