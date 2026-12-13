# Web and iOS parity

Iron Tide is one game on every device: browser, iPhone, iPad and foldable iPhone. The rules, the look and the
recorded behaviour are shared. Only the layout and the gestures are native to each device.

## The five rules

1. **One rules engine.** `packages/engine` is the only place game rules live. The iOS app runs the same engine
   (bundled for JavaScriptCore by `apps/ios/scripts/build-assets.mjs`). A rule or mechanic change goes into the
   engine, never into a web or iOS UI layer.
2. **Shared design tokens.** Power colours, chrome colours, fonts and radii live in `packages/design/tokens.json`.
   `pnpm tokens` generates the web CSS and TypeScript and the iOS `Tokens.swift` from it. Unit art, icons and map
   geometry already come from the web sources through `build-assets.mjs`. Layouts and gestures stay native.
3. **Shared recorded scenarios.** `packages/scenarios/scenarios/*.json` are recorded games (a seed, the toggles, the
   exact actions played and the engine state digest at checkpoints). The web test suite replays them in Node, the
   iOS test suite replays them in JavaScriptCore, and CI replays the shipped iOS bundle on Linux too. All must
   produce the same digests. A mismatch fails CI.
4. **Parity per change.** A new mechanic ships with both web and iOS UI in the same change, or it is logged below.
   The list must be empty (or each entry explicitly accepted by John) before a release.
5. **Web first, iOS in the same cycle.** Mechanics are prototyped and play-tested on the web preview. The iOS app is
   brought up to match in the same cycle and checked on the simulator.

## What CI checks (`.github/workflows/ci.yml`)

| Check | Catches |
| --- | --- |
| `pnpm tokens:check` | tokens.json edited without regenerating, or a generated file hand-edited |
| engine, server and web tests | rule bugs, web regressions |
| scenario replay (web) | any rules change that alters recorded games |
| `pnpm ios:assets` + `git diff` | iOS engine bundle committed stale |
| `check-bundle.mjs` | the iOS bundle (and its JavaScriptCore `structuredClone` shim) diverging from the web engine |
| `xcodebuild test` on iPhone and iPad simulators | iOS build, bridge and `testRecordedScenariosMatchTheWeb` |
| screenshots | browser, iPad (both orientations), iPhone, foldable on web; iPhone and iPad on iOS. Uploaded as build artifacts for visual review |

Run the platform-independent part locally with `pnpm parity`.

## When a rules change SHOULD change recorded games

Intended rules changes (new mechanic, rebalancing) will fail the scenario replay. That is the point. Re-record with
`pnpm scenarios:record`, review that the new summaries are sensible, commit the new scenario files with the rules
change, and say so in the PR. Never re-record to silence a mismatch you do not understand. If only iOS fails, that is
real drift: fix the platform, not the scenario.

## Parity list (open gaps)

Each line is a mechanic or screen that exists on one platform and not the other. Add a line when you ship a
one-sided change; remove it in the change that closes the gap.

| Item | On | Missing on | Notes / owner |
| --- | --- | --- | --- |
| Online play: accounts, server games, turn notifications | web | iOS | stage 2 (login from either must reach the same games) |
| Chat | web | iOS | needs online play first |
| War report charts | web | iOS | |
| 3D battle scenery: scanned rocks (`rocks.glb`), fuller trees | web | iOS | iOS battle scene to load the same GLB (PR 23) |
| 3D battle tanks: scanned WWII tanks (`public/models/tanks/*.glb`, WebP textures) for USA, UK, Germany, Russia | web | iOS | iOS needs the same files converted to USDZ/PNG textures; Japan keeps the procedural tank |
| Turn flow (selection, attack planning, undo, bot pacing) | web `store.ts` / `App.tsx` | iOS `bridge/bridge.ts` has its own copy | structural debt: extract into a shared package so only rendering differs |
| Projectiles by unit type: thin glowing tank rounds, brass field-gun shells, heavy naval shells, finned bombs, visible torpedoes, coloured tracers (infantry yellow, flak red-orange, strafing pale) | web `stage.ts` | iOS `BattleDirector.swift` | port the visual styles; behaviour and timing already come from the shared battle report |

Fixed in the setup of this pipeline: the web replayed the previous power's 3D battle (fixed on iOS only).
`freshBattleScene` in `apps/web/src/combat3d/replay.ts` is now the single rule, used by both.
