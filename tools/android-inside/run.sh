#!/usr/bin/env bash
# Puts one game's normal APK inside the test app on the emulator, plays it twice, and prints small
# screenshots (base64 between markers) and what happened. Usage: run.sh GAME.apk PACKAGE [seconds]
set -u
game=$1 pkg=$2 wait=${3:-60}
app=com.recomplauncher.insidetest
a() { timeout 120 adb "$@"; }
command -v convert >/dev/null || { sudo apt-get update -q >/dev/null; sudo apt-get install -y -q imagemagick >/dev/null; }
command -v convert >/dev/null || { echo "RESULT setup: no screenshot tool"; exit 1; }
a root >/dev/null; sleep 5; a wait-for-device
a install -r tools/android-inside/app/build/outputs/apk/debug/app-debug.apk
a shell settings put secure immersive_mode_confirmations confirmed
adb logcat -v time > logcat.txt 2>&1 &
sleep 30
a shell am start -W -n $app/.TestActivity >/dev/null
own=$(a shell dumpsys package $app | grep -oE 'appId=[0-9]+|userId=[0-9]+' | head -1 | cut -d= -f2)
in=/data/data/$app/files/coming.apk
a shell mkdir -p /data/data/$app/files
timeout 600 adb push "$game" $in >/dev/null
a shell "chown -R $own:$own /data/data/$app/files; restorecon -R /data/data/$app/files"
a shell am start -n $app/.TestActivity --es apk $in >/dev/null
for i in $(seq 60); do grep -q 'TEST install' logcat.txt && break; sleep 3; done
grep 'TEST install' logcat.txt
shot() {
  a exec-out screencap -p > "s.png"; convert s.png -resize 720x -quality 55 s.jpg
  echo "=====SHOT $1 BEGIN====="; base64 -w0 s.jpg; echo; echo "=====SHOT $1 END====="
}
say() { echo "RESULT $1: $2"; }
pid() { a shell "pidof $1" | tr -d '\r'; }
bad=0
for round in 1 2; do
  a shell am start -n $app/.TestActivity --es play $pkg >/dev/null
  sleep "$wait"
  shot "$round-early"
  # A controller's buttons, then a tap in the middle, as a player would to get past a first screen.
  a shell input gamepad keyevent KEYCODE_BUTTON_A; sleep 5
  a shell input tap 500 500; sleep 25
  shot "$round-later"
  g=$(pid $app:game); l=$(pid $app)
  top=$(a shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -d '\r')
  [ -n "$g" ] && say "round $round game process" "running ($g)" || { say "round $round game process" GONE; bad=1; }
  [ -n "$l" ] && say "round $round launcher process" "running ($l)" || { say "round $round launcher process" GONE; bad=1; }
  say "round $round in front" "$top"
  say "round $round game memory" "$(a shell dumpsys meminfo $app:game | grep -m1 'TOTAL PSS' | tr -d '\r')"
  # The game's own way out: Back, twice. Said, not judged, as some games ask first.
  [ "$round" = 2 ] && { a shell input keyevent BACK; sleep 4; shot "2-back"; a shell input keyevent BACK; sleep 5; shot "2-back-again"; say "after Back" "game: $(pid $app:game), launcher: $(pid $app)"; g=$(pid $app:game); }
  # Android's own "force this process to stop" stands in for a crash: the launcher has to survive it.
  [ -n "$g" ] && a shell "kill -9 $g"; sleep 6
  [ "$(pid $app)" = "$l" ] && say "round $round launcher after the game was killed" "still running" || { say "round $round launcher after the game was killed" GONE; bad=1; }
  shot "$round-after"
done
echo "=====FILES====="
a shell "cd /data/data/$app/files/inside/$pkg; ls -l; ls -l lib; find data -type f | head -40"
a shell "find /sdcard/Android/data/$app/files/inside -path '*/data/*' -prune -o -type f -print | head -40"
a shell "ls /data/data/$app/shared_prefs"
echo "=====LOG BEGIN====="
grep -v NameNotFoundException logcat.txt | grep -E "RLInside|AndroidRuntime|FATAL|DEBUG  |SDL|hiddenapi|avc: denied|$app" | grep -v 'ViewRootImpl\|InputDispatcher' | cut -c1-260 | tail -350
echo "=====LOG END====="
exit $bad
