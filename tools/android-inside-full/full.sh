#!/usr/bin/env bash
# The whole test launcher on the emulator: first-time setup, Get, Play, back, Play again, Uninstall,
# all with the page's own buttons. Usage: full.sh GAME-ID PACKAGE
set -u
id=$1 pkg=$2 app=com.recomplauncher.app.inside bad=0
a() { timeout 120 adb "$@"; }
js() { node tools/android-inside-full/page.mjs "$1"; }
say() { echo "RESULT $1: $2"; }
press() { js "(()=>{const b=document.createElement('button');b.dataset.act='$1';b.dataset.id='$id';b.style.display='none';document.getElementById('phone').appendChild(b);b.click();b.remove();return 'pressed $1'})()"; }
pid() { a shell "pidof $1" | tr -d '\r'; }
shot() {
  a exec-out screencap -p > s.png; convert s.png -resize 720x -quality 55 s.jpg
  echo "=====SHOT $1 BEGIN====="; base64 -w0 s.jpg; echo; echo "=====SHOT $1 END====="
}
command -v convert >/dev/null || { sudo apt-get update -q >/dev/null; sudo apt-get install -y -q imagemagick >/dev/null; }
command -v convert >/dev/null || { echo "RESULT setup: no screenshot tool"; exit 1; }
a install -r "$(find src-tauri/gen/android/app/build/outputs/apk -name '*x86_64*.apk' | head -1)"
a shell settings put global hide_error_dialogs 1
a shell settings put secure immersive_mode_confirmations confirmed
adb logcat -v time > logcat.txt 2>&1 &
sleep 40
a shell am start -n $app/com.recomplauncher.app.MainActivity
sleep 40
l=$(pid $app)
adb forward tcp:9222 localabstract:webview_devtools_remote_$l
shot start
for n in 1 2 3 4 5 6 7 8; do
  js "(()=>{const b=document.querySelector('.ph-ftsbody [data-act=fts-done],.ph-ftsbody [data-act=fts-next]');if(!b)return 'no setup';b.click();return document.querySelector('.ph-ftsbody')?.dataset.step})()"
  sleep 3
done
shot home
press install
for i in $(seq 60); do
  s=$(js "JSON.stringify({job:S.jobs['$id']||null,here:!!S.library['$id']})"); echo "$s"
  case "$s" in *'here\":true'*) break ;; esac
  sleep 5
done
case "$s" in *'here\":true'*) say get "in the Library" ;; *) say get FAILED; bad=1 ;; esac
shot got
front() { a shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | grep -oE '(MainActivity|GameActivity)' | head -1; }
check() { [ "$2" = "$3" ] && say "$1" "ok ($2)" || { say "$1" "FAILED ($2, not $3)"; bad=1; }; }
press play; sleep 100; shot play-1
g=$(pid $app:game)
check "play: the game is in front" "$(front)" GameActivity
a shell input keyevent HOME; sleep 4
a shell am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n $app/com.recomplauncher.app.MainActivity >/dev/null; sleep 6
shot back-1
check "the icon opens the launcher" "$(front)" MainActivity
check "the game is still open behind it" "$(pid $app:game)" "$g"
press play; sleep 8; shot play-again
check "Play comes back to the game" "$(front)" GameActivity
check "and it's the same one, not a new start" "$(pid $app:game)" "$g"
a shell "su 0 kill -9 $g"; sleep 6; shot killed
check "the game crashes: the launcher is in front" "$(front)" MainActivity
check "the game crashes: the launcher never closed" "$(pid $app)" "$l"
# Play can only be pressed with the launcher on screen (Android stops one that isn't from opening
# anything): the check above says whether it came up by itself.
a shell am start -n $app/com.recomplauncher.app.MainActivity >/dev/null; sleep 6
press play; sleep 45; shot play-2
check "Play after a crash" "$(front)" GameActivity
a shell am start -n $app/com.recomplauncher.app.MainActivity >/dev/null; sleep 5
js "T.core.invoke('uninstall',{id:'$id',deleteFiles:true}).then(refreshState).then(()=>'ok',e=>'ERR '+e)"
sleep 6
check "Uninstall takes it out of the Library" "$(js "!!S.library['$id']")" false
check "Uninstall removes its files" "$(a shell "su 0 ls /data/data/$app/files/inside" | grep -c "$pkg")" 0
[ -z "$(pid $app:game)" ] && say uninstall "the game is closed" || { say uninstall "THE GAME IS STILL OPEN"; bad=1; }
echo "=====LOG BEGIN====="
grep -v NameNotFoundException logcat.txt | grep -E "RLInside|AndroidRuntime|FATAL|RustStdout|avc: denied|am_kill|nexuslauncher.*(died|ANR|Force)|Background activity|Force removing" | cut -c1-260 | tail -250
echo "=====LOG END====="
exit $bad
