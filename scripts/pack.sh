#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
ext="$root/extension"
for required in "$ext/manifest.json" "$ext/runtime/index.js" "$ext/library/prose-editor.js" "$ext/library/freeze-dry.js"; do
  if [ ! -f "$required" ]; then
    echo "Missing built file $required. Run ./scripts/build.sh first." >&2
    exit 1
  fi
done
version=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).version" "$ext/manifest.json")
mkdir -p "$root/dist"
archive="$root/dist/tonk-excerpt-${version}.zip"
rm -f "$archive"
(cd "$ext" && zip -qr "$archive" . -x '*.DS_Store' '*/.DS_Store' '*.map' '*/*.map')
echo "Packaged $archive"
