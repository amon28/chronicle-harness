#!/bin/bash
# Do live captions work on a real Android? (decision 651) run.sh <apk> on a running emulator (adb). The APK holds the
# app's real native code with scripts/captest/www as its page; the speech model is a stand-in that writes lengths.
cd "$(dirname "$0")"; OUT=${OUT:-/tmp/captest}; mkdir -p "$OUT"; log=$OUT/log; P=dev.chronicle.app
node ../bgtest/server.mjs "$log" & srv=$!
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
say() { python3 -c "import sys,urllib.parse; [print(urllib.parse.unquote(l.strip())) for l in sys.stdin]"; }
tap() { # the button whose text matches, when there is one
  adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml | python3 -c "
import re,sys
t=sys.stdin.read()
for m in re.finditer(r'text=\"([^\"]*)\"[^>]*?bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"', t):
    if re.fullmatch(sys.argv[1], m[1], re.I):
        a=list(map(int,m.groups()[1:])); print(m[1]+'|'+str((a[0]+a[2])//2)+' '+str((a[1]+a[3])//2)); break" "$1"; }
adb reverse tcp:8799 tcp:8799; adb uninstall $P >/dev/null 2>&1; adb install -g "$1" | tail -1
adb shell appops set $P SYSTEM_ALERT_WINDOW allow; adb logcat -c
adb shell am start -n $P/.MainActivity >/dev/null
for i in $(seq 25); do
  grep -q '/started' "$log" && break
  b=$(tap 'Start|Start now|Share screen|Start recording|Next'); [ -n "$b" ] && { shot consent; echo "Android asked; tapped: ${b%%|*}"; adb shell input tap ${b##*|}; }
  sleep 2
done
sleep 14; shot in-app
echo "$(date +%s) HOME" >> "$log"; adb shell input keyevent 3; sleep 16; shot home
adb shell dumpsys activity services $P | grep -E "CaptionService|isForeground|types=" | head -6
adb shell dumpsys window windows | grep -A3 "Chronicle captions" | head -5
adb shell settings put system accelerometer_rotation 0; adb shell settings put system user_rotation 1; sleep 4; shot turned; adb shell settings put system user_rotation 0; sleep 3
echo "$(date +%s) LOCK" >> "$log"; adb shell input keyevent 26; sleep 6; adb shell input keyevent 26; adb shell wm dismiss-keyguard; sleep 3; shot unlocked
adb shell am start -n $P/.MainActivity >/dev/null; sleep 8
# the quick-settings tile (decision 654): from the home screen, with the page asleep behind it
adb shell input keyevent 3; sleep 12
adb shell cmd statusbar add-tile $P/.CaptionTileService; adb shell cmd statusbar expand-settings; sleep 4; shot tile-lit
# (locking ends them on a phone; where it did not, the tile does)
grep '/change' "$log" | tail -1 | say | grep -q '"phase":"off"' || { echo "still on: the tile ends them"; adb shell cmd statusbar click-tile $P/.CaptionTileService; sleep 5; adb shell cmd statusbar collapse; sleep 2; }
echo "$(date +%s) TILE" >> "$log"; adb shell cmd statusbar click-tile $P/.CaptionTileService
for i in $(seq 12); do
  sleep 2; grep -A999 ' TILE' "$log" | say | grep -q '"phase":"on"' && break
  b=$(tap 'Start|Start now|Share screen|Start recording|Next'); [ -n "$b" ] && { shot tile-consent; echo "Android asked; tapped: ${b%%|*}"; adb shell input tap ${b##*|}; }
done
sleep 25; shot tile-on; adb shell cmd statusbar expand-settings; sleep 3; shot tile-active; adb shell cmd statusbar collapse; sleep 2
echo "$(date +%s) TILE-OFF" >> "$log"; adb shell cmd statusbar click-tile $P/.CaptionTileService; sleep 6; shot tile-ended
kill $srv
say < "$log" | cut -c1-420
echo "== crashes"; adb logcat -d -b crash | head -30
adb logcat -d | grep -E "AudioPlaybackCapture|MediaProjection|ForegroundService" | grep -iE "exception|denied|error|fail" | head
bad=0
grep -q '%22started%22%3Atrue' "$log" || { echo "FAIL not started"; bad=1; }
awk '/HOME/{h=1} h&&/lines/' "$log" | say | grep -q "Piece of" || { echo "FAIL no pieces after Home"; bad=1; }
adb logcat -d -b crash | grep -q "$P" && { echo "FAIL crashed"; bad=1; }
T=$(sed -n '/ TILE$/,/ TILE-OFF/p' "$log" | say)
echo "$T" | grep -q '"phase":"on"' || { echo "FAIL the tile did not start them"; bad=1; }
[ "$(echo "$T" | grep -c '/lines')" -ge 4 ] || { echo "FAIL the page slept under the tile's captions"; bad=1; }
sed -n '/ TILE-OFF/,$p' "$log" | say | grep -q '"phase":"off"' || { echo "FAIL the tile did not end them"; bad=1; }
[ $bad = 0 ] && echo "captions: passed"; exit $bad
