#!/usr/bin/env bash
# Tries several games: each is opened as an app Android installed, then inside the test app, and a
# picture of both is printed to compare. Usage: many.sh PART (games.txt)
set -u
app=com.recomplauncher.insidetest
a() { timeout 180 adb "$@" </dev/null; }
command -v convert >/dev/null || { sudo apt-get update -q >/dev/null; sudo apt-get install -y -q imagemagick >/dev/null; }
command -v convert >/dev/null || { echo "RESULT setup: no screenshot tool"; exit 1; }
a root >/dev/null; sleep 5; a wait-for-device
a install -r tools/android-inside/app/build/outputs/apk/debug/app-debug.apk
a shell settings put secure immersive_mode_confirmations confirmed
a shell settings put global hide_error_dialogs 1
a logcat -G 8M
sleep 20
shot() {
  a exec-out screencap -p > s.png; convert s.png -resize 640x640 -quality 55 s.jpg
  echo "=====SHOT $1 BEGIN====="; base64 -w0 s.jpg; echo; echo "=====SHOT $1 END====="
}
pid() { a shell "pidof $1" | tr -d '\r'; }
top() { a shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | grep -oE '[A-Za-z0-9_.]+/[A-Za-z0-9_.$]+' | head -1; }
log() {
  echo "=====LOG $1====="
  a logcat -d -v brief | grep -v NameNotFoundException | grep -E "RLInside|AndroidRuntime|F/DEBUG|F/libc|SDL/APP|UnsatisfiedLink|SecurityException|$2" | grep -vE 'ViewRootImpl|InputDispatcher|ActivityManager|WindowManager|AppsFilter|ImeTracker|CoreBackPreview' | cut -c1-230 | tail -"$3"
}
a shell am start -W -n $app/.TestActivity >/dev/null
own=$(a shell stat -c %u /data/data/$app | tr -d '\r')
a shell mkdir -p /data/data/$app/files
files() { a shell appops set "$1" MANAGE_EXTERNAL_STORAGE "$2" >/dev/null; }
while IFS='|' read -r _ id _ _ _ pkg <&3; do
  apk=games/$id.apk; [ -f "$apk" ] || continue
  a logcat -c; asks=0; files $app default
  if a install --bypass-low-target-sdk-block "$apk" | grep -q Success; then
    a shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
    sleep 40
    echo "RESULT $id normal: process '$(pid "$pkg")', front $(top)"
    shot "$id-normal"
    log "$id normal" "$pkg" 12
    asks=$(a shell dumpsys package "$pkg" | grep -c EXTERNAL_STORAGE)
    # A game that asks for the phone's files is opened once more with them allowed.
    if [ "${asks:-0}" -gt 0 ]; then
      a shell am force-stop "$pkg"; files "$pkg" allow
      for p in READ WRITE; do a shell pm grant "$pkg" android.permission.${p}_EXTERNAL_STORAGE >/dev/null 2>&1; done
      a shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 30
      echo "RESULT $id normal, files allowed: process '$(pid "$pkg")', front $(top)"; shot "$id-normal-files"
    fi
    a shell am force-stop "$pkg"; a uninstall "$pkg" >/dev/null
  else
    echo "RESULT $id normal: Android wouldn't install it"
  fi
  a logcat -c
  in=/data/data/$app/files/coming.apk
  a push "$apk" $in >/dev/null
  a shell "chown -R $own:$own /data/data/$app/files; restorecon -R /data/data/$app/files"
  a shell am start -n $app/.TestActivity --es apk $in >/dev/null
  for i in $(seq 30); do a logcat -d | grep -q 'TEST install' && break; sleep 2; done
  a shell am start -n $app/.TestActivity --es play "$pkg" >/dev/null
  sleep 40
  g=$(pid $app:game)
  echo "RESULT $id inside: process '$g', front $(top)"
  shot "$id-inside"
  a shell am start -n $app/.TestActivity >/dev/null; sleep 3
  a shell am start -n $app/.TestActivity --es play "$pkg" >/dev/null; sleep 5
  echo "RESULT $id inside, played again: same one $([ -n "$g" ] && [ "$(pid $app:game)" = "$g" ] && echo yes || echo NO), front $(top)"
  log "$id inside" "$app" 70
  p=$(pid $app:game); [ -n "$p" ] && a shell "kill -9 $p"
  if [ "${asks:-0}" -gt 0 ]; then
    files $app allow; a logcat -c
    a shell am start -n $app/.TestActivity >/dev/null; sleep 3
    a shell am start -n $app/.TestActivity --es play "$pkg" >/dev/null; sleep 30
    echo "RESULT $id inside, files allowed: process '$(pid $app:game)', front $(top)"; shot "$id-inside-files"
    log "$id inside files" "$app" 40
    p=$(pid $app:game); [ -n "$p" ] && a shell "kill -9 $p"
  fi
  a shell "rm -rf $in /data/data/$app/files/inside/$pkg"
done 3< <(grep "^$1|" tools/android-inside/games.txt)
exit 0
