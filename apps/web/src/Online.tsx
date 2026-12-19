import { useEffect, useRef, useState } from "react";
import { POWERS, RULES, groupLabels, type PowerId } from "@game/engine";
import { api, ApiError, getToken, setTokens } from "./api";
import { AccountPanel, AVATARS, SignIn, type Me } from "./Account";
import { CommunityNotice, communityNoticeDue, markCommunitySeen } from "./Community";
import { FriendsPanel, useFriends, type Friend } from "./Friends";
import { watchUser } from "./live";
import { REMOVED_FROM_LOBBY, blockedInLobbyNote } from "./lobbyCopy";
import { startPoll, type Poller } from "./openPoll";
import { FindGame, VisibilityNote, shownHandle } from "./FindGame";
import { OpenGamesStatus } from "./OpenGamesStatus";
import { useRemoteGame, type GameView } from "./remote";
import { Game, App as LocalApp } from "./App";
import { powerColor } from "./MapView";
import { SafetyButtons } from "./OpenGameSafety";

interface Summary { id: string; name: string; status: string; turn_deadline: string | null; active: string | null; round: string | null; mine: PowerId[]; winner: string | null }

const params = new URLSearchParams(location.search);

export function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [screen, setScreen] = useState<{ kind: "home" } | { kind: "local" } | { kind: "game"; id: string }>(
    params.get("game") ? { kind: "game", id: params.get("game")! } : { kind: "home" });
  useEffect(() => {
    if (!getToken()) { setMe(null); return; }
    api<{ user: Me }>("GET", "/me").then((r) => setMe(r.user)).catch(() => { setTokens(null); setMe(null); });
  }, []);
  // Players who signed in before the community rules (or before their current version) see the notice once per account.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { setNotice(me && communityNoticeDue(me.id) ? me.id : null); }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dismiss = () => { if (notice) markCommunitySeen(notice); setNotice(null); };
  return <>{notice && <CommunityNotice onClose={dismiss} />}{screens()}</>;
  function screens() {
  if (screen.kind === "local") return <LocalApp askResume onOnline={() => setScreen({ kind: "home" })} />;
  if (me === undefined) return <div className="setup"><p className="sub">Loading…</p></div>;
  if (!me) return <SignIn invited={!!params.get("join")} onDone={setMe} onLocal={() => setScreen({ kind: "local" })} />;
  if (screen.kind === "game") return <OnlineGame id={screen.id} onExit={() => { history.replaceState(null, "", "/"); setScreen({ kind: "home" }); }} />;
  return <Home me={me} setMe={setMe} open={(id) => setScreen({ kind: "game", id })} local={() => setScreen({ kind: "local" })} />;
  }
}

