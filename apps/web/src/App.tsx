import { AircraftList, FinishMoves, MoveList, MoveHint, busyAttrs, unlandedAir } from "./TurnPanel";
import { Coin } from "./Coin";
import { ConfirmAdvance, type AdvanceAsk } from "./ConfirmAdvance";
import { LossOrderEditor, defaultLossOrder } from "./LossOrder";
import { ErrorBoundary } from "./ErrorBoundary";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useModal } from "./a11y/modal";
import { LiveRegion } from "./a11y/announce";
import { MoveRoute, DestinationList, keyboardInside } from "./MoveRoute";
import {
  RULES, zonePowerLines, SEA_NAMES, POWERS, idleAdvance, battleLoss, battleLuck, apply, def, reachable, moveTargets, moversFor, groupTargets, isAttackMove, landsAfterSeaBattle, attackMoveBlock, hubsBesideSea, pendingBattles, bombardChoices, canRaid, raidNeedsSoloBombers, unitsAt, deployOptions, hubCapacity, hasFacility, facilityMap, facilityDamage, facilityMax, facilityBlock, FACILITY_COST, maxMoves, unitCost, researchCost, incomeOf, vpOf, deployCapacity, purchaseRoom,
  isSea, isIceZone, battleSides, seasonOf, arcticFrozen, arcticFreezesNext, regionCoast, hostileAt, powerTeam, type Action, type ResearchResult, type GameState, type PowerId, type Unit, type UnitType, type Phase, autoLoadOptions, autoLoadActions, boardingChoices, plannedOrders, describeOrder, stackKey, cargoText, moveLegs, unitById,
  OPTION_INFO, POWER_ABILITIES, type OptionKey, botChatter, visibleChat, teamOfPower,
} from "@game/engine";
import { useGame, defaultConfig, staleSave, type NewGameConfig, type GameApi, type RemoteInfo, type Session } from "./store";
import { MapView, powerColor, unitAbbr } from "./MapView";
import { powerInk } from "@game/design";
import { BattleModal } from "./BattleModal";
import { Combat3DHost, watch3dKey, watching3d } from "./combat3d/Combat3DHost";
import { getAnimatedDice, ENABLE_3D_BATTLES, getBattleView, setAnimatedDice, setBattleView, type BattleView } from "./battle2d/view";
import { BattleCalc, useSim } from "./BattleCalc";
import { seaName } from "./geo";
import { SoloSharePrompt, SoloShareReminder, SoloShareSwitch, useAwaitingAnswer, useSoloChoice } from "./SoloSharing";
import { PIECE_W, PIECE_H } from "./pieces";
import { Diary } from "./Diary";
import { Rulebook } from "./Rulebook";
import { CommunityLink, PrivacyLink, ReportEmailLink } from "./Community";
import { Report as WarReport } from "./Report";
import { LossLine, LuckLine } from "./BattleBoard";
import { Chat } from "./Chat";
import { ResearchModal } from "./Research";
import { VpTally } from "./VpTally";
import { ProfileCard, ReportViewer } from "./Profile";
import { loadProfile } from "./profileStore";
import { AccountEntry } from "./Account";
import { cancelSelection, tapRefusal, turnKey } from "./selection";

const PHASES: Phase[] = ["research", "purchase", "combat_move", "combat", "noncombat", "deploy"];
const PHASE_LABEL: Record<Phase, string> = {
  research: "Research", purchase: "Purchase", combat_move: "Attack moves", combat: "Combat", noncombat: "Support moves", deploy: "Deploy",
};
const UNIT_ORDER: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "transport", "submarine", "destroyer", "cruiser", "carrier", "battleship"];
const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const label = (t: UnitType) => (t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t[0]!.toUpperCase() + t.slice(1).replace("_", " "));

/** The local game. `askResume`: open on the setup screen with Resume on top instead of jumping straight into a saved game
 * (used by the online home's Play locally). `onOnline`: a way back to the online home. */
export function App({ askResume = false, onOnline }: { askResume?: boolean; onOnline?: () => void } = {}) {
  const api = useGame();
  const [cfg, setCfg] = useState<NewGameConfig>(defaultConfig);
  const [home, setHome] = useState(askResume); // main menu with a game still running (it is autosaved)
  const g = api.session?.game;
  const resume = g && !g.winner ? { label: `${RULES.factions[g.active].name} to move · Round ${g.round} of ${g.toggles.turn_limit} · ${PHASE_LABEL[g.phase]}`, go: () => setHome(false) } : undefined;
  if (!api.session || home) return <Setup cfg={cfg} setCfg={setCfg} onStart={() => { setHome(false); api.start(cfg); }} resume={resume} onOnline={onOnline} />;
  return <Game api={api} onHome={() => setHome(true)} />;
}

