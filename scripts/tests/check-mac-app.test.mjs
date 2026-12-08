// The Mac app check release.sh runs on the archive before anything ships.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { SCRIPTS } from './helpers.mjs'
import { checkMacApp } from '../check-mac-app.mjs'

const GOOD_INFO = {
  CFBundleName: 'Byoky',
  CFBundleDisplayName: 'Byoky',
  CFBundleExecutable: 'Byoky',
  NSMainStoryboardFile: 'Main',
  NSPrincipalClass: 'NSApplication',
}
const GOOD_ENTITLEMENTS = {
  'com.apple.security.app-sandbox': true,
  'com.apple.security.network.client': true,
  'com.apple.security.application-groups': ['group.com.byoky.app'],
}
const FILES = [
  'Contents/Resources/Base.lproj/Main.storyboardc/Info.plist',
  'Contents/Resources/Base.lproj/Main.html',
  'Contents/Resources/Script.js',
  'Contents/Resources/Style.css',
  'Contents/PlugIns/ByokySafariExtension.appex/Contents/Resources/manifest.json',
]

function withApp(name, files, run) {
  const dir = mkdtempSync(join(tmpdir(), 'byoky-mac-app-test-'))
  try {
    const app = join(dir, name)
    for (const f of files) {
      mkdirSync(dirname(join(app, f)), { recursive: true })
      writeFileSync(join(app, f), 'x')
    }
    return run(app, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a complete Byoky.app passes', () => {
  withApp('Byoky.app', FILES, (app) => {
    assert.deepEqual(checkMacApp(app, GOOD_INFO, GOOD_ENTITLEMENTS), [])
  })
})

test('the 1.1.0 build is refused: no storyboard or principal class in Info.plist, "macOS" in the name', () => {
  withApp('Byoky (macOS).app', FILES, (app) => {
    const info = { CFBundleName: 'Byoky (macOS)', CFBundleDisplayName: 'Byoky', CFBundleExecutable: 'Byoky (macOS)' }
    const problems = checkMacApp(app, info, GOOD_ENTITLEMENTS)
    assert.ok(problems.some((p) => p.includes('"Byoky (macOS).app"')), problems.join('\n'))
    assert.ok(problems.some((p) => p.includes('CFBundleName')), problems.join('\n'))
    assert.ok(problems.some((p) => p.includes('CFBundleExecutable')), problems.join('\n'))
    assert.ok(problems.some((p) => p.includes('NSMainStoryboardFile')), problems.join('\n'))
    assert.ok(problems.some((p) => p.includes('NSPrincipalClass')), problems.join('\n'))
    assert.ok(!problems.some((p) => p.includes('CFBundleDisplayName')), problems.join('\n'))
  })
})

test('a sandboxed app without the network client entitlement is refused: its window stays empty', () => {
  withApp('Byoky.app', FILES, (app) => {
    const { 'com.apple.security.network.client': _dropped, ...entitlements } = GOOD_ENTITLEMENTS
    const problems = checkMacApp(app, GOOD_INFO, entitlements)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /network\.client/)
  })
})

test('an unsandboxed app is refused', () => {
  withApp('Byoky.app', FILES, (app) => {
    const problems = checkMacApp(app, GOOD_INFO, { 'com.apple.security.network.client': true })
    assert.deepEqual(problems, ['the app is not sandboxed (com.apple.security.app-sandbox)'])
  })
})

test('a bundle without its page or its Safari extension is refused', () => {
  withApp('Byoky.app', FILES.filter((f) => !f.endsWith('Main.html') && !f.endsWith('manifest.json')), (app) => {
    const problems = checkMacApp(app, GOOD_INFO, GOOD_ENTITLEMENTS)
    assert.equal(problems.length, 2)
    assert.ok(problems[0].includes('Main.html'))
    assert.ok(problems[1].includes('ByokySafariExtension.appex'))
  })
})

test('the command prints what is wrong and exits 1, or exits 0', () => {
  withApp('Byoky.app', FILES, (app, dir) => {
    const run = (info, entitlements) => {
      writeFileSync(join(dir, 'info.json'), JSON.stringify(info))
      writeFileSync(join(dir, 'entitlements.json'), JSON.stringify(entitlements))
      return spawnSync(process.execPath, [join(SCRIPTS, 'check-mac-app.mjs'), app, join(dir, 'info.json'), join(dir, 'entitlements.json')], { encoding: 'utf8' })
    }
    const ok = run(GOOD_INFO, GOOD_ENTITLEMENTS)
    assert.equal(ok.status, 0, ok.stderr)
    const bad = run({ ...GOOD_INFO, NSMainStoryboardFile: undefined }, GOOD_ENTITLEMENTS)
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /would launch with no window/)
  })
  const usage = spawnSync(process.execPath, [join(SCRIPTS, 'check-mac-app.mjs')], { encoding: 'utf8' })
  assert.equal(usage.status, 2)
})
