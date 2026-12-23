#!/data/data/com.termux/files/usr/bin/sh
set -eu
ADDR="${NOLA_ADDR:-127.0.0.1:8080}"
if [ -x ./nola-android-arm64 ]; then
  exec ./nola-android-arm64 -addr "$ADDR"
fi
exec ./nola -addr "$ADDR"
