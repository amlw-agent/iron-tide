#!/usr/bin/env bash
# Archives Iron Tide and uploads it to TestFlight. Needs Xcode signed in to a paid Apple Developer account
# and an App Store Connect app record for com.johntyler.irontide.
#   apps/ios/scripts/testflight.sh <TEAM_ID>
set -euo pipefail
team=${1:?usage: testflight.sh <TEAM_ID>}
cd "$(dirname "$0")/.."
out=$(mktemp -d)
xcodegen -q
xcodebuild archive -project IronTide.xcodeproj -scheme IronTide -destination 'generic/platform=iOS' \
  -archivePath "$out/IronTide.xcarchive" -allowProvisioningUpdates -quiet \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$(date -u +%Y%m%d%H%M)"
cat > "$out/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$team</string>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$out/IronTide.xcarchive" -exportOptionsPlist "$out/export.plist" \
  -exportPath "$out/export" -allowProvisioningUpdates
