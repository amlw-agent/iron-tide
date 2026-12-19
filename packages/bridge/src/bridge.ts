// The native app's brain: the SAME rules engine the web app and server run, plus the turn-flow logic
// from apps/web (selection, attack planning, undo, bots), exposed as `IronTide.dispatch(json) -> json`.
// Swift only draws the returned view model and reports what the player touched.
import {
  RULES, POWERS, SEA_NAMES, idleAdvance, apply, newGame, botAction, def, moveTargets, moversFor, groupTargets, isAttackMove, landsAfterSeaBattle, canRaid, raidNeedsSoloBombers, reachable, whyCantMove, hubsBesideSea, deployOptions, pendingBattles, bombardChoices,
  hubCapacity, deployCapacity, purchaseRoom, hasFacility, facilityMap, facilityDamage, facilityMax, facilityBlock, FACILITY_COST, maxMoves, unitCost, researchCost,
  incomeOf, vpOf, boardRows, sideHits, roundLoss, battleLoss, battleLuck, powerLuck, powerProfit, recapView, isSea, isIceZone, battleSides, seasonOf, arcticFrozen, arcticFreezesNext, regionCoast, hostileAt, powerTeam,
  zonePowerLines, canLand, unitById, plannedOrders, describeOrder, cancelOrder, cancelOrders, droppedSummary, simulateBattle, previewBattle, retreatOptions, submergeable, botDefenderDive, canalState, EngineError, powerStats, teamStats, knownTech, TECH_INFO, techText, OPTION_INFO, POWER_ABILITIES, CAPITALS, CAPITAL_NAMES, CAPITAL_RULE, lendLeaseStatus, groupPlannedOrders, plannedOrderOdds, autoLoadOptions, autoLoadActions, boardingChoices, stackKey, cargoText, moveLegs, botChatter, visibleChat, filterText, isClean, FILTER_MESSAGE, REPORT_EMAIL, COMMUNITY_VERSION, COMMUNITY_URL, PRIVACY_URL, SUPPORT_EMAIL, SIGN_IN_AGREEMENT, diaryView, teamOfPower, CHAT_MAX,
  type Action, type Breakthrough, type GameState, type PowerId, type Unit, type UnitType,
} from "../../../packages/engine/src/index";
import { matchSplits, defaultLossOrder, moveHint } from "../../../packages/engine/src/index";
import { buildWarReportHtml, makeFinishedWar, pickViewer } from "../../../packages/warbook/src/index";
import world from "../../../apps/web/src/data/world.json";
import { attackOdds, destinationLabel, destinations, movableStops, orderAnnouncement, territoryLabel, unitSummary } from "../../../apps/web/src/routeData";
import { runScenario, stateDigest } from "../../../packages/scenarios/src/run";
import { powerColors } from "../../../packages/design/src/tokens";
import { freshBattleScene, markPlayed, type Replay } from "../../../apps/web/src/combat3d/replay";
import { buildScene2D, type Scene2D } from "../../../apps/web/src/battle2d/scene2d";
import { cancelSelection, coachState, tapRefusal, turnKey } from "../../../apps/web/src/selection";
import { firstUnsent, offlineText } from "../../../apps/web/src/offlineText";

/** "remote" is a power another player (or the server's CPU) runs: this device only watches it. */
type Controller = "human" | "bot" | "remote";
/** An online game's seat as the server sends it (apps/server/src/games.ts `view`). */
interface ServerSeat { power: PowerId; kind: "open" | "human" | "bot"; userName: string | null; handle?: string | null; userId?: string | null; cpuFill?: boolean }
interface ServerView {
  id: string; name: string; status: "lobby" | "active" | "finished"; version: number; winner: string | null; deadline: string | null;
  mine: PowerId[]; canUndo: boolean; config: { turnHours: number; groups?: PowerId[][] }; seats: ServerSeat[]; state: GameState | null;
}
/** A move waiting for the app to send it to the server, in order. `action` is the engine action; undo has none.
 * A phase advance carries `expect`, where the game was when it was given: the server ignores it if the game has left that phase. */
interface Outgoing { seq: number; kind: "action" | "undo"; action?: Action; requestId: string; expect?: { phase: string; round: number; active: PowerId } }
/**
 * An online game on our server (apps/server). The server is authoritative and rolls every die: this device applies the
 * moves that need no dice at once so play feels instant, queues every move for the app to send, and takes the server's
 * state whenever nothing is left to send. Online games never write the local save.
 */
interface Online { gameId: string; view: ServerView; outbox: Outgoing[]; seq: number; tag: string; /** the last phase advance queued, and when */ adv?: { seq: number; at: number } | null }
/** Moves only the server can resolve (dice). Nothing else is played until its answer arrives. */
const SERVER_ONLY = new Set(["fight", "retreat", "raid", "research"]);
/** Orders that move the game to its next phase. Web: remote.ts ADVANCE. */
const ADVANCE = new Set(["endPhase", "research"]);
/**
 * After an advance, further advances are ignored while it waits for the server (for at most ADVANCE_TIMEOUT_MS, so
 * nothing stays stuck) and for at least ADVANCE_GAP_MS: a double tap moves on once, even when the second tap lands on
 * the next phase's button. Purchases are never held back. Same timings as the web (remote.ts advanceTiming).
 */
const ADVANCE_GAP_MS = 600, ADVANCE_TIMEOUT_MS = 8000;
/** Milliseconds until advances are taken again, or 0 when they are now. */
function advanceWait(o: Online): number {
  if (!o.adv) return 0;
  const since = Date.now() - o.adv.at, queued = o.outbox.some((x) => x.seq === o.adv!.seq);
  return Math.max(0, ADVANCE_GAP_MS - since, queued ? ADVANCE_TIMEOUT_MS - since : 0);
}
/** Gameplay sharing (apps/server/src/analytics.ts): how a solo war began and every move since, never chat. */
type LogEntry = Action | { type: "$controllers"; controllers: Record<string, Controller> };
interface Record_ { seed: number; toggles: Record<string, boolean | number>; start: Record<PowerId, Controller>; log: LogEntry[]; ok: boolean }
interface Session { /** Names this war in the profile (the game id online); solo wars get one at the start and keep it in the save. */ warId?: string; /** The finished war has been handed to the app for the profile. */ recorded?: boolean; game: GameState; history: GameState[]; acts: Action[]; controllers: Record<PowerId, Controller>; online?: Online; rec?: Record_ }
interface UI {
  selected: string | null; picked: string[]; mode: "move" | "uk"; deployUnit: UnitType | null; deployHub: string | null;
  build: boolean; raidMode: boolean; plan: string | null; boardAsk: string | null; planOrder: UnitType[] | null; battle: string | null; watch3d: boolean; battleView: "2d" | "3d";
  chatAs: PowerId | null; chatSeen: number; chatError: string | null;
  /** Set while the "move on without doing anything?" dialog is up (same wording as the web, from the engine). */
  advanceAsk: { title: string; body: string; confirm: string } | null;
  /** War diary filters: power (null = all), round (-1 = current, 0 = whole war), troop moves shown. */
  dPower: PowerId | null; dRound: number; dMoves: boolean;
  /** Dice from the research just rolled, shown until the player dismisses them (as the web ResearchModal). */
  research: GameState["lastResearch"] | null;
}

const SAVE_REV = 3;
const COLORS: Record<string, string> = powerColors; // shared with the web via @game/design
const PHASE_LABEL: Record<string, string> = { research: "Research", purchase: "Purchase", combat_move: "Attack moves", combat: "Combat", noncombat: "Support moves", deploy: "Deploy" };
const UNIT_ORDER: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "transport", "submarine", "destroyer", "cruiser", "carrier", "battleship"];
const NO_UNDO = new Set(["fight", "retreat", "submerge", "raid", "research"]);

const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const label = (t: string) => (t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t[0]!.toUpperCase() + t.slice(1).replace("_", " "));
const owner = (o: string) => (o === "N" ? "Neutral" : RULES.factions[o as PowerId].name);
const tally = (us: { type: string }[]) => {
  const m = new Map<string, number>();
  for (const u of us) m.set(u.type, (m.get(u.type) ?? 0) + 1);
  return [...m].map(([t, n]) => `${n} ${label(t).toLowerCase()}`).join(", ");
};

