#!/bin/bash
# Does the page keep working after Home? (decision 579) run.sh <name>=<apk>… on a running emulator (adb).
# The APKs hold the app's real native code with scripts/bgtest/www as their page: a native call and a 250 ms timer, again and again.
cd "$(dirname "$0")"; OUT=${OUT:-/tmp/bgtest}; AWAY=${AWAY:-150}; mkdir -p "$OUT"
adb shell dumpsys webviewupdate | grep -i "current webview"
for x in "$@"; do
  name=${x%%=*}; apk=${x#*=}; log=$OUT/$name.log
  node server.mjs "$log" & srv=$!
  adb reverse tcp:8799 tcp:8799; adb uninstall dev.chronicle.app >/dev/null 2>&1; adb install -g "$apk" | tail -1
  adb shell am start -n dev.chronicle.app/.MainActivity >/dev/null
  for i in $(seq 60); do [ "$(grep -c step "$log")" -ge 20 ] && break; sleep 1; done
  h=$(date +%s); echo "$h HOME" >> "$log"; adb shell input keyevent 3; sleep "$AWAY"
  adb shell dumpsys activity activities | grep -i topResumed | head -1
  b=$(date +%s); echo "$b BACK" >> "$log"; adb shell am start -n dev.chronicle.app/.MainActivity >/dev/null; sleep 8
  kill $srv
  echo "== $name: steps in each 10 s after Home (away ${AWAY} s)"
  awk -v h="$h" -v b="$b" '/step/ && $1>=h && $1<b { n[int(($1-h)/10)]++ } END { for (i=0;i<(b-h)/10;i++) printf "%d ", n[i]; print "" }' "$log"
  grep -E "ua|HOME|BACK|CHANGE|AWAY" "$log"; echo "page says while away:"; awk -v h="$h" -v b="$b" '/step/ && $1>h+5 && $1<b' "$log" | grep -o "vis=.*" | sort | uniq -c
done
