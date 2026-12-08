#!/usr/bin/env node

// Checks a built Mac app before it is uploaded: the things that shipped
// broken without any test noticing, because nothing ever launches it.
//
// Usage: node scripts/check-mac-app.mjs <Byoky.app> <info.json> <entitlements.json>
//
// info.json and entitlements.json are the app's Info.plist and its signed
// entitlements as JSON (release.sh makes them with plutil and codesign, so
// this script and its test run anywhere). Prints what is wrong and exits 1.
//
//  - Mac 1.1.0 launched with no window: Info.plist had no main storyboard
//    and no principal class (App Review, guideline 2.1a).
//  - The window stayed empty: without com.apple.security.network.client
//    WebKit's helper processes quit in a sandboxed app.
//  - The bundle was "Byoky (macOS).app" (App Review, guideline 5.2.5).

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const APPLE_PLATFORM = /mac\s*os|os\s*x/i

export function checkMacApp(appPath, info, entitlements) {
  const problems = []
  const name = basename(appPath)
  if (name !== 'Byoky.app') problems.push(`the bundle is "${name}", not "Byoky.app"`)

  for (const key of ['CFBundleName', 'CFBundleDisplayName', 'CFBundleExecutable']) {
    const value = info[key]
    if (typeof value !== 'string' || value === '') problems.push(`Info.plist has no ${key}`)
    else if (APPLE_PLATFORM.test(value)) problems.push(`Info.plist ${key} is "${value}": no Apple platform name in the app's name`)
  }
  if (info.NSMainStoryboardFile !== 'Main') {
    problems.push('Info.plist has no NSMainStoryboardFile "Main": the app would launch with no window')
  }
  if (info.NSPrincipalClass !== 'NSApplication') {
    problems.push('Info.plist has no NSPrincipalClass "NSApplication": the app would launch with no window')
  }

  if (entitlements['com.apple.security.app-sandbox'] !== true) {
    problems.push('the app is not sandboxed (com.apple.security.app-sandbox)')
  }
  if (entitlements['com.apple.security.network.client'] !== true) {
    problems.push("com.apple.security.network.client is missing: WebKit's helper processes quit and the window stays empty")
  }

  const needed = [
    'Contents/Resources/Base.lproj/Main.storyboardc',
    'Contents/Resources/Base.lproj/Main.html',
    'Contents/Resources/Script.js',
    'Contents/Resources/Style.css',
    'Contents/PlugIns/ByokySafariExtension.appex/Contents/Resources/manifest.json',
  ]
  for (const file of needed) {
    if (!existsSync(join(appPath, file))) problems.push(`${file} is missing from the bundle`)
  }
  return problems
}

const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const [appPath, infoFile, entitlementsFile] = process.argv.slice(2)
  if (!appPath || !infoFile || !entitlementsFile) {
    console.error('Usage: node scripts/check-mac-app.mjs <Byoky.app> <info.json> <entitlements.json>')
    process.exit(2)
  }
  const problems = checkMacApp(appPath, JSON.parse(readFileSync(infoFile, 'utf8')), JSON.parse(readFileSync(entitlementsFile, 'utf8')))
  if (problems.length > 0) {
    console.error(`The Mac app at ${appPath} would not work:`)
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
  console.log('Mac app: window, page and name are in place')
}