let session: Session | null = null;
// Beta: the 3D cinematic battle is switched off (paid art licence), so battles are always the 2D board. Flip to re-enable.
const ENABLE_3D_BATTLES = false;
const freshUI = (): UI => ({ selected: null, picked: [], mode: "move", deployUnit: null, deployHub: null, build: false, raidMode: true, plan: null, boardAsk: null, planOrder: null, battle: null, watch3d: true, battleView: "2d", chatAs: null, chatSeen: 0, chatError: null, advanceAsk: null, research: null, dPower: null, dRound: -1, dMoves: false });
let ui = freshUI();
let toast: string | null = null;
let replays: { replay: Replay; outcome: string }[] = [];
let played = new Map<string, number>();
let phaseKey = "";
/** The power (and round) whose turn the selection belongs to; when the turn passes, the selection is cleared. */
let turnSeen = "";
let supportStart: { key: string; at: Map<string, string> } = { key: "", at: new Map() };
let dirty = false;

/** The 2D board for a battle, built once per battle (the replay itself is unchanged and stays available for the 3D scene). */
let sceneCache: { key: string; scene: Scene2D } | null = null;
const sceneFor = (r: Replay): Scene2D => (sceneCache?.key === r.key ? sceneCache.scene : (sceneCache = { key: r.key, scene: buildScene2D(r) }).scene);

const say = (m: string) => { toast = m; };
const human = () => !!session && !session.game.winner && session.controllers[session.game.active] === "human";

const OUTCOME: Record<string, string> = { attacker_won: "Victory", defender_won: "Attack repelled", retreated: "Retreat", draw: "Mutual destruction", stalemate: "Stalemate", ongoing: "" };
/** Queue a 3D scene for any freshly fought rounds (same rules as the web's Combat3DHost). */
function watchBattles() {
  const s = session!, scene = freshBattleScene(s.game, s.controllers, played, ui.watch3d);
  if (scene) replays.push(scene);
}

function act(a: Action, quiet = false): boolean {
  const cur = session!;
  if (cur.online) return actOnline(cur, cur.online, a, quiet);
  try {
    const game = botDefenderDive(apply(cur.game, a), a, (p) => cur.controllers[p] === "bot");
    if (a.type === "chat") { cur.game = game; dirty = true; return true; } // talk never touches undo (nor the shared log), as on the web
    let history = NO_UNDO.has(a.type) ? [] : [...cur.history.slice(-40), cur.game];
    if (a.type === "endPhase" && game.active !== cur.game.active) history = [];
    cur.acts = history.length ? [...cur.acts, a].slice(-history.length) : [];
    cur.history = history;
    cur.game = game;
    dirty = true;
    cur.rec?.log.push(a);
    watchBattles();
    return true;
  } catch (e) {
    if (!quiet) say(e instanceof EngineError ? e.message : "Something went wrong");
    return false;
  }
}

const holdsTurn = (o: Online) => o.view.status === "active" && !session!.game.winner && o.view.mine.includes(session!.game.active);
const waitingOnDice = (o: Online) => o.outbox.some((x) => x.kind === "undo" || (x.action && SERVER_ONLY.has(x.action.type)));

function actOnline(cur: Session, o: Online, a: Action, quiet: boolean): boolean {
  if (a.type !== "chat" && !holdsTurn(o)) { if (!quiet) say("It isn't your turn."); return false; }
  if (a.type !== "chat" && waitingOnDice(o)) { if (!quiet) say("Waiting for the server…"); return false; }
  const advance = ADVANCE.has(a.type);
  if (advance && advanceWait(o) > 0) return false; // tapped again while the last advance is on its way: once is enough
  const expect = advance ? { phase: cur.game.phase, round: cur.game.round, active: cur.game.active } : undefined;
  if (!SERVER_ONLY.has(a.type)) {
    try { cur.game = apply(cur.game, a); }
    catch (e) { if (!quiet) say(e instanceof EngineError ? e.message : "Something went wrong"); return false; }
  }
  o.seq += 1;
  o.outbox.push({ seq: o.seq, kind: "action", action: a, requestId: `${o.tag}-${o.seq}`, ...(expect ? { expect } : {}) });
  if (advance) o.adv = { seq: o.seq, at: Date.now() };
  return true;
}

/** Opens (or refreshes) an online game from the server's view of it. */
function openServerGame(v: ServerView, ack: number) {
  const o = session?.online?.gameId === v.id ? session.online : null;
  if (o) {
    o.outbox = o.outbox.filter((x) => x.seq > ack);
    o.view = { ...v, state: o.view.state };
    if (o.outbox.length || !v.state) return; // later moves are still on their way: keep showing them
    o.view.state = v.state;
    session!.game = v.state;
    session!.controllers = serverControllers(v);
    watchBattles();
    return;
  }
  if (!v.state) { say("This game hasn't started yet."); return; }
  session = { warId: v.id, game: v.state, history: [], acts: [], controllers: serverControllers(v), online: { gameId: v.id, view: v, outbox: [], seq: 0, tag: Date.now().toString(36) } };
  const { watch3d, battleView } = ui; ui = freshUI(); ui.watch3d = watch3d; ui.battleView = battleView; replays = [];
  played = new Map(); markPlayed(session.game, played);
  lastTurn = null; dirty = false;
}
const serverControllers = (v: ServerView) => Object.fromEntries(POWERS.map((p) => [p, v.mine.includes(p) ? "human" : "remote"])) as Record<PowerId, Controller>;

/** Undo in a solo war takes the latest move off the shared log too (never a controller change: those stay in effect). */
function dropLastMove(s: Session) {
  const log = s.rec?.log;
  if (!log) return;
  for (let i = log.length - 1; i >= 0; i--) if (log[i]!.type !== "$controllers") { log.splice(i, 1); return; }
}
const clearPick = () => { ui.picked = []; ui.mode = "move"; ui.plan = null; ui.boardAsk = null; ui.planOrder = null; };

function targetsFor(game: GameState, picked: Unit[]): Set<string> {
  if (!human() || !picked.length) return new Set();
  if (ui.mode === "uk") return new Set(Object.keys(RULES.regions).filter((r) => game.owners[r] === "B" && r !== picked[0]!.loc && regionCoast(r).length > 0));
  return groupTargets(game, picked);
}
const pickedUnits = () => ui.picked.map((id) => unitById(session!.game, id)).filter(Boolean) as Unit[];
const deployTargets = (game: GameState) => !ui.deployUnit || game.phase !== "deploy" ? new Set<string>()
  : new Set(game.heldHubs.filter((h) => (game.deployed[h] ?? 0) < hubCapacity(game, h)));
const buildTargets = (game: GameState) => !human() || !ui.build || game.phase !== "purchase" ? new Set<string>()
  : new Set(Object.keys(RULES.regions).filter((id) => !facilityBlock(game, id, game.active)));

function tap(id: string | null) {
  const game = session!.game;
  if (!id) { ui.selected = null; if (!ui.plan) clearPick(); return; }
  if (!human()) { ui.selected = id; return; }
  if (ui.build && game.phase === "purchase") {
    if (buildTargets(game).has(id)) act({ type: "buildFacility", at: id });
    ui.build = false; ui.selected = id; return;
  }
  if (game.phase === "deploy" && ui.deployUnit) {
    const unit = ui.deployUnit, ship = def(unit).dom === "sea", air = def(unit).dom === "air";
    if ((ship || air) && isSea(id)) {
      const hubs = hubsBesideSea(game, id);
      const hub = ui.deployHub && hubs.includes(ui.deployHub) ? ui.deployHub : hubs.length === 1 ? hubs[0]! : null;
      if (hub) { if (act({ type: "deploy", unit, at: hub, sea: id })) { ui.deployHub = null; ui.selected = id; } }
      else if (hubs.length > 1) say(`Several of your facilities border ${nm(id)}. Tap the facility to deploy from first.`);
      else say(ui.deployHub ? `${nm(id)} doesn't border ${nm(ui.deployHub)}. Tap a highlighted sea zone.` : `None of your facilities with capacity left borders ${nm(id)}.`);
    } else if (!deployTargets(game).has(id)) {
      say(game.heldHubs.includes(id) ? `${nm(id)} has no capacity left this turn.` : hasFacility(game, id) ? `${nm(id)} isn't usable: it wasn't held at the start of your turn.` : "Units deploy only at your industrial facilities (highlighted).");
      ui.selected = id;
    } else if (ship) {
      if (!regionCoast(id).length) say(`${nm(id)} is landlocked, so ships can't be placed there.`);
      else { ui.deployHub = id; ui.selected = id; }
    } else if (act({ type: "deploy", unit, at: id })) ui.selected = id;
    if (ui.deployUnit && !session!.game.reserve[session!.game.active].includes(ui.deployUnit)) ui.deployUnit = null;
    return;
  }
  if (ui.plan) { if (id === ui.plan) return; ui.plan = null; ui.planOrder = null; }
  const picked = pickedUnits();
  const targets = targetsFor(game, picked);
  if (picked.length && targets.has(id)) {
    // "Select all" in a sea zone: cargo rides with its transport to a sea zone; only the cargo goes ashore on a landing
    if (ui.mode !== "uk") {
      const movers = moversFor(game, picked, id);
      if (movers.map((u) => u.id).join() !== ui.picked.join()) { ui.picked = movers.map((u) => u.id); return tap(id); }
    }
    const raidable = ui.mode !== "uk" && game.phase === "combat_move" && canRaid(game, picked, id);
    const attack = ui.mode !== "uk" && (isAttackMove(game, picked, id) || raidable);
    if (attack) {
      ui.plan = id; ui.selected = id; ui.raidMode = raidable;
      ui.planOrder = defaultOrder(game);
      return;
    }
    if (ui.mode !== "uk" && boardingChoices(game, picked, id).length) { ui.boardAsk = id; ui.selected = id; return; } // two transports could take this cargo: ask which
    const ok = ui.mode === "uk" ? act({ type: "ukShip", unitId: ui.picked[0]!, to: id }) : act({ type: "move", unitIds: ui.picked, to: id });
    if (ok) { clearPick(); ui.selected = id; }
    return;
  }
  // a tap on the picked units' own territory reselects it, never a move to itself (shared with the web: selection.ts)
  const why = tapRefusal(game, picked, id);
  if (why) { say(why); return; }
  ui.selected = id; clearPick();
}

