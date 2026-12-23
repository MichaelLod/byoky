#!/usr/bin/env bash
# The Android app on an emulator: the instrumented tests (androidTest; the
# live-provider ones skip without BYOKY_TEST_*_KEY) and the Maestro UI flows
# in packages/android/maestro. CI's android-emulator job runs it. Locally,
# start an emulator first, and set ANDROID_SERIAL when more than one device
# is connected (gradle and Maestro both use it).
#
# The biometric tests need a fingerprint: scripts/android-fingerprint.sh sets
# a PIN and enrolls one for them, touches the sensor when they ask for it,
# and removes the PIN afterwards. Use an emulator without a screen lock.
#
# Usage: scripts/android-emulator-tests.sh [output dir]
# The output dir (default build/android-emulator-tests) gets Maestro's JUnit
# report and its screenshots and logs; gradle's reports stay in
# packages/android/app/build/reports/androidTests.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mkdir -p "${1:-$ROOT/build/android-emulator-tests}" && cd "${1:-$ROOT/build/android-emulator-tests}" && pwd)"
cd "$ROOT/packages/android"

"$ROOT/scripts/android-fingerprint.sh" enroll
"$ROOT/scripts/android-fingerprint.sh" serve &
SENSOR=$!
remove_fingerprint() {
  trap - EXIT
  # Its children too: the log reader would go on by itself.
  pkill -P "$SENSOR" 2>/dev/null || true
  kill "$SENSOR" 2>/dev/null || true
  "$ROOT/scripts/android-fingerprint.sh" clear
}
trap remove_fingerprint EXIT

# fingerprint=required: without one those tests fail instead of skipping.
./gradlew :app:connectedDebugAndroidTest --console=plain \
  -Pandroid.testInstrumentationRunnerArguments.fingerprint=required

# The Maestro flows start from a phone without a screen lock.
remove_fingerprint

# connectedDebugAndroidTest uninstalls the app when it's done; the flows
# launch the installed one.
./gradlew :app:installDebug --console=plain

# The flows only store the keys they type and send nothing, so live-flow
# takes dummy ones; onboarding-flow and wallet-flow need none.
cd maestro
maestro test ${ANDROID_SERIAL:+--device "$ANDROID_SERIAL"} \
  --format junit --output "$OUT/maestro-report.xml" \
  --debug-output "$OUT/maestro-debug" --flatten-debug-output \
  -e ANTHROPIC_API_KEY=sk-ant-maestro-dummy \
  -e OPENAI_API_KEY=sk-maestro-dummy \
  -e GEMINI_API_KEY=AIza-maestro-dummy \
  onboarding-flow.yaml wallet-flow.yaml live-flow.yaml
