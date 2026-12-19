# Web and iOS parity

Iron Tide is one game on every device: browser, iPhone, iPad and foldable iPhone. The rules, the look and the
recorded behaviour are shared. Only the layout and the gestures are native to each device.

## The five rules

1. **One rules engine.** `packages/engine` is the only place game rules live. The iOS app runs the same engine
   (bundled for JavaScriptCore by `apps/ios/scripts/build-assets.mjs`). A rule or mechanic change goes into the
   engine, never into a web or iOS UI layer.
2. **Shared design tokens.** Power colours, team colours (Allies blue, Axis black with a light edge; used for team-level stats in the war report), chrome colours, fonts and radii live in `packages/design/tokens.json`.
   `pnpm tokens` generates the web CSS and TypeScript and the iOS `Tokens.swift` from it. The currency mark (cog-coin) is a token too: web draws it with `<Coin />`, iOS with `Coin.glyph`; never write ¢ in UI text. Unit art, icons and map
   geometry already come from the web sources through `build-assets.mjs`. Layouts and gestures stay native.
3. **Shared recorded scenarios.** `packages/scenarios/scenarios/*.json` are recorded games (a seed, the toggles, the
   exact actions played and the engine state digest at checkpoints). The web test suite replays them in Node, the
   iOS test suite replays them in JavaScriptCore, and web CI replays the shipped iOS bundle in Node on Linux too. All must
   produce the same digests. A mismatch fails CI. The Swift build, tests and iPhone/iPad screenshots are the local Mac
   simulator check (`scripts/ci-ios.sh`) run before merge, not a GitHub job.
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
| screenshots | browser, iPad (both orientations), iPhone, foldable on web; iPhone and iPad on iOS. Web ones are uploaded as CI artifacts; iOS ones come from the local `scripts/ci-ios.sh` run |

Run the platform-independent part locally with `pnpm parity`.

## When a rules change SHOULD change recorded games

Intended rules changes (new mechanic, rebalancing) will fail the scenario replay. That is the point. Re-record with
`pnpm scenarios:record`, review that the new summaries are sensible, commit the new scenario files with the rules
change, and say so in the PR. Never re-record to silence a mismatch you do not understand. If only iOS fails, that is
real drift: fix the platform, not the scenario.

## Player profile and war reports

Both platforms keep a profile of finished wars on the device (web `localStorage`, iOS `Documents/ironTide.profile.json`).
Signed out, the record is not uploaded. Signed in, the record (never the report documents) is also uploaded to the account once and
finished online games are added on the server (docs/SERVER.md, Profile); the card's wording says which applies (web
`profileWhere`, iOS `ProfileCard.whereKept`). The home screen shows wins, losses, the record as
each alliance and each power, and the last five wars; the profile sits below the start buttons so games waiting for your
move and one-tap Play stay first. A war's record and its report document come from shared code:

- `packages/engine/src/war.ts`: the war ledger (credits spent, units lost by type, battles against each opposing nation), stored in `GameState.war`.
- `packages/warbook`: the report as one self-contained HTML document (fictional cover per power, outcome, final map, cost of the war, battles against each nation, the usual dashboard tables) and the profile counting. Web shows it in a frame; iOS shows it in a web view. Share goes through the system share sheet only (iOS renders a PDF; web shares the file or prints to PDF).
- The player is the power(s) played by a human; a hotseat with humans on both sides is not recorded.

## Parity list (open gaps)

Each line is a mechanic or screen that exists on one platform and not the other. Add a line when you ship a
one-sided change; remove it in the change that closes the gap.