/** Cheapest-first (or costliest-first) casualty order, matching the web's default. */
function defaultOrder(game: GameState): UnitType[] {
  return defaultLossOrder(game.policy); // the engine's order: transports always last
}

/** A slimmed copy of the state for Monte-Carlo odds, so hundreds of trials don't clone the whole war diary. */
const slim = (g: GameState): GameState => ({ ...g, diary: [], history: [], log: [], chat: [] });
const simCache = new Map<string, unknown>();
let orderOddsKey = "";
let orderOdds = new Map<number, { win: number; draw: number; lose: number }>();
function sim(g: GameState, loc: string, trials: number) {
  const here = g.units.filter((u) => u.loc === loc || u.type === "battleship" || u.type === "cruiser").map((u) => `${u.id}${u.loc}${u.dmg}`).join();
  const key = `${loc}|${g.rng}|${g.policy.attLandLast}|${g.policy.attOrder}|${JSON.stringify(g.lossOrders?.[loc] ?? null)}|${here}`;
  let r = simCache.get(key);
  if (r === undefined) {
    try {
      const s = simulateBattle(slim(g), loc, trials);
      r = { win: s.win, draw: s.draw, lose: s.lose, rounds: s.rounds, attLoss: s.attLossCost, defLoss: s.defLossCost };
    } catch { r = null; }
    if (simCache.size > 40) simCache.clear();
    simCache.set(key, r);
  }
  return r;
}

function retreat(loc: string, to?: string) {
  const opts = retreatOptions(session!.game, loc);
  act({ type: "retreat", loc, to: to && opts.includes(to) ? to : opts[0] });
}

function botStep() {
  const s = session;
  if (!s || s.game.winner || s.controllers[s.game.active] !== "bot" || replays.length) return;
  const a = botAction(s.game);
  if (!act(a, true)) {
    if (!act({ type: "endPhase" }, true) && s.game.phase === "combat") {
      const loc = Object.keys(s.game.battles)[0];
      if (loc) act({ type: "retreat", loc }, true);
    }
  }
}

/** Powers a person is playing on this device (hotseat: every human-controlled one). */
const speakers = (): PowerId[] => session ? POWERS.filter((p) => session!.controllers[p] === "human") : [];
const chatPower = (): PowerId | null => {
  const sp = speakers(), g = session!.game;
  return ui.chatAs && sp.includes(ui.chatAs) ? ui.chatAs : sp.includes(g.active) ? g.active : sp[0] ?? null;
};
/** Same as the web's Chat tab: the world channel, plus the speaker's own alliance. */
function chatView(game: GameState) {
  const sp = speakers(), as = chatPower();
  const team = as ? teamOfPower(as) : null;
  const msgs = as ? visibleChat(game, team!) : (game.chat ?? []).filter((m) => m.channel === "all");
  return {
    note: null, canSend: !session!.online || session!.online.view.mine.length > 0,
    speakers: sp.map((id) => ({ id, name: RULES.factions[id].name })), as, team, max: CHAT_MAX,
    unread: msgs.filter((m) => m.id > ui.chatSeen && !sp.includes(m.from)).length,
    last: msgs[msgs.length - 1]?.id ?? 0,
    // Incoming text goes through the same word filter as outgoing, so a modified client cannot get past it.
    // Online, `author` is the player who sent it (null for the CPU), so a message can be reported or its sender blocked.
    messages: msgs.slice(-200).map((m) => {
      const seat = seatOf(m.from);
      return { id: m.id, round: m.round, power: m.from, channel: m.channel, text: filterText(m.text).masked, own: sp.includes(m.from),
        author: seat?.kind === "human" && !sp.includes(m.from) ? seat.userName : null,
        // who is talking, for display: the human who controls this power, or CPU
        player: seat ? (seat.kind === "human" ? seatName(seat) ?? "Player" : "CPU") : null };
    }),
    // Everyone else in the online game, so a player can be reported or blocked even before they have said anything.
    players: otherPlayers(),
    reportEmail: REPORT_EMAIL,
    // Why the last message was refused (word filter), and how many messages this device has sent: the sheet keeps the text until the count moves.
    error: ui.chatError, sent: (game.chat ?? []).filter((m) => sp.includes(m.from)).length,
  };
}
const seatOf = (p: PowerId): ServerSeat | null => session?.online?.view.seats.find((s) => s.power === p) ?? null;
/** The other people in an online game, once each (by the first power they hold). */
function otherPlayers() {
  const o = session?.online;
  if (!o) return [];
  const seen = new Set<string>();
  return o.view.seats.filter((s) => s.kind === "human" && s.userId && !o.view.mine.includes(s.power) && !seen.has(s.userId) && seen.add(s.userId))
    .map((s) => ({ power: s.power, alias: s.userName ?? (s.handle ? `@${s.handle}` : "Player") }));
}
/** Who held the turn when we last looked, so a bot can speak as its turn passes (local games only). */
let lastTurn: { p: PowerId; round: number } | null = null;
function botTalk() {
  if (!session) { lastTurn = null; return; }
  const g = session.game, prev = lastTurn;
  lastTurn = { p: g.active, round: g.round };
  if (!prev || (prev.p === g.active && prev.round === g.round) || session.controllers[prev.p] !== "bot") return;
  const say = botChatter(g, prev);
  if (say) act(say, true);
}

function onlineView(o: Online) {
  const g = session!.game, v = o.view;
  const groups = v.config.groups ?? POWERS.map((p) => [p]);
  const holds = holdsTurn(o);
  const active = seatOf(g.active);
  return {
    gameId: o.gameId, name: v.name, status: v.status, version: v.version, holdsTurn: holds, players: groups.length, turnHours: v.config.turnHours,
    waitingFor: holds || g.winner || v.status !== "active" ? null : { player: active?.kind === "human" ? seatName(active) : "CPU", power: RULES.factions[g.active].name },
    deadline: g.winner || !v.deadline ? null : Date.parse(v.deadline),
    mine: v.mine,
    sending: o.outbox.length > 0,
    outbox: o.outbox.map((x) => ({ seq: x.seq, kind: x.kind, requestId: x.requestId, action: x.action ? JSON.stringify(x.action) : null, expect: x.expect ? JSON.stringify(x.expect) : null })),
    // a phase advance is on its way: advance buttons say "Waiting for server" and ignore taps; the app asks again
    // (kind "refresh") after advanceWait ms so the buttons come back even if no answer arrives
    advancing: advanceWait(o) > 0, advanceWait: advanceWait(o) || null,
    // what the banner and the toast say if the queue can't reach the server (same words as the web offline bar)
    offline: offlineText(firstUnsent(o.outbox[0]), o.outbox.length),
    roster: POWERS.map((p) => { const st = seatOf(p); const human = st?.kind === "human"; return { power: p, name: RULES.factions[p].name, player: human ? seatName(st) ?? "Player" : "CPU", you: v.mine.includes(p), cpu: !human, joined: human }; }),
  };
}

