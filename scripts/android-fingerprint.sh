#!/usr/bin/env bash
# A fingerprint for the emulator tests (BiometricUnlockEmulatorTest). Only
# the emulator's console can touch the simulated sensor, so this runs next
# to the tests on the host. scripts/android-emulator-tests.sh does it all.
#
# Usage: scripts/android-fingerprint.sh enroll [finger id]
#            Set the screen lock PIN 1234 (unless it is set) and add a finger,
#            1 by default, by walking through the phone's settings.
#        scripts/android-fingerprint.sh serve
#            Do what the tests ask for in the log, until killed: touch the
#            sensor, press Back, or add another finger.
#        scripts/android-fingerprint.sh clear
#            Remove the PIN, and every fingerprint with it.
#
# ANDROID_SERIAL picks the emulator when more than one device is connected.
set -euo pipefail
ADB="${ANDROID_HOME:+$ANDROID_HOME/platform-tools/}adb"
PIN=1234
TAG=ByokyFinger

count() { "$ADB" shell dumpsys fingerprint | sed -n 's/.*"count":\([0-9]*\).*/\1/p' | head -1 | tr -d '\r'; }

# The console wants a lift between two touches.
touch_sensor() {
  "$ADB" emu finger touch "$1" >/dev/null
  sleep 0.3
  "$ADB" emu finger remove >/dev/null
}

# Empty while the phone is too busy to describe its screen, as a freshly
# started one is: no reason to stop.
screen() {
  "$ADB" shell uiautomator dump /data/local/tmp/window.xml >/dev/null 2>&1 || return 0
  "$ADB" shell cat /data/local/tmp/window.xml 2>/dev/null | tr '>' '\n' || true
}

# A phone says it has started before its user is unlocked. A PIN set in that
# moment locks it: from then on only the PIN opens it.
wait_for_user() {
  for _ in $(seq 1 60); do
    if "$ADB" shell am get-started-user-state 0 2>/dev/null | grep -q '^RUNNING_UNLOCKED'; then return 0; fi
    sleep 1
  done
}

locked() { "$ADB" shell dumpsys window policy 2>/dev/null | grep -A3 'KeyguardServiceDelegate' | grep -q 'showing=true'; }

unlock() {
  "$ADB" shell input keyevent KEYCODE_WAKEUP || true
  "$ADB" shell wm dismiss-keyguard || true
  sleep 1
  "$ADB" shell input text "$PIN" || true
  "$ADB" shell input keyevent KEYCODE_ENTER || true
  sleep 1
}

open_enrollment() { "$ADB" shell am start -W -a android.settings.FINGERPRINT_ENROLL >/dev/null || true; }

enroll() {
  local finger="${1:-1}" before want page button x y
  before="$(count)"
  want=$((${before:-0} + 1))
  # Says so when there is no PIN; any other PIN fails here.
  if ! "$ADB" shell locksettings verify --old "$PIN" | grep -q 'verified successfully'; then
    wait_for_user
    "$ADB" shell locksettings set-pin "$PIN"
  fi
  # A screen that goes off on the way would lock the phone too.
  "$ADB" shell svc power stayon true || true
  # Or it goes on where an earlier walk stopped.
  "$ADB" shell am force-stop com.android.settings
  open_enrollment
  for _ in $(seq 1 60); do
    if [ "$(count)" = "$want" ]; then
      "$ADB" shell input keyevent KEYCODE_HOME
      echo "Fingerprint $finger enrolled ($want in all)"
      return 0
    fi
    # Behind the lock screen the settings can't be seen or used.
    if locked; then
      unlock
      continue
    fi
    page="$(screen)"
    if [ -z "$page" ]; then
      sleep 1
      continue
    fi
    if grep -q 'password_entry' <<<"$page"; then
      "$ADB" shell input text "$PIN" || true
      "$ADB" shell input keyevent KEYCODE_ENTER || true
      sleep 1
      continue
    fi
    # The pages before the sensor: scroll to the end, agree, start. "Wait" is
    # for a phone that says an app isn't responding.
    button="$(grep -iE 'text="(more|i agree|agree|next|start|continue|wait)"' <<<"$page" | grep 'clickable="true"' | head -1 || true)"
    if [ -n "$button" ]; then
      read -r x y < <(sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' <<<"$button" | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
      "$ADB" shell input tap "$x" "$y" || true
      sleep 1
    elif ! grep -q 'package="com.android.settings"' <<<"$page"; then
      # Just after the start the home screen can come up over it.
      open_enrollment
    else
      touch_sensor "$finger" || true
    fi
  done
  echo "Could not enroll a fingerprint; the screen shows:" >&2
  screen | sed -n 's/.*text="\([^"][^"]*\)".*/  \1/p' >&2
  return 1
}

serve() {
  "$ADB" logcat -c || true
  "$ADB" logcat -v raw -s "$TAG" | while read -r request finger; do
    case "$request" in
      touch) touch_sensor "$finger" ;;
      back) "$ADB" shell input keyevent KEYCODE_BACK </dev/null ;;
      enroll) enroll "$finger" </dev/null || true ;;
    esac
  done
}

case "${1:-}" in
  enroll) enroll "${2:-1}" ;;
  serve) serve ;;
  clear) "$ADB" shell locksettings clear --old "$PIN" ;;
  *) sed -n '2,/^set -e/p' "$0" | sed -n 's/^# \{0,1\}//p'; exit 2 ;;
esac