| Item | On | Missing on | Notes / owner |
| --- | --- | --- | --- |
| Friends, invites, group lobbies and Find a game on our server (web: `Friends.tsx`, the lobby in `Online.tsx`; iOS: `OnlineViews.swift`, `OnlineService.swift`; server `apps/server/src/lobby.ts`): add friends by handle, invite them into a side, the game starts when every side has joined, Start now gives empty sides to the CPU and a later player takes over | web (behind `?online` until the production cutover), iOS | - | Same server API on both. Groups come from the engine (`buildGroups` in `match.ts`). |
| Online accounts on our server (web `Account.tsx`, iOS `AccountViews.swift`: sign in with Apple or an emailed code (and Google on web); name, handle, avatar, turn emails, gameplay sharing, sign out, delete account; one-time upload of the on-device war record) | web, iOS | - | iOS has no Sign in with Google yet (Apple and email cover iPhone users) and no signed-in devices list; both are on the web. |
| Online multiplayer on our server: live updates over a WebSocket, real-time chat, hard turn deadlines, the CPU for empty or timed-out seats, report and block, push notifications (iOS) | web, iOS | - | Game Center is gone (online plan, PR 6). One account plays the same game on any device. Undo online is the server's (cancelling a single planned order is solo only on iOS and web). |
| Pre-game lobby for friend-invite online games (`LobbyView` in `OnlineViews.swift`; engine `lobby` in `match.ts`) and the player roster (who controls each power: war report card, chat names) | iOS | - | Part of the accepted iOS-only multiplayer exception (John, 2026-12-15). Web has no online games, so no lobby or roster. The engine rules are shared and tested in the web suite. |
| Folded iPhone Duo cover screen (`CoverView.swift`): the map always keeps the full width under a slim translucent orders card (260pt / 40% at most) that swipes away to the right and reopens from the Orders button. It opens by itself only for a real decision (research, purchase, deploy, combat, or a pending attack plan or boarding choice) and stays closed while moving, waiting or watching a bot. Luck of the War and Last battle live only in the war report here. The online banner is a one-line chip (who, soft limit). | iOS | - | iOS-only layout for a screen shape web does not have (John, 2026-12-18, option B). Rules and panel content are the shared bridge; only the arrangement differs. |
| Home screen: action up front (`HomeView.swift`): online games waiting for your move first with "Play your turn", then other online games to watch, a resume card for the solo war, then Find a game / new online / new solo | iOS | web | **Accepted exception (John, 2026-12-15).** The home exists to surface online games, which are iOS only. Web has no online games, so its home stays the new-game screen. Both platforms have a Main menu button in the game (the war is saved and can be resumed from home). |
| Report and block players in chat (Apple guideline 1.2): iOS has Report (opens a pre-filled email draft to the feedback address; nothing is sent automatically), Block (stored on the phone, hides chat, declines invitations) and a blocked-players list | iOS | - | Web has no online play, so there are no other players to report or block. The language filter is shared: web and iOS both refuse and star out words from `packages/engine/src/data/wordfilter.json` |
| KNOWN-ISSUE(GA) online beta limits: chat only moves when a turn ends, hidden research and dice seed readable by inspection, soft deadlines, reminders only after the app has seen the turn | iOS | - | Fine for the friends beta (John, 2026-12-15). Must be resolved or re-accepted before general availability: docs/RELEASE.md, "Before general availability" |
| 3D battle scenery: scanned rocks (`rocks.glb`) | web | iOS | iOS battle scene to load the same GLB (PR 23) |
| Battle environment: per-mood procedural sky, fog, animated water | web | iOS | iOS has one daytime sky dome + haze ring, a static water normal map and no fog; tree cards, ground, rock and water texture are shared art in `public/env` |
| Region biomes (`packages/design/biomes.json`, cosmetic) | web + iOS | - | both read the same table; iOS Swift unbuilt as of PR 37 |
| Turn flow (selection, attack planning, undo, bot pacing) | web `store.ts` / `App.tsx` | iOS `bridge/bridge.ts` has its own copy | structural debt: extract into a shared package so only rendering differs |
| 3D battle infantry: licensed rigged soldier | web + iOS | - | paid art from the private iron-tide-assets repo (`pnpm assets:fetch`); builds without it, including CI with no token, show the procedural soldiers. Web `soldierModel.ts`, iOS `ModelLibrary.licensedInfantry` (USDZ from `scripts/soldier-to-usdz.mjs`). Every nation wears the US kit for now |
| Sea zones at the map seam: cut exactly at x=0/W (`seazones.json`), seam edges left out of the stroke | web + iOS | - | web: `seamFreeEdges` in `src/data/seam.mjs`; iOS: `seamWidth` in `MapRenderer.segments`. iOS Swift unbuilt as of this change |
| Battle compass orientation (`bearing.ts`, `bearings.json`) | web + iOS | - | both mirror the layout by the attackers' real bearing; N/S-dominant bearings only choose east or west for now. Regenerate with `node apps/web/scripts/build-bearings.mjs` if the map changes. iOS Swift unbuilt |
| Bombing raid choice + raid report (PR: make bombing raids playable) | web + iOS | - | both written in the same change; iOS Swift (`PanelView.planCard`, `Models.RaidPlan`) unbuilt until the Mac thread builds it |
| Option help (ⓘ) and national abilities (setup, war report) | web + iOS | - | text lives in `packages/engine/src/info.ts` (`OPTION_INFO`, `POWER_ABILITIES`); iOS reads it via the bridge `rules` call. iOS Swift unbuilt |
| Ship escape from shared sea zones (engine `escapesFight`, no UI needed: move targets come from the engine) + submarine submerge (attacker button in the battle panel) | web + iOS | - | both written in the same change. Defender side: a human defender gets a "Defender subs dive" button in the attacker's panel (hotseat); bot defenders dive when their fleet is worth less than the attackers (`botDefenderDive`, shared). Online/remote defenders have no prompt yet. |
| Anti-air guns: pure anti-air (defence 0): fixed (cost 5, never moves) and Mobile (cost 7, max 3 dice, joins assaults) | web + iOS | - | rules in `packages/engine`; both UIs list both via `UNIT_ORDER`. The mobile gun reuses the fixed gun's baked art with its own wheeled map icon: a dedicated baked sprite is still to do. |
| Arctic ice: iced-in ships cannot fight, may only sail one step out and are lost if left (`isIcedIn`, `iceExits`) | web + iOS | - | rule in `packages/engine` (query.ts, combat.ts, engine.ts); move targets and text come from the engine, so both UIs follow. Season tooltip / sea-zone text updated on web and in the iOS bridge. |
| Russian Winter (+3 Russian defence in winter, national ability) | web + iOS | - | rule in `packages/engine/src/combat.ts` (`RUSSIAN_WINTER_BONUS`); text from `POWER_ABILITIES`, so rulebook, setup screen and war report show it on both. Battle dice note reads "Russian Winter". |

