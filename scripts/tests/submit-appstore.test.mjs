import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCRIPTS, runWithFetchStub, writes, FAKE_ASC_ENV } from './helpers.mjs'

const V = '1.1.2'
const ASC = 'https://api\\.appstoreconnect\\.apple\\.com/v1'

const version = (id, versionString, state) => ({ id, attributes: { versionString, appVersionState: state, appStoreState: state } })
const build = (state) => ({ id: 'B1', attributes: { version: '31', processingState: state } })

// App Store Connect as the script sees it. `builds` is the sequence of
// answers to the builds query (polling takes the next one each time).
// `macVersions`, when given, answers the macOS versions query (`versions`
// then answers iOS only).
function asc({ versions = [], macVersions, builds = [[]], v1Submit = 201, reviewSubmissions = [], submissionItems = [] }) {
  return [
    { url: `${ASC}/apps\\?filter`, body: { data: [{ id: 'APP1' }] } },
    ...(macVersions ? [{ url: `${ASC}/apps/APP1/appStoreVersions\\?filter\\[platform\\]=MAC_OS`, body: { data: macVersions } }] : []),
    { url: `${ASC}/apps/APP1/appStoreVersions`, body: { data: versions } },
    { url: `${ASC}/builds\\?`, sequence: builds.map((data) => ({ body: { data } })) },
    { method: 'POST', url: `${ASC}/appStoreVersions$`, body: { data: version('VNEW', V, 'PREPARE_FOR_SUBMISSION') } },
    { method: 'PATCH', url: `${ASC}/appStoreVersions/[^/]+$`, body: { data: version('VOLD', V, 'PREPARE_FOR_SUBMISSION') } },
    { url: `${ASC}/appStoreVersions/[^/]+/appStoreVersionLocalizations`, body: { data: [{ id: 'LOC1', attributes: { locale: 'en-US', keywords: 'x' } }] } },
    { method: 'PATCH', url: `${ASC}/appStoreVersionLocalizations/LOC1`, body: { data: {} } },
    { method: 'PATCH', url: `${ASC}/appStoreVersions/[^/]+/relationships/build`, status: 204 },
    v1Submit === 201
      ? { method: 'POST', url: `${ASC}/appStoreVersionSubmissions`, status: 201, body: { data: {} } }
      : { method: 'POST', url: `${ASC}/appStoreVersionSubmissions`, status: v1Submit, body: { errors: [{ detail: 'v1 refused' }] } },
    { url: `${ASC}/reviewSubmissions\\?`, body: { data: reviewSubmissions } },
    { url: `${ASC}/reviewSubmissions/[^/]+/items`, body: { data: submissionItems } },
    { method: 'PATCH', url: `${ASC}/reviewSubmissionItems/[^/]+$`, body: { data: {} } },
    { method: 'POST', url: `${ASC}/reviewSubmissions$`, body: { data: { id: 'RSNEW', attributes: { state: 'READY_FOR_REVIEW' } } } },
    { method: 'POST', url: `${ASC}/reviewSubmissionItems`, status: 201, body: { data: {} } },
    { method: 'PATCH', url: `${ASC}/reviewSubmissions/[^/]+$`, body: { data: {} } },
  ]
}

// No notes for App Review unless a test brings its own (docs/app-review/ is
// the repository's, and would make these tests depend on it).
function submit(routes, env = {}, platform = 'IOS', opts = {}) {
  return runWithFetchStub('submit-appstore.mjs', [V, platform], {
    routes,
    env: { ...FAKE_ASC_ENV, ASC_BUILD_POLL_SEC: '0', ASC_BUILD_WAIT_MIN: '0', APP_REVIEW_NOTES_DIR: '/nonexistent/app-review', ...env },
    ...opts,
  })
}

test('no build in App Store Connect exits 3 and changes nothing', () => {
  const r = submit(asc({ builds: [[]] }))
  assert.equal(r.code, 3, r.out)
  assert.deepEqual(writes(r.calls), [])
})

test('a build still processing at the deadline exits 2 and changes nothing', () => {
  const r = submit(asc({ builds: [[build('PROCESSING')]] }), { ASC_BUILD_WAIT_MIN: '0.0005' })
  assert.equal(r.code, 2, r.out)
  assert.deepEqual(writes(r.calls), [])
})

