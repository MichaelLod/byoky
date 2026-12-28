#!/usr/bin/env node

// Generate packages/web/public/versions.json with current platform versions.
// Called by the release pipeline and `pnpm release:retry`.
//
// Output: { platforms: [...], generatedAt: ISO string }
// With --print it only prints that and leaves the file alone.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHmac, createSign } from 'node:crypto'
import { playUploadedVersion } from './store-status.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// Load .env / .env.local
for (const f of process.env.BYOKY_ENV_FILES === '0' ? [] : ['.env', '.env.local']) {
  const p = resolve(root, f)
  if (!existsSync(p)) continue
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    const key = trimmed.slice(0, eq)
    let val = trimmed.slice(eq + 1)
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
      val = val.slice(1, -1)
    if (!process.env[key]) process.env[key] = val
  }
}

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const localVersion = pkg.version

// Read native version from Android gradle
const gradle = readFileSync(resolve(root, 'packages/android/app/build.gradle.kts'), 'utf8')
const nativeVersion = gradle.match(/versionName = "([^"]+)"/)?.[1] || localVersion

async function fetchSafe(url, opts) {
  try {
    return await fetch(url, opts)
  } catch {
    return null
  }
}

async function getChromeVersion() {
  const id = process.env.CHROME_EXTENSION_ID
  if (!id) return { platform: 'Chrome', version: null, status: 'unknown' }
  const res = await fetchSafe(
    `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx3&prodversion=130.0&x=id%3D${id}%26v%3D0.0.0%26uc`
  )
  if (!res) return { platform: 'Chrome', version: null, status: 'unknown' }
  const xml = await res.text()
  const version = xml.match(/<updatecheck[^>]+version="([^"]+)"/)?.[1]
  return { platform: 'Chrome', version: version || null, status: version ? 'live' : 'unknown' }
}

async function getFirefoxVersion() {
  // A disabled add-on can't be installed; the public endpoint says so even
  // though it no longer returns the listing.
  const pub = await fetchSafe('https://addons.mozilla.org/api/v5/addons/addon/byoky%40byoky.com/')
  const pubData = pub ? await pub.json().catch(() => ({})) : {}
  if (pubData.is_disabled_by_mozilla || pubData.is_disabled_by_developer || pubData.is_disabled) {
    return { platform: 'Firefox', version: null, status: 'unavailable' }
  }
  // A listed add-on returns its listing (with `status`), a disabled one only
  // the flags. Neither means the lookup itself failed.
  if (!('is_disabled_by_mozilla' in pubData) && !('status' in pubData)) {
    return { platform: 'Firefox', version: null, status: 'unknown' }
  }

  const { AMO_API_KEY, AMO_API_SECRET } = process.env
  if (!AMO_API_KEY || !AMO_API_SECRET) return { platform: 'Firefox', version: null, status: 'unknown' }
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const p = Buffer.from(JSON.stringify({ iss: AMO_API_KEY, jti: Math.random().toString(36), iat: now, exp: now + 60 })).toString('base64url')
  const s = createHmac('sha256', AMO_API_SECRET).update(`${h}.${p}`).digest('base64url')
  const res = await fetchSafe(
    'https://addons.mozilla.org/api/v5/addons/addon/byoky%40byoky.com/versions/?filter=all_without_unlisted&page_size=10',
    { headers: { Authorization: `JWT ${h}.${p}.${s}` } }
  )
  if (!res) return { platform: 'Firefox', version: null, status: 'unknown' }
  const data = await res.json().catch(() => ({}))
  const latest = data.results?.[0]
  if (!latest) return { platform: 'Firefox', version: null, status: 'unknown' }
  // Newest first: a version in review sits above the one users get. (Without
  // the filter the API lists approved versions only.)
  const live = data.results.find((v) => v.file?.status === 'public')
  if (!live) return { platform: 'Firefox', version: latest.version, status: 'pending' }
  const inReview = latest.file?.status === 'unreviewed' ? latest.version : undefined
  return { platform: 'Firefox', version: live.version, status: 'live', inReview }
}

