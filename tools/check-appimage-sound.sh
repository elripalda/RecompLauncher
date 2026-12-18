#!/usr/bin/env bash
# The AppImage plays its sounds through the GStreamer it carries: the PC's own plugins are built
# for another GStreamer and can't load into it. Without these plugins inside, the launcher turns
# its sounds off there (sysenv.rs, sound_works). Fails when the AppImage given is missing one.
set -euo pipefail

app=$(readlink -f "$1")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
"$app" --appimage-extract >/dev/null

plugins=squashfs-root/usr/lib/gstreamer-1.0
# appsink (sounds and the web view's audio at all), playbin and type finding, WebM with Opus
# (ui/sfx), turning and resampling the sound, and the outputs PipeWire and PulseAudio take.
need="libgstapp.so libgstplayback.so libgsttypefindfunctions.so libgstmatroska.so libgstopus.so
libgstaudioconvert.so libgstaudioresample.so libgstvolume.so libgstautodetect.so libgstpulseaudio.so"
missing=0
for p in $need; do
  if [ ! -f "$plugins/$p" ]; then
    echo "The AppImage has no $p in usr/lib/gstreamer-1.0"
    missing=1
  fi
done
scanner=squashfs-root/usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner
if [ ! -x "$scanner" ]; then
  echo "The AppImage has no gst-plugin-scanner"
  missing=1
fi
exit "$missing"