test('a failed build exits 1', () => {
  const r = submit(asc({ builds: [[build('FAILED')]] }))
  assert.equal(r.code, 1, r.out)
  assert.deepEqual(writes(r.calls), [])
})

test('waits for the build to process, then creates the version and submits it', () => {
  const r = submit(asc({ builds: [[], [build('PROCESSING')], [build('VALID')]] }), { ASC_BUILD_WAIT_MIN: '1' })
  assert.equal(r.code, 0, r.out)
  assert.equal(r.calls.filter((c) => c.url.includes('/builds?')).length, 3)
  const w = writes(r.calls).map((c) => `${c.method} ${new URL(c.url).pathname}`)
  assert.ok(w.includes('POST /v1/appStoreVersions'), w.join('\n'))
  assert.ok(w.includes('PATCH /v1/appStoreVersions/VNEW/relationships/build'), w.join('\n'))
  assert.ok(w.includes('POST /v1/appStoreVersionSubmissions'), w.join('\n'))
})

// A review submission's item for a version, as App Store Connect lists it.
const item = (id, state, versionId) => ({
  id,
  attributes: { state },
  relationships: { appStoreVersion: { data: versionId ? { type: 'appStoreVersions', id: versionId } : null } },
})

test('a rejected version is reused: its item is marked resolved, then its open submission resubmitted', () => {
  const r = submit(asc({
    versions: [version('VREJ', V, 'REJECTED'), version('V111', '1.1.1', 'READY_FOR_DISTRIBUTION')],
    builds: [[build('VALID')]],
    v1Submit: 409,
    reviewSubmissions: [{
      id: 'RS1',
      attributes: { platform: 'IOS', state: 'UNRESOLVED_ISSUES' },
      relationships: { appStoreVersionForReview: { data: { type: 'appStoreVersions', id: 'VREJ' } } },
    }],
    submissionItems: [item('ITEM1', 'REJECTED', 'VREJ')],
  }))
  assert.equal(r.code, 0, r.out)
  const all = writes(r.calls)
  const w = all.map((c) => `${c.method} ${new URL(c.url).pathname}`)
  assert.ok(!w.includes('POST /v1/appStoreVersions'), `created a second version:\n${w.join('\n')}`)
  assert.ok(w.includes('PATCH /v1/appStoreVersions/VREJ/relationships/build'), w.join('\n'))
  // A rejected submission takes no new items.
  assert.ok(!w.includes('POST /v1/reviewSubmissionItems'), w.join('\n'))
  const resolved = w.indexOf('PATCH /v1/reviewSubmissionItems/ITEM1')
  const resubmitted = w.indexOf('PATCH /v1/reviewSubmissions/RS1')
  assert.ok(resolved >= 0 && resubmitted > resolved, w.join('\n'))
  assert.deepEqual(JSON.parse(all[resolved].body).data, { type: 'reviewSubmissionItems', id: 'ITEM1', attributes: { resolved: true } })
  assert.deepEqual(JSON.parse(all[resubmitted].body).data.attributes, { submitted: true })
  const query = r.calls.find((c) => c.url.includes('/reviewSubmissions?')).url
  assert.match(decodeURIComponent(query), /filter\[state\]=READY_FOR_REVIEW,UNRESOLVED_ISSUES/)
})

test("only this version's rejected item is marked resolved", () => {
  const r = submit(asc({
    versions: [version('VREJ', V, 'REJECTED')],
    builds: [[build('VALID')]],
    v1Submit: 409,
    reviewSubmissions: [{
      id: 'RS1',
      attributes: { platform: 'IOS', state: 'UNRESOLVED_ISSUES' },
      relationships: { appStoreVersionForReview: { data: { type: 'appStoreVersions', id: 'VREJ' } } },
    }],
    submissionItems: [
      item('OTHER_VERSION', 'REJECTED', 'VELSE'),
      item('NOT_A_VERSION', 'REJECTED', null),
      item('ACCEPTED', 'ACCEPTED', 'VREJ'),
      item('MINE', 'REJECTED', 'VREJ'),
    ],
  }))
  assert.equal(r.code, 0, r.out)
  const w = writes(r.calls).map((c) => `${c.method} ${new URL(c.url).pathname}`)
  assert.deepEqual(w.filter((c) => c.includes('/reviewSubmissionItems/')), ['PATCH /v1/reviewSubmissionItems/MINE'])
})