/** The solo war's record for gameplay sharing, once it is over (the app uploads it; see telemetry in GameStore.swift). */
function telemetryOf(s: Session) {
  const r = s.rec;
  if (!r || !r.ok || s.online) return null;
  return { id: s.warId, seed: r.seed, toggles: r.toggles, controllers: r.start, actions: r.log, finalDigest: stateDigest({ ...s.game, chat: undefined } as GameState), finished: !!s.game.winner };
}

/** A seated player's name plus handle ("Ann (@ann_1234)"), so equal display names can be told apart. Web: remote.ts seatName. */
const seatName = (s?: ServerSeat | null): string | null => !s?.userName ? (s?.handle ? `@${s.handle}` : null) : s.handle ? `${s.userName} (@${s.handle})` : s.userName;

function handle(e: any) {
  if (e.kind === "newGame" || e.kind === "load") lastTurn = null;
  if (e.kind === "newGame") {
    const controllers = e.controllers as Record<PowerId, Controller>;
    session = { warId: `w${Date.now().toString(36)}${e.seed}`, game: newGame(e.seed >>> 0, e.toggles ?? {}), history: [], acts: [], controllers,
      rec: { seed: e.seed >>> 0, toggles: e.toggles ?? {}, start: { ...controllers }, log: [], ok: true } };
    const { watch3d, battleView } = ui; ui = freshUI(); ui.watch3d = watch3d; ui.battleView = battleView; replays = []; played = new Map(); dirty = true; return;
  }
  if (e.kind === "serverView") {
    try { openServerGame((typeof e.view === "string" ? JSON.parse(e.view) : e.view) as ServerView, Number(e.ack) || 0); }
    catch { say("Couldn't open this game."); }
    return;
  }
  if (e.kind === "serverFailed" && session?.online) {
    // the server refused a move (or it never arrived): drop what is queued; the app loads the game again
    session.online.outbox = [];
    if (e.message) say(String(e.message));
    return;
  }
  if (e.kind === "serverOffline" && session?.online) {
    // a move could not reach the server: it stays queued for Retry, and the advance buttons work again at once
    session.online.adv = null;
    return;
  }
  if (e.kind === "load") {
    try {
      const s = JSON.parse(e.data);
      if (s.rev !== SAVE_REV || s.game?.version !== 1) { say("Your saved game is from an older version. Start a new one."); return; }
      session = { warId: s.warId, game: s.game, history: [], acts: [], controllers: s.controllers, rec: s.rec };
      ui = freshUI(); ui.watch3d = s.watch3d ?? true; ui.battleView = ENABLE_3D_BATTLES && s.battleView === "3d" ? "3d" : "2d"; replays = []; played = new Map();
      markPlayed(session.game, played);
    } catch { say("Couldn't read the saved game."); }
    return;
  }
  if (!session) return;
  const game = session.game;
  switch (e.kind) {
    case "tap": tap(e.loc ?? null); break;
    case "routeSelect": if (e.loc) { ui.selected = e.loc; clearPick(); } break; // the VoiceOver route's Next / Previous: show a place, never a move
    case "bump": {
      const rows = locationRows(game, ui.selected!);
      const row = rows.find((r) => r.key === e.key);
      if (!row) break;
      const cur = ui.picked.filter((id) => row.ids.includes(id));
      const base = ui.picked.filter((id) => !row.ids.includes(id) && unitById(game, id)?.loc === ui.selected);
      const n = Math.max(0, Math.min(row.ids.length, cur.length + e.delta));
      ui.picked = [...base, ...row.ids.slice(0, n)];
      ui.plan = null; ui.planOrder = null;
      break;
    }
    case "order": { // a line drawn from one place to another, as with Apple Pencil: send everyone there who can go
      const game = session.game;
      if (!human() || (game.phase !== "combat_move" && game.phase !== "noncombat")) break;
      clearPick();
      const mine = locationRows(game, e.from).filter((r) => r.movable).flatMap((r) => r.ids).map((id) => unitById(game, id)!);
      const able = mine.filter((u) => moveTargets(game, u).has(e.to));
      if (!able.length) {
        const why = game.phase === "combat_move" || game.phase === "noncombat" ? mine.map((u) => whyCantMove(game, u, e.to, mine)).find(Boolean) : undefined;
        say(why ?? `Nothing in ${nm(e.from)} can reach ${nm(e.to)}.`);
        break;
      }
      ui.selected = e.from; ui.picked = able.map((u) => u.id);
      tap(e.to);
      break;
    }
    case "selectAll": ui.picked = locationRows(game, ui.selected!).filter((r) => r.movable).flatMap((r) => r.ids); ui.plan = null; break;
    case "clearPick": clearPick(); break;
    case "ukMode": ui.mode = ui.mode === "uk" ? "move" : "uk"; break;
    case "research": if (act({ type: "research", attempts: e.attempts }) && session.game.lastResearch && e.attempts > 0) ui.research = session.game.lastResearch; break;
    case "closeResearch": ui.research = null; break;
    case "buy": act({ type: "buy", unit: e.unit, n: 1 }); break;
    case "unbuy": act({ type: "unbuy", unit: e.unit, n: 1 }); break;
    case "repair": act({ type: "repair", at: e.at, points: e.points }); break;
    case "toggleBuild": ui.build = !ui.build; break;
    case "deployType": ui.deployUnit = ui.deployUnit === e.unit ? null : e.unit; ui.deployHub = null; break;
    case "deployAt": {
      const u = ui.deployUnit;
      if (u && human() && act({ type: "deploy", unit: u, at: e.hub, ...(e.sea ? { sea: e.sea } : {}) })) {
        ui.deployHub = null; ui.selected = e.sea ?? e.hub;
        if (!session!.game.reserve[session!.game.active].includes(u)) ui.deployUnit = null;
      }
      break;
    }
    case "endPhase": {
      if (!human()) break;
      // the last advance is on its way: not even the "move on?" question (dice still pending say so, as before)
      if (session.online && advanceWait(session.online) > 0) { if (waitingOnDice(session.online)) say("Waiting for the server…"); break; }
      const g = session.game, left = g.phase === "deploy" ? g.reserve[g.active].length : 0;
      const room = g.heldHubs.some((h) => (g.deployed[h] ?? 0) < hubCapacity(g, h));
      const ask = left
        ? { title: "End turn without deploying everything?", body: `${left} purchased unit${left > 1 ? "s are" : " is"} still undeployed${room ? "" : " (your facilities are full)"}. Undeployed units are not placed on the map and the credits you spent on them are lost.`, confirm: "End turn and lose them" }
        : idleAdvance(g, session.history, session.acts);
      if (ask) { ui.advanceAsk = { title: ask.title, body: ask.body, confirm: ask.confirm }; break; }
    }
    // falls through: nothing to ask, or the player confirmed
    case "advanceConfirm": {
      if (!human()) break;
      ui.advanceAsk = null;
      clearPick(); ui.deployUnit = null; ui.deployHub = null; ui.build = false;
      act({ type: "endPhase" }); break;
    }
    case "advanceCancel": ui.advanceAsk = null; break;
    case "raid": act({ type: "raid", unitId: e.unitId }); break;
    case "bombardTarget": act({ type: "bombardTarget", shipId: e.shipId, loc: e.loc }); break;
    case "undo": {
      const o = session.online;
      if (o) {
        // online, the server keeps the history: ask it, and show its answer
        if (holdsTurn(o) && o.view.canUndo && !o.outbox.length) { o.seq += 1; o.outbox.push({ seq: o.seq, kind: "undo", requestId: `${o.tag}-${o.seq}` }); clearPick(); }
        break;
      }
      const prev = session.history.pop();
      if (prev) { session.game = { ...prev, chat: session.game.chat }; session.acts.pop(); clearPick(); dirty = true; dropLastMove(session); }
      break;
    }
    case "cancelOrder": {
      if (!human()) break;
      if (session.online) { say("Use Undo to take back moves in an online game."); break; }
      try {
        const r = e.indices ? cancelOrders(session.game, session.history, session.acts, e.indices) : cancelOrder(session.game, session.history, session.acts, e.index);
        const before = session.game;
        session.game = r.game; session.history = r.history; session.acts = r.acts; clearPick(); dirty = true;
        if (session.rec) session.rec.ok = false; // the turn was rewritten: the move list no longer replays exactly
        const back = r.returnTo ? unitById(r.game, r.returnTo) : null;
        if (back) ui.selected = back.loc; // back to the load step: the transport's zone, with auto-load offered
        if (r.dropped.length) say(droppedSummary(before, r.dropped));
      } catch (err) { say(err instanceof EngineError ? err.message : "That order can't be cancelled"); }
      break;
    }
    case "autoLoad": {
      if (!human()) break;
      const o = autoLoadOptions(session.game, e.transportId).find((x) => x.id === e.option);
      if (o) for (const a of autoLoadActions(o, session.game)) if (!act(a)) break;
      break;
    }
    case "planOrder": if (ui.planOrder) {
      const o = [...ui.planOrder], i = o.indexOf(e.unit);
      // transports are pinned last (never sea fodder): they cannot move, and nothing can move below them
      if (i > 0 && e.unit !== "transport" && o[i - 1] !== "transport") { [o[i - 1], o[i]] = [o[i]!, o[i - 1]!]; ui.planOrder = o; }
    } break;
    case "planMission": ui.raidMode = !!e.raid; break;
    case "planConfirm": if (ui.plan && act({ type: "move", unitIds: ui.picked, to: ui.plan, lossOrder: ui.planOrder ?? undefined, raid: ui.raidMode && canRaid(game, pickedUnits(), ui.plan) || undefined })) { const to = ui.plan; clearPick(); ui.selected = to; } break;
    case "boardPick": if (ui.boardAsk && act({ type: "move", unitIds: ui.picked, to: ui.boardAsk, onto: e.transportId })) { const to = ui.boardAsk; clearPick(); ui.selected = to; } break;
    case "boardCancel": ui.boardAsk = null; ui.selected = cancelSelection(pickedUnits(), ui.selected); break;
    case "planCancel": ui.plan = null; ui.planOrder = null; ui.selected = cancelSelection(pickedUnits(), ui.selected); break;
    case "openBattle": ui.battle = e.loc; break;
    case "closeBattle": ui.battle = null; break;
    case "fight": act({ type: "fight", loc: e.loc, mode: e.mode }); break;
    case "retreat": retreat(e.loc, e.to); break;
    case "submerge": act({ type: "submerge", loc: e.loc, side: e.side === "defender" ? "defender" : "attacker" }); break;
    case "keepLand": act({ type: "policy", policy: { attLandLast: e.on } }); break;
    case "botStep": botStep(); break;
    case "chatAs": if (speakers().includes(e.power)) ui.chatAs = e.power; break;
    case "diaryPower": ui.dPower = POWERS.includes(e.power) ? e.power : null; dirty = true; break;
    case "diaryRound": ui.dRound = Math.max(0, e.round | 0); dirty = true; break;
    case "diaryMoves": ui.dMoves = !!e.on; dirty = true; break;
    case "chatSeen": ui.chatSeen = Math.max(ui.chatSeen, e.id | 0); break;
    case "chatSend": {
      const as = chatPower(), text = String(e.text ?? "").trim().slice(0, CHAT_MAX);
      if (session.online && !session.online.view.mine.length) { say("Only players in this game can write."); break; }
      ui.chatError = null;
      if (as && text && !isClean(text)) { ui.chatError = FILTER_MESSAGE; dirty = true; break; }
      if (as && text) act({ type: "chat", from: as, channel: e.channel === "team" ? "team" : "all", text }, true);
      break;
    }
    case "replayDone": replays.shift(); break;
    case "setController": if (session.online) break; session.controllers[e.power as PowerId] = e.controller; session.rec?.log.push({ type: "$controllers", controllers: { [e.power]: e.controller } }); dirty = true; break;
    case "setWatch3d": ui.watch3d = e.on; if (!e.on) replays = []; dirty = true; break;
    case "setBattleView": ui.battleView = ENABLE_3D_BATTLES && e.view === "3d" ? "3d" : "2d"; dirty = true; break;
    case "quit": dirty = !session.online; session = null; ui = freshUI(); replays = []; break;
  }
}