async function getIOSVersion() {
  const { ASC_ISSUER_ID, ASC_KEY_ID, ASC_PRIVATE_KEY } = process.env
  if (!ASC_ISSUER_ID || !ASC_KEY_ID || !ASC_PRIVATE_KEY) {
    // Fallback: public iTunes lookup
    const res = await fetchSafe('https://itunes.apple.com/lookup?bundleId=com.byoky.app&country=us')
    if (!res) return { platform: 'iOS', version: null, status: 'unknown' }
    const data = await res.json()
    const app = data.results?.[0]
    return { platform: 'iOS', version: app?.version || null, status: app ? 'live' : 'unknown' }
  }
  // ASC API
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const payload = Buffer.from(JSON.stringify({ iss: ASC_ISSUER_ID, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' })).toString('base64url')
  const sign = createSign('SHA256')
  sign.update(`${header}.${payload}`)
  const pk = ASC_PRIVATE_KEY.replace(/\\n/g, '\n')
  const sig = sign.sign({ key: pk, dsaEncoding: 'ieee-p1363' }, 'base64url')
  const jwt = `${header}.${payload}.${sig}`
  const h = { Authorization: `Bearer ${jwt}` }

  const appRes = await fetchSafe('https://api.appstoreconnect.apple.com/v1/apps?filter[bundleId]=com.byoky.app&fields[apps]=bundleId', { headers: h })
  if (!appRes) return { platform: 'iOS', version: null, status: 'unknown' }
  const appData = await appRes.json()
  const appId = appData.data?.[0]?.id
  if (!appId) return { platform: 'iOS', version: null, status: 'unknown' }

  const vRes = await fetchSafe(`https://api.appstoreconnect.apple.com/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=3`, { headers: h })
  if (!vRes) return { platform: 'iOS', version: null, status: 'unknown' }
  const vData = await vRes.json()
  const versions = vData.data || []
  const live = versions.find(v => v.attributes.appStoreState === 'READY_FOR_SALE')
  const pending = versions.find(v => ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PREPARE_FOR_SUBMISSION'].includes(v.attributes.appStoreState))

  return {
    platform: 'iOS',
    version: live?.attributes.versionString || null,
    status: live ? 'live' : 'unknown',
    pending: pending ? pending.attributes.versionString : undefined,
  }
}

async function getAndroidVersion() {
  const res = await fetchSafe(
    'https://play.google.com/store/apps/details?id=com.byoky.app&hl=en',
    { headers: { 'User-Agent': 'Mozilla/5.0' } }
  )
  if (!res || !res.ok) return { platform: 'Android', version: null, status: 'unknown' }
  const html = await res.text()
  const version = (html.match(/\[\[\["(\d+\.\d+\.\d+)"\]\]/) || html.match(/Current Version.*?>([\d.]+)</))?.[1]
  return { platform: 'Android', version: version || null, status: version ? 'live' : 'unknown' }
}

async function getNpmVersion() {
  const res = await fetchSafe('https://registry.npmjs.org/@byoky/sdk/latest')
  if (!res || !res.ok) return { platform: 'npm', version: null, status: 'unknown' }
  const data = await res.json()
  return { platform: 'npm', version: data.version || null, status: 'live' }
}

// --- Main ---
const outPath = resolve(root, 'packages/web/public/versions.json')

// A store that can't be reached this run (status "unknown") keeps its last
// known entry, so one failed fetch doesn't reach the site as a blank version.
const previous = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')).platforms ?? [] : []
const orPrevious = (p) => {
  if (p.status !== 'unknown') return p
  const last = previous.find((q) => q.platform === p.platform)
  if (!last) return p
  const { pending, ...kept } = last
  return kept
}

const [chrome, firefox, ios, android, npm] = (await Promise.all([
  getChromeVersion(),
  getFirefoxVersion(),
  getIOSVersion(),
  getAndroidVersion(),
  getNpmVersion(),
])).map(orPrevious)

// Mark platforms as pending if their version is behind the local version
if (chrome.version && chrome.version !== localVersion) chrome.pending = localVersion
// Firefox only when Mozilla has the version: it can refuse an upload (1.1.3
// and 1.1.4, until its new agreement is accepted), and nothing is on its way.
if (firefox.status === 'live' && firefox.inReview) firefox.pending = firefox.inReview
delete firefox.inReview
if (ios.version && ios.version !== nativeVersion) ios.pending = nativeVersion
// Android only when Google has the version: an upload can be held
// (--hold-play), and the site would say a review is in progress.
if (android.version && android.version !== nativeVersion && (await playUploadedVersion()) === nativeVersion) {
  android.pending = nativeVersion
}

const output = {
  local: localVersion,
  native: nativeVersion,
  platforms: [chrome, firefox, ios, android, npm],
  generatedAt: new Date().toISOString(),
}

if (!process.argv.includes('--print')) {
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n')
  console.log(`Generated ${outPath}`)
}
console.log(JSON.stringify(output, null, 2))