test("a submission that was not rejected is submitted without touching its items", () => {
  const r = submit(asc({
    versions: [version('VPREP', V, 'PREPARE_FOR_SUBMISSION')],
    builds: [[build('VALID')]],
    v1Submit: 409,
    reviewSubmissions: [{
      id: 'RS1',
      attributes: { platform: 'IOS', state: 'READY_FOR_REVIEW' },
      relationships: { appStoreVersionForReview: { data: { type: 'appStoreVersions', id: 'VPREP' } } },
    }],
    submissionItems: [item('ITEM1', 'REJECTED', 'VPREP')],
  }))
  assert.equal(r.code, 0, r.out)
  assert.ok(!r.calls.some((c) => /reviewSubmissions\/RS1\/items|reviewSubmissionItems\//.test(c.url)), r.out)
})

test('both submission APIs failing exits 1', () => {
  const routes = asc({ builds: [[build('VALID')]], v1Submit: 409 })
    .map((r) => (r.method === 'PATCH' && r.url.endsWith('/reviewSubmissions/[^/]+$')
      ? { ...r, status: 409, body: { errors: [{ detail: 'v2 refused' }] } }
      : r))
  const r = submit(routes)
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /v1 refused/)
  assert.match(r.out, /v2 refused/)
})

test('a refused submission names the reasons App Store Connect gives (associated errors)', () => {
  const refusal = { errors: [{ detail: 'This resource cannot be reviewed, please check associated errors to see why.', meta: { associatedErrors: {
    '/v1/ageRatingDeclarations/V1': [{ detail: "You must provide a value for the attribute 'socialMedia' with this request" }],
  } } }] }
  const routes = asc({ builds: [[build('VALID')]], v1Submit: 409 })
    .map((r) => (r.method === 'POST' && r.url.endsWith('/reviewSubmissionItems') ? { ...r, status: 409, body: refusal } : r))
  const r = submit(routes)
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /ageRatingDeclarations\/V1: You must provide a value for the attribute 'socialMedia'/)
})

test('another version in review blocks this one: exit 4, nothing changed', () => {
  const r = submit(asc({ versions: [version('V110', '1.1.0', 'WAITING_FOR_REVIEW')], builds: [[build('VALID')]] }))
  assert.equal(r.code, 4, r.out)
  assert.match(r.out, /v1\.1\.0 is WAITING_FOR_REVIEW/)
  assert.deepEqual(writes(r.calls), [])
})

test('this version already in review exits 0 without touching it', () => {
  const r = submit(asc({ versions: [version('V112', V, 'WAITING_FOR_REVIEW')] }))
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(writes(r.calls), [])
})

test('falls back to appStoreState when appVersionState is missing', () => {
  const old = { id: 'VREJ', attributes: { versionString: V, appStoreState: 'METADATA_REJECTED' } }
  const r = submit(asc({ versions: [old], builds: [[build('VALID')]] }))
  assert.equal(r.code, 0, r.out)
  const w = writes(r.calls).map((c) => `${c.method} ${new URL(c.url).pathname}`)
  assert.ok(!w.includes('POST /v1/appStoreVersions'), w.join('\n'))
  assert.ok(w.includes('PATCH /v1/appStoreVersions/VREJ/relationships/build'), w.join('\n'))
})

// --- 1.1.2 ships to every store but the Mac, while macOS 1.1.0 waits for
// review: nothing may change the macOS version in review or its submission.

// The macOS 1.1.0 in review and its review submission.
const MAC_IN_REVIEW = 'VMAC110'
const MAC_SUBMISSION = {
  id: 'RSMAC',
  attributes: { platform: 'MAC_OS', state: 'WAITING_FOR_REVIEW' },
  relationships: { appStoreVersionForReview: { data: { type: 'appStoreVersions', id: MAC_IN_REVIEW } } },
}
const touchesMac = (c) => /VMAC|RSMAC|MAC_OS/.test(`${c.url} ${c.body ?? ''}`)

// Every state in which App Review has the version or it's on its way out
// (appVersionState, and appStoreState's PROCESSING_FOR_APP_STORE).
const WITH_REVIEW = ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'WAITING_FOR_EXPORT_COMPLIANCE', 'ACCEPTED',
  'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION', 'PROCESSING_FOR_APP_STORE']