Fixed in the setup of this pipeline: the web replayed the previous power's 3D battle (fixed on iOS only).
`freshBattleScene` in `apps/web/src/combat3d/replay.ts` is now the single rule, used by both.

Battle dice bar: iOS now lays the per-unit dice cards across the full panel width (cards grow to a max size when few, shrink then wrap to up to 3 lines when many). The web board already wraps its chips per unit type inside full-width columns, so it has no gap and needs no change.

Battle dice bar on compact iPhone (landscape): slim strips with small cards (max 34pt, up to 2 lines, role label reduced to a colour dot) so most of the 3D fight stays visible. iPad layout unchanged. Web board is a separate layout and is unchanged.

Battle dice bar sizing (iOS): rows hug their cards instead of stretching across the screen; cards are capped at 56pt (34pt on compact iPhone) and only shrink or wrap when many dice need the room. Web board unchanged.

Battle screen title ("Battle for X" / "Sea battle · X") is shown on both web and iOS, all size classes.

Battle top cards: each power's card sits above its own forces (mirrored when the attackers come from the east, same `atkEast` flag as the 3D scene). On large displays (web ≥900px wide, iOS regular height) the cards also show live attack and defence strength of the units still fighting; compact iPhones keep the short card. Strengths come from the engine unit stats via `RUnit.atk/def` in the replay.

Cancel individual planned orders: engine `cancelOrder` / `plannedOrders` (packages/engine/src/orders.ts) drive both the web "Planned orders" list and the iOS panel list (× per row, every phase with planned orders). Dependent orders are cancelled with it and reported in a toast. No gap. The Swift row is unbuilt on a Mac as of this change; the Mac thread builds it.
Unit picker: both platforms now show the unit's miniature plus its name and attack/defence on each pick row (web: location list row; iOS: tray tile 92x82pt with name, A/D and picked/total). No gap. iOS Swift unbuilt as of this change.

