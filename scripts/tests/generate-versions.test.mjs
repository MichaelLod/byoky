import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { playRoutes, runWithFetchStub, SCRIPTS, writePlayServiceAccount } from './helpers.mjs'

const gradle = readFileSync(join(dirname(SCRIPTS), 'packages/android/app/build.gradle.kts'), 'utf8')
const NATIVE = gradle.match(/versionName = "([^"]+)"/)[1]

// The Android entry when the store page shows 1.0.0 and Google's production
// track holds `uploaded` (null: no Google credentials here).
function android(uploaded) {
  const releases = [{ name: '1.0.0', status: 'completed' }, { name: uploaded, status: 'completed' }]
  const r = runWithFetchStub('generate-versions.mjs', ['--print'], {
    routes: [
      { url: '^https://play\\.google\\.com/store/apps/details', body: '[[["1.0.0"]]]' },
      ...playRoutes({ track: { body: { track: 'production', releases } } }),
    ],
    envFor: (home) => (uploaded ? { GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: writePlayServiceAccount(join(home, 'play.json')) } : {}),
  })
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.out).platforms.find((p) => p.platform === 'Android')
}

test('Android is pending once Google has the version, and only then', () => {
  assert.deepEqual(android(NATIVE), { platform: 'Android', version: '1.0.0', status: 'live', pending: NATIVE })
  const live = { platform: 'Android', version: '1.0.0', status: 'live' }
  assert.deepEqual(android('1.0.1'), live, 'held: only an older version is with Google')
  assert.deepEqual(android(null), live, 'unknown')
})