test('macOS: a version with App Review is never written to, in any of its states, built or not (exit 4)', () => {
  for (const state of WITH_REVIEW) {
    for (const builds of [[[]], [[build('PROCESSING')]], [[build('VALID')]]]) {
      const r = submit(asc({
        macVersions: [version(MAC_IN_REVIEW, '1.1.0', state)],
        builds,
        reviewSubmissions: [MAC_SUBMISSION],
      }), {}, 'MAC_OS')
      assert.equal(r.code, 4, `${state}: ${r.out}`)
      assert.deepEqual(writes(r.calls), [], state)
      // Exit 4 comes before the build is looked for, so retry never uploads
      // the Mac build while the other version is in review.
      assert.ok(!r.calls.some((c) => c.url.includes('/builds?')), state)
    }
  }
})

test('macOS: an editable 1.1.2 next to the 1.1.0 in review is left alone too', () => {
  const r = submit(asc({
    macVersions: [version('VMAC112', V, 'PREPARE_FOR_SUBMISSION'), version(MAC_IN_REVIEW, '1.1.0', 'WAITING_FOR_REVIEW')],
    builds: [[build('VALID')]],
    reviewSubmissions: [MAC_SUBMISSION],
  }), {}, 'MAC_OS')
  assert.equal(r.code, 4, r.out)
  assert.deepEqual(writes(r.calls), [])
})

test('iOS is submitted as usual while macOS 1.1.0 is in review, and nothing it writes touches macOS', () => {
  for (const v1Submit of [201, 409]) {
    const r = submit(asc({
      versions: [version('V111', '1.1.1', 'READY_FOR_DISTRIBUTION')],
      macVersions: [version(MAC_IN_REVIEW, '1.1.0', 'WAITING_FOR_REVIEW')],
      builds: [[build('VALID')]],
      v1Submit,
      // As if the API ignored the platform and state filters: the in-review
      // macOS submission must still not get the iOS version or a submit.
      reviewSubmissions: [MAC_SUBMISSION],
    }))
    assert.equal(r.code, 0, r.out)
    const w = writes(r.calls)
    const paths = w.map((c) => `${c.method} ${new URL(c.url).pathname}`)
    assert.ok(paths.includes('POST /v1/appStoreVersions'), paths.join('\n'))
    assert.match(w.find((c) => c.url.endsWith('/v1/appStoreVersions')).body, /"platform":"IOS"/)
    assert.ok(paths.includes('PATCH /v1/appStoreVersions/VNEW/relationships/build'), paths.join('\n'))
    assert.deepEqual(w.filter(touchesMac), [], paths.join('\n'))
    if (v1Submit === 409) {
      // Fallback: a new iOS submission, never the macOS one.
      assert.ok(paths.includes('POST /v1/reviewSubmissions'), paths.join('\n'))
      assert.ok(paths.includes('PATCH /v1/reviewSubmissions/RSNEW'), paths.join('\n'))
      assert.match(decodeURIComponent(r.calls.find((c) => c.url.includes('/reviewSubmissions?')).url), /filter\[platform\]=IOS/)
    }
  }
})

// --- notes for App Review ---

// A rejected macOS 1.1.0 (the only editable version) with a processed build.
const rejectedMac = (extra = []) => [
  ...extra,
  ...asc({ macVersions: [version('VMAC', '1.1.0', 'REJECTED')], builds: [[build('VALID')]] }),
]
const REVIEW_NOTES = 'Open Byoky, then turn its extension on in Safari.\n\nSince the rejection: the app opens its window.'
// Runs the submission with docs for App Review in a directory of its own.
function submitWithNotes(routes, files, platform = 'MAC_OS') {
  let dir
  return submit(routes, {}, platform, {
    setup: (home) => {
      dir = join(home, 'app-review')
      mkdirSync(dir)
      for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    },
    envFor: (home) => ({ APP_REVIEW_NOTES_DIR: join(home, 'app-review') }),
  })
}

