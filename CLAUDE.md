# Iron Tide: standing rules

Iron Tide is an original WWII grand-strategy board game (web + iOS). Do not copy other war games' names, art or rules text.
Workflow details: [CONTRIBUTING.md](CONTRIBUTING.md). Parity list: [docs/PARITY.md](docs/PARITY.md).

## Cross-platform parity (web + iOS)

1. One rules engine (`packages/engine`) is the single source of truth. Rule or mechanic changes never go in UI layers.
2. Shared design tokens (`packages/design/tokens.json`, built with `pnpm tokens`) feed both platforms. Same look everywhere; layouts and gestures are native to each device (browser, iPhone, iPad, foldable iPhone).
3. Shared recorded scenarios (`packages/scenarios`) must replay identically on web and iOS. A mismatch fails CI.
4. Every new mechanic ships with web and iOS UI in the same change, or is logged in `docs/PARITY.md`, which must be clear before a release. Web CI (Linux) runs the shared parity checks; the iOS gate is the local Mac simulator check (`scripts/ci-ios.sh`, which also produces the iPhone and iPad screenshots) before merge.
5. Prototype gameplay on web first; bring iOS to match in the same cycle.

## Every PR

- Never commit licensed or paid art (models, textures) to this public repo. It lives in the private `iron-tide-assets` repo; run `pnpm assets:fetch` before building, and keep a free fallback (see CONTRIBUTING.md).
- Keep `pnpm parity` green.
- After engine, bridge or map changes, run `pnpm ios:assets` and commit the Generated output.
- Balance: Axis wins 50–55% of bot games. Check with `node packages/balance/cli.mjs run` (see packages/balance/README.md).
- Git author/committer email: services@johntyler.nyc.

## iOS

Landscape-only on all devices. Folded foldable gets its own compact layout; unfolded behaves like the iPad app and respects the sidebar.

## Deploy after every merge to main

1. Republish the preview artifact from main.
2. `git pull` main in `~/AA1942` so localhost updates.
3. Rebuild and install iOS on the iPhone Duo only, over Wi-Fi, via the Mac Remote Control thread. Do not install dev builds on the iPhone 14 Pro Max: it stays on the TestFlight build so online playtests run the same version as external testers.