War report breakthroughs: tap/click a chip to see what it does (web `Report.tsx`, iOS `Screens.swift`). Wording comes from `TECH_INFO`/`techText` in `packages/engine/src/reveal.ts`, so both match; secret ones are shown only to their owner. iOS Swift unbuilt as of this change.
Primary action buttons (Done buying, Go to combat, ...) are filled with the active power colour and use a per-power label colour (`powerInk` in tokens.json): web via `--active-power`/`--active-power-ink` set from `game.active`, iOS via the `activePower` environment value read by `BrassButton`. No gap. Swift unbuilt in the cloud; the Mac thread builds it.
Aircraft landing rules (carrier slots at sea, fighters must keep fuel to land, Kamikaze sorties breakthrough): all in the engine (`airSeaBlock`, `attackMoveBlock`, `hasReturn`, `carrierCanCatch`: a fighter may attack if a carrier with deck space can sail to its landing zone in the support move; stranded aircraft are lost after the existing warning). Web and iOS show the engine's `whyCantMove` reason (the picked group is passed in), and iOS takes the breakthrough name from the shared `TECH_NAME`. No gap.
End-of-round victory: engine decides it (`vpPending` in state, resolved when the last power finishes the round); web and iOS both show a "Victory pending end of round" card in the side panel. iOS Swift unbuilt on Linux, so simulator check is pending via the Mac thread.
Transport trips: a transport loads free from one shore per sea zone, each extra shore in the same zone costs it 1 movement, and it unloads into one territory per turn (engine, `Unit.loadedFrom` (a list, cleared when it sails) / `landedAt`). Loaded transports and carriers get their own row with their cargo (engine `stackKey`/`cargoText`), and auto-load offers every legal one- and two-shore mix (`autoLoadOptions`/`autoLoadActions`) on web and iOS. The "Planned orders" panel frames a transport's load, sail and unload orders as one numbered trip on web and iOS; cancelling a load or sail also cancels the later steps that depended on it and returns the player to that transport's zone, where "Auto-load transport" offers one button per adjoining territory (engine `autoLoadOptions`). No gap. The Swift trip frame and auto-load card are unbuilt on a Mac as of this change; the Mac thread builds it.

Naval retreat and aircraft-vs-submarine rule (engine only: `retreatOptions`/`seaRetreatAir`/`attackersHarmless` in `combat.ts`, `doRetreat` in `engine.ts`): both platforms already drive retreat from `retreatOptions` (web `BattleModal`, iOS bridge `canRetreat`/`retreatTo`), so sea battles get the picker with no UI fork. The "no destroyer: can't hit subs" die note reaches both through `previewBattle`/`DieRoll.note`. No gap. iOS Swift unbuilt as of this change; the Mac thread builds it.

Transport arrows and auto-load: the engine now picks auto-load cargo as infantry + artillery, then infantry + tank, then two infantry (`pickAutoLoad`), and draws a sea crossing as two legs, land to transport and transport to land (`moveLegs`), with the leg's unit tally in `cargo`. Web shows the legs and a tappable number badge that opens a popover of unit icons and counts. iOS draws the same legs; tapping a leg badge opens a popover of unit icons and counts (`AtlasView.showCargo`, `CargoPopover`). No gap.

Isometric 2D battle board (default battle view; the 3D cinematic stays behind a setting, "Battle view"): the scene is built once in TypeScript (`apps/web/src/battle2d/scene2d.ts`: layout on a flat plane projected through a fixed isometric camera, unit paths, timed shots, dice, banners), terrain backdrops and unit sprites are pre-baked pictures (`apps/web/public/battle2d`, copied into the iOS bundle by `pnpm ios:assets`), web paints it on a canvas (`draw2d.ts`) and iOS with a SwiftUI `Canvas` (`Battle2DView.swift`, same rules). The Swift could not be compiled in the cloud: check it on a Mac and run `cd apps/ios && xcodegen` so the new `b2d_*` resources are in the project.