test("macOS: the notes for App Review are written to the version's review detail before it is submitted", () => {
  const r = submitWithNotes(rejectedMac([
    { url: `${ASC}/appStoreVersions/VOLD/appStoreReviewDetail`, body: { data: { id: 'RD1', attributes: { notes: null } } } },
    { method: 'PATCH', url: `${ASC}/appStoreReviewDetails/RD1$`, body: { data: {} } },
  ]), { 'macos.txt': `${REVIEW_NOTES}\n`, 'ios.txt': 'for the iPhone app' })
  assert.equal(r.code, 0, r.out)
  const w = writes(r.calls)
  const notes = w.findIndex((c) => c.method === 'PATCH' && c.url.endsWith('/appStoreReviewDetails/RD1'))
  const submitted = w.findIndex((c) => c.url.endsWith('/appStoreVersionSubmissions'))
  assert.ok(notes >= 0 && submitted > notes, JSON.stringify(w, null, 1))
  assert.deepEqual(JSON.parse(w[notes].body).data, { type: 'appStoreReviewDetails', id: 'RD1', attributes: { notes: REVIEW_NOTES } })
  assert.match(r.out, /Review notes set \(\d+ chars\)/)
})

test('macOS: a version without a review detail gets one with the notes', () => {
  const r = submitWithNotes(rejectedMac([
    { url: `${ASC}/appStoreVersions/VOLD/appStoreReviewDetail`, body: { data: null } },
    { method: 'POST', url: `${ASC}/appStoreReviewDetails$`, status: 201, body: { data: { id: 'RDNEW' } } },
  ]), { 'macos.txt': REVIEW_NOTES })
  assert.equal(r.code, 0, r.out)
  const created = writes(r.calls).find((c) => c.method === 'POST' && c.url.endsWith('/appStoreReviewDetails'))
  assert.deepEqual(JSON.parse(created.body).data, {
    type: 'appStoreReviewDetails',
    attributes: { notes: REVIEW_NOTES },
    relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: 'VOLD' } } },
  })
})

test("without a notes file for the platform, App Review's notes are not read or written", () => {
  for (const files of [{}, { 'ios.txt': 'for the iPhone app' }, { 'macos.txt': '  \n' }]) {
    const r = submitWithNotes(rejectedMac(), files)
    assert.equal(r.code, 0, r.out)
    assert.ok(!r.calls.some((c) => /appStoreReviewDetail/.test(c.url)), JSON.stringify(files))
  }
})

test('notes longer than App Store Connect takes stop the submission before anything is written', () => {
  const r = submitWithNotes(rejectedMac(), { 'macos.txt': 'x'.repeat(4001) })
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /macos\.txt is 4001 characters; App Review's notes take 4000/)
  assert.deepEqual(r.calls, [])
})

test('the store texts follow docs/store-listing.md, each platform its own', () => {
  const doc = readFileSync(join(SCRIPTS, '../docs/store-listing.md'), 'utf8')
  const texts = (platform, current = {}) => {
    const r = submit([
      { url: `${ASC}/appStoreVersions/[^/]+/appStoreVersionLocalizations`, body: { data: [{ id: 'LOC1', attributes: { locale: 'en-US', ...current } }] } },
      ...asc({ builds: [[build('VALID')]] }),
    ], {}, platform)
    assert.equal(r.code, 0, r.out)
    return writes(r.calls).filter((c) => c.url.endsWith('/appStoreVersionLocalizations/LOC1')).map((c) => JSON.parse(c.body).data.attributes)
  }
  const [ios] = texts('IOS')
  assert.match(ios.description, /^Byoky is a wallet for your AI API keys\.\n[\s\S]*on your iPhone or iPad[\s\S]*github\.com\/MichaelLod\/byoky$/)
  assert.match(ios.promotionalText, /never leave your iPhone/)
  assert.doesNotMatch(ios.keywords, /\n/)
  const [mac] = texts('MAC_OS')
  assert.match(mac.description, /^Byoky is a wallet for your AI API keys, in Safari on your Mac\./)
  assert.match(mac.promotionalText, /never leave your Mac/)
  assert.equal(mac.keywords, ios.keywords)
  for (const { description } of [ios, mac]) assert.ok(doc.includes(`\n${description}\n`))

  // Only what differs is written.
  assert.deepEqual(texts('IOS', { ...ios, description: 'old' }), [{ description: ios.description }])
  assert.deepEqual(texts('IOS', ios), [])
})
