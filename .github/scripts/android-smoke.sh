#!/usr/bin/env bash
# Installs the test APK on the emulator, opens it, and prints small screenshots (base64 JPEG
# between markers, upright then sideways) and the app's log lines, so the run's log shows how it started.
# It fails the job when the app doesn't stay open: it crashed (Java or Rust), or Android closed it.
set -u
# Every adb call has a time limit, so a stuck emulator ends the check instead of the whole job.
a() { timeout 60 adb "$@"; }
# The machine's own package lists can name versions the mirror no longer has, so they're fetched first.
command -v convert >/dev/null || { sudo apt-get update -q; sudo apt-get install -y -q imagemagick; } >/dev/null
# The emulator is an x86_64 machine: its own APK (phones get the arm64 one).
apk=$(find src-tauri/gen/android/app/build/outputs/apk -name '*x86_64*.apk' | head -1)
[ -n "$apk" ] || apk=$(find src-tauri/gen/android/app/build/outputs/apk -name '*.apk' | head -1)
echo "APK: $apk"
a install -r "$apk"
# Let Google Play services finish starting first: when it restarts during our start-up, Android
# also closes apps that use its fonts.
sleep 60
a logcat -c
# Android's one-time "Viewing full screen" hint would cover the screenshots.
a shell settings put secure immersive_mode_confirmations confirmed
# The log is kept on this machine as it comes, so it's there even if the emulator stops.
adb logcat -v time > logcat.txt 2>&1 &
# Shut any system dialog left from the emulator's start ("isn't responding").
a shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null
a shell am start -n com.recomplauncher.app/.MainActivity
shot() {
  a exec-out screencap -p > "shot-$1.png" || return 1
  # Only a picture for the log: without it the app still gets its whole minute.
  convert "shot-$1.png" -resize 960x -quality 60 "shot-$1.jpg" || { echo "::warning title=Android start::screenshot $1 couldn't be made small"; return 0; }
  echo "=====SHOT $1 BEGIN====="
  base64 -w0 "shot-$1.jpg"
  echo
  echo "=====SHOT $1 END====="
}
# Upright first (the phone layout, as the emulator has no controller), then sideways: with the
# rotation locked, Android turns the app the way the lock says.
for n in 1 2 3 4; do
  if [ "$n" = 3 ]; then
    a shell settings put system accelerometer_rotation 0
    a shell settings put system user_rotation 1
  fi
  sleep 15
  shot "$n" || { echo "Emulator stopped answering after shot $((n - 1))."; break; }
done
echo "=====LOG BEGIN====="
grep -iE 'recomplauncher|RustStdoutStderr|chromium|Tauri|AndroidRuntime|FATAL|ActivityManager|lowmemory' logcat.txt | tail -400
echo "=====LOG END====="
# The app has to be open after a minute of use. Only lines that are about our app count: Java
# crashes name its process (AndroidRuntime "Process: <app>, PID"), RustStdoutStderr lines come from
# its own Rust side, and Android says when it closed the app or found it stuck.
app=com.recomplauncher.app
app_re='com\.recomplauncher\.app'
# The Rust side's tag (RustStdoutStderr) isn't ours alone, so its panics count only from the app's
# own processes: the ones Android started for it ("Start proc <pid>:<app>/").
pids=$(grep -oE "Start proc [0-9]+:$app_re/" logcat.txt | grep -oE '[0-9]+' | sort -u | paste -sd'|' -)
crash="Process: $app_re, PID|Process $app_re \(pid [0-9]+\) has died|ANR in $app_re( |$)"
[ -n "$pids" ] && crash="$crash|RustStdoutStderr\( *($pids)\):.*panicked at"
failed=0
# The lookup prints its own answer (rc=0 running, rc=1 not running): no answer at all means the
# emulator didn't reply, which is a warning, not the app's fault.
look=$(a shell "pidof $app >/dev/null; echo rc=\$?" 2>/dev/null | tr -d '\r')
case "$look" in
  *rc=0*) ;;
  *rc=1*)
    echo "::error title=Android start::the app isn't running any more after it was opened"
    failed=1 ;;
  *) echo "::warning title=Android start::the emulator stopped answering, so whether the app stayed open wasn't checked" ;;
esac
if grep -qE "$crash" logcat.txt; then
  grep -E -B2 -A25 "$crash" logcat.txt | head -80
  echo "::error title=Android start::the app crashed or stopped answering while it started (see the lines above)"
  failed=1
fi
exit $failed