Battle odds on planned orders: each attack order in the "Planned orders" list shows the win / draw / loss bar of the combined attack on its territory (engine `plannedOrderOdds`, packages/engine/src/orders.ts; bridge `moves[].odds`). Repositioning, loads and raids show none. No gap. The Swift row bar is unbuilt on a Mac as of this change; the Mac thread builds it.
2D battle polish (web + iOS): 2D battle polish: compact title, units kept clear of title and dice, wider sea spacing, circling aircraft, weakest-first synced dice, fixed-size dice tray + full dice list, optional animated dice. layout, flight loops and dice timing are shared scene data (`scene2d.ts`: `fly`, `diceLead`, `RollEvent.round`); web `Battle2D.tsx`, iOS `Battle2DView.swift` + `BattleCinematic.swift` (`DiceTray`, `allDice`). Setting: web localStorage `ironTide.animatedDice`, iOS `@AppStorage("animatedDice")`. iOS Swift unbuilt until the Mac thread builds it

Transport cargo mix: a transport carries 2 infantry, or 1 infantry plus 1 heavy unit (tank, artillery, anti-air gun of either kind), never two heavy units (engine `cargoFits`/`freeSlot(…, type)`, `HEAVY_CARGO`). Auto-load, the bot and the load action all enforce it, so web and iOS (which call the engine) match with no UI rule of their own. Rulebook text updated. No gap.

Balance note for the transport cargo rule: the rule alone moved bot games from 53.4% to 59.0% Axis, so the US now starts with a second transport in the Western Atlantic (500 games: 52.7% Axis, 95% interval 48.3 to 57.1; the Pacific Coast placement tested 59.7% at 250 games). Setup data is shared by web and iOS. No gap.
War diary browsing: pick a power and a round (with previous/next) on both platforms. Filtering lives in the engine (`diaryView` in `packages/engine/src/diary.ts`); private research notes stay with their owner. Web `Diary.tsx`, iOS `DiaryView` fed by the bridge `diary` view model. No gap. iOS Swift unbuilt in the cloud; the Mac thread builds it.

Note: iOS no longer uses stock system alerts. Research results use `ResearchDialog`, the abandon-game confirm uses `ConfirmDialog` (both in `Dialog.swift`) and the transport cargo popover is themed; they match web `.rbox` and `.cargopop`. Avoid `.alert` and `.confirmationDialog` in new iOS UI.
| Idle-phase confirmation (purchase, combat move, support moves) and end-turn-with-reserve dialog | web + iOS | - | shared rule `idleAdvance` in `packages/engine/src/orders.ts`; web `ConfirmAdvance.tsx`, iOS `AdvanceDialog` (Dialog.swift) driven by `panel.advanceAsk` from the bridge. iOS Swift unbuilt until the Mac simulator check |
| Profile: online wars | web, iOS | - | The server records finished online wars to the account (`profile_wars`); each device also keeps its own on-device record. |

War report battle recaps and end-of-war flow: `recapView` (packages/engine/src/war.ts) words the biggest, luckiest, unluckiest and most lopsided battle plus the most contested territories once, from the compact per-battle records in `GameState.warBattles`; web `Report.tsx`, the PDF/HTML document and iOS `WarReportView.recapsCard` all print it. Luck is per side per battle (overall, either side); lopsided = biggest gap in value lost. The report opens automatically when a war ends on web and iOS (Back to the map / Done returns), and the document cover shows every power the viewing player controlled. No gap. iOS Swift unbuilt on a Mac as of this change.

