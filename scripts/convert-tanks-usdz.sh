#!/usr/bin/env bash
# Convert the web battle tanks (GLB, WebP textures) to USDZ for the iOS RealityKit battle scene.
# Run on a Mac. Needs Apple's `usdzconvert` (Reality Converter / USD Python tools) or Xcode's `usdz_converter`.
# UNTESTED: written in a cloud session with no Mac. Check the output in Reality Composer Pro before shipping.
# RealityKit cannot read WebP, so textures are first re-encoded to PNG with gltf-transform.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)/apps/web/public/models/tanks"
OUT="$(cd "$(dirname "$0")/.." && pwd)/apps/ios/IronTide/Resources/Tanks"
mkdir -p "$OUT" /tmp/tanks-png
for f in sherman panzer-iv tiger-1 t-34; do
  npx -y @gltf-transform/cli png "$SRC/$f.glb" "/tmp/tanks-png/$f.glb" 2>/dev/null || npx -y @gltf-transform/cli copy "$SRC/$f.glb" "/tmp/tanks-png/$f.glb"
  if command -v usdzconvert >/dev/null; then usdzconvert "/tmp/tanks-png/$f.glb" "$OUT/$f.usdz"
  else xcrun usdz_converter "/tmp/tanks-png/$f.glb" "$OUT/$f.usdz"; fi
done
echo "Wrote $OUT."
echo "Raw GLB orientation (the web loader rotates them at runtime): sherman barrel points -X; panzer-iv, tiger-1, t-34 barrels point -Z."
echo "Game convention: barrel +X, ~6.9 units long, origin at ground centre. Raw models are about 1 unit long, so scale by ~6.9 and rotate to match."
