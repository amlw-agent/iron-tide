// Sign-in (Apple, Google, emailed code) and the account panel (handle, avatar, devices, delete) for online play.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, setTokens, type SignedIn } from "./api";
import { loadProfile } from "./profileStore";
import { setSharing } from "./telemetry";

export interface Me {
  id: string; email: string | null; name: string; handle: string; avatar: string; notify: boolean; share_analytics?: boolean; push_team_chat?: boolean; push_global_chat?: boolean;
  /** A moderator's neutral name and handle, shown to other players in place of yours (null when none). */
  shown_name?: string | null; shown_handle?: string | null;
}
interface Blocked { id: string; handle: string; name: string }
interface AuthConfig { email: boolean; apple: { serviceId: string } | null; google: { clientId: string } | null }
type SignInResult = SignedIn & { user: Me; created: boolean };

export const AVATARS: Record<string, string> = { anchor: "⚓", eagle: "🦅", star: "★", bear: "🐻", lion: "🦁", sun: "☀", wings: "🕊", tank: "🛡", ship: "🚢", plane: "✈" };
const DEVICE = { platform: "web", label: navigator.userAgent.includes("Mobile") ? "Mobile browser" : "Browser" };

const loadScript = (src: string) => new Promise<void>((ok, fail) => {
  if (document.querySelector(`script[src="${src}"]`)) return ok();
  const s = Object.assign(document.createElement("script"), { src, async: true, onload: () => ok(), onerror: () => fail(new Error("Couldn't load sign-in")) });
  document.head.appendChild(s);
});
const randomNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** After the first sign-in in this browser, upload the record of wars kept here (once; the server ignores repeats). */
async function uploadLocalProfile() {
  const key = "ironTide.profileUploaded";
  if (localStorage.getItem(key)) return;
  const { wars } = loadProfile();
  if (wars.length) await api("POST", "/me/profile/wars", { wars: wars.map(({ html: _, ...w }) => w) }).catch(() => {});
  localStorage.setItem(key, "1");
}

export function SignIn({ invited, onDone, onLocal }: { invited: boolean; onDone: (u: Me) => void; onLocal: () => void }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const googleBox = useRef<HTMLDivElement>(null);

  const finish = async (r: SignInResult) => { setTokens(r); await uploadLocalProfile(); onDone(r.user); };
  const run = async (f: () => Promise<void>) => { setErr(""); setBusy(true); try { await f(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };

  useEffect(() => { api<AuthConfig>("GET", "/auth/config").then(setCfg).catch(() => setCfg({ email: true, apple: null, google: null })); }, []);

  // Google renders its own button (Google Identity Services).
  useEffect(() => {
    if (!cfg?.google || !googleBox.current) return;
    const nonce = randomNonce();
    loadScript("https://accounts.google.com/gsi/client").then(() => {
      const g = (window as any).google.accounts.id;
      g.initialize({ client_id: cfg.google!.clientId, nonce, callback: (resp: { credential: string }) =>
        run(async () => finish(await api<SignInResult>("POST", "/auth/google", { idToken: resp.credential, nonce, device: DEVICE }))) });
      g.renderButton(googleBox.current, { theme: "outline", size: "large", text: "continue_with", width: 280 });
    }).catch((e) => setErr(e.message));
  }, [cfg]);

  const apple = () => run(async () => {
    await loadScript("https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js");
    const raw = randomNonce();
    const A = (window as any).AppleID.auth;
    const redirectURI = location.origin + location.pathname;
    A.init({ clientId: cfg!.apple!.serviceId, scope: "name email", redirectURI, usePopup: true, nonce: await sha256hex(raw) });
    const r = await A.signIn();
    const n = r.user?.name;
    const name = n ? [n.firstName, n.lastName].filter(Boolean).join(" ") : undefined;
    // The one-time authorization code lets the server revoke this sign-in if the account is deleted (Apple's rule).
    const code = typeof r.authorization?.code === "string" ? r.authorization.code : undefined;
    finish(await api<SignInResult>("POST", "/auth/apple", { idToken: r.authorization.id_token, nonce: raw, name, device: DEVICE,
      ...(code ? { authorizationCode: code, redirectUri: redirectURI } : {}) }));
  });

  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    if (step === "email") { await api("POST", "/auth/email/start", { email }); setStep("code"); return; }
    await finish(await api<SignInResult>("POST", "/auth/email/verify", { email, code, device: DEVICE }));
  }); };

  return <div className="setup">
    <h1>IRON TIDE</h1>
    <p className="sub">{invited ? "You've been invited to a game. Sign in to take your seat." : "Sign in to play online with friends on any device."}</p>
    <div className="form">
      {cfg?.apple && <button className="big" onClick={apple} disabled={busy}> Continue with Apple</button>}
      {cfg?.google && <div ref={googleBox} className="gsi" />}
      {(cfg?.apple || cfg?.google) && <div className="note">or use your email</div>}
    </div>
    <form className="form" onSubmit={submit}>
      <input placeholder="Email" type="email" value={email} disabled={step === "code"} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      {step === "code" && <>
        <div className="note">We emailed a 6-digit code to {email}. It works for 10 minutes.</div>
        <input placeholder="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
      </>}
      {err && <div className="formerr">{err}</div>}
      <button className="primary big" type="submit" disabled={busy || (step === "email" ? !email.includes("@") : code.length !== 6)}>{step === "email" ? "Email me a code" : "Sign in"}</button>
      {step === "code" && <button type="button" className="linkish" onClick={() => { setStep("email"); setCode(""); }}>Use a different email</button>}
    </form>
    <div className="row"><button onClick={onLocal}>Play locally (hotseat or vs bots)</button></div>
  </div>;
}