function Home({ me, setMe, open, local }: { me: Me; setMe: (u: Me | null) => void; open: (id: string) => void; local: () => void }) {
  const [games, setGames] = useState<Summary[]>([]);
  const [loaded, setLoaded] = useState(false); // no "No games yet" before the list has come back
  const [code, setCode] = useState(params.get("join") ?? "");
  const [err, setErr] = useState("");
  const [creating, setCreating] = useState(false);
  const [account, setAccount] = useState(false);
  const friendData = useFriends();
  const load = () => api<{ games: Summary[] }>("GET", "/games").then((r) => setGames(r.games)).catch((e) => setErr(e.message)).finally(() => setLoaded(true));
  useEffect(() => { void load(); const stop = watchUser(() => void load()); const t = setInterval(load, 30000); return () => { stop(); clearInterval(t); }; }, []);
  useEffect(() => { if (params.get("join")) void join(params.get("join")!); /* eslint-disable-next-line */ }, []);
  const join = async (c: string) => {
    setErr("");
    try {
      const r = await api<{ id: string }>("POST", "/lobbies/join", { code: c.trim() })
        .catch((e) => (e instanceof ApiError && e.status === 409 && /older per-power/.test(e.message) ? api<{ id: string }>("POST", "/games/join", { code: c.trim() }) : Promise.reject(e)));
      history.replaceState(null, "", "/"); open(r.id);
    }
    catch (e: any) { setErr(e instanceof ApiError ? e.message : "Couldn't join"); }
  };
  const yourTurn = (g: Summary) => g.status === "active" && g.active && g.mine.includes(g.active as PowerId);
  return <div className="setup wide">
    <h1>IRON TIDE</h1>
    <p className="sub">{AVATARS[me.avatar] ?? ""} Welcome, {me.name} <small>@{me.handle}</small> <button type="button" className="acctbtn" aria-expanded={account} onClick={() => setAccount(!account)}>Account and sign out</button></p>
    <div className="row"><button className="primary" onClick={() => setCreating(true)}>New online game</button><button onClick={local}>Play locally</button></div>
    {account && <AccountPanel me={me} setMe={setMe} onClose={() => setAccount(false)} />}
    {creating && <CreateGame friends={friendData.friends} onClose={() => setCreating(false)} onCreated={open} />}
    <FindGame handle={shownHandle(me)} onFind={async (players) => { setErr(""); try { const r = await api<{ id: string }>("POST", "/matchmaking", { players }); open(r.id); } catch (e: any) { setErr(e.message); } }} />
    <OpenLobbies open={open} />
    <h3 className="sect">Your games</h3>
    {!loaded && !games.length && <p className="note loading" role="status"><span className="spin" aria-hidden />Loading your games…</p>}
    {loaded && !games.length && <p className="note">No games yet. Create one or join with an invite code.</p>}
    <div className="glist">{games.map((g) => (
      <button key={g.id} className={`grow ${yourTurn(g) ? "mine" : ""}`} onClick={() => open(g.id)}>
        <b>{g.name}</b>
        <span>{g.status === "lobby" ? "Waiting to start" : g.status === "finished" ? `Finished · ${g.winner} won` : `Round ${g.round} · ${RULES.factions[g.active as PowerId]?.name ?? ""} to move`}</span>
        {yourTurn(g) && <em>Your turn</em>}
      </button>))}</div>
    <FriendsPanel data={friendData} open={open} />
    <h3 className="sect">Join with a code</h3>
    <div className="row"><input placeholder="Invite code" value={code} onChange={(e) => setCode(e.target.value)} /><button onClick={() => join(code)} disabled={!code.trim()}>Join</button></div>
    {err && <div className="formerr">{err}</div>}
  </div>;
}