interface Row { key: string; ids: string[]; owner: string; type: UnitType; label: string; detail: string; stats: string; selected: number; max: number; movable: boolean; mine: boolean }
function locationRows(game: GameState, loc: string): Row[] {
  const here = game.units.filter((u) => u.loc === loc && !(u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)));
  const canMove = human() && (game.phase === "combat_move" || game.phase === "noncombat" || game.phase === "combat");
  const groups = new Map<string, Unit[]>();
  for (const u of here) {
    const key = stackKey(game, u);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(u);
  }
  return [...groups].sort(([, a], [, b]) => (a[0]!.owner === game.active ? -1 : 1) - (b[0]!.owner === game.active ? -1 : 1) || UNIT_ORDER.indexOf(a[0]!.type) - UNIT_ORDER.indexOf(b[0]!.type))
    .map(([key, g]) => {
      const u = g[0]!, d = def(u.type), mine = u.owner === game.active;
      const notes: string[] = [];
      if (!mine) notes.push(owner(u.owner));
      if (u.dmg) notes.push("damaged");
      const carrier = u.loadedOn ? unitById(game, u.loadedOn) : null;
      if (carrier) notes.push(`aboard ${label(carrier.type).toLowerCase()}`);
      if (carrier && u.landPlan && mine) notes.push(`will land in ${RULES.regions[u.landPlan]?.name ?? u.landPlan} if the sea battle is won (sinks if lost)`);
      return {
        key, ids: g.map((x) => x.id), owner: u.owner, type: u.type, label: cargoText(game, u) ? `${label(u.type)}: ${cargoText(game, u)}` : `${g.length}× ${label(u.type)}`, detail: notes.join(" · "),
        stats: `${d.atk}/${d.def_} · ${mine ? `move ${u.moves}/${maxMoves(game, u)}` : `range ${d.move}`}`,
        selected: g.filter((x) => ui.picked.includes(x.id)).length, max: g.length, mine,
        movable: mine && canMove && (u.moves > 0 || (!!u.loadedOn && d.dom === "land")),
      };
    });
}

const unlandedAir = (game: GameState) => game.units.filter((u) => u.owner === game.active && def(u.type).dom === "air" && !(u.loadedOn ? !!unitById(game, u.loadedOn) : canLand(game, u, u.loc)));

