// check-models.mjs against made-up provider lists. Nothing here touches the
// network or needs a key.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkModels, compareModels } from '../check-models.mjs'

const TODAY = new Date('2026-12-22T12:00:00Z')
const MODELS = [
  { id: 'nova-2', providerId: 'openai' },
  { id: 'nova-1', providerId: 'openai', deprecated: { shutdown: '2027-02-01', replacement: 'nova-2' } },
  { id: 'nova-0', providerId: 'openai', deprecated: { shutdown: '2027-09-01', replacement: 'nova-2' } },
  { id: 'other-1', providerId: 'anthropic' },
]
const info = (id, raw = {}) => ({ id, providerId: 'openai', raw })
const compare = (over = {}) => {
  const listed = over.listed ?? ['nova-2', 'nova-1', 'nova-0'].map((id) => info(id))
  return compareModels({
    providerId: 'openai', models: MODELS, defaultModel: 'nova-2', pricesChecked: '2026-12-01', today: TODAY,
    listed, chat: listed, leftOut: [[/^old-/, 'old']], ...over,
  })
}

test('reports a shutdown within 60 days and not a later one', () => {
  assert.deepEqual(compare(), { stop: [], notes: ['shutdown: nova-1 shuts down on 2027-02-01'] })
  assert.deepEqual(compare({ today: new Date('2026-11-01T12:00:00Z') }).notes, [])
})

test("takes a retirement date from the provider's own list", () => {
  const { notes } = compare({ listed: [info('nova-2', { retires_at: '2027-01-15T00:00:00Z' }), info('nova-1'), info('nova-0')] })
  assert.ok(notes.includes('shutdown: nova-2 shuts down on 2027-01-15, and it is the default'), notes.join('\n'))
})

test('names a new chat model, but not one left out on purpose', () => {
  const listed = ['nova-2', 'nova-1', 'nova-0', 'nova-3', 'old-7', 'nova-embed'].map((id) => info(id))
  const { stop, notes } = compare({ listed, chat: listed.filter((m) => m.id !== 'nova-embed') })
  assert.deepEqual(stop, [])
  assert.deepEqual(notes.filter((n) => n.startsWith('new')), ['new: nova-3'])
})

test('a vanished model is reported, a vanished default stops the release', () => {
  assert.ok(compare({ listed: [info('nova-2'), info('nova-1')] }).notes.includes("gone: nova-0 is in models.ts, but the provider doesn't list it"))
  const { stop } = compare({ listed: [info('nova-1'), info('nova-0')] })
  assert.equal(stop.length, 1)
  assert.match(stop[0], /^nova-2 is the default for openai/)
})

test('asks for a look at prices older than 90 days', () => {
  assert.deepEqual(compare({ pricesChecked: '2026-09-23' }).notes.filter((n) => n.startsWith('prices')), [])
  assert.match(compare({ pricesChecked: '2026-09-22' }).notes.at(-1), /^prices: last compared .* 2026-09-22, 91 days ago/)
})

// A core with one provider's list in the shape the script uses it.
const core = {
  MODELS,
  DEFAULT_MODELS: { openai: 'nova-2', anthropic: 'other-1' },
  PRICES_CHECKED: { openai: '2026-12-01', anthropic: '2026-12-01' },
  PROVIDERS: { openai: { baseUrl: 'https://openai.test' }, anthropic: { baseUrl: 'https://anthropic.test' } },
  modelListRequest: () => ({ path: '/v1/models', headers: {} }),
  buildHeaders: (_provider, headers, key) => ({ ...headers, authorization: `Bearer ${key}` }),
  parseModelsList: (_provider, body) => body.data.map((m) => info(m.id, m)),
  chatModels: (listed) => listed,
}
async function run(env, answer) {
  const lines = []
  const asked = []
  const fetchFn = async (url) => {
    asked.push(url)
    return answer(url)
  }
  const code = await checkModels({ core, env, fetchFn, today: TODAY, log: (l) => lines.push(l) })
  return { code, out: lines.join('\n'), asked }
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

test('says which provider was not checked, without a key or an answer, and lets the release go on', async () => {
  const r = await run({ OPENAI_API_KEY: 'sk-secret', ANTHROPIC_API_KEY: 'sk-ant-secret' }, (url) => {
    if (url.startsWith('https://openai.test')) return json({ error: 'no' }, 401)
    throw new TypeError('fetch failed')
  })
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /openai: not checked \(HTTP 401\)/)
  assert.match(r.out, /anthropic: not checked \(not reachable\)/)
  assert.match(r.out, /gemini: not checked \(no GEMINI_API_KEY\)/)
  assert.match(r.out, /cohere: not checked \(no COHERE_API_KEY\)/)
  assert.doesNotMatch(r.out, /secret/)
  assert.equal(r.asked.length, 2)
})

test('exits 1 only for a default that is gone', async () => {
  const list = (...ids) => () => json({ data: ids.map((id) => ({ id })) })
  const fine = await run({ OPENAI_API_KEY: 'k' }, list('nova-2', 'nova-1', 'nova-0', 'nova-3'))
  assert.equal(fine.code, 0, fine.out)
  assert.match(fine.out, /new: nova-3/)
  const gone = await run({ OPENAI_API_KEY: 'k' }, list('nova-1', 'nova-0'))
  assert.equal(gone.code, 1, gone.out)
  assert.match(gone.out, /STOP nova-2 is the default for openai/)
})