function CreateGame({ friends, onClose, onCreated }: { friends: Friend[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [players, setPlayers] = useState(2);
  const [side, setSide] = useState(0);
  const [hours, setHours] = useState(24);
  const [research, setResearch] = useState(true);
  const [isPublic, setPublic] = useState(false);
  const [invite, setInvite] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const labels = groupLabels(players);
  const go = async () => {
    try {
      const r = await api<{ id: string }>("POST", "/lobbies", { name, players, hostGroup: side, turnHours: hours, toggles: { research }, public: isPublic, invite });
      onCreated(r.id);
    } catch (e: any) { setErr(e.message); if (e instanceof ApiError && e.data?.field === "gameName") nameRef.current?.focus(); }
  };
  return <div className="card create">
    <h3>New online game</h3>
    <input ref={nameRef} placeholder="Game name" aria-label="Game name" value={name} onChange={(e) => setName(e.target.value)} aria-describedby={err ? "lobby-err" : undefined} />
    <label>Players <select value={players} onChange={(e) => { setPlayers(Number(e.target.value)); setSide(0); setInvite([]); }}>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
    <label>You play <select value={side} onChange={(e) => setSide(Number(e.target.value))}>{labels.map((l, i) => <option key={i} value={i}>{l}</option>)}</select></label>
    <label>Time per turn <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
      <option value={0.25}>15 minutes (blitz)</option><option value={1}>1 hour</option><option value={12}>12 hours</option><option value={24}>24 hours</option><option value={48}>48 hours</option><option value={72}>3 days</option></select></label>
    <label className="chk"><input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} /> Research breakthroughs</label>
    <label className="chk"><input type="checkbox" checked={isPublic} aria-describedby="create-visibility-note" onChange={(e) => setPublic(e.target.checked)} /> Public: anyone can find it under Open games and join</label>
    <VisibilityNote isPublic={isPublic} />
    {friends.length > 0 && <>
      <div className="note">Invite friends (up to {players - 1}). You can also share the invite link from the lobby.</div>
      <div className="botpick">{friends.map((f) => <label key={f.id} className="chk"><input type="checkbox" checked={invite.includes(f.id)} disabled={!invite.includes(f.id) && invite.length >= players - 1}
        onChange={(e) => setInvite(e.target.checked ? [...invite, f.id] : invite.filter((x) => x !== f.id))} /> {f.name} <small>@{f.handle}</small></label>)}</div>
    </>}
    <div role="alert">{err && <div className="formerr" id="lobby-err">{err}</div>}</div>
    <div className="row"><button className="primary" onClick={go} disabled={!name.trim()}>Create</button><button onClick={onClose}>Cancel</button></div>
  </div>;
}

interface OpenLobby {
  id: string; name: string; players: number; turnHours: number; toggles: Record<string, boolean | number>;
  host: { handle: string | null };
  groups: { index: number; label: string; powers: PowerId[]; open: boolean; player: string | null }[];
}
const turnTime = (h: number) => (h >= 1 ? `${h}h` : `${Math.round(h * 60)}m`);

/** Public lobbies with a free seat: pick a game and the side to play in it. */
function OpenLobbies({ open }: { open: (id: string) => void }) {
  const [lobbies, setLobbies] = useState<OpenLobby[] | null>(null);
  const [size, setSize] = useState(0); // 0: any number of players
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState(""); // throttled or couldn't load: the last list stays up
  const [throttledUntil, setThrottledUntil] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [now, setNow] = useState(Date.now());
  const poll = useRef<Poller | null>(null);
  useEffect(() => {
    const p = startPoll({
      fetch: () => api<{ lobbies: OpenLobby[] }>("GET", `/lobbies/open${size ? `?players=${size}` : ""}`),
      onData: (r) => { setLobbies(r.lobbies); setLastUpdated(new Date()); }, onNotice: setNotice,
      onThrottle: (until) => { setThrottledUntil(until); setNow(Date.now()); },
    });
    poll.current = p;
    return () => p.stop();
  }, [size]);
  useEffect(() => { // tick the visible countdown while throttled
    if (!throttledUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [throttledUntil]);
  const load = () => poll.current?.refresh();
  const join = async (id: string, group: number) => {
    setErr("");
    try { const r = await api<{ id: string }>("POST", "/lobbies/join", { gameId: id, group }); open(r.id); }
    catch (e: any) { setErr(e.message); load(); }
  };
  return <>
    <h3 className="sect">Open games</h3>
    <div className="row"><span className="note">Public lobbies waiting for players.</span>
      <select value={size} onChange={(e) => setSize(Number(e.target.value))}><option value={0}>Any size</option>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} players</option>)}</select>
    </div>
    <OpenGamesStatus notice={notice} throttledUntil={throttledUntil} now={now} lastUpdated={lastUpdated} onRetry={load} />
    {lobbies && !lobbies.length && <p className="note">No open games right now. Use Find a game, or create a public game.</p>}
    <div className="glist">{(lobbies ?? []).map((l) => (
      <div key={l.id} className="grow open-lobby">
        <b>{l.name}</b>
        <span>{l.players} players · {turnTime(l.turnHours)} per turn · Research {l.toggles.research === false ? "off" : "on"}{l.host.handle ? ` · hosted by @${l.host.handle}` : ""}</span>
        <SafetyButtons target={{ id: l.id, name: l.name, hostHandle: l.host.handle }} onBlocked={() => void load()} />
        <div className="ol-sides">{l.groups.map((g) => (
          <div key={g.index} className="ol-side"><span className="dots">{g.powers.map((p) => <i key={p} style={{ background: powerColor(p) }} />)}</span>
            <span>{g.label}</span>
            {g.open ? <button onClick={() => join(l.id, g.index)}>Join</button> : <small>@{g.player ?? "player"}</small>}
          </div>))}</div>
      </div>))}</div>
    {err && <div className="formerr">{err}</div>}
  </>;
}

function OnlineGame({ id, onExit }: { id: string; onExit: () => void }) {
  const { api: gapi, remote, view, reload } = useRemoteGame(id, onExit);
  if (!view) return <div className="setup"><p className="sub">Loading game…</p></div>;
  if (view.status === "lobby") return <Lobby view={view} reload={reload} onExit={onExit} />;
  if (!gapi.session) return <div className="setup"><p className="sub">Loading game…</p></div>;
  return <Game api={gapi} remote={remote} />;
}

/** Shown to the host of a public lobby whose time for joining ran out (the server's publicListing; iOS: ServerLobbyView). */
export const LISTING_EXPIRED = "This lobby is no longer listed publicly (open for joining expired). Players with the invite link or an invitation can still join, and you can start now.";