function panel(game: GameState) {
  const p = game.active, ph = game.phase, me = human();
  const out: any = { help: "" };
  if (ui.research) {
    const r = ui.research;
    out.researchResult = { power: r.power, name: RULES.factions[r.power].name, cost: r.cost,
      attempts: r.attempts.map((a) => ({ roll: a.roll, hit: a.hit, name: a.tech ? TECH_INFO[a.tech].name : null, text: a.tech ? techText(a.tech, "Your") : null })) };
  }
  if (ui.advanceAsk) out.advanceAsk = ui.advanceAsk;
  if (ui.build) out.help = "Tap a highlighted territory to build a facility there (ready next turn).";
  if (ui.deployHub) out.help = "Now tap a highlighted sea zone beside the facility.";
  if (me && (ph === "combat_move" || ph === "noncombat")) {
    // the move coach, same wording as the web panel (engine moveHint)
    const sel = ui.selected;
    const { canMoveHere, source } = coachState(game, sel, pickedUnits()); // shared with the web (selection.ts)
    out.moveHint = moveHint({ phase: ph, selected: !!sel, canMoveHere, picked: ui.picked.length, planning: !!ui.plan, verb: "Tap", source });
  }
  if (me && ph === "research") {
    const c = researchCost(game, p);
    out.research = [0, 1, 2, 3].map((n) => ({ n, title: n === 0 ? "Skip" : `${n} ${n === 1 ? "try" : "tries"} · ${n * c}`, enabled: n * c <= game.credits[p] }));
  }
  if (me && ph === "purchase") {
    out.shop = {
      capacity: deployCapacity(game, p), room: purchaseRoom(game, p), reserve: game.reserve[p].length,
      rows: UNIT_ORDER.map((t) => { const d = def(t), cost = unitCost(game, p, t); return { unit: t, label: label(t), cost, stats: `${d.atk}/${d.def_} · move ${d.move}${d.hp > 1 ? " · 2 hp" : ""}`, count: game.reserve[p].filter((x) => x === t).length, canBuy: cost <= game.credits[p] && purchaseRoom(game, p) > 0 }; }),
      facilities: Object.keys(facilityMap(game)).filter((h) => game.owners[h] === p).map((h) => {
        const dmg = facilityDamage(game, h), pts = Math.min(dmg, game.credits[p]);
        return { id: h, name: nm(h), capacity: `${hubCapacity(game, h)}/${facilityMax(game, h)}`, damage: dmg, repair: pts };
      }),
      building: ui.build, canBuild: ui.build || game.credits[p] >= FACILITY_COST, buildCost: FACILITY_COST,
    };
  }
  out.raidLog = (game.raidLog ?? []).map((r) => ({ name: nm(r.loc), text: `${r.aaRoll !== undefined ? `Anti-air rolled ${r.aaRoll} (needs ${r.aaNeed} or less): ${r.shotDown ? "bomber shot down." : "missed. "}` : ""}${r.shotDown ? "" : `Bombs: d6 = ${r.dice}, ${r.damage} damage. Capacity now ${r.capacity}/${r.max}.`}`, lost: r.shotDown }));
  if (me && ph === "combat") {
    out.battles = pendingBattles(game).map((loc) => {
      const { atk, dfn } = battleSides(game, loc);
      return { loc, name: nm(loc), attackers: tally(atk), defenders: tally(dfn), win: (sim(game, loc, 80) as any)?.win ?? null };
    });
    out.bombard = bombardChoices(game).map((c) => ({ shipId: c.shipId, ship: `${label(c.type)} in ${nm(c.at)}`, pick: c.pick ?? null, options: c.options.map((l) => ({ loc: l, name: nm(l) })) }));
    out.raids = game.units.filter((u) => u.owner === p && u.type === "bomber" && !isSea(u.loc) && hasFacility(game, u.loc) && game.owners[u.loc] !== "N" && powerTeam(game.owners[u.loc] as PowerId) !== powerTeam(p) && !u.raiding)
      .map((u) => ({ unitId: u.id, name: nm(u.loc) }));
  }
  if (me && ph === "deploy") {
    out.deploy = {
      types: [...new Set(game.reserve[p])].map((t) => ({ unit: t, label: label(t), count: game.reserve[p].filter((x) => x === t).length, selected: ui.deployUnit === t })),
      capacity: game.heldHubs.map((h) => ({ id: h, name: nm(h), left: Math.max(0, hubCapacity(game, h) - (game.deployed[h] ?? 0)), of: hubCapacity(game, h) })),
      selected: ui.deployUnit && game.reserve[p].includes(ui.deployUnit) ? { unit: ui.deployUnit, label: label(ui.deployUnit), count: game.reserve[p].filter((x) => x === ui.deployUnit).length, ship: def(ui.deployUnit).dom === "sea" } : null,
      options: ui.deployUnit && game.reserve[p].includes(ui.deployUnit) ? deployOptions(game, ui.deployUnit) : [],
      hint: ui.deployUnit ? (def(ui.deployUnit).dom === "sea" ? `Tap a highlighted sea zone beside a facility to place the ${label(ui.deployUnit).toLowerCase()}.` : `Tap a highlighted facility to place a ${label(ui.deployUnit).toLowerCase()}.`) : null,
    };
  }
  if (me) {
    const planned = plannedOrders(session!.history, session!.acts, ph, game);
    // A transport's load, sail and unload orders come out together; `trip` names the group and `step` numbers the order in it.
    // `odds` is set only on orders that start a battle; orders into one territory share the combined attack's odds.
    const key = `${ph}|${game.rng}|${JSON.stringify(session!.acts)}`;
    if (orderOddsKey !== key) { orderOddsKey = key; orderOdds = plannedOrderOdds(planned, session!.history, game); }
    out.moves = groupPlannedOrders(planned).flatMap((g) => g.orders.map((o, k) => ({ index: o.index, ...describeOrder(o), odds: orderOdds.get(o.index) ?? null, trip: g.transportId ? g.title : null, assault: g.attackOn ? g.title : null, from: o.units[0]?.loc ?? null, to: o.act.type === "move" ? o.act.to : null, step: g.transportId ? k + 1 : 0 })));
  }
  if (me && ph === "noncombat") out.unlanded = unlandedAir(game).map((u) => ({ loc: u.loc, text: `${label(u.type)} at ${nm(u.loc)}` }));

  const loc = ui.selected;
  if (loc) {
    const reg = RULES.regions[loc];
    const rows = locationRows(game, loc);
    const ice = !reg && isIceZone(loc) && game.toggles.arctic_winter !== false ? (arcticFrozen(game) ? " · frozen until spring (ships here cannot attack, are easy prey for aircraft, and must sail out or be lost)" : arcticFreezesNext(game) ? " · freezes next round" : "") : "";
    out.location = {
      id: loc, name: nm(loc),
      subtitle: reg ? `${owner(game.owners[loc]!)} · income ${reg.income}${reg.vp ? " · victory point" : ""}${hasFacility(game, loc) ? ` · facility ${hubCapacity(game, loc)}/${facilityMax(game, loc)}` : ""} · ${reg.terrain}` : `Sea zone${ice}`,
      barriers: reg?.closed ? ["Sealed desert: no land unit can enter, cross or land here. Aircraft may fly over but cannot stop."] : reg && game.toggles.impassable_borders !== false ? RULES.impassable.filter((b) => b.link.includes(loc)).map((b) => `${b.name}: no land route to ${nm(b.link[0] === loc ? b.link[1] : b.link[0])}.`) : [],
      rows: rows.map(({ ids: _ids, ...r }) => r),
      power: zonePowerLines(game, game.units.filter((u) => u.loc === loc && !(u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)))),
      canSelect: rows.some((r) => r.movable), picked: ui.picked.length,
      autoLoad: me && isSea(loc) && (ph === "combat_move" || ph === "noncombat")
        ? game.units.filter((u) => u.owner === p && u.type === "transport" && u.loc === loc).flatMap((u) => autoLoadOptions(game, u.id)).map((o) => ({ transportId: o.transportId, optionId: o.id, from: o.from, fromName: o.fromName, text: o.text, cost: o.cost, shores: o.parts.length }))
        : [],
      ukAvailable: me && p === "B" && game.toggles.power_abilities && ph === "noncombat" && !game.ukSeaUsed && ui.picked.length === 1, ukOn: ui.mode === "uk",
    };
  }
  if (ui.boardAsk && ui.picked.length) {
    const ts = boardingChoices(game, pickedUnits(), ui.boardAsk);
    if (ts.length) out.boardAsk = { name: nm(ui.boardAsk), cargo: tally(pickedUnits()), options: ts.map((t) => ({ id: t.id, text: `Transport with ${t.moves} movement left${cargoText(game, t) ? ` (carrying ${cargoText(game, t)})` : ""}` })) };
    else ui.boardAsk = null;
  }
  if (ui.plan && ui.picked.length) {
    let hypo: GameState | null = null;
    try { hypo = apply(slim(game), { type: "move", unitIds: ui.picked, to: ui.plan, lossOrder: ui.planOrder ?? undefined }); } catch { hypo = null; }
    const units = pickedUnits(), types = new Set(units.map((u) => u.type));
    const raidOk = game.phase === "combat_move" && canRaid(game, units, ui.plan);
    const raid = raidOk ? {
      on: ui.raidMode, canFight: isAttackMove(game, units, ui.plan), capacity: hubCapacity(game, ui.plan), max: facilityMax(game, ui.plan), damage: facilityDamage(game, ui.plan),
      guns: hostileAt(game, ui.plan, powerTeam(p)).filter((x) => x.type === "aa_gun" || x.type === "mobile_aa_gun").length,
    } : null;
    out.plan = {
      raid, soloHint: raid ? undefined : raidNeedsSoloBombers(game, units, ui.plan), name: nm(ui.plan), seaFirst: landsAfterSeaBattle(game, units), army: tally(units), legal: !!hypo || (raid?.on ?? false),
      order: (ui.planOrder ?? []).filter((t) => types.has(t)).map((t) => ({ unit: t, label: t === "transport" ? `${label(t)} (always last)` : label(t) })),
      odds: hypo ? sim(hypo, ui.plan, 100) : null, keepLand: game.policy.attLandLast,
    };
  }
  out.luck = POWERS.map((p) => ({ power: p, name: RULES.factions[p].name, ...lk0(powerLuck(game, p)) })).filter((r) => r.dice > 0);
  if (game.lastReport) out.report = { name: nm(game.lastReport.loc), lines: game.lastReport.lines.slice(-5) };
  return out;
}