interface SessionRow { id: string; platform: string | null; label: string | null; last_used_at: string; current: boolean }

export function AccountPanel({ me, setMe, onClose }: { me: Me; setMe: (u: Me | null) => void; onClose: () => void }) {
  const [handle, setHandle] = useState(me.handle);
  const [name, setName] = useState(me.name);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const loadBlocked = () => api<{ blocks: Blocked[] }>("GET", "/blocks").then((r) => setBlocked(r.blocks)).catch(() => {});
  useEffect(() => { void loadBlocked(); }, []);
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const loadSessions = () => api<{ sessions: SessionRow[] }>("GET", "/me/sessions").then((r) => setSessions(r.sessions)).catch(() => {});
  useEffect(() => { void loadSessions(); }, []);
  const patch = async (b: Partial<Me>) => {
    setErr(""); setSaved(false);
    try { setMe((await api<{ user: Me }>("PATCH", "/me", b)).user); setSaved(true); } catch (e: any) { setErr(e.message); }
  };
  const signOut = async () => { await api("POST", "/auth/logout").catch(() => {}); setTokens(null); setMe(null); };
  const del = async () => { try { await api("DELETE", "/me"); setTokens(null); setMe(null); } catch (e: any) { setErr(e.message); } };

  return <div className="card create">
    <h3>Your account</h3>
    {me.email && <div className="note">Signed in as {me.email}</div>}
    {(me.shown_name || me.shown_handle) && <div className="card moderated" role="status">
      <b>A moderator changed how your name is shown</b>
      <div className="note">Other players see you as {[me.shown_name, me.shown_handle && `@${me.shown_handle}`].filter(Boolean).join(" ")}. Your own name and handle are kept.
        Choose a new {me.shown_name && me.shown_handle ? "display name and handle" : me.shown_name ? "display name" : "handle"} below; once {me.shown_name && me.shown_handle ? "they pass" : "it passes"} the language filter, everyone sees {me.shown_name && me.shown_handle ? "them" : "it"} instead.</div>
    </div>}
    <label>Display name <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
    <label>Handle (how friends find you) <input value={handle} maxLength={20} onChange={(e) => setHandle(e.target.value.toLowerCase())} /></label>
    <div className="row"><button className="primary" onClick={() => patch({ name, handle })} disabled={!name.trim() || (name === me.name && handle === me.handle)}>Save</button>{saved && <span className="note">Saved.</span>}</div>
    <div className="note">Avatar</div>
    <div className="row avatars">{Object.entries(AVATARS).map(([k, g]) => (
      <button key={k} className={me.avatar === k ? "primary" : ""} aria-label={k} onClick={() => patch({ avatar: k })}>{g}</button>))}</div>
    <label className="chk"><input type="checkbox" checked={me.notify} onChange={(e) => patch({ notify: e.target.checked })} /> Email me when it's my turn</label>
    <label className="chk"><input type="checkbox" checked={me.share_analytics !== false} onChange={(e) => { setSharing(e.target.checked); void patch({ shareAnalytics: e.target.checked } as Partial<Me>); }} /> Share gameplay data (your moves, never your name or device) to improve the bots and balance</label>
    <h3 className="sect">Notifications</h3>
    <div className="note">A notification on your iPhone or iPad (in the Iron Tide app) when someone writes in an online game: team chat is your alliance's channel, global chat is World at war. It shows the sender's power and the message.</div>
    <label className="chk"><input type="checkbox" checked={me.push_team_chat !== false} onChange={(e) => patch({ pushTeamChat: e.target.checked } as Partial<Me>)} /> Team chat</label>
    <label className="chk"><input type="checkbox" checked={me.push_global_chat === true} onChange={(e) => patch({ pushGlobalChat: e.target.checked } as Partial<Me>)} /> Global chat</label>
    <h3 className="sect">Blocked players</h3>
    {!blocked.length && <div className="note">You haven't blocked anyone.</div>}
    {blocked.map((b) => <div key={b.id} className="row"><span>{b.name} <small>@{b.handle}</small></span>
      <button className="linkish" aria-label={`Unblock @${b.handle}`} onClick={async () => { await api("DELETE", `/blocks/${b.id}`).catch(() => {}); void loadBlocked(); }}>Unblock</button></div>)}
    <h3 className="sect">Signed-in devices</h3>
    {sessions.map((s) => <div key={s.id} className="row">
      <span>{s.label ?? s.platform ?? "Device"}{s.current ? " (this one)" : ""} · last used {new Date(s.last_used_at).toLocaleDateString()}</span>
      {!s.current && <button className="linkish" onClick={async () => { await api("DELETE", `/me/sessions/${s.id}`).catch(() => {}); void loadSessions(); }}>Sign out</button>}
    </div>)}
    <div className="row"><button onClick={signOut}>Sign out here</button><button onClick={onClose}>Close</button></div>
    <h3 className="sect">Delete account</h3>
    <div className="note">Deletes your account, your record of wars and your sign-ins. Games you're playing carry on with the CPU in your seat. This can't be undone.</div>
    <div className="row"><input placeholder={`Type ${me.handle} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      <button className="danger" onClick={del} disabled={confirm !== me.handle}>Delete my account</button></div>
    {err && <div className="formerr">{err}</div>}
  </div>;
}
