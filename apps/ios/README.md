# Iron Tide for iOS

Native iPad, iPhone and foldable iPhone app. SwiftUI interface, a Metal map and RealityKit battle scenes.

## One set of rules

The app does not reimplement the game. `packages/bridge/src/bridge.ts` wraps the TypeScript engine in `packages/engine`,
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

## Landscape and the foldable iPhone

The game is landscape only on every device. Layouts still follow the window size, because iPadOS can resize or
letterbox it.

Layout follows the window size, the hinge state and the system's reserved regions, never the device model.
Folded, the small outer screen has its own layout (`CoverView`): it is never split between map and panel.
Map phases keep the whole map with one command strip under the thumbs (`CoverStrip`); purchase, research and
the end of the war take the whole screen (`CoverDecision`); questions mid-move float over the map. Open, it
is the iPad layout with the side panel, clear of the system sidebar. Half open it keeps off the fold: held
like a book the panel and the battle board take one page, stood like a laptop the map or the fight is above
and the controls below.

The simulator is the iPhone Duo device in Xcode (`xcrun simctl create "iPhone Duo"
com.apple.CoreSimulator.SimDeviceType.iPhone-Duo`, without naming a runtime). Half open, take screenshots
with `xcrun simctl io <id> screenshot --display=3 out.png`; some tools return a stale frame there.

## Apple Pencil

Drag from your forces to another place to order a move; drag anywhere else to move the map. Hovering names
a place and its forces. Double-tap or squeeze undoes. Fingers always move the map.

## TestFlight

    apps/ios/scripts/testflight.sh <TEAM_ID>

This archives and uploads in one step. It needs Xcode signed in to a paid Apple Developer account and an app
record in App Store Connect for `com.johntyler.irontide`.

## Shaders

`Resources/Shaders.msl` is compiled when the app starts, so building does not need Xcode's separate Metal
Toolchain download. With the toolchain installed it can be renamed to `.metal` and compiled at build time.

## Not in the app yet

Online play (accounts, server, turn notifications), chat and the war report charts.