Attack origins in the war diary: when a battle starts the engine logs "X attacked by 2 submarines from Azores and Sargasso Sea" (`originsText` in `engine.ts`, from each unit's turn-start location; movement is public, so no secret research leaks). Both platforms render engine diary text (web `Diary.tsx`, iOS `DiaryView`), so no UI fork. No gap. iOS Swift unchanged; engine bundle regenerated.
Rebalance (Dec 2026): Russian Winter is +1 and the US starts with one transport in the Western Atlantic. Engine constant and setup data only, shared by web and iOS. No gap.

Move tray (panel-closed attack and support moves): with the orders panel closed (web sidebar hidden or phone sheet at its peek; iOS hidden sidebar, phone drawer at its peek, folded Duo cover screen) a tray over the map lists the selected place's movable stacks. Tap a stack to add one, the minus to take one back, All/Clear, Undo, Orders (opens the panel), then tap a destination. Open the panel and it is the right-thumb surface (counts, cancel/undo declared orders) while the map stays free; on phones picking units drops the sheet to its peek, and an attack plan reopens the panel for its confirm card then tucks it away again. The tray also carries "Go to combat" / "Finish moves" so the phase can end with the panel closed (iOS: a button in the map corner). UI only, no engine change. Web `MoveTray` (App.tsx); iOS `MoveTray.swift` (shared with `CoverView`). No gap. iOS Swift unbuilt until the Mac simulator check; `MoveTray.swift` was added to project.pbxproj by hand, so run `cd apps/ios && xcodegen` on the Mac.

Cancel a whole assault: planned orders that attack the same zone now sit together under "Attack on <zone>" with a "Cancel all N attack orders" button, beside each order's own ×. Engine `cancelOrders` / `OrderGroup.attackOn` (orders.ts), bridge `cancelOrder` accepts `indices` and each move carries `assault`; web `MoveList`, iOS `PanelView.plannedOrders`. No gap. iOS Swift unbuilt until the Mac simulator check.

Boarding several transports (Dec 2026): a transport that already unloaded this turn never takes new cargo (engine `canBoardTransport`). A selected group boards across all transports in the zone in one move (`planBoarding`: most movement left first, 2 infantry or 1 infantry + 1 heavy each, never two heavy); if it can't all fit the move errors. When the whole group could ride either of two transports that differ in movement left, `boardingChoices` returns them and both apps ask which one (web `boardAsk` card; iOS bridge `boardAsk` + `PanelView.boardAskCard`). On iOS the card opens a closed panel, drawer or folded-Duo card (`GameVM.deciding`). Checked in the iPad, iPhone and folded Duo simulators. No gap.

Panel reopens after the move phases: when the phase leaves attack moves and support moves (to combat, deploy, purchase...) the side panel / drawer opens by itself for the human player, so combat is finished and deploy chosen there; support moves keep the same tray and two-thumb behaviour. Web `Game` effect on `game.phase` (App.tsx); iOS `GameView.onChange(of: phase)`; the Duo cover card already follows the phase. No gap. iOS Swift unbuilt until CI.

Orders on the map (panel closed): the move tray's "Orders here" section lists the planned orders that start or end in the selected place, each with ×, plus "Cancel all N" (and "Cancel the N attacks here" on web), so everything the panel's Planned orders can do is also doable on the map, in attack and support moves. A place with orders but no movable units still opens the tray. Web `MoveTray` (App.tsx); iOS `MoveTray.swift`, `GameVM.ordersAt`; the bridge `moves` entries carry `from`/`to`. No gap. Design rule: attack and support moves work either from the panel or directly on the map with the panel collapsed.
Sliced pieces and badges when zoomed in (iOS bug, web unaffected): the Metal map bakes labels, count badges and pieces into one sprite atlas. Zoomed in, the pieces are large and the 2048 atlas filled up in the middle of a layout, so sprites already placed pointed at texels that later sprites overwrote, which cut ships, badges and sea names off along straight lines. The atlas is now 4096 square, a layout that overflows is redone in the cleared atlas, and if it still does not fit it is redone at a lower backing resolution (same point sizes). Web draws chips as SVG and has no atlas. No gap. iOS Swift unbuilt in the cloud: check on the Mac simulator (zoom into the North Sea and Baltic with the starting fleets).

Zone power totals (2026-12-17): the territory card shows total attack and defense of the listed units (per side if mixed). Engine `zonePowerLines`; web `LocationCard` and iOS `locationCard` (via bridge `power`). No gap. iOS Swift unbuilt until the Mac simulator check.
Carrier decks are fighters only (2026-12-17): bombers can never land on, deploy onto or be carried by a carrier. Engine only (`canUseDeck` in query.ts, used by landing, support-move catch, retreat, deploy and the bot); web and iOS follow automatically because they read `canLand`, `deployOptions` and `reachable`. Scenarios re-recorded. No gap.

Fleet moves with select all (2026-12-17): in a sea zone, "select all" followed by a tap on another sea zone moves every ship and the cargo rides along on its transport; with transports (or the whole fleet) picked, tapping an adjacent land zone leaves the ships at sea and unloads everything aboard as one amphibious landing, with no need to pick the land units. Engine `moversFor` / `groupTargets` (query.ts); web `onPick` and `targets` (App.tsx) and iOS bridge `tap` / `targetsFor` (bridge.ts) call them, so the side panel and the panel-closed tray behave the same on both. No gap. iOS Swift unchanged; engine bundle regenerated; check on the Mac simulator.

Amphibious assault through a contested sea (2026-12-17, John): in the attack-move phase, troops aboard a transport can declare a landing even when enemy ships hold the sea zone. The troops stay aboard (`Unit.landPlan`, engine `reachable`/`doMove`/`settleLandings`), the zone becomes a pending sea battle, and they go ashore and start the land battle only if that battle is won; if it is lost the transports and all cargo sink, and a retreat calls the landing off. Rule only in `packages/engine`; both UIs use engine move targets, so the landing shows in the unit list (web `App.tsx`, iOS via `bridge.ts` notes) and the move tray / planned orders (cancel with ×) with no new screens. Bots do not plan these landings yet, so balance is unchanged. No gap.

Duo trailing rail (Dec 2026): on the unfolded Duo the strip beside the status indicators is free, so the toolbar buttons (war report, diary, chat, home, settings, panel toggle) and the phase tabs stack down it (iOS `RailView`, shown when the sidebar layout has a trailing safe inset of 80 pt or more, never by device model). Other devices keep them in the top bar. Native layout difference, no rules change and no web counterpart (browsers have no such strip). iOS Swift unbuilt until the Mac simulator check on the Duo runtime; the inset threshold may need adjusting there.

Shelling by land territory (2026-12-17): a cruiser or battleship in the attack moves now picks the enemy LAND territory to shell (engine `moveTargets` offers coastal enemy/neutral land for those ships, `shellApproach` finds the nearest quiet sea zone, `case "move"` sails there and records `bombardPick`); it is never an attack, and the sea zone beside the coast is no longer offered. Already beside a landing: it shells automatically. A ship that could shell two landings must be told which before `fight` is accepted (panel prompt on web and iOS, `bombardChoices`). Both apps use the engine targets through the same move flow, so no gap; only the prompt wording was edited in each.

Zone totals update (2026-12-17): attack and defense skip land units aboard ships (they can't fight there); a total unit cost per side is added and includes transport cargo. Engine `zonePowerLines(game, units)`; web and iOS use it unchanged. No gap.

Move-phase coach (Dec 2026): in attack and support moves the side panel shows three steps (select a place with your units, choose units, then click or tap a highlighted destination; "check the odds, then Confirm attack or Cancel" while an attack is planned) with the current one lit, and a legend of the map highlights (white selected, green where the picked units are, orange dashed where they can go with the move cost). One wording source: engine `moveHint` (info.ts), used by web `MoveHint` (TurnPanel.tsx) and the bridge `panel.moveHint` for iOS `MoveHintCard` (PanelView.swift). Hide collapses it to one line on both. No gap.
Online polish (Dec 2026): a turn's final minute counts seconds ("0:25 left") in the `warn` token colour (web header `Countdown`, iOS `OnlineBanner`); the game list shows "Loading your games…" until it has loaded (web home, iOS home and Online list, `listLoaded`); a sent friend request's note turns into "now friends" once accepted (web `FriendsPanel`, iOS `OnlineListView`); a move that can't reach the server is kept and offered again with Retry under the same request id (web `remote.ts` outbox and offline bar, iOS already had Retry; both now say "You're offline. Your move wasn't sent"). No gap.
Web layout and legibility (Dec 2026, web only by nature): type tokens (`type` in tokens.json: 15 body, 13.5 small, 12 minimum, 40 target) and a `faint` colour that passes WCAG AA on every ink; the header keeps one row above phone width with a measured phase strip that turns into a current-phase pill with step dots when it would not fit, and Diary/Report/Settings in a More menu below 1600 px; purchase and territory rows put stats under the name with 40 px steppers; the raised phone sheet sits above the zoom buttons; setup has a Resume card on top, a wider power list with expandable abilities, and a way back to the online home. iOS uses system type and native layouts, so it needs no counterpart; the generated Swift tokens carry the sizes for later use.

