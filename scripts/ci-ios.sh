#!/usr/bin/env bash
# Builds the iOS app, runs its tests (including the shared scenario replay) and takes launch screenshots on an
# iPhone and an iPad simulator. Run on macOS from the repo root: scripts/ci-ios.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build screenshots/ios

pick() { # first available simulator whose name starts with $1; prints "UDID<TAB>name"
  xcrun simctl list devices available -j | python3 -c '
import json, sys
want = sys.argv[1]
for runtime, devs in json.load(sys.stdin)["devices"].items():
    if "iOS" not in runtime: continue
    for d in devs:
        if d["name"].startswith(want): print(d["udid"] + "\t" + d["name"]); sys.exit(0)
sys.exit(1)' "$1"
}

PROJECT=apps/ios/IronTide.xcodeproj
IPHONE=$(pick "iPhone 16") || IPHONE=$(pick "iPhone")
IPAD=$(pick "iPad Pro 13") || IPAD=$(pick "iPad")

for dev in "$IPHONE" "$IPAD"; do
  udid=${dev%%$'\t'*}; name=${dev#*$'\t'}
  slug=$(echo "$name" | tr ' ()' '---' | tr -s '-')
  echo "=== $name ($udid)"
  xcrun simctl boot "$udid" 2>/dev/null || true
  rm -rf "build/$slug.xcresult" # xcodebuild refuses to overwrite an existing result bundle
  # tests run on both device classes; the iPhone run also carries the build
  xcodebuild test -project "$PROJECT" -scheme IronTide -destination "id=$udid" \
    -derivedDataPath build/derived -resultBundlePath "build/$slug.xcresult" CODE_SIGNING_ALLOWED=NO 2>&1 | tee "build/$slug.log" | grep -E "error:|\*\* |Test Case.*(failed|passed)|Executed" || { echo "--- tail of build/$slug.log"; tail -n 60 "build/$slug.log"; exit 1; }
  app=$(find build/derived -name 'IronTide.app' -path '*iphonesimulator*' | head -1)
  xcrun simctl install "$udid" "$app"
  for mode in solo battle; do
    xcrun simctl launch --terminate-running-process "$udid" com.johntyler.irontide -demo "$mode" >/dev/null
    sleep 8
    xcrun simctl io "$udid" screenshot "screenshots/ios/$slug-$mode.png"
  done
  xcrun simctl shutdown "$udid" || true
done
