#!/bin/bash
# Does the assistant's hidden page leave the keyboard and the focus alone? (decision 769)
# And where do the assistant's taps and pictures land while it is open? (decision 772, "points")
# run.sh <apk before 769> <apk now> <apk before 772> on a running emulator (adb). All hold the app's real native code with www/ as page.
# ONLY=points: that part alone.
# The code before must fail (else this test shows nothing); the code now must pass, also on a tablet's screen.
cd "$(dirname "$0")"; export OUT=${OUT:-/tmp/kbtest}; mkdir -p "$OUT"; P=dev.chronicle.app; bad=0
adb shell 'settings put secure show_ime_with_hard_keyboard 1; settings put system screen_off_timeout 2147483647; svc power stayon true; settings put global hide_error_dialogs 1; input keyevent 82; wm dismiss-keyguard'
put() { adb uninstall $P >/dev/null 2>&1; adb install -g "$1" | tail -1; again; }
again() { adb shell am force-stop $P; adb logcat -c; adb shell am start -W -n $P/.MainActivity | grep -E "Status|TotalTime"; sleep 2; }
crashed() { adb logcat -d -b crash | grep -A12 -E "Process: $P|>>> $P <<<" | head -30 | grep . && { echo "FAIL $1 crashed"; bad=1; }; }
tablet() { adb shell wm size 1280x1900; adb shell wm density 160; sleep 3; }
phone() { adb shell wm size reset; adb shell wm density reset; sleep 3; }
points() { # the code before 772 must fail where WebView takes the keyboard off the page (since 140), the code now must pass everywhere
  echo "== points, before 772"; put "$2"; timeout 1000 node kb.mjs before772 points | tee "$OUT/before772.txt"
  grep -q "WebView 1[4-9][0-9]" "$OUT/before772.txt" && { grep -q "FAIL while you type" "$OUT/before772.txt" || { echo "FAIL the code before 772 shows no fault: this test proves nothing"; bad=1; }; }
  [ -n "$ONLY" ] || return 0
  echo "== points, now"; put "$1"; timeout 1000 node kb.mjs now points | tee "$OUT/now-points.txt"; [ "${PIPESTATUS[0]}" = 0 ] || bad=1; crashed now
}
points "$2" "$3"
if [ -z "$ONLY" ]; then
echo "== before the change"; put "$1"; timeout 700 node kb.mjs old | tee "$OUT/old.txt"
grep -qE "FAIL .*(keyboard stays|letters are in|no other window)" "$OUT/old.txt" || { echo "FAIL the code before shows no fault: this test proves nothing"; bad=1; }
tablet; again; timeout 120 node kb.mjs old-tablet "a list" | tee "$OUT/old-tablet.txt"; phone
echo "== now"; put "$2"; timeout 1500 node kb.mjs new | tee "$OUT/new.txt"; [ "${PIPESTATUS[0]}" = 0 ] || bad=1; crashed now
tablet; again; timeout 200 node kb.mjs new-tablet "a list,a date field,tap on a text" | tee "$OUT/new-tablet.txt"; [ "${PIPESTATUS[0]}" = 0 ] || bad=1; crashed "now, tablet"; phone
fi
adb logcat -d > "$OUT/logcat.txt"; [ $bad = 0 ] && echo "keyboard: passed"; exit $bad