const lk0 = (l: any) => ({ dice: l.dice, hits: l.hits, expected: l.expected, luck: l.luck });
function battleView(game: GameState) {
  const loc = ui.battle;
  if (!loc || game.phase !== "combat" || !human()) { ui.battle = null; return null; }
  const report = game.lastReport?.loc === loc && game.battles[loc] ? game.lastReport : undefined;
  const live = previewBattle(game, loc) as any;
  const history = report?.history ?? game.battles[loc]?.history ?? [];
  const last = history[history.length - 1];
  const pending = pendingBattles(game).includes(loc);
  const units = (us: any[]) => {
    const m = new Map<string, any>();
    for (const u of us) { const k = `${u.owner}|${u.type}|${u.dmg}|${u.need}`; const it = m.get(k) ?? { key: k, owner: u.owner, type: u.type, label: label(u.type), need: u.need ?? 0, damaged: u.dmg > 0, n: 0 }; it.n++; m.set(k, it); }
    return [...m.values()];
  };
  const dice = (rolls: any[]) => rolls.filter((r) => r.need > 0).map((r, i) => ({ id: i, type: r.type, owner: r.owner, need: r.need, roll: r.roll, hit: r.hit }));
  const lost = (cas: any[]) => cas.length ? tally(cas) : "none";
  // the per-unit board, from the same engine helpers the web board uses
  const startSides = report?.start ?? game.battles[loc]?.start;
  const raw = { att: boardRows("att", live.att, history, startSides), def: boardRows("def", live.def, history, startSides) };
  const typeOf = new Map([...raw.att, ...raw.def].map((r) => [r.id, r.type as string]));
  const rowsOf = (side: "att" | "def") => raw[side].map((r) => ({
    id: r.id, type: r.type, owner: r.owner, label: label(r.type), need: r.need, dmg: r.dmg, hp: def(r.type).hp,
    fate: r.fate ?? null, support: !!r.support,
    rolls: r.rolls.filter((d) => d.need > 0).map((d, i) => ({ id: i, need: d.need, roll: d.roll, hit: d.hit, target: (d.targetId && typeOf.get(d.targetId)) || null })),
  }));
  const hitsOf = (side: "att" | "def") => sideHits(history, side);
  const lossOf = (l: any) => ({ units: l.units, damaged: l.damaged, cost: l.cost, atk: l.atk, def: l.def });
  const roundL = last ? roundLoss(last) : null, totalL = battleLoss(history);
  const lk = (l: any) => ({ dice: l.dice, hits: l.hits, expected: l.expected, luck: l.luck });
  const luckR = last ? battleLuck([last]) : null, luckB = battleLuck(history);
  return {
    luck: { round: luckR ? { att: lk(luckR.att), def: lk(luckR.def) } : null, battle: history.length ? { att: lk(luckB.att), def: lk(luckB.def) } : null },
    rows: { att: rowsOf("att"), def: rowsOf("def") },
    hits: { att: hitsOf("att"), def: hitsOf("def") },
    loss: { round: roundL ? { att: lossOf(roundL.att), def: lossOf(roundL.def) } : null, battle: history.length ? { att: lossOf(totalL.att), def: lossOf(totalL.def) } : null, multi: history.length > 1 },
    loc, name: nm(loc), sea: !!live.sea, amphib: !!live.amphib, pending, round: game.battles[loc]?.round ?? 0,
    attacker: game.active, defender: live.def[0]?.owner ?? report?.start?.def[0]?.owner ?? "N",
    attUnits: units(live.att), defUnits: units(live.def),
    odds: pending ? sim(game, loc, 120) : null,
    canSubmergeDef: pending && session!.controllers[(hostileAt(game, loc, powerTeam(game.active))[0]?.owner ?? game.active) as PowerId] === "human" ? submergeable(game, loc, "defender").length : 0,
    canSubmerge: pending ? submergeable(game, loc, "attacker").length : 0,
    canRetreat: pending && (game.battles[loc]?.round ?? 0) > 0 && retreatOptions(game, loc).length > 0,
    retreatTo: pending ? retreatOptions(game, loc).map((id: string) => ({ id, name: nm(id) })) : [],
    keepLand: game.policy.attLandLast,
    last: last ? {
      n: last.n,
      pre: (last.pre ?? []).map((e: any, i: number) => ({ id: i, label: e.label, attacker: e.side === "attacker", dice: dice(e.rolls), lost: lost(e.casualties) })),
      att: dice(last.attRolls), def: dice(last.defRolls), attLost: lost(last.attCas), defLost: lost(last.defCas) } : null,
    result: pending ? null : report ? (OUTCOME[report.outcome] || "Battle over") : "Battle over",
    next: pendingBattles(game).find((l) => l !== loc) ?? null,
  };
}

/** The VoiceOver move route (MoveRoute.swift), with the web's wording (apps/web/src/routeData.ts). Odds are cached per pick. */
let routeOdds = { key: "", odds: new Map<string, number | null>() };
function routeView(game: GameState, picked: Unit[], targets: Set<string>) {
  if (!human() || (game.phase !== "combat_move" && game.phase !== "noncombat")) return null;
  const dest = picked.length ? destinations(game, picked, targets, ui.mode === "uk") : [];
  const key = `${session!.history.length}:${game.phase}:${ui.picked.join()}`;
  if (routeOdds.key !== key) routeOdds = { key, odds: new Map(dest.filter((d) => d.attack && !d.raid).slice(0, 8).map((d) => [d.id, attackOdds(game, picked, d.id, 60)])) };
  return {
    stops: movableStops(game).map((id) => ({ id, label: territoryLabel(game, id) })),
    dest: dest.map((d) => ({ id: d.id, name: d.name, attack: d.attack, label: destinationLabel(d, routeOdds.odds.get(d.id)) })),
    picked: picked.length ? `${unitSummary(picked)} picked` : null,
    lastOrder: session!.acts.length ? orderAnnouncement(session!.history, session!.acts, game) : null,
    orders: session!.acts.length,
  };
}

function view() {
  const t = toast; toast = null;
  if (!session) return { toast: t, game: null, replay: null };
  const game = session.game, p = game.active, me = human();
  const tk = turnKey(game);
  if (tk !== turnSeen) { // the turn passed: the previous power's territory and picks would read as the new power's
    turnSeen = tk; ui.selected = null; clearPick(); ui.deployUnit = null; ui.deployHub = null; ui.build = false;
  }
  const key = `${p}:${game.round}:${game.phase}`;
  if (key !== phaseKey) {
    phaseKey = key; ui.plan = null; ui.planOrder = null;
    ui.battle = me && game.phase === "combat" ? pendingBattles(game)[0] ?? null : null;
  }
  const picked = pickedUnits();
  const targets = targetsFor(game, picked);
  const costs: Record<string, number> = {};
  if (me && ui.mode !== "uk" && picked.length) {
    for (const loc of targets) costs[loc] = Math.max(...moversFor(game, picked, loc).map((u) => moveTargets(game, u).get(loc)?.cost ?? 0));
  }
  const highlight = new Set([...targets, ...deployTargets(game), ...buildTargets(game)]);
  if (me && game.phase === "deploy" && ui.deployUnit && def(ui.deployUnit).dom === "air" && game.reserve[game.active].includes(ui.deployUnit)) {
    for (const o of deployOptions(game, ui.deployUnit)) if (o.ok) for (const z of o.seas) if (z.ok) highlight.add(z.id);
  }
  if (me && game.phase === "deploy" && ui.deployUnit && def(ui.deployUnit).dom === "sea") {
    const zones = ui.deployHub ? regionCoast(ui.deployHub) : game.heldHubs.filter((h) => (game.deployed[h] ?? 0) < hubCapacity(game, h)).flatMap((h) => regionCoast(h)).filter((z) => hubsBesideSea(game, z).length);
    for (const z of zones) highlight.add(z);
  }
  // The support move draws only its own moves: positions are taken when that phase begins, so combat-move arrows drop away.
  if (game.phase === "noncombat" && supportStart.key !== phaseKey) supportStart = { key: phaseKey, at: new Map(game.units.map((u) => [u.id, u.loc])) };
  const arrowList: { from: string; to: string; n: number; plan: boolean; color: string; owner: string; cargo?: Record<string, number>; aboard?: Record<string, number> }[] =
    !game.winner && ["combat_move", "combat", "noncombat"].includes(game.phase)
      ? moveLegs(game, game.phase === "noncombat" ? supportStart.at : undefined).map((l) => ({ ...l, plan: false, color: COLORS[p]!, owner: p }))
      : [];
  if (ui.plan) for (const src of new Set(picked.map((u) => u.loc))) { const us = picked.filter((u) => u.loc === src), cargo: Record<string, number> = {}; for (const u of us) cargo[u.type] = (cargo[u.type] ?? 0) + 1; arrowList.push({ from: src, to: ui.plan, n: us.length, plan: true, color: "#b9791a", owner: p, cargo }); }

  const stacks = new Map<string, { loc: string; owner: string; type: UnitType; n: number; dmg: number; cargo: number }>();
  for (const u of game.units) {
    if (u.loadedOn) continue;
    if (u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)) continue; // enemy subs below the waves stay hidden
    const k = `${u.loc}|${u.owner}|${u.type}`;
    const it = stacks.get(k) ?? { loc: u.loc, owner: u.owner, type: u.type, n: 0, dmg: 0, cargo: 0 };
    it.n++; if (u.dmg) it.dmg++; stacks.set(k, it);
  }
  for (const u of game.units) {
    if (!u.loadedOn) continue;
    const c = unitById(game, u.loadedOn); if (!c) continue;
    const it = stacks.get(`${c.loc}|${c.owner}|${c.type}`); if (it) it.cargo++;
  }
  const season = seasonOf(game.round);
  const s = panel(game);
  const b = battleView(game);
  return {
    toast: t ?? (toast as string | null),
    game: {
      header: {
        active: p, name: RULES.factions[p].name, team: RULES.factions[p].team, round: game.round, turnLimit: game.toggles.turn_limit,
        season: season.label, winter: season.winter, phase: game.phase, phaseLabel: PHASE_LABEL[game.phase],
        phases: Object.keys(PHASE_LABEL).filter((x) => game.toggles.research || x !== "research").map((x) => ({ id: x, label: PHASE_LABEL[x] })),
        credits: game.credits[p], income: incomeOf(game, p), axis: vpOf(game, "Axis"), allies: vpOf(game, "Allies"), vpTarget: game.toggles.victory_vp,
        human: me, bot: !game.winner && session.controllers[p] === "bot",
        canUndo: me && (session.online ? session.online.view.canUndo && !session.online.outbox.length : session.history.length > 0),
        vpPending: game.vpPending ?? [], winner: game.winner, winReason: game.winReason ?? null, warId: game.winner ? warIdOf(session) : null, watch3d: ui.watch3d, battleView: ui.battleView,
      },
      controllers: session.controllers,
      route: routeView(game, picked, targets),
      map: {
        owners: game.owners, selected: ui.selected, sources: [...new Set(picked.map((u) => u.loc))], targets: [...highlight],
        battles: game.phase === "combat" ? pendingBattles(game) : [],
        warn: me && game.phase === "noncombat" ? [...new Set(unlandedAir(game).map((u) => u.loc))] : [],
        costs, arrows: arrowList, stacks: [...stacks.values()],
        facilities: Object.keys(facilityMap(game)).map((id) => ({ id, capacity: hubCapacity(game, id), max: facilityMax(game, id), damage: facilityDamage(game, id) })),
        frozen: arcticFrozen(game), barriersOn: game.toggles.impassable_borders !== false,
        canals: RULES.canals.map((c) => { const st = canalState(game, c); return { id: c.id, open: st.enabled, owner: game.owners[c.requires_owner_of]! }; }),
      },
      panel: s,
      battle: b,
      report: warReport(game, me ? p : session.online ? speakers()[0] ?? null : null),
      online: session.online ? onlineView(session.online) : null,
      chat: chatView(game),
      diary: diaryVM(game, me ? p : session.online ? speakers()[0] ?? null : null),
    },
    replay: replays[0] ? { ...replays[0], scene2d: ui.battleView === "2d" ? sceneFor(replays[0].replay) : null } : null,
  };
}