/** Time left on the turn. In the final minute it counts seconds ("0:25 left") in the warning colour. iOS: OnlineBar.left. */
export function countdown(iso: string, now = Date.now()): { text: string; urgent: boolean } {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { text: "overdue", urgent: true };
  if (ms < 60_000) { const s = Math.ceil(ms / 1000); return { text: s >= 60 ? "1:00 left" : `0:${String(s).padStart(2, "0")} left`, urgent: true }; }
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60_000);
  return { text: h >= 1 ? `${h}h ${m}m left` : `${m}m left`, urgent: false };
}
function Countdown({ iso }: { iso: string }) {
  const [now, setNow] = useState(Date.now());
  const left = new Date(iso).getTime() - now;
  useEffect(() => { const t = setTimeout(() => setNow(Date.now()), left < 61_000 ? 1000 - (left % 1000 || 0) : 15_000); return () => clearTimeout(t); }, [now, iso]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = countdown(iso, now);
  return <span className={c.urgent ? "timeleft urgent" : "timeleft"} role="timer">{c.text}</span>;
}

export function Game({ api, remote, onHome }: { api: GameApi; remote?: RemoteInfo; onHome?: () => void }) {
  const { session: session0, act, undo, cancelAt, quit, toast, say, setController, isBot } = api;
  const session = session0!;
  const [selected, setSelected] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<"move" | "uk">("move");
  const [deployUnit, setDeployUnit] = useState<UnitType | null>(null);
  const [deployHub, setDeployHub] = useState<string | null>(null);
  const [sideOff, setSideOff] = useState(false);
  const wide = useWide();
  const [sheet, setSheet] = useState<"panel" | "diary" | "report" | "chat" | "setup" | "rules" | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  /** Two transports could take the picked cargo: the sea zone waiting for the player to choose which. */
  const [boardAsk, setBoardAsk] = useState<string | null>(null);
  const [trail, setTrail] = useState(false);
  const [battleLoc, setBattleLoc] = useState<string | null>(null);
  const [build, setBuild] = useState(false);
  const [chatAs, setChatAs] = useState<PowerId | null>(null);
  const [chatSeen, setChatSeen] = useState(0);
  const [researchShow, setResearchShow] = useState<ResearchResult | null>(null);
  const researchSeen = useRef(session.game.lastResearch?.id ?? 0);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const jump = (loc: string) => { setFocus((f) => ({ id: loc, n: (f?.n ?? 0) + 1 })); setSelected(loc); if (window.innerWidth < 720) setSheet(null); };
  /** The keyboard route's "show this place": the map flies there, the panel stays open, nothing is moved. */
  const routeSelect = (loc: string) => { setFocus((f) => ({ id: loc, n: (f?.n ?? 0) + 1 })); setSelected(loc); clearPick(); };

  const game = session.game;
  const human = !game.winner && (remote ? remote.mine.includes(game.active) : !isBot);
  const speakers: PowerId[] = remote ? remote.mine : POWERS.filter((p) => session.controllers[p] === "human");
  const defaultAs: PowerId | null = speakers.includes(game.active) ? game.active : speakers[0] ?? null;
  const asPower = chatAs && speakers.includes(chatAs) ? chatAs : defaultAs;
  const chatVisible = asPower ? visibleChat(game, teamOfPower(asPower)) : (game.chat ?? []).filter((m) => m.channel === "all");
  const unread = chatVisible.filter((m) => m.id > chatSeen && !speakers.includes(m.from)).length;

  // The war is over: open the war report first so it is not missed (the player can go back to the map from it)
  const reportShownFor = useRef<string | null>(null);
  useEffect(() => {
    if (!game.winner || reportShownFor.current === (session.id ?? "")) return;
    reportShownFor.current = session.id ?? "";
    setSheet("report");
  }, [game.winner]); // eslint-disable-line react-hooks/exhaustive-deps
  // Gameplay sharing asks once, after the finished war's report is closed (nothing is sent before the answer)
  // (by itself only while the device choice isn't made; after that only from this war's own reminder)
  const askShare = useAwaitingAnswer(!remote && game.winner ? session.id : undefined);
  const shareChoice = useSoloChoice();
  const [askOpen, setAskOpen] = useState<boolean | null>(null); // null: not opened or closed yet
  const showAsk = askShare && sheet !== "report" && (askOpen ?? shareChoice === null);

  // Research outcome: show it to the player who rolled it
  useEffect(() => {
    const lr = game.lastResearch;
    if (!lr || lr.id <= researchSeen.current) return;
    researchSeen.current = lr.id;
    if (speakers.includes(lr.power)) setResearchShow(lr);
  }, [game.lastResearch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Primary buttons wear the colour of the power whose turn it is
  useEffect(() => {
    const st = document.documentElement.style;
    st.setProperty("--active-power", powerColor(game.active));
    st.setProperty("--active-power-ink", powerInk(game.active));
  }, [game.active]);

  // Bots speak up now and then (local games only)
  const prevActive = useRef<{ p: PowerId; round: number }>({ p: game.active, round: game.round });
  useEffect(() => {
    const prev = prevActive.current;
    if (prev.p === game.active && prev.round === game.round) return;
    prevActive.current = { p: game.active, round: game.round };
    if (remote || session.controllers[prev.p] !== "bot") return;
    const say = botChatter(game, prev);
    if (say) act(say, true);
  }, [game.active, game.round]); // eslint-disable-line react-hooks/exhaustive-deps

  const unitMap = useMemo(() => new Map((game?.units ?? []).map((u) => [u.id, u])), [game]);
  const pickedUnits = picked.map((id) => unitMap.get(id)).filter(Boolean) as Unit[];

  const targets = useMemo(() => {
    if (!game || !human || !pickedUnits.length) return new Set<string>();
    if (mode === "uk") {
      return new Set(Object.keys(RULES.regions).filter((r) => game.owners[r] === "B" && r !== pickedUnits[0]!.loc && regionCoast(r).length > 0));
    }
    return groupTargets(game, pickedUnits);
  }, [game, human, pickedUnits, mode]);

  const battles = useMemo(() => new Set(game && game.phase === "combat" ? pendingBattles(game) : []), [game]);
  const phaseKey = game ? `${game.active}:${game.round}:${game.phase}` : "";
  useEffect(() => {
    if (game && game.phase === "combat" && human) {
      const pend = pendingBattles(game);
      if (pend.length) setBattleLoc((cur) => cur ?? pend[0]!);
    } else setBattleLoc(null);
    setPlan(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseKey]);
  // The turn passed to another power: clear the selection and the territory panel (same as iOS; selection.ts).
  const turn = turnKey(game);
  useEffect(() => {
    setSelected(null); setPicked([]); setMode("move"); setPlan(null); setBoardAsk(null);
    setDeployUnit(null); setDeployHub(null); setBuild(false);
  }, [turn]);
  const costs = useMemo(() => {
    const m = new Map<string, number>();
    if (!game || !human || !pickedUnits.length || mode === "uk") return m;
    for (const loc of targets) {
      let c = 0;
      for (const u of moversFor(game, pickedUnits, loc)) c = Math.max(c, moveTargets(game, u).get(loc)?.cost ?? 0);
      m.set(loc, c);
    }
    return m;
  }, [game, human, pickedUnits, targets, mode]);
  // Where every unit stood when the support move began, so that phase draws only its own moves (not the attacks).
  const supportStart = useRef<{ key: string; at: Map<string, string> }>({ key: "", at: new Map() });
  if (game && game.phase === "noncombat" && supportStart.current.key !== phaseKey)
    supportStart.current = { key: phaseKey, at: new Map(game.units.map((u) => [u.id, u.loc])) };
  const arrows = useMemo(() => {
    if (!game || game.winner) return [];
    type Arrow = { from: string; to: string; n: number; kind: "done" | "plan" | "ghost"; color: string; cargo?: Record<string, number> };
    const live = game.phase === "combat_move" || game.phase === "combat" || game.phase === "noncombat";
    const legs = moveLegs(game, game.phase === "noncombat" ? supportStart.current.at : undefined);
    const out: Arrow[] = (live || trail ? legs : []).map((l) => ({ ...l, kind: (live ? "done" : "ghost") as "done" | "ghost", color: powerColor(game.active) }));
    if (plan) for (const src of new Set(pickedUnits.map((u) => u.loc))) { const us = pickedUnits.filter((u) => u.loc === src), cargo: Record<string, number> = {}; for (const u of us) cargo[u.type] = (cargo[u.type] ?? 0) + 1; out.push({ from: src, to: plan, n: us.length, kind: "plan", color: "#b9791a", cargo }); }
    return out;
  }, [game, plan, pickedUnits, trail]);
  const [cargoPop, setCargoPop] = useState<{ x: number; y: number; from: string; to: string; cargo: Record<string, number>; aboard?: Record<string, number> } | null>(null);
  const warn = useMemo(() => (game && human && game.phase === "noncombat" ? new Set(unlandedAir(game).map((u) => u.loc)) : new Set<string>()), [game, human]);
  const deployTargets = useMemo(() => {
    if (!game || game.phase !== "deploy" || !deployUnit) return new Set<string>();
    return new Set(game.heldHubs.filter((h) => (game.deployed[h] ?? 0) < hubCapacity(game, h)));
  }, [game, deployUnit]);

  const buildTargets = useMemo(() => {
    if (!game || !human || !build || game.phase !== "purchase") return new Set<string>();
    return new Set(Object.keys(RULES.regions).filter((id) => !facilityBlock(game, id, game.active)));
  }, [game, human, build]);

  const clearPick = () => { setPicked([]); setMode("move"); setPlan(null); setBoardAsk(null); };
  const onPick = (id: string) => {
    if (!human) { setSelected(id); return; }
    if (build && game.phase === "purchase") {
      if (buildTargets.has(id) && act({ type: "buildFacility", at: id })) { setBuild(false); setSelected(id); return; }
      setBuild(false); setSelected(id); return;
    }
    if (game.phase === "deploy" && deployUnit) {
      const ship = def(deployUnit).dom === "sea", air = def(deployUnit).dom === "air";
      if ((ship || air) && isSea(id)) {
        // a sea zone was tapped: use the chosen facility, or the only facility that borders it
        const hubs = hubsBesideSea(game, id);
        const hub = deployHub && hubs.includes(deployHub) ? deployHub : hubs.length === 1 ? hubs[0]! : null;
        if (hub) { if (act({ type: "deploy", unit: deployUnit, at: hub, sea: id })) { setDeployHub(null); setSelected(id); } return; }
        if (hubs.length > 1) { say(`Several of your facilities border ${seaName(id)}. Tap the facility you want to deploy from first.`); return; }
        say(deployHub ? `${seaName(id)} doesn't border ${nmr(deployHub)}. Tap one of the highlighted sea zones.` : `None of your facilities with capacity left borders ${seaName(id)}.`);
        return;
      }
      if (!deployTargets.has(id)) {
        say(game.heldHubs.includes(id) ? `${nmr(id)} has no capacity left this turn.` : hasFacility(game, id) ? `${nmr(id)} isn't usable: it wasn't held at the start of your turn.` : "Units deploy only at your industrial facilities (highlighted).");
        setSelected(id); return;
      }
      if (ship) {
        if (!regionCoast(id).length) { say(`${nmr(id)} is landlocked, so ships can't be placed there.`); return; }
        setDeployHub(id); setSelected(id); return;
      }
      if (act({ type: "deploy", unit: deployUnit, at: id })) setSelected(id);
      return;
    }
    if (plan) { if (id !== plan) { setPlan(null); } else return; }
    if (picked.length && targets.has(id)) {
      // "Select all" in a sea zone: cargo rides with its transport to a sea zone; only the cargo goes ashore on a landing
      const movers = mode === "uk" ? pickedUnits : moversFor(game, pickedUnits, id);
      const moverIds = movers.map((u) => u.id);
      const isAttack = mode !== "uk" && (isAttackMove(game, movers, id) || (game.phase === "combat_move" && canRaid(game, movers, id)));
      if (isAttack) { if (moverIds.join() !== picked.join()) setPicked(moverIds); setPlan(id); setSelected(id); return; }
      if (mode !== "uk" && boardingChoices(game, movers, id).length) { if (moverIds.join() !== picked.join()) setPicked(moverIds); setBoardAsk(id); setSelected(id); return; }
      const ok = mode === "uk"
        ? act({ type: "ukShip", unitId: picked[0]!, to: id })
        : act({ type: "move", unitIds: moverIds, to: id });
      if (ok) { clearPick(); setSelected(id); }
      return;
    }
    // a tap on the picked units' own territory reselects it, never a move to itself (shared with iOS: selection.ts)
    const why = targets.has(id) ? null : tapRefusal(game, pickedUnits, id);
    if (why) { say(why); return; }
    setSelected(id); clearPick();
  };
  // Panel-closed journey: with the side panel (or the phone's bottom sheet) closed, the move tray under the map takes over.
  const panelClosed = wide ? sideOff : sheet !== "panel";
  const moving = human && (game.phase === "combat_move" || game.phase === "noncombat");
  const showTray = moving && panelClosed && !plan;
  const toggleSide = () => (wide ? setSideOff(!sideOff) : setSheet(sheet === "panel" ? null : "panel"));
  const openPanel = () => (wide ? setSideOff(false) : setSheet("panel"));
  // The panel is for deciding (combat, deploy, purchase...): when the phase leaves the two move phases, bring it back.
  useEffect(() => {
    if (!human || game.phase === "combat_move" || game.phase === "noncombat") return;
    if (wide) setSideOff(false); else setSheet((s) => s ?? "panel");
  }, [game.phase, game.active]); // eslint-disable-line react-hooks/exhaustive-deps
  // Phone: once units are picked, drop the sheet to its peek so the map is free to tap a destination.
  // (Not while picking with the keyboard: the focused buttons and the destination list are in the sheet.)
  useEffect(() => { if (!wide && picked.length && sheet === "panel" && !keyboardInside(document.querySelector(".panel"))) setSheet(null); }, [picked.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // An attack plan needs its confirm card, which lives in the panel: open it for the decision, then tuck it away again.
  const reclose = useRef(false);
  useEffect(() => {
    if (plan && panelClosed) { reclose.current = true; openPanel(); }
    else if (!plan && reclose.current) { reclose.current = false; if (wide) setSideOff(true); else setSheet(null); }
  }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancelOrd = cancelAt ? (i: number | number[]) => cancelAt(i, (tid, g) => { clearPick(); const t = unitById(g, tid); if (t) setSelected(t.loc); }) : undefined;
  const [advanceAsk, setAdvanceAsk] = useState<AdvanceAsk | null>(null);
  const nmr = (id?: string) => (id && RULES.regions[id]?.name) || "that territory";
  const doEndPhase = () => { setAdvanceAsk(null); clearPick(); setDeployUnit(null); setDeployHub(null); act({ type: "endPhase" }); };
  // Online, while the last advance is on its way a second press does nothing (not even the "move on?" question).
  const advBusy = !!remote?.advancing;
  /** Asks first when the phase had no action (idleAdvance) or units would stay in reserve; bots never come through here. */
  const endPhase = () => {
    if (advBusy) return;
    if (game.phase === "deploy" && human && game.reserve[game.active].length) {
      const left = game.reserve[game.active].length;
      const room = game.heldHubs.some((h) => (game.deployed[h] ?? 0) < hubCapacity(game, h));
      setAdvanceAsk({ title: "End turn without deploying everything?", body: `${left} purchased unit${left > 1 ? "s are" : " is"} still undeployed${room ? "" : " (your facilities are full)"}. Undeployed units are not placed on the map and the credits you spent on them are lost.`, confirm: "End turn and lose them" });
      return;
    }
    const idle = human ? idleAdvance(game, session.history, session.acts ?? []) : null;
    if (idle) { setAdvanceAsk(idle); return; }
    doEndPhase();
  };

  const f = RULES.factions[game.active];
  const axis = vpOf(game, "Axis"), allies = vpOf(game, "Allies");
  const hint = deployHub ? "Now tap a sea zone beside the facility (highlighted)." : build ? "Tap a highlighted territory to build a facility there (ready next turn)." : null;
  const airSeaOpts = game.phase === "deploy" && deployUnit && def(deployUnit).dom === "air" && game.reserve[game.active].includes(deployUnit)
    ? new Set(deployOptions(game, deployUnit).filter((o) => o.ok).flatMap((o) => o.seas.filter((z) => z.ok).map((z) => z.id))) : new Set<string>();
  const seaOpts = game.phase === "deploy" && deployUnit && def(deployUnit).dom === "air" ? airSeaOpts : game.phase === "deploy" && deployUnit && def(deployUnit).dom === "sea"
    ? new Set(deployHub ? regionCoast(deployHub) : game.heldHubs.filter((h) => (game.deployed[h] ?? 0) < hubCapacity(game, h)).flatMap((h) => regionCoast(h)).filter((z) => hubsBesideSea(game, z).length))
    : new Set<string>();
  const mapTargets = new Set([...targets, ...deployTargets, ...seaOpts, ...buildTargets]);

  return (
    <div className="app">
      <header className="top">
        <div className="who" style={{ borderColor: f.color }}>
          <i style={{ background: f.color }} />
          <div><b>{f.name}{remote ? ` · ${remote.names[game.active] ?? "Bot"}` : ""}</b><small>{f.team} · Round {game.round}/{game.toggles.turn_limit} · <span className={seasonOf(game.round).winter ? "season winter" : "season"} title={game.toggles.arctic_winter === false ? "Seasons are cosmetic (Arctic ice rule off)" : arcticFrozen(game) ? "Winter: the Arctic Ocean is frozen to ships; ships left there cannot attack, are easier for aircraft to hit, and must sail out or be lost" : arcticFreezesNext(game) ? "Ice forming: the Arctic closes to ships next round" : "The Arctic Ocean is open to ships"}>{seasonOf(game.round).winter ? "❄ " : ""}{seasonOf(game.round).label}{game.toggles.arctic_winter !== false && arcticFreezesNext(game) ? " · ice soon" : ""}</span>{remote?.deadline ? <> · <Countdown iso={remote.deadline} /></> : null}</small></div>
        </div>
        <PhaseTrack game={game} />
        <div className="stats">
          <span title="Credits"><b>{game.credits[game.active]}</b><Coin /></span>
          <span title="Income per turn">+{incomeOf(game, game.active)}</span>
          <VpTally game={game} axis={axis} allies={allies} onFocus={(id) => setFocus({ id, n: Date.now() })} />
        </div>
        {remote && !remote.offline && (remote.pending ? <span className="syncing" aria-hidden title="Your last order is on its way to the server"><i />Waiting for server…</span>
          : remote.live === false ? <span className="syncing" aria-hidden title="The live connection dropped; the game still checks for changes every 15 seconds"><i />Reconnecting…</span> : null)}
        {remote && <span className="sr" role="status">{remote.offline ? "" : remote.pending ? "Waiting for server…" : remote.live === false ? "Reconnecting…" : ""}</span>}
        <div className="menu">
          {onHome && <button onClick={onHome} aria-label="Main menu" title="Main menu (your game is saved)"><span aria-hidden>⌂</span><span className="lbl"> Menu</span></button>}
          <button onClick={undo} disabled={!session.history.length || !human} aria-label="Undo" title="Undo the last order"><span aria-hidden>↶</span><span className="lbl"> Undo</span></button>
          <button className="m-wide" onClick={() => setSheet(sheet === "diary" ? null : "diary")}>Diary</button>
          <button className="m-wide" onClick={() => setSheet(sheet === "report" ? null : "report")}>Report</button>
          <button onClick={() => setSheet(sheet === "chat" ? null : "chat")} aria-label={unread > 0 ? `Chat, ${unread} unread` : "Chat"} title="Chat"><ChatIcon /><span className="lbl"> Chat</span>{unread > 0 && sheet !== "chat" ? <span className="badge">{unread}</span> : null}</button>
          <button className="m-wide" onClick={() => setSheet(sheet === "setup" ? null : "setup")} aria-label="Settings and new game" title="Settings / New game">⚙</button>
          <MoreMenu items={[
            ...(remote ? [{ label: "← Back to my games", run: remote.onExit }] : []),
            { label: "War diary", run: () => setSheet("diary") },
            { label: "War report", run: () => setSheet("report") },
            { label: remote ? "Game info and rulebook" : "Players, rulebook, new game", run: () => setSheet("setup") },
          ]} />
        </div>
      </header>

      <main className={`body ${sideOff ? "nopanel" : ""}`}>
        <MapView game={game} selected={selected} sources={new Set(pickedUnits.map((u) => u.loc))}
          targets={mapTargets} battles={battles} onPick={onPick} arrows={arrows} onBadge={(a, x, y) => a.cargo && setCargoPop({ x, y, from: a.from, to: a.to, cargo: a.cargo, aboard: a.aboard })} warn={warn} costs={costs} focus={focus} />
        {cargoPop && <div className="cargopop" style={{ left: cargoPop.x, top: cargoPop.y }} role="dialog" onClick={() => setCargoPop(null)}>
          <b>{isSea(cargoPop.from) ? seaName(cargoPop.from) : nm(cargoPop.from)} → {isSea(cargoPop.to) ? seaName(cargoPop.to) : nm(cargoPop.to)}</b>
          {Object.entries(cargoPop.cargo).map(([t, n]) => <div key={t} className="cargorow"><Piece owner={game.active as PowerId} type={t as UnitType} size={22} /><span>{n}× {label(t as UnitType)}</span></div>)}
          {cargoPop.aboard && <><small className="cargohead">Aboard</small>{Object.entries(cargoPop.aboard).map(([t, n]) => <div key={"a" + t} className="cargorow"><Piece owner={game.active as PowerId} type={t as UnitType} size={22} /><span>{n}× {label(t as UnitType)}</span></div>)}</>}
        </div>}
        <button className="sidetoggle" onClick={() => setSideOff(!sideOff)} aria-label={sideOff ? "Show side panel" : "Hide side panel"} title={sideOff ? "Show panel" : "Hide panel"}>{sideOff ? "◀" : "▶"}</button>
        {showTray && <MoveTray game={game} session={session} cancelAt={cancelOrd} loc={selected} endPhase={endPhase} busy={advBusy} endLabel={game.phase === "combat_move" ? "Go to combat" : "Finish moves"} picked={picked} setPicked={setPicked} onClose={() => { clearPick(); setSelected(null); }} onOrders={openPanel} onUndo={undo} canUndo={session.history.length > 0}
          dest={picked.length > 0 && <DestinationList compact game={game} picked={pickedUnits} targets={targets} uk={mode === "uk"} onChoose={onPick} />} />}
        <aside className={`panel ${sheet === "panel" ? "open" : ""}`} aria-label="Orders panel"
          onFocus={(e) => { if (!wide && sheet !== "panel" && (e.target as Element).matches(":focus-visible")) setSheet("panel"); }}>
          <div className="grab" onClick={() => setSheet(sheet === "panel" ? null : "panel")} />
          {game.winner ? <Winner game={game} warId={session.id} onNew={quit} onReport={() => setSheet("report")} onAskShare={askShare && session.id ? { warId: session.id, open: () => setAskOpen(true) } : undefined} /> : (
            <>
              {(game.vpPending ?? []).length > 0 && (
                <section className="phase pending" role="status"><h2>Victory pending end of round</h2><p>{(game.vpPending ?? []).join(" and ")} hold{(game.vpPending ?? []).length === 1 ? "s" : ""} {game.toggles.victory_vp} victory points. The round finishes first; they win only if they still hold the threshold when it ends.</p></section>
              )}
              <section className="phase">
                {((!remote && isBot) || (remote && !human)) && <h2><span className="botbadge">{!remote ? "Bot thinking…" : `Waiting for ${remote.names[game.active] ?? "the CPU"} · ${RULES.factions[game.active].name}`}</span></h2>}
                {hint && <p>{hint}</p>}
                {human && (game.phase === "combat_move" || game.phase === "noncombat") && <MoveHint game={game} selected={selected} picked={pickedUnits} planning={!!plan} />}
                {human && <PhaseControls game={game} act={act} endPhase={endPhase} busy={advBusy} deployUnit={deployUnit} build={build} setBuild={setBuild} setDeployUnit={(u) => { setDeployUnit(u); setDeployHub(null); }}
                  selected={selected} setSelected={setSelected} say={say} openBattle={setBattleLoc} />}
                {human && <MoveList session={session} game={game} undo={undo} cancelAt={cancelOrd} />}
                {human && game.phase === "noncombat" && <AircraftList game={game} onFocus={(id) => setFocus({ id, n: Date.now() })} />}
                {human && game.phase === "deploy" && <label className="trailtoggle"><input type="checkbox" checked={trail} onChange={(e) => setTrail(e.target.checked)} /> Show this turn's moves on the map</label>}
              </section>
              {moving && <MoveRoute game={game} session={session} picked={pickedUnits} selected={selected} targets={targets} uk={mode === "uk"} plan={plan} boardAsk={boardAsk} onSelect={routeSelect} onChoose={onPick} />}
              {boardAsk && picked.length > 0 && (() => {
                const ts = boardingChoices(game, pickedUnits, boardAsk);
                if (!ts.length) return null;
                return <section className="loc autoload">
                  <h4>Load onto which transport?</h4>
                  {ts.map((t) => <button key={t.id} onClick={() => { if (act({ type: "move", unitIds: picked, to: boardAsk, onto: t.id })) { const to = boardAsk; clearPick(); setSelected(to); } }}>
                    Transport with {t.moves} movement left{cargoText(game, t) ? ` (carrying ${cargoText(game, t)})` : ""}
                  </button>)}
                  <button onClick={() => { setBoardAsk(null); setSelected(cancelSelection(pickedUnits, selected)); }}>Cancel</button>
                </section>;
              })()}
              {plan && picked.length > 0 && (
                <PlanCard game={game} picked={picked} to={plan} act={act} done={() => { clearPick(); setSelected(plan); }} cancel={() => { setPlan(null); setSelected(cancelSelection(pickedUnits, selected)); }} />
              )}
              {selected && (
                <ErrorBoundary label="the territory panel" resetKey={selected + ":" + game.phase}><LocationCard game={game} loc={selected} human={human} picked={picked} setPicked={setPicked} mode={mode} setMode={setMode} act={act} /></ErrorBoundary>
              )}
            </>
          )}
          {game.lastReport && !battleLoc && <Report r={game.lastReport} />}
        </aside>
      </main>

      {sheet === "diary" && <Drawer title="War diary" wide onClose={() => setSheet(null)}>
        <Diary game={game} mine={remote ? remote.mine[0] ?? null : (human ? game.active : null)} onJump={jump} />
      </Drawer>}
      {sheet === "chat" && asPower && <Drawer title="Chat" wide onClose={() => setSheet(null)}>
        <Chat game={game} speakers={speakers} as={asPower} setAs={setChatAs} act={act} seen={(id) => setChatSeen((s) => Math.max(s, id))} safety={remote?.safety} />
      </Drawer>}
      {sheet === "report" && <Drawer title="War report" wide modal onClose={() => setSheet(null)}>{game.winner && <button className="primary backmap" onClick={() => setSheet(null)}>← Back to the map</button>}<WarReport game={game} viewer={remote ? remote.mine[0] ?? null : human ? game.active : null} /></Drawer>}
      {sheet === "rules" && <Drawer title="Rulebook" modal className="rulebook-d" onClose={() => setSheet("setup")}><Rulebook /></Drawer>}
      {sheet === "setup" && remote && <Drawer title="Game" modal onClose={() => setSheet(null)}>
    <div className="players">{POWERS.map((p) => (
          <div key={p} className="prow"><i style={{ background: powerColor(p) }} /><span>{RULES.factions[p].name}</span><small>{remote.names[p] ?? "Bot"}{remote.mine.includes(p) ? " (you)" : ""}</small></div>
        ))}</div>
        {remote.deadline && <p className="note">Turn passes automatically {new Date(remote.deadline).toLocaleString()}.</p>}
        {remote.inviteCode && <p className="note">Invite code: <b>{remote.inviteCode}</b></p>}
        <button onClick={remote.onExit}>Back to my games</button>
        <button onClick={() => setSheet("rules")}>Rulebook</button>
        <Watch3dToggle />
        <TechList game={game} />
      </Drawer>}
      {sheet === "setup" && !remote && <Drawer title="Players" modal onClose={() => setSheet(null)}>
        <div className="players">
          {POWERS.map((p) => (
            <div key={p} className="prow">
              <i style={{ background: powerColor(p) }} /> <span>{RULES.factions[p].name}</span>
              <select value={session.controllers[p]} onChange={(e) => setController(p, e.target.value as any)}>
                <option value="human">Human</option><option value="bot">Bot</option>
              </select>
            </div>
          ))}
        </div>
        <button className="danger" onClick={() => { if (confirm("Abandon this game and start a new one?")) quit(); }}>New game…</button>
        <button onClick={() => setSheet("rules")}>Rulebook</button>
        <Watch3dToggle />
        <SoloShareSwitch />
        <TechList game={game} />
      </Drawer>}
      {battleLoc && game.phase === "combat" && (
        <BattleModal key={battleLoc} game={game} loc={battleLoc} act={act} defenderHuman={(() => { const d = hostileAt(game, battleLoc, powerTeam(game.active))[0]; return !!d && d.owner !== "N" && session.controllers[d.owner as PowerId] === "human"; })()}
          onClose={() => setBattleLoc(null)} onNext={() => { const p = pendingBattles(game).filter((l) => l !== battleLoc); setBattleLoc(p[0] ?? null); }} />
      )}
      {advanceAsk && <ConfirmAdvance ask={advanceAsk} onConfirm={doEndPhase} onCancel={() => setAdvanceAsk(null)} />}
      {showAsk && session.id && <SoloSharePrompt key={String(askOpen)} warId={session.id} onClose={() => setAskOpen(false)} />}
      <Combat3DHost game={game} controllers={session.controllers} />
      {researchShow && <ResearchModal r={researchShow} onClose={() => setResearchShow(null)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
      <LiveRegion />
      {remote?.offline && <div className="offlinebar" role="alert">
        <span><b>You're offline.</b> Your {(remote.pending ?? 0) > 1 ? `last ${remote.pending} orders weren't` : "move wasn't"} sent. Reconnect, then try again.</span>
        <button className="primary" onClick={remote.offline.retry}>Retry</button>
      </div>}
      <button className="fab" onClick={() => setSheet(sheet === "panel" ? null : "panel")}>{sheet === "panel" ? "Map" : "Panel"}</button>
    </div>
  );
}

/** A side drawer (a bottom sheet on phones). `modal` drawers (settings, rulebook, war report) dim the map and trap focus
 * like every dialog (a11y/modal.ts); the diary and chat stay non-modal so the map can be used beside them. Both kinds take
 * focus on open, close on Escape and hand focus back to the button that opened them. */
export function Drawer({ title, onClose, children, wide, modal, className = "" }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; modal?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null), headId = useId();
  const body = <div ref={box} tabIndex={-1} role="dialog" aria-modal={modal || undefined} aria-labelledby={headId} className={`drawer ${wide ? "wide" : ""} ${className}`}
    onKeyDown={modal ? undefined : (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
    <div className="dh"><b id={headId}>{title}</b><button onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}>✕</button></div><div className="db">{children}</div></div>;
  return modal ? <ModalDrawer box={box} onClose={onClose}>{body}</ModalDrawer> : <NonModal box={box}>{body}</NonModal>;
}
function ModalDrawer({ box, onClose, children }: { box: React.RefObject<HTMLDivElement | null>; onClose: () => void; children: React.ReactNode }) {
  useModal(box, { onEscape: onClose, fallback: menuButton });
  return <div className="drawerscrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>{children}</div>;
}
function NonModal({ box, children }: { box: React.RefObject<HTMLDivElement | null>; children: React.ReactNode }) {
  useEffect(() => {
    const a = document.activeElement as HTMLElement | null, opener = a && a !== document.body ? a : null, el = box.current;
    el?.focus({ preventScroll: true });
    return () => { if (el?.contains(document.activeElement) || document.activeElement === document.body) (opener?.isConnected ? opener : menuButton())?.focus(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{children}</>;
}
/** The header control that opens the drawers (the gear, or the More menu where the gear is hidden): where focus goes back when the opener is gone. */
const menuButton = () => [...document.querySelectorAll<HTMLElement>('.menu button[aria-label="Settings and new game"], .menu button[aria-label="More"]')].find((b) => b.offsetParent !== null) ?? null;
function TechList({ game }: { game: GameState }) {
  return <div className="tech"><h3>Breakthroughs</h3>
    {POWERS.map((p) => <div key={p}><i style={{ background: powerColor(p) }} /> {RULES.factions[p].name}: {game.tech[p].length ? game.tech[p].join(", ").replace(/_/g, " ") : "—"}</div>)}</div>;
}

function Winner({ game, warId, onNew, onReport, onAskShare }: { game: GameState; warId?: string; onNew: () => void; onReport?: () => void; onAskShare?: { warId: string; open: () => void } }) {
  const [view, setView] = useState(false);
  const w = warId ? loadProfile().wars.find((x) => x.id === warId) : undefined; // this war's own report only (hotseat wars have none)
  return <section className="phase win"><h2>{game.winner === "draw" ? "A draw" : `${game.winner} win!`}</h2><p>{game.winReason}</p>
    {w?.html && <button onClick={() => setView(true)}>Final war report</button>}
    {onReport && <button onClick={onReport}>War report</button>}
    <button className="primary" onClick={onNew}>New game</button>
    {onAskShare && <SoloShareReminder warId={onAskShare.warId} onOpen={onAskShare.open} />}
    {view && w?.html && <ReportViewer html={w.html} title={`${RULES.factions[w.power].name} war report`} onClose={() => setView(false)} />}
  </section>;
}

function Report({ r }: { r: NonNullable<GameState["lastReport"]> }) {
  return <section className="report"><h3>Last battle · {nm(r.loc)}</h3>{r.lines.slice(-6).map((l, i) => <div key={i}>{l}</div>)}{r.history?.length ? <div className="losssum"><LossLine l={battleLoss(r.history).att} title="Attacker" /><LossLine l={battleLoss(r.history).def} title="Defender" /><LuckLine l={battleLuck(r.history).att} title="Attacker" /><LuckLine l={battleLuck(r.history).def} title="Defender" /></div> : null}</section>;
}

/** A unit miniature in the owner's colour (the shared piece art lives in the map's <defs>). */
function Piece({ owner, type, size }: { owner: PowerId; type: UnitType; size: number }) {
  const w = PIECE_W[type];
  return <svg className="piece" viewBox={`0 0 ${w} ${PIECE_H}`} width={size * w / PIECE_H} height={size} style={{ color: powerColor(owner) }} aria-hidden><use href={`#pc-${type}`} /></svg>;
}

function Pips({ left, of }: { left: number; of: number }) {
  return <span className="pips" aria-label={`${left} of ${of} left`}><span className="pipdots" aria-hidden>{Array.from({ length: Math.min(of, 12) }, (_, i) => <i key={i} className={i < left ? "f" : ""} />)}</span><span className="cap">{left} of {of} left</span></span>;
}

function PhaseControls({ game, act, endPhase, busy, deployUnit, build, setBuild, setDeployUnit, selected, setSelected, say, openBattle }: {
  game: GameState; openBattle: (l: string) => void; act: (a: Action) => boolean; endPhase: () => void; /** an advance is on its way to the server */ busy?: boolean; deployUnit: UnitType | null; build: boolean; setBuild: (b: boolean) => void;
  setDeployUnit: (u: UnitType | null) => void; selected: string | null; setSelected: (s: string | null) => void; say: (m: string) => void;
}) {
  const p = game.active;
  if (game.phase === "research") {
    const c = researchCost(game, p);
    return <div className="row">{[0, 1, 2, 3].map((n) => (
      <button key={n} disabled={n * c > game.credits[p]} {...busyAttrs(busy)} onClick={() => act({ type: "research", attempts: n })}>{n === 0 ? "Skip" : <>{n} try · {n * c}<Coin /></>}</button>
    ))}</div>;
  }
  if (game.phase === "purchase") {
    const cap = deployCapacity(game, p), room = purchaseRoom(game, p);
    const counts = (t: UnitType) => game.reserve[p].filter((x) => x === t).length;
    return <>
      <div className="note">Bought {game.reserve[p].length} of {cap} · {room} more can be deployed</div>
      <div className="shop">{UNIT_ORDER.map((t) => {
        const d = def(t), cost = unitCost(game, p, t);
        return <div key={t} className="shoprow">
          <span className="un">{label(t)}</span>
          <span className="st" title="Cost · attack / defence · movement">{cost}<Coin /> · att {d.atk} · def {d.def_} · move {d.move}{d.hp > 1 ? " · takes 2 hits" : ""}{cost > game.credits[p] ? ` · need ${cost - game.credits[p]} more` : ""}</span>
          <button disabled={!counts(t)} aria-label={`Buy one less ${label(t)}`} onClick={() => act({ type: "unbuy", unit: t, n: 1 })}>−</button>
          <b>{counts(t)}</b>
          <button disabled={cost > game.credits[p] || room < 1} title={room < 1 ? "Your facilities can't deploy any more units this turn" : undefined} aria-label={`Buy one ${label(t)}`} onClick={() => act({ type: "buy", unit: t, n: 1 })}>+</button>
        </div>;
      })}</div>
      <div className="industry">
        <h5>Industrial facilities</h5>
        {Object.keys(facilityMap(game)).filter((h) => game.owners[h] === p).map((h) => {
          const dmg = facilityDamage(game, h), max = facilityMax(game, h), now = hubCapacity(game, h);
          const held = game.heldHubs.includes(h);
          return <div key={h} className="facrow">
            <span>{nm(h)}{held ? "" : " · new"}</span>
            <span className={`cap ${dmg ? "hurt" : ""}`}>{now}/{max}{dmg ? ` · ${dmg} damage` : ""}</span>
            {dmg > 0 ? <button disabled={game.credits[p] < 1} onClick={() => act({ type: "repair", at: h, points: Math.min(dmg, game.credits[p]) })}>Repair {Math.min(dmg, game.credits[p])} · {Math.min(dmg, game.credits[p])}<Coin /></button> : <span />}
          </div>;
        })}
        <button className={build ? "on" : ""} disabled={!build && game.credits[p] < FACILITY_COST} onClick={() => setBuild(!build)}>{build ? "Cancel — tap a territory" : <>Build a facility · {FACILITY_COST}<Coin /></>}</button>
      </div>
      <button className="primary" {...busyAttrs(busy)} onClick={() => { setBuild(false); endPhase(); }}>Done buying</button>
    </>;
  }
  if (game.phase === "combat") {
    const pend = pendingBattles(game);
    const bombers = game.units.filter((u) => u.owner === p && u.type === "bomber" && !isSea(u.loc) && hasFacility(game, u.loc) && game.owners[u.loc] !== "N" && powerTeam(game.owners[u.loc] as PowerId) !== powerTeam(p) && !u.raiding);
    return <>
      {(game.raidLog ?? []).map((r, i) => <div key={i} className={`note raidrep ${r.shotDown ? "lost" : ""}`}>
        <b>✈ Bombing raid on {nm(r.loc)}</b>
        <div>{r.aaRoll !== undefined && <>Anti-air rolled {r.aaRoll} (needs ≤{r.aaNeed}): {r.shotDown ? "bomber shot down." : "missed. "}</>}{!r.shotDown && <>Bombs: d6 = {r.dice} → {r.damage} damage. Capacity now {r.capacity}/{r.max}.</>}</div>
      </div>)}
      {!pend.length && <div className="note">No battles pending.</div>}
      {pend.map((loc) => <BattleRow key={loc} game={game} loc={loc} open={() => openBattle(loc)} />)}
      {bombardChoices(game).map((c) => <div key={c.shipId} className="note">
        <div>⚓ {c.type} in {nm(c.at)} can shell only one landing. Choose which, before any battle is fought:</div>
        <div className="row">{c.options.map((l) => <button key={l} className={c.pick === l ? "on" : ""} onClick={() => act({ type: "bombardTarget", shipId: c.shipId, loc: l })}>{nm(l)}</button>)}</div>
      </div>)}
      {bombers.map((b) => <button key={b.id} onClick={() => act({ type: "raid", unitId: b.id })}>Bombing raid on the facility at {nm(b.loc)}</button>)}
      <button className="primary" {...busyAttrs(busy)} onClick={endPhase} disabled={pend.length > 0}>{pend.length ? "Resolve battles first" : "Continue"}</button>
    </>;
  }
  if (game.phase === "deploy") {
    const types = [...new Set(game.reserve[p])];
    const chosen = deployUnit && game.reserve[p].includes(deployUnit) ? deployUnit : null;
    const place = (hub: string, sea?: string) => { if (chosen && act({ type: "deploy", unit: chosen, at: hub, sea })) setSelected(sea ?? hub); };
    const opts = chosen ? deployOptions(game, chosen) : [];
    return <>
      {!types.length && <div className="note">Nothing in reserve.</div>}
      <div className="dtypes">{types.map((t) => {
        const n = game.reserve[p].filter((x) => x === t).length, on = chosen === t;
        return <button key={t} className={"dtype" + (on ? " on" : "")} aria-pressed={on} onClick={() => setDeployUnit(on ? null : t)}>
          <span className="dcheck" aria-hidden>{on ? "✓" : ""}</span>
          <Piece owner={p} type={t} size={30} />
          <b>{label(t)}</b><span className="dn">×{n}</span>
        </button>;
      })}</div>
      {chosen && <div className="dsel"><Piece owner={p} type={chosen} size={26} /><div><b>Deploying {label(chosen)}</b><small>{game.reserve[p].filter((x) => x === chosen).length} left in reserve</small></div></div>}
      {chosen && <div className="dlist" role="list">{opts.map((o) => <div key={o.hub} role="listitem" className={"dopt" + (o.ok ? "" : " off")}>
        {def(chosen).dom === "sea"
          ? <>
            <div className="dhead"><span className="dname">{o.name}</span><Pips left={o.left} of={o.of} /></div>
            {o.ok || o.seas.length
              ? <div className="dseas">{o.seas.map((z) => <button key={z.id} disabled={!o.ok || !z.ok} title={z.reason ?? undefined} onClick={() => place(o.hub, z.id)}>⚓ {z.name}{z.reason ? <i> · {z.reason}</i> : null}</button>)}</div> : null}
            {o.reason && <div className="dwhy">{o.reason}</div>}
          </>
          : <>
            <button className="dplace" disabled={!o.ok} onClick={() => place(o.hub)}>
              <span className="dname">{o.name}</span>
              {o.ok ? <Pips left={o.left} of={o.of} /> : <span className="dwhy">{o.reason}</span>}
              <span className="dgo" aria-hidden>{o.ok ? "Place ›" : ""}</span>
            </button>
            {o.seas.length > 0 && <div className="dseas">{o.seas.map((z) => <button key={z.id} disabled={!o.ok || !z.ok} title={z.reason ?? undefined} onClick={() => place(o.hub, z.id)}>⚓ On a carrier in {z.name}{z.reason ? <i> · {z.reason}</i> : null}</button>)}</div>}
          </>}
      </div>)}{!opts.length && <div className="note">You own no industrial facilities.</div>}</div>}
      {types.length > 0 && !chosen && <div className="industry"><h5>Capacity left</h5>{game.heldHubs.map((h) => <div key={h} className="facrow"><span>{nm(h)}</span><span className="cap">{Math.max(0, hubCapacity(game, h) - (game.deployed[h] ?? 0))} of {hubCapacity(game, h)}</span><span /></div>)}</div>}
      <button className="primary" {...busyAttrs(busy)} onClick={endPhase}>End turn</button>
    </>;
  }
  return <FinishMoves game={game} endPhase={endPhase} busy={busy} label={game.phase === "combat_move" ? "Go to combat" : "Finish moves"} />;
  void say; void selected;
}

function BattleRow({ game, loc, open }: { game: GameState; loc: string; open: () => void }) {
  const { atk, dfn } = battleSides(game, loc);
  const sim = useSim(game, loc, 120);
  const tally = (us: Unit[]) => Object.entries(us.reduce<Record<string, number>>((a, u) => ((a[u.type] = (a[u.type] ?? 0) + 1), a), {}))
    .map(([t, n]) => `${n} ${unitAbbr[t]}`).join(" ");
  return <div className="battle" onClick={open}>
    <b>{nm(loc)}</b>
    <div className="vs"><span className="a">{tally(atk)}</span><span>vs</span><span className="d">{tally(dfn)}</span></div>
    {sim && <div className="odds"><div style={{ width: `${Math.round(sim.win * 100)}%` }} /><span>{Math.round(sim.win * 100)}% win</span></div>}
    <button className="primary" onClick={open}>Open battle</button>
  </div>;
}

function PlanCard({ game, picked, to, act, done, cancel }: { game: GameState; picked: string[]; to: string; act: (a: Action) => boolean; done: () => void; cancel: () => void }) {
  const units = useMemo(() => game.units.filter((u) => picked.includes(u.id)), [game, picked]);
  const key = units.map((u) => u.type).sort().join(",");
  const [order, setOrder] = useState<UnitType[]>(() => defaultLossOrder(game.policy));
  useEffect(() => { setOrder(defaultLossOrder(game.policy)); }, [key, to, game.policy.attOrder]);
  const from = units[0]?.loc ?? "";
  const hypo = useMemo(() => { try { return apply(game, { type: "move", unitIds: picked, to, lossOrder: order }); } catch { return null; } }, [game, picked, to, order]);
  const sim = useSim(hypo ?? game, to, 250);
  const raidOk = game.phase === "combat_move" && canRaid(game, units, to);
  const fightOk = isAttackMove(game, units, to);
  const [mission, setMission] = useState<"raid" | "attack">(raidOk ? "raid" : "attack");
  useEffect(() => { setMission(raidOk ? "raid" : "attack"); }, [raidOk, to]);
  if (raidOk && mission === "raid") {
    const guns = hostileAt(game, to, powerTeam(game.active)).filter((x) => x.type === "aa_gun" || x.type === "mobile_aa_gun").length;
    const dmg = facilityDamage(game, to), max = facilityMax(game, to);
    return <section className="plan raid">
      <h3>Bombers over {nm(to)}</h3>
      {fightOk && <div className="row mission"><button className="on">Bombing raid on the facility</button><button onClick={() => setMission("attack")}>Attack the defenders</button></div>}
      <p className="note">Strategic bombing raid on the industrial facility at {nm(to)} (capacity {hubCapacity(game, to)}/{max}{dmg ? `, ${dmg} damage already` : ""}).</p>
      <p className="note">{guns ? `⚠ ${guns} anti-air gun${guns > 1 ? "s defend" : " defends"} it: each raider is shot down on a 1–4 before it can bomb.` : "No anti-air guns there: the raid is safe from flak."}</p>
      <div className="row"><button className="primary" onClick={() => { if (act({ type: "move", unitIds: picked, to, raid: true })) done(); }}>Launch bombing raid</button><button onClick={cancel}>Cancel</button></div>
    </section>;
  }
  return <section className="plan">
    {raidOk && <div className="row mission"><button onClick={() => setMission("raid")}>Bombing raid on the facility</button><button className="on">Attack the defenders</button></div>}
    <h3>Plan attack on {nm(to)}</h3>
    {landsAfterSeaBattle(game, units) && <p className="note">⚓ Enemy ships hold {nm(from)}. The sea battle is fought first; the troops land only if you win it, and the transports and everything aboard sink if you lose.</p>}
    {raidNeedsSoloBombers(game, units, to) && <p className="note">✈ Want to bomb the facility instead? Bombers raid only when sent on their own: send the bombers separately to choose a bombing raid.</p>}
    <LossOrderEditor units={units} order={order} onChange={setOrder} title={`Army from ${nm(from)}`} />
    {hypo ? <BattleCalc game={hypo} loc={to} act={act} sim={sim} /> : <div className="note">That attack isn't legal.</div>}
    <div className="row"><button className="primary" disabled={!hypo} onClick={() => { if (act({ type: "move", unitIds: picked, to, lossOrder: order })) done(); }}>Confirm attack</button><button onClick={cancel}>Cancel</button></div>
  </section>;
}

function useWide() {
  const q = "(min-width: 801px)";
  const [w, setW] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q), f = () => setW(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return w;
}

/** Panel-closed move controls: tap a stack to add one, the minus to take one back, then tap a destination on the map. */
function MoveTray({ game, session, cancelAt, loc, picked, setPicked, onClose, onOrders, onUndo, canUndo, endPhase, endLabel, busy, dest }: {
  game: GameState; session: Session; cancelAt?: (i: number | number[]) => boolean; loc: string | null; endPhase: () => void; endLabel: string; busy?: boolean; picked: string[]; setPicked: (p: string[]) => void; onClose: () => void; onOrders: () => void; onUndo: () => void; canUndo: boolean;
  /** The "Move to" list, for choosing a destination without the map. */ dest?: React.ReactNode;
}) {
  const groups = new Map<string, Unit[]>();
  for (const u of game.units) {
    if (!loc || u.loc !== loc || u.owner !== game.active) continue;
    if (!(u.moves > 0 || (u.loadedOn && def(u.type).dom === "land"))) continue;
    if (u.loadedOn && def(u.type).dom !== "land") continue;
    const k = stackKey(game, u);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(u);
  }
  const stacks = [...groups.values()].sort((a, b) => UNIT_ORDER.indexOf(a[0]!.type) - UNIT_ORDER.indexOf(b[0]!.type));
  const bump = (g: Unit[], d: number) => {
    const ids = g.map((u) => u.id);
    const cur = picked.filter((id) => ids.includes(id));
    const base = picked.filter((id) => !ids.includes(id) && game.units.find((u) => u.id === id)?.loc === loc);
    setPicked([...base, ...ids.slice(0, Math.max(0, Math.min(ids.length, cur.length + d)))]);
  };
  // Orders already given that start or end in the selected place, so they can be cancelled here too.
  const here = loc ? plannedOrders(session.history, session.acts ?? [], game.phase, game).filter((o) => o.act.type === "move" && (o.act.to === loc || o.units[0]?.loc === loc)) : [];
  const into = here.filter((o) => o.attack === loc);
  return (
    <div className="movetray" role="group" aria-label="Move units">
      <div className="mthead">
        <b>{picked.length ? `${picked.length} picked · tap a destination` : loc ? (stacks.length ? `${nm(loc)} · tap units to pick` : `${nm(loc)} · nothing can move`) : "Tap a territory to pick units"}</b>
        <span className="mtbtns">
          {stacks.length > 0 && <button onClick={() => setPicked(stacks.flat().map((u) => u.id))}>All</button>}
          {picked.length > 0 && <button onClick={() => setPicked([])}>Clear</button>}
          {canUndo && <button onClick={onUndo} aria-label="Undo last order" title="Undo last order">↶</button>}
          <button onClick={onOrders} title="Show the orders panel">Orders ▸</button>
          {loc && <button onClick={onClose} aria-label="Close" title="Close">✕</button>}
          <FinishMoves game={game} endPhase={endPhase} label={endLabel} busy={busy} />
        </span>
      </div>
      {dest}
      {here.length > 0 && picked.length === 0 && (
        <div className="mtorders">
          <div className="mtohead"><b>Orders here</b>{cancelAt && here.length > 1 && <button className="cancelall" onClick={() => cancelAt(here.map((o) => o.index))}>Cancel all {here.length}</button>}{cancelAt && into.length > 1 && into.length < here.length && <button className="cancelall" onClick={() => cancelAt(into.map((o) => o.index))}>Cancel the {into.length} attacks here</button>}</div>
          {here.map((o) => { const d = describeOrder(o); return <div key={o.index} className="mtorow"><span>{d.text}<em> {d.sub}</em></span>{cancelAt && <button aria-label={`Cancel: ${d.text}, ${d.sub}`} onClick={() => cancelAt(o.index)}>×</button>}</div>; })}
        </div>
      )}
      {stacks.length > 0 && <div className="mtstacks">
        {stacks.map((g) => {
          const sel = g.filter((u) => picked.includes(u.id)).length, u = g[0]!, d = def(u.type);
          return (
            <div key={stackKey(game, u)} className={`mtile ${sel ? "on" : ""}`}>
              <button className="mtmain" onClick={() => bump(g, 1)} disabled={sel >= g.length} aria-label={`Add one ${label(u.type)}`}>
                <Piece owner={u.owner as PowerId} type={u.type} size={26} />
                <span className="mtn">{label(u.type)}</span>
                <small>{d.atk}/{d.def_} · move {u.moves}</small>
                <b>{sel}/{g.length}</b>
              </button>
              {sel > 0 && <button className="mtminus" onClick={() => bump(g, -1)} aria-label={`Remove one ${label(u.type)}`}>−</button>}
            </div>
          );
        })}
      </div>}
    </div>
  );
}

function LocationCard({ game, loc, human, picked, setPicked, mode, setMode, act }: {
  game: GameState; loc: string; human: boolean; picked: string[]; setPicked: (p: string[]) => void;
  mode: "move" | "uk"; setMode: (m: "move" | "uk") => void; act: (a: Action) => boolean;
}) {
  const reg = RULES.regions[loc];
  const here = game.units.filter((u) => u.loc === loc && !(u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)));
  const mine = (u: Unit) => u.owner === game.active;
  const canMove = human && (game.phase === "combat_move" || game.phase === "noncombat" || (game.phase === "combat"));
  const groups = new Map<string, Unit[]>();
  for (const u of here) {
    const key = stackKey(game, u);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(u);
  }
  const sorted = [...groups.values()].sort((a, b) => (a[0]!.owner === game.active ? -1 : 1) - (b[0]!.owner === game.active ? -1 : 1) || UNIT_ORDER.indexOf(a[0]!.type) - UNIT_ORDER.indexOf(b[0]!.type));
  const pickedHere = (g: Unit[]) => g.filter((u) => picked.includes(u.id)).length;
  const bump = (g: Unit[], d: number) => {
    const ids = g.map((u) => u.id);
    const cur = picked.filter((id) => ids.includes(id));
    const rest = picked.filter((id) => !ids.includes(id));
    // all selected units must share a location
    const base = rest.filter((id) => game.units.find((u) => u.id === id)?.loc === loc);
    const n = Math.max(0, Math.min(ids.length, cur.length + d));
    setPicked([...base, ...ids.slice(0, n)]);
  };
  const movable = (g: Unit[]) => mine(g[0]!) && canMove && (g[0]!.moves > 0 || (g[0]!.loadedOn && def(g[0]!.type).dom === "land"));
  const autos = canMove && isSea(loc) ? here.filter((u) => mine(u) && u.type === "transport").flatMap((u) => autoLoadOptions(game, u.id)) : [];
  const allMovable = sorted.filter(movable).flat().filter((u) => !(u.loadedOn && def(u.type).dom !== "land") && !(u.loadedOn && def(u.type).dom === "air" ? false : false));
  return <section className="loc">
    <h3 style={{ ["--c" as string]: powerColor((game.owners[loc] ?? "N") as PowerId | "N") }}>
      {reg ? nm(loc) : seaName(loc)}
      {reg && <small>{game.owners[loc] === "N" ? "Neutral" : RULES.factions[game.owners[loc] as PowerId].name} · income {reg.income}{reg.vp ? " · ★ victory point" : ""}{hasFacility(game, loc) ? ` · industrial facility ${hubCapacity(game, loc)}/${facilityMax(game, loc)}${facilityDamage(game, loc) ? ` (${facilityDamage(game, loc)} damage)` : ""}` : ""} · {reg.terrain}</small>}
      {!reg && <small>Sea zone{isIceZone(loc) && game.toggles.arctic_winter !== false ? (arcticFrozen(game) ? " · ❄ frozen: ships cannot enter until spring; ships here cannot attack, are easier for aircraft to hit, and must sail out or be lost" : arcticFreezesNext(game) ? " · open now, freezes next round" : " · open to ships") : ""}</small>}
    {reg?.closed && <div className="note barriernote">⛰ Sealed desert: no land unit can enter, cross or land here. Aircraft may fly over but cannot stop.</div>}
    {reg && game.toggles.impassable_borders !== false && RULES.impassable.filter((b) => b.link.includes(loc)).map((b) => <div key={b.name} className="note barriernote">⛰ {b.name}: no land route to {nm(b.link[0] === loc ? b.link[1] : b.link[0])}. Aircraft may cross.</div>)}
    </h3>
    {!sorted.length && <div className="note">No units.</div>}
    {zonePowerLines(game, here).map((l) => <div key={l} className="note zpower"><b>{l}</b></div>)}
    {sorted.map((g, i) => {
      const u = g[0]!, d = def(u.type);
      const sel = pickedHere(g);
      const m = movable(g);
      return <div key={i} className={`urow ${mine(u) ? "mine" : "other"}`}>
        <Piece owner={u.owner as PowerId} type={u.type} size={22} />
        <span className="un">{(u.type === "transport" || u.type === "carrier") && cargoText(game, u) ? `${label(u.type)}: ${cargoText(game, u)}` : `${g.length}× ${label(u.type)}`}{u.dmg ? " (damaged)" : ""}
          {!mine(u) && <em className="own"> · {u.owner === "N" ? "Neutral" : RULES.factions[u.owner as PowerId].name}</em>}
          {(() => { const c = u.loadedOn ? game.units.find((x) => x.id === u.loadedOn) : null; return c ? <em className="own"> · aboard {c.owner === u.owner ? "own" : RULES.factions[c.owner as PowerId].name} {label(c.type).toLowerCase()}{mine(u) && u.landPlan ? ` · will land in ${RULES.regions[u.landPlan]?.name ?? u.landPlan} if the sea battle is won (sinks if lost)` : mine(u) ? (game.phase === "combat" || game.phase === "noncombat" || game.phase === "combat_move" ? " · can disembark now" : "") : ` · stays aboard until ${RULES.factions[u.owner as PowerId]?.name ?? "its owner"}'s turn`}</em> : null; })()}
          {(() => { const cg = (u.type === "transport" || u.type === "carrier") ? here.filter((x) => x.loadedOn === u.id && x.owner !== u.owner) : []; return cg.length ? <em className="own"> · carrying {cg.length} allied {cg.length > 1 ? "units" : "unit"} ({[...new Set(cg.map((x) => RULES.factions[x.owner as PowerId].name))].join(", ")})</em> : null; })()}
        </span>
        <span className="st">{d.atk}/{d.def_}{mine(u) ? ` · move ${u.moves}/${maxMoves(game, u)}` : ` · range ${d.move}`}</span>
        {m ? <span className="step">
          <button onClick={() => bump(g, -1)} disabled={!sel} aria-label={`Pick one fewer ${label(u.type)}`}>−</button><b aria-label={`${sel} of ${g.length} ${label(u.type)} picked`}>{sel}</b><button onClick={() => bump(g, 1)} disabled={sel >= g.length} aria-label={`Pick one more ${label(u.type)}`}>+</button>
        </span> : null}
      </div>;
    })}
    {autos.length > 0 && (
      <div className="autoload">
        <h4>⚓ Auto-load transport{autos.length > 1 ? " — choose what to load" : ""}</h4>
        {autos.map((o) => (
          <button key={o.transportId + o.id} onClick={() => { for (const a of autoLoadActions(o, game)) if (!act(a)) break; }}>
            Load {o.text}<em>{o.parts.length > 1 ? `calls at ${o.parts.length} shores` : `from ${o.fromName}`}{o.cost > 0 ? ` · costs ${o.cost} movement` : ""}</em>
          </button>
        ))}

      </div>
    )}
    {canMove && allMovable.length > 0 && (
      <div className="row">
        <button onClick={() => setPicked(allMovable.map((u) => u.id))}>Select all</button>
        <button onClick={() => setPicked([])} disabled={!picked.length}>Clear</button>
        {game.active === "B" && game.toggles.power_abilities && game.phase === "noncombat" && !game.ukSeaUsed && picked.length === 1 && (
          <button className={mode === "uk" ? "on" : ""} onClick={() => setMode(mode === "uk" ? "move" : "uk")}>Imperial shipping</button>
        )}
      </div>
    )}
    {picked.length > 0 && <div className="note">{picked.length} selected</div>}
    {unitsAt(game, loc).length === 0 && hostileAt(game, loc, powerTeam(game.active)).length === 0 && null}
  </section>;
}

/** About / AI use disclosure. Keep the wording in step with AboutView.swift (iOS). */
const ABOUT_EMAIL = "support@irontide1942.com";
function AboutPanel({ onClose }: { onClose: () => void }) {
  // Modal (a11y/modal.ts): focus starts on the heading so a screen reader reads from the top; Escape closes; focus returns to the About button.
  const box = useRef<HTMLDivElement>(null), head = useRef<HTMLHeadingElement>(null), headId = useId();
  useModal(box, { onEscape: onClose, initial: head });
  return <div onClick={onClose}
    style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 16 }}>
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={headId} onClick={(e) => e.stopPropagation()} style={{ background: "#1b1a17", border: "1px solid #c9a227", borderRadius: 10, padding: 20, maxWidth: 560, maxHeight: "90vh", overflowY: "auto", lineHeight: 1.5 }}>
      <h2 ref={head} id={headId} tabIndex={-1} style={{ marginTop: 0 }}>About this game and AI use</h2>
      <p>I built Iron Tide with Claude, an AI assistant made by Anthropic. I am a hobbyist war strategy gamer, and I have played video and board strategy games for more than 20 years, including Axis &amp; Allies, Stellaris, the Total War series, Age of Empires II and IV, and countless tabletop games.</p>
      <p>I used AI because I am one person making this in my spare time. I have put real thought and care into the mechanics and the balance, and I believe long-time players of tabletop grand strategy games will find it compelling.</p>
      <p>Feedback is welcome. Email me at <a href={`mailto:${ABOUT_EMAIL}`}>{ABOUT_EMAIL}</a>.</p>
      <p>How Iron Tide handles your data: <PrivacyLink />.</p>
      <p>Playing online with other people: <CommunityLink />. To report a player, email <ReportEmailLink />.</p>
      <p className="note" style={{ fontSize: 12, opacity: 0.7 }}>The games named above are my influences. Iron Tide is an original game and is not affiliated with them.</p>
      <button className="primary" onClick={onClose}>Close</button>
    </div>
  </div>;
}

function Setup({ cfg, setCfg, onStart, resume, onOnline }: { cfg: NewGameConfig; setCfg: (c: NewGameConfig) => void; onStart: () => void; resume?: { label: string; go: () => void }; onOnline?: () => void }) {
  const [openInfo, setOpenInfo] = useState<string | null>(null);
  const [openAbility, setOpenAbility] = useState<PowerId | null>(null);
  const newGame = useRef<HTMLDivElement>(null);
  const [about, setAbout] = useState(false);
  const [signedOut, setSignedOut] = useState(0); // re-render the profile card's wording after signing out
  // Start shows "Setting up the war…" at once; the game is created after the browser has painted it.
  const [starting, setStarting] = useState(false);
  const start = () => { if (starting) return; setStarting(true); requestAnimationFrame(() => setTimeout(onStart, 0)); };
  const tg = (k: OptionKey) => {
    const o = OPTION_INFO.find((x) => x.key === k)!;
    return (
      <div key={k} className="optrow">
        <label className="chk"><input type="checkbox" checked={cfg.toggles[k]} onChange={(e) => setCfg({ ...cfg, toggles: { ...cfg.toggles, [k]: e.target.checked } })} /> {o.label}</label>
        <button type="button" className="info" aria-label={`About ${o.label}`} aria-expanded={openInfo === k} title={o.text} onClick={() => setOpenInfo(openInfo === k ? null : k)}>i</button>
        {openInfo === k && <p className="infotext">{o.text}</p>}
      </div>
    );
  };
  return <div className="setup">
    {about && <AboutPanel onClose={() => setAbout(false)} />}
    <h1>IRON TIDE <button type="button" className="info" aria-label="About and AI use" title="About and AI use" onClick={() => setAbout(true)} style={{ verticalAlign: "middle" }}>About / AI use</button></h1>
    {resume && <section className="resumecard" aria-label="Game in progress">
      <div><small>Game in progress (saved)</small><b>{resume.label}</b></div>
      <div className="row">
        <button className="primary big" onClick={resume.go} autoFocus>Resume game</button>
        <button type="button" onClick={() => newGame.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>New local game ↓</button>
      </div>
    </section>}
    <div className="row acctrow">{onOnline && <button type="button" onClick={onOnline}>← Online games</button>}<AccountEntry onSignedOut={() => setSignedOut((n) => n + 1)} /></div>
    {staleSave && <div className="note" style={{ border: "1px solid #c9a227", padding: 10, borderRadius: 6, margin: "8px 0" }}><b>Your saved game is from an older version.</b> Rules and starting fleets have changed (new carriers, map and unit updates), so it can't be resumed. Start a new game with the latest rules below.</div>}
    <p className="sub">Five powers. One world. Hold {RULES.toggles.victory_vp} of thirteen victory points to win.</p>
    <div ref={newGame} className="newgame">{resume && <h2 className="sect">New local game</h2>}</div>
    <div className="players">{POWERS.map((p) => (
      <div key={p} className="prow">
        <i style={{ background: powerColor(p) }} /><span className="pname">{RULES.factions[p].name}<small> {RULES.factions[p].team}</small></span>
        <select value={cfg.controllers[p]} aria-label={`${RULES.factions[p].name}: human or bot`} onChange={(e) => setCfg({ ...cfg, controllers: { ...cfg.controllers, [p]: e.target.value as any } })}>
          <option value="human">Human</option><option value="bot">Bot</option>
        </select>
        {cfg.toggles.power_abilities && (
          <button type="button" className={`ability ${openAbility === p ? "open" : ""}`} aria-expanded={openAbility === p} onClick={() => setOpenAbility(openAbility === p ? null : p)}
            title={openAbility === p ? "Show less" : "Show the full ability"}>
            <span className="abtext"><b>{POWER_ABILITIES[p].name}.</b> {POWER_ABILITIES[p].text}</span><span className="abmore">{openAbility === p ? "Less" : "More"}</span>
          </button>)}
      </div>))}</div>
    <div className="toggles">
      {OPTION_INFO.map((o) => tg(o.key))}
      <SoloShareSwitch />
    </div>
    <div className="row wrap">
      <button disabled={starting} onClick={() => setCfg({ ...cfg, controllers: Object.fromEntries(POWERS.map((p) => [p, "human"])) as any })}>Hotseat (all human)</button>
      <button disabled={starting} onClick={() => setCfg({ ...cfg, controllers: { ...cfg.controllers, ...Object.fromEntries(POWERS.filter((p) => p !== "G").map((p) => [p, "bot"])) } as any })}>Solo as Germany</button>
    </div>
    {/* pinned to the bottom of the window while the options scroll, so Start is always in reach (iOS: SetupView's footer) */}
    <div className="startbar" aria-live="polite">
      <button className="primary big" onClick={start} disabled={starting} aria-busy={starting || undefined}>
        {starting ? <><span className="spin" aria-hidden /> Setting up the war…</> : resume ? "Start new game" : "Start game"}
      </button>
    </div>
    <ProfileCard key={signedOut} />
  </div>;
}

function Watch3dToggle() {
  const [on, setOn] = useState(watching3d);
  const [view, setView] = useState<BattleView>(getBattleView);
  const [dice, setDice] = useState(getAnimatedDice);
  return <div className="note" style={{ display: "flex", gap: 12, alignItems: "center", margin: "8px 0", flexWrap: "wrap" }}>
    <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); try { localStorage.setItem(watch3dKey, e.target.checked ? "1" : "0"); } catch { /* ignore */ } }} /> Play battle scenes
    </label>
    {ENABLE_3D_BATTLES &&     <label style={{ display: "flex", gap: 6, alignItems: "center" }}>Battle view
      <select value={view} onChange={(e) => { const v = e.target.value as BattleView; setView(v); setBattleView(v); }}>
        <option value="2d">Top-down board (2D)</option><option value="3d">Cinematic (3D)</option>
      </select>
    </label>}
    <label style={{ display: "flex", gap: 8, alignItems: "center" }} title="Dice tumble on the board, weakest attacker and defender first, and land as each shot is fired">
      <input type="checkbox" checked={dice} onChange={(e) => { setDice(e.target.checked); setAnimatedDice(e.target.checked); }} /> Animated dice (2D board)
    </label>
  </div>;
}

/** The phase strip. Wide screens show every phase; narrower ones show the current phase with a step counter and dots,
 * so nothing is cut off (the full list is in the tooltip). */
function PhaseTrack({ game }: { game: GameState }) {
  const list = PHASES.filter((p) => game.toggles.research || p !== "research");
  const i = list.indexOf(game.phase);
  // The strip stays in the layout (invisible when compact) so it can measure whether every label fits.
  const strip = useRef<HTMLOListElement>(null);
  const [compact, setCompact] = useState(true);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const check = () => setCompact(el.scrollWidth > el.clientWidth + 1);
    const ro = new ResizeObserver(check);
    ro.observe(el); ro.observe(el.parentElement!);
    check();
    return () => ro.disconnect();
  }, []);
  return <>
    <div className={`phasecompact ${compact ? "show" : ""}`} role="status" title={list.map((p, k) => `${k + 1}. ${PHASE_LABEL[p]}${p === game.phase ? " (now)" : ""}`).join("\n")}>
      <b>{PHASE_LABEL[game.phase]}</b>
      <span className="pdots" aria-hidden>{list.map((p, k) => <i key={p} className={k < i ? "done" : k === i ? "on" : ""} />)}</span>
      <small>{i + 1}/{list.length}</small>
    </div>
    <ol ref={strip} className={`phases ${compact ? "measure" : ""}`} aria-hidden={compact || undefined}>
      {list.map((p, k) => <li key={p} className={p === game.phase ? "on" : k < i ? "done" : ""} aria-current={p === game.phase ? "step" : undefined}>{PHASE_LABEL[p]}</li>)}
    </ol>
  </>;
}

/** Header overflow (narrower screens): the buttons that do not fit. */
function MoreMenu({ items }: { items: { label: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    window.addEventListener("pointerdown", off); window.addEventListener("keydown", esc);
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); // a menu opens with its first item focused
    return () => { window.removeEventListener("pointerdown", off); window.removeEventListener("keydown", esc); };
  }, [open]);
  // Up and Down move between the items; Tab leaves the menu and closes it
  const keys = (e: React.KeyboardEvent) => {
    const its = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])], i = its.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); its[(i + (e.key === "ArrowDown" ? 1 : its.length - 1)) % its.length]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };
  return <div className="moremenu m-narrow" ref={box}>
    <button ref={trigger} aria-label="More" aria-haspopup="menu" aria-expanded={open} title="Menu, diary, report, settings" onClick={() => setOpen(!open)}><span aria-hidden>☰</span><span className="lbl"> More</span></button>
    {open && <div className="morepop" role="menu" onKeyDown={keys}>{items.map((it) => <button key={it.label} role="menuitem" onClick={() => { setOpen(false); it.run(); }}>{it.label}</button>)}</div>}
  </div>;
}

function ChatIcon() {
  return <svg className="ico" viewBox="0 0 20 20" width="16" height="16" aria-hidden><path d="M3 4.5h14v9H8l-4 3v-3H3z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>;
}
