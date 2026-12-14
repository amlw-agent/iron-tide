import { useEffect, useState, type FormEvent } from "react";
import { POWERS, RULES, type PowerId } from "@game/engine";
import { api, ApiError, getToken, setToken } from "./api";
import { useRemoteGame, type GameView } from "./remote";
import { Game, App as LocalApp } from "./App";
import { powerColor } from "./MapView";

interface Me { id: string; email: string; name: string; notify: boolean }
interface Summary { id: string; name: string; status: string; turn_deadline: string | null; active: string | null; round: string | null; mine: PowerId[]; winner: string | null }

const params = new URLSearchParams(location.search);

export function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [screen, setScreen] = useState<{ kind: "home" } | { kind: "local" } | { kind: "game"; id: string }>(
    params.get("game") ? { kind: "game", id: params.get("game")! } : { kind: "home" });
  useEffect(() => {
    if (!getToken()) { setMe(null); return; }
    api<{ user: Me }>("GET", "/me").then((r) => setMe(r.user)).catch(() => { setToken(null); setMe(null); });
  }, []);
  if (screen.kind === "local") return <LocalApp />;
  if (me === undefined) return <div className="setup"><p className="sub">Loading…</p></div>;
  if (!me) return <Auth onDone={setMe} onLocal={() => setScreen({ kind: "local" })} />;
  if (screen.kind === "game") return <OnlineGame id={screen.id} onExit={() => { history.replaceState(null, "", "/"); setScreen({ kind: "home" }); }} />;
  return <Home me={me} setMe={setMe} open={(id) => setScreen({ kind: "game", id })} local={() => setScreen({ kind: "local" })} />;
}

function Auth({ onDone, onLocal }: { onDone: (u: Me) => void; onLocal: () => void }) {
  const [mode, setMode] = useState<"login" | "register">(params.get("join") ? "register" : "login");
  const [f, setF] = useState({ email: "", password: "", name: "" });
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr("");
    try {
      const r = await api<{ token: string; user: Me }>("POST", mode === "login" ? "/auth/login" : "/auth/register", f);
      setToken(r.token); onDone(r.user);
    } catch (x: any) { setErr(x.message); }
  };
  return <div className="setup">
    <h1>IRON TIDE</h1>
    <p className="sub">{params.get("join") ? "You've been invited to a game. Sign in to take your seat." : "Sign in to play online with friends, one turn at a time."}</p>
    <form className="form" onSubmit={submit}>
      {mode === "register" && <input placeholder="Display name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="nickname" />}
      <input placeholder="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" />
      <input placeholder="Password (8+ characters)" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === "login" ? "current-password" : "new-password"} />
      {err && <div className="formerr">{err}</div>}
      <button className="primary big" type="submit">{mode === "login" ? "Sign in" : "Create account"}</button>
      <button type="button" className="linkish" onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}</button>
    </form>
    <div className="row"><button onClick={onLocal}>Play locally (hotseat or vs bots)</button></div>
  </div>;
}