/** The war diary for the picked power and round: the engine does the filtering (private research notes stay with their owner). */
function diaryVM(game: GameState, viewer: PowerId | null) {
  const round = ui.dRound < 0 ? game.round : ui.dRound;
  const v = diaryView(game, viewer, { power: ui.dPower, round: round || null, moves: ui.dMoves });
  return {
    powers: [...POWERS], rounds: diaryView(game, viewer).rounds, power: ui.dPower, round, moves: ui.dMoves,
    turns: v.turns.map((t, i) => ({ id: i, power: t.power, round: t.round, items: t.items.map((e, j) => ({ id: j, kind: e.kind, text: e.text, loc: e.loc ?? null, result: e.result ?? null })) })),
  };
}

/** The war report dashboard: same figures as the web's Report.tsx, from the same engine helpers. */
function warReport(game: GameState, viewer: PowerId | null) {
  const ps = powerStats(game), ts = teamStats(game);
  return {
    teams: ts.map((t) => ({ team: t.team, vp: t.vp, vpToWin: t.vpToWin, income: t.income, regions: t.regions, hubs: t.hubs, value: t.value, land: t.land, air: t.air, sea: t.sea })),
    powers: ps.map((r) => ({ id: r.power, name: RULES.factions[r.power].name, team: r.team, active: game.active === r.power, income: r.income, capital: r.capital, credits: r.credits, regions: r.regions, vp: r.vp, hubs: r.hubs, units: r.units, value: r.value, byType: r.byType })),
    abilities: game.toggles.power_abilities,
    lendLease: game.toggles.power_abilities ? lendLeaseStatus(game) : null,
    tech: game.toggles.research ? POWERS.map((q) => {
      const kn = knownTech(game, q, viewer ?? ("" as PowerId));
      const mine = viewer === q;
      const item = (t: Breakthrough) => ({ id: t, name: TECH_INFO[t].name, text: techText(t, mine ? "Your" : `${RULES.factions[q].name}'s`), counter: mine ? "" : TECH_INFO[t].counter });
      return { id: q, known: kn.known.map(item), secret: (mine ? kn.secret : []).map(item), mine };
    }) : null,
    history: (game.history ?? []).map((h) => ({ round: h.round, power: h.power, income: h.income, regions: h.regions, value: h.value, vp: h.vp, luck: (h.luck ?? 0) / 10 })),
    luck: POWERS.map((q) => ({ power: q, name: RULES.factions[q].name, ...lk0(powerLuck(game, q)) })),
    profit: POWERS.map((q) => ({ power: q, name: RULES.factions[q].name, ...powerProfit(game, q) })),
    recaps: recapView(game),
  };
}

const rules = () => ({
  powers: POWERS.map((id) => ({ id, name: RULES.factions[id].name, team: RULES.factions[id].team, color: COLORS[id] })),
  regions: Object.fromEntries(Object.entries(RULES.regions).map(([id, r]) => [id, { name: r.name, income: r.income, vp: r.vp, terrain: r.terrain }])),
  seaNames: SEA_NAMES,
  options: OPTION_INFO,
  abilities: POWERS.map((id) => ({ id, ...POWER_ABILITIES[id] })),
  capitals: POWERS.map((id) => ({ id, region: CAPITALS[id], name: CAPITAL_NAMES[id] })),
  capitalRule: CAPITAL_RULE,
  onlineSplits: matchSplits(),
  // the community rules (docs/COMMUNITY.md): links, the sign-in line and the version the notice is recorded against
  community: { version: COMMUNITY_VERSION, url: COMMUNITY_URL, privacyUrl: PRIVACY_URL, agreement: SIGN_IN_AGREEMENT, supportEmail: SUPPORT_EMAIL, reportEmail: REPORT_EMAIL },
});

/** Names a war in the profile; saves from before wars had ids get one from how they ended. */
const warIdOf = (s: Session) => s.warId ?? `legacy-${s.game.round}-${String(s.game.winner)}-${s.game.log.length}`;

/** The war that just ended, for the profile (kept on the device by the app, never uploaded). Null when no single player played it. */
function finishedWar(s: Session) {
  const humans = POWERS.filter((p) => s.controllers[p] === "human");
  const viewer = pickViewer(humans);
  if (!viewer) return null;
  const g = s.game, now = new Date().toISOString();
  const id = warIdOf(s);
  const html = buildWarReportHtml(g, { viewer, powers: humans, geometry: { w: world.w, h: world.h, land: world.land, regions: world.regions as never }, finishedAt: now });
  return makeFinishedWar(g, viewer, id, now, html);
}

export function dispatch(json: string): string {
  const e = JSON.parse(json);
  if (e.kind === "rules") return JSON.stringify(rules());
  // parity check: replay a recorded scenario (packages/scenarios) on this platform and report the digests
  if (e.kind === "scenario") return JSON.stringify(runScenario(e.scenario));
  // tests: a fresh game's state, standing in for the server's view of a game
  if (e.kind === "newGameState") return JSON.stringify(newGame(e.seed >>> 0, e.toggles ?? {}));
  try { handle(e); if (!session?.online) botTalk(); } catch (err) { say(String((err as Error)?.message ?? err)); }
  const out: any = view();
  if (session?.game.winner && !session.recorded) {
    const f = finishedWar(session); session.recorded = true; if (f) out.finished = f;
    const t = telemetryOf(session); if (t) out.telemetry = JSON.stringify(t);
  }
  if (dirty) {
    dirty = false;
    // an online game lives on the server, so it never touches the local save (that belongs to single-player)
    if (!session?.online) out.save = session ? JSON.stringify({ rev: SAVE_REV, warId: session.warId, game: session.game, controllers: session.controllers, rec: session.rec, watch3d: ui.watch3d, battleView: ui.battleView }) : "";
  }
  return JSON.stringify(out);
}
