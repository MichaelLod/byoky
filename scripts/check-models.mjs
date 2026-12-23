#!/usr/bin/env node
// Compares Byoky's model list (packages/core/src/models.ts) with what the
// providers list now. Reports chat models Byoky doesn't have, ones that are
// gone, shutdowns within 60 days, and prices nobody compared with the
// provider's page for 90 days. release.sh runs it before the version bump.
//
// Only a default model that is gone stops a release (exit 1): automatic
// routing uses it for everyone who didn't pick a model. The rest is a
// report; providers add models every week.
//
// Usage: pnpm models:check   (after `pnpm build:core`)
// Keys: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY and COHERE_API_KEY,
// from the environment or .env.local. Listing models is free. A provider
// without a key, or one that can't be reached, is reported as not checked.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const KEYS = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  cohere: 'COHERE_API_KEY',
}
const DAY = 24 * 60 * 60 * 1000
const SHUTDOWN_NOTICE_DAYS = 60
const PRICES_GOOD_FOR_DAYS = 90
const WAIT_MS = 10_000

/**
 * Chat models left out of models.ts on purpose, with the reason, so the
 * report names only what still needs a decision. Users can pick them all the
 * same: the group editor offers what their key can use.
 */
export const LEFT_OUT = [
  [/^claude-(?:opus|sonnet|fable)-5$/, 'a newer version of the line is listed'],
  [/^claude-opus-4-(?:5-20251101|6|8)$/, 'a newer version of the line is listed'],
  [/^gpt-(?:4|5\.[126])/, 'older than the GPT-5.4, 5.5 and 6 models listed'],
  [/^gpt-6(?:\.1)?-sol$/, 'GPT-6.2 Sol is listed'],
  [/-healthcare$/, 'an edition for one industry'],
  [/^gemini-(?:2\.5-flash-lite|3-|3\.[157]-)/, 'Gemini 3.6 and 3.8 Flash are listed; previews come and go'],
  [/^gemini-4-argon$/, 'closed to new projects; Carbon replaces it'],
  [/^gemini-4-helium$/, 'listed under its documented name, gemini-helium'],
  [/^gemma-/, 'an open model, served by many hosts under other names'],
  [/(?:^chat|^gemini.*)-latest$/, 'a name whose model changes'],
  [/^c4ai-aya-|^tiny-aya-|^command-r|^command-a-translate-|^north-/, 'older, small, or for one task'],
  [/^command-a-vision-/, 'takes no tools; Command A Plus takes images and tools'],
]

const days = (from, to) => Math.ceil((new Date(to) - from) / DAY)

/**
 * One provider's part of the report. `listed` is what it lists now (core's
 * ModelInfo[]), `chat` the ones of these for chatting.
 */
export function compareModels({ providerId, models, defaultModel, pricesChecked, listed, chat, today, leftOut = LEFT_OUT }) {
  const stop = []
  const notes = []
  const own = models.filter((m) => m.providerId === providerId)
  const byId = new Map(listed.map((m) => [m.id, m]))

  if (!byId.has(defaultModel)) {
    stop.push(`${defaultModel} is the default for ${providerId}, and ${providerId} doesn't list it any more. Set another in DEFAULT_MODELS.`)
  }
  for (const m of own) {
    if (m.id === defaultModel) continue
    if (!byId.has(m.id)) notes.push(`gone: ${m.id} is in models.ts, but the provider doesn't list it`)
  }
  for (const m of own) {
    // Anthropic's list has the retirement date; the others' are in models.ts.
    const ends = [m.deprecated?.shutdown, byId.get(m.id)?.raw?.retires_at].filter(Boolean).sort()[0]
    if (!ends) continue
    const left = days(today, ends)
    if (left <= SHUTDOWN_NOTICE_DAYS) {
      notes.push(`shutdown: ${m.id} ${left < 0 ? 'was shut down' : 'shuts down'} on ${ends.slice(0, 10)}${m.id === defaultModel ? ', and it is the default' : ''}`)
    }
  }
  const known = new Set(own.map((m) => m.id))
  for (const { id } of chat) {
    if (!known.has(id) && !leftOut.some(([pattern]) => pattern.test(id))) notes.push(`new: ${id}`)
  }
  const age = -days(today, pricesChecked)
  if (age > PRICES_GOOD_FOR_DAYS) notes.push(`prices: last compared with the provider's page on ${pricesChecked}, ${age} days ago (PRICES_CHECKED)`)
  return { stop, notes }
}

/** The provider's list with the key, or why there is none. Never says the key. */
async function listModels(core, providerId, key, fetchFn) {
  const { path, headers } = core.modelListRequest(providerId)
  try {
    const response = await fetchFn(core.PROVIDERS[providerId].baseUrl + path, {
      headers: core.buildHeaders(providerId, headers, key),
      redirect: 'error',
      signal: AbortSignal.timeout(WAIT_MS),
    })
    if (!response.ok) return { why: `HTTP ${response.status}` }
    const listed = core.parseModelsList(providerId, await response.json())
    return listed.length > 0 ? { listed } : { why: 'an empty list' }
  } catch (e) {
    return { why: e?.name === 'TimeoutError' ? 'no answer' : 'not reachable' }
  }
}

/** The whole report; returns the exit code. */
export async function checkModels({ core, env, fetchFn = fetch, today = new Date(), log = console.log }) {
  const reports = await Promise.all(Object.entries(KEYS).map(async ([providerId, variable]) => {
    const key = env[variable]?.trim()
    if (!key) return { providerId, why: `no ${variable}` }
    const { listed, why } = await listModels(core, providerId, key, fetchFn)
    if (!listed) return { providerId, why }
    return {
      providerId,
      ...compareModels({
        providerId, listed, today,
        chat: core.chatModels(listed),
        models: core.MODELS,
        defaultModel: core.DEFAULT_MODELS[providerId],
        pricesChecked: core.PRICES_CHECKED[providerId],
      }),
    }
  }))
  let code = 0
  for (const { providerId, why, stop = [], notes = [] } of reports) {
    if (why) {
      log(`  ${providerId}: not checked (${why})`)
      continue
    }
    if (stop.length + notes.length === 0) log(`  ${providerId}: up to date`)
    else log(`  ${providerId}:`)
    for (const line of stop) log(`    STOP ${line}`)
    for (const line of notes) log(`    ${line}`)
    if (stop.length > 0) code = 1
  }
  return code
}

/** .env.local's provider keys, for a run outside release.sh (which has loaded them). */
function envLocal() {
  const file = join(ROOT, '.env.local')
  if (!existsSync(file)) return {}
  const out = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && Object.values(KEYS).includes(m[1])) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2')
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const dist = join(ROOT, 'packages/core/dist/index.js')
  if (!existsSync(dist)) {
    console.error('packages/core/dist is missing. Run: pnpm build:core')
    process.exit(2)
  }
  process.exitCode = await checkModels({ core: await import(pathToFileURL(dist).href), env: { ...envLocal(), ...process.env } })
}