function Home({ me, setMe, open, local }: { me: Me; setMe: (u: Me | null) => void; open: (id: string) => void; local: () => void }) {
  const [games, setGames] = useState<Summary[]>([]);
  const [code, setCode] = useState(params.get("join") ?? "");
  const [err, setErr] = useState("");
  const [creating, setCreating] = useState(false);
  const load = () => api<{ games: Summary[] }>("GET", "/games").then((r) => setGames(r.games)).catch((e) => setErr(e.message));
  useEffect(() => { void load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);
  useEffect(() => { if (params.get("join")) void join(params.get("join")!); /* eslint-disable-next-line */ }, []);
  const join = async (c: string) => {
    setErr("");
    try { const r = await api<{ id: string }>("POST", "/games/join", { code: c.trim() }); history.replaceState(null, "", "/"); open(r.id); }
    catch (e: any) { setErr(e instanceof ApiError ? e.message : "Couldn't join"); }
  };
  const yourTurn = (g: Summary) => g.status === "active" && g.active && g.mine.includes(g.active as PowerId);
  return <div className="setup wide">
    <h1>IRON TIDE</h1>
    <p className="sub">Welcome, {me.name}.</p>
    <div className="row"><button className="primary" onClick={() => setCreating(true)}>New online game</button><button onClick={local}>Play locally</button>
      <button className="linkish" onClick={() => { setToken(null); setMe(null); }}>Sign out</button></div>
    {creating && <CreateGame onClose={() => setCreating(false)} onCreated={open} />}
    <h3 className="sect">Your games</h3>
    {!games.length && <p className="note">No games yet. Create one or join with an invite code.</p>}
    <div className="glist">{games.map((g) => (
      <button key={g.id} className={`grow ${yourTurn(g) ? "mine" : ""}`} onClick={() => open(g.id)}>
        <b>{g.name}</b>
        <span>{g.status === "lobby" ? "Waiting to start" : g.status === "finished" ? `Finished · ${g.winner} won` : `Round ${g.round} · ${RULES.factions[g.active as PowerId]?.name ?? ""} to move`}</span>
        {yourTurn(g) && <em>Your turn</em>}
      </button>))}</div>
    <h3 className="sect">Join with a code</h3>
    <div className="row"><input placeholder="Invite code" value={code} onChange={(e) => setCode(e.target.value)} /><button onClick={() => join(code)} disabled={!code.trim()}>Join</button></div>
    {err && <div className="formerr">{err}</div>}
    <label className="chk" style={{ marginTop: 18 }}><input type="checkbox" checked={me.notify} onChange={async (e) => setMe((await api<{ user: Me }>("PATCH", "/me", { notify: e.target.checked })).user)} /> Email me when it's my turn</label>
  </div>;
}

function CreateGame({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [power, setPower] = useState<PowerId>("G");
  const [hours, setHours] = useState(24);
  const [bots, setBots] = useState<Record<string, boolean>>({});
  const [research, setResearch] = useState(true);
  const [err, setErr] = useState("");
  const go = async () => {
    try {
      const r = await api<{ id: string }>("POST", "/games", { name, power, turnHours: hours, toggles: { research }, seats: Object.fromEntries(Object.entries(bots).filter(([, v]) => v).map(([k]) => [k, "bot"])) });
      onCreated(r.id);
    } catch (e: any) { setErr(e.message); }
  };
  return <div className="card create">
    <h3>New online game</h3>
    <input placeholder="Game name" value={name} onChange={(e) => setName(e.target.value)} />
    <label>You play <select value={power} onChange={(e) => setPower(e.target.value as PowerId)}>{POWERS.map((p) => <option key={p} value={p}>{RULES.factions[p].name}</option>)}</select></label>
    <label>Time per turn <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
      <option value={0.25}>15 minutes (blitz)</option><option value={1}>1 hour</option><option value={12}>12 hours</option><option value={24}>24 hours</option><option value={48}>48 hours</option><option value={72}>3 days</option></select></label>
    <label className="chk"><input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} /> Research breakthroughs</label>
    <div className="note">Other seats are filled by invited players. Tick to make a seat a bot instead:</div>
    <div className="botpick">{POWERS.filter((p) => p !== power).map((p) => <label key={p} className="chk"><input type="checkbox" checked={!!bots[p]} onChange={(e) => setBots({ ...bots, [p]: e.target.checked })} /><i style={{ background: powerColor(p) }} className="dot" /> {RULES.factions[p].name}</label>)}</div>
    {err && <div className="formerr">{err}</div>}
    <div className="row"><button className="primary" onClick={go} disabled={!name.trim()}>Create</button><button onClick={onClose}>Cancel</button></div>
  </div>;
}

function OnlineGame({ id, onExit }: { id: string; onExit: () => void }) {
  const { api: gapi, remote, view, reload } = useRemoteGame(id, onExit);
  if (!view) return <div className="setup"><p className="sub">Loading game…</p></div>;
  if (view.status === "lobby") return <Lobby view={view} reload={reload} onExit={onExit} />;
  if (!gapi.session) return <div className="setup"><p className="sub">Loading game…</p></div>;
  return <Game api={gapi} remote={remote} />;
}

function Lobby({ view, reload, onExit }: { view: GameView; reload: () => Promise<void>; onExit: () => void }) {
  const [err, setErr] = useState("");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const link = `${location.origin}/?join=${view.inviteCode}`;
  useEffect(() => { const t = setInterval(reload, 4000); return () => clearInterval(t); }, [reload]);
  const isHost = view.mine.length > 0 && view.seats.some((s) => view.mine.includes(s.power)) && view.inviteCode !== undefined;
  const call = async (path: string, body?: unknown) => { setErr(""); try { await api("POST", `/games/${view.id}${path}`, body); await reload(); } catch (e: any) { setErr(e.message); } };
  return <div className="setup wide">
    <h1>{view.name}</h1>
    <p className="sub">Waiting for players · {view.config.turnHours >= 1 ? `${view.config.turnHours}h` : `${Math.round(view.config.turnHours * 60)}m`} per turn · Research {view.config.toggles.research === false ? "off" : "on"}</p>
    <div className="players">{view.seats.map((s) => (
      <div key={s.power} className="prow"><i style={{ background: powerColor(s.power) }} /><span>{RULES.factions[s.power].name}<small> {RULES.factions[s.power].team}</small></span>
        {s.kind === "human" ? <b>{s.userName}</b> : isHost ? (
          <select value={s.kind} onChange={(e) => call("/seat", { power: s.power, kind: e.target.value })}><option value="open">Open</option><option value="bot">Bot</option></select>
        ) : <span className="note">{s.kind === "bot" ? "Bot" : "Open"}</span>}
      </div>))}</div>
    {view.inviteCode && <div className="card"><div className="note">Share this link, or send it by email:</div>
      <div className="row"><input readOnly value={link} onFocus={(e) => e.target.select()} /><button onClick={() => navigator.clipboard?.writeText(link)}>Copy</button></div>
      <div className="row"><input placeholder="friend@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button onClick={async () => { await call("/invite", { email }); setSent(email); setEmail(""); }} disabled={!email.includes("@")}>Email invite</button></div>
      {sent && <div className="note">Invite sent to {sent}.</div>}</div>}
    {err && <div className="formerr">{err}</div>}
    <div className="row"><button className="primary big" onClick={() => call("/start")} disabled={view.seats.some((s) => s.kind === "open")}>Start game</button><button onClick={onExit}>Back</button></div>
    {view.seats.some((s) => s.kind === "open") && <p className="note">Every seat needs a player or a bot before the game can start.</p>}
  </div>;
}
