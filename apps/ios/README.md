# Iron Tide for iOS

Native iPad, iPhone and foldable iPhone app. SwiftUI interface, a Metal map and RealityKit battle scenes.

## One set of rules

The app does not reimplement the game. `bridge/bridge.ts` wraps the TypeScript engine in `packages/engine`,
and the bundle runs in JavaScriptCore. Swift renders the view it returns and sends events back. A web
client or a server running the same engine applies the same rules, which is what cross-platform turns need.

## Build and run

Generated assets (the engine bundle, map geometry, unit art and 3D models) are built from the web sources.
Run this after changing the engine, the bridge or the map:

    node apps/ios/scripts/build-assets.mjs

The Xcode project is generated from `project.yml` with XcodeGen (`cd apps/ios && xcodegen`), then open
`IronTide.xcodeproj`. Debug builds accept `-demo solo`, `-demo hotseat` or `-demo battle` as launch
arguments to skip setup.

Tests replay the recorded scenarios shared with the web (`packages/scenarios`, must give identical state digests), play a full bot war and a human turn with a battle, and check that every territory can be tapped.

## Parity with the web

See `docs/PARITY.md`. Colours come from `packages/design/tokens.json` (generated `Tokens.swift`). After pulling, run
`xcodegen` so new source files and the scenario test resources are in the Xcode project.

## Shaders

`Resources/Shaders.msl` is compiled when the app starts, so building does not need Xcode's separate Metal
Toolchain download. With the toolchain installed it can be renamed to `.metal` and compiled at build time.

## Not in the app yet

Online play (accounts, server, turn notifications), chat and the war report charts.