function Lobby({ view, reload, onExit }: { view: GameView; reload: () => Promise<void>; onExit: () => void }) {
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [removed, setRemoved] = useState(false);
  useEffect(() => watchUser((what) => { if (what === "removed") setRemoved(true); }), []);
  const { friends } = useFriends();
  const link = `${location.origin}/?join=${view.inviteCode}`;
  const groups: PowerId[][] = view.config.groups ?? POWERS.map((p) => [p]); // older games: one seat per power
  const isHost = view.mine.length > 0 && groups[0]?.every((p) => view.mine.includes(p));
  const call = async (path: string, body?: unknown) => { setErr(""); try { await api("POST", `/games/${view.id}${path}`, body); await reload(); } catch (e: any) { setErr(e.message); } };
  const holder = (powers: PowerId[]) => view.seats.find((s) => powers.includes(s.power) && s.kind === "human");
  const seated = new Set(view.seats.map((s) => s.userId).filter(Boolean));
  const openGroups = groups.map((g, i) => ({ g, i })).filter(({ g }) => !holder(g));
  const host = view.seats.find((s) => s.userId && s.userId === view.hostId);
  // P1: players this one has blocked, once each (a player may hold several powers)
  const blockedSeats = view.seats.filter((s, i, all) => s.blockedByYou && s.kind === "human" && all.findIndex((x) => x.userId === s.userId) === i);
  if (removed) return <div className="setup"><p className="sub" role="status">{REMOVED_FROM_LOBBY}</p><div className="row"><button onClick={onExit}>Back</button></div></div>;
  return <div className="setup wide">
    <h1>{view.name}</h1>
    <p className="sub">Waiting for players · {groups.length} players · {view.config.turnHours >= 1 ? `${view.config.turnHours}h` : `${Math.round(view.config.turnHours * 60)}m`} per turn · Research {view.config.toggles.research === false ? "off" : "on"} · {view.config.public ? "Public" : "Invite only"}</p>
    <div className="players">{groups.map((g, i) => { const h = holder(g); return (
      <div key={i} className="prow"><span className="dots">{g.map((p) => <i key={p} style={{ background: powerColor(p) }} />)}</span>
        <span>{g.map((p) => RULES.factions[p].name).join(" and ")}<small> {RULES.factions[g[0]!].team}</small></span>
        {h ? <b>{h.userName}{h.handle ? <small> @{h.handle}</small> : null}{i === 0 ? <small> (host)</small> : null}</b> : <span className="note">Open</span>}
      </div>); })}</div>
    {view.inviteCode && <div className="card"><div className="note">Share this link to invite anyone:</div>
      <div className="row"><input readOnly value={link} onFocus={(e) => e.target.select()} /><button onClick={() => navigator.clipboard?.writeText(link)}>Copy</button></div>
      {openGroups.length > 0 && friends.filter((f) => !seated.has(f.id)).length > 0 && <div className="note">Or invite a friend:</div>}
      {openGroups.length > 0 && friends.filter((f) => !seated.has(f.id)).map((f) => (
        <div key={f.id} className="row"><span>{f.name} <small>@{f.handle}</small>{f.online && <small className="online"> · online</small>}</span>
          <button onClick={() => call("/invites", { userId: f.id })}>Invite</button></div>))}
    </div>}
    {isHost && view.publicListing === "expired" && <p className="note" role="status">{LISTING_EXPIRED}</p>}
    {err && <div className="formerr">{err}</div>}
    {!isHost && host && <div className="row"><span className="note">Something wrong with this game or its host?</span>
      <SafetyButtons target={{ id: view.id, name: view.name, hostHandle: host.handle ?? null }} onBlocked={() => setNote("Blocked. You're still in this game; leave it if you'd rather not play.")} /></div>}
    {note && <p className="note" role="status">{note}</p>}
    {blockedSeats.map((s) => { const who = s.handle ? `@${s.handle}` : s.userName ?? "this player"; return (
      <div key={s.power} className="card" role="status"><p className="note">{blockedInLobbyNote(!!isHost, who)}</p>
        <div className="row">{isHost
          ? <button onClick={() => call("/remove-seat", { power: s.power })}>Remove {who} from the lobby</button>
          : <button onClick={async () => { await call("/leave"); onExit(); }}>Leave lobby</button>}</div>
      </div>); })}
    <div className="row">
      {isHost && <button className="primary big" onClick={() => call("/start-now")}>{openGroups.length ? "Start now (CPU plays empty seats)" : "Start game"}</button>}
      <button onClick={async () => { await call("/leave"); onExit(); }}>{isHost ? "Cancel game" : "Leave"}</button>
      <button onClick={onExit}>Back</button>
    </div>
    <p className="note">The game starts by itself when every seat has a player. A player who joins after Start now takes over from the CPU.</p>
  </div>;
}
