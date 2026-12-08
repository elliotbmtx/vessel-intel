#!/usr/bin/env bash
# Download, reduce and delete one day of Danish Maritime Authority AIS data at a time.
# Raw files are about 3 GB a day, so each day is deleted as soon as it is reduced to a small JSON file.
# Several copies can run at once: a lock folder per day stops two streams taking the same day.
#
# Usage:   tools/fetch-days.sh <first-date YYYY-MM-DD> <number-of-days>
# Folder:  set VESSEL_DATA to choose where data goes (default: ~/vessel-data). Keep it outside any synced folder.
# Then:    node --max-old-space-size=8192 tools/build-estimates.js "$VESSEL_DATA/processed" data/current.json
set -u
DATA="${VESSEL_DATA:-$HOME/vessel-data}"
RAW="$DATA/raw"; OUT="$DATA/processed"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$RAW" "$OUT"
unpack() { if command -v unzip >/dev/null; then unzip -oq "$1" -d "$RAW"; else (cd "$RAW" && tar -xf "$(basename "$1")"); fi; }
for i in $(seq 0 $(($2 - 1))); do
  d=$(date -u -d "$1 +$i day" +%Y-%m-%d)
  if [ -s "$OUT/$d.json" ]; then echo "$d already done"; continue; fi
  if ! mkdir "$RAW/$d.lock" 2>/dev/null; then echo "$d taken by another stream"; continue; fi
  zip="$RAW/aisdk-$d.zip"; csv="$RAW/aisdk-$d.csv"; ok=0
  for try in $(seq 1 20); do
    if curl -sS -f -C - --speed-limit 1000 --speed-time 60 -o "$zip" "http://aisdata.ais.dk/aisdk-$d.zip"; then ok=1; break; fi
    sleep 5
  done
  if [ $ok -ne 1 ]; then echo "$d DOWNLOAD FAILED"; rm -f "$zip"; rmdir "$RAW/$d.lock"; continue; fi
  if ! unpack "$zip"; then echo "$d UNPACK FAILED"; rm -f "$zip" "$csv"; rmdir "$RAW/$d.lock"; continue; fi
  if node "$HERE/process-day.js" "$csv" "$OUT/$d.json" | grep -E "Vessels with|By category"; then echo "$d done"; else echo "$d PROCESS FAILED"; fi
  rm -f "$zip" "$csv"; rmdir "$RAW/$d.lock"
done
echo ALL FINISHED
