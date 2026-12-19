// Sign-in (Apple, Google, emailed code) and the account panel (handle, avatar, devices, delete) for online play.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { markCommunitySeen, SignInAgreement } from "./Community";
import { api, ApiError, getToken, setTokens, type SignedIn } from "./api";
import { SuspendedScreen, type Provers } from "./Suspended";
import type { Method } from "./suspendedFlow";
import { BlockedPlayers } from "./Blocked";
import { clearOutboxes } from "./outboxStore";
import { loadProfile } from "./profileStore";
import { setSharing } from "./telemetry";
import { SoloShareSwitch, useSoloChoice } from "./SoloSharing";

import { appealDisclosure, appealHref, appealText } from "./appeal";

/** handleShown: the handle as other players see it (the name filter stars out a flagged one); absent from older servers. */
export interface Me { id: string; email: string | null; name: string; handle: string; handleShown?: string; avatar: string; notify: boolean; share_analytics?: boolean; push_team_chat?: boolean; push_global_chat?: boolean;
  /** The stored name or handle is one the name filter now refuses; other players see it starred out. */
  nameNeedsChange?: boolean;
  /** A moderator's neutral name and handle, shown to other players in place of yours (null when none). */
  shown_name?: string | null; shown_handle?: string | null }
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
  // Set when the server refuses sign-in because the account is suspended (403 with suspended: true).
  const [suspended, setSuspended] = useState<Method | null>(null);

  // A new account saw the agreement line on this screen, so it does not get the existing-player notice. Another account
  // in this tab never sees (or sends) the orders a previous one left unsent (#197).
  const finish = async (r: SignInResult) => { clearOutboxes(r.user.id); setTokens(r); if (r.created) markCommunitySeen(r.user.id); await uploadLocalProfile(); onDone(r.user); };
  const run = async (f: () => Promise<void>, method?: Method) => {
    setErr(""); setBusy(true);
    try { await f(); }
    catch (e: any) { if (method && e instanceof ApiError && e.status === 403 && e.data.suspended) setSuspended(method); else setErr(e.message); }
    finally { setBusy(false); }
  };

  useEffect(() => { api<AuthConfig>("GET", "/auth/config").then(setCfg).catch(() => setCfg({ email: true, apple: null, google: null })); }, []);

  // Google renders its own button (Google Identity Services).
  useEffect(() => {
    if (!cfg?.google || !googleBox.current) return;
    const nonce = randomNonce();
    loadScript("https://accounts.google.com/gsi/client").then(() => {
      const g = (window as any).google.accounts.id;
      g.initialize({ client_id: cfg.google!.clientId, nonce, callback: (resp: { credential: string }) =>
        run(async () => finish(await api<SignInResult>("POST", "/auth/google", { idToken: resp.credential, nonce, device: DEVICE })), { kind: "google" }) });
      g.renderButton(googleBox.current, { theme: "outline", size: "large", text: "continue_with", width: 280 });
    }).catch((e) => setErr(e.message));
  }, [cfg]);

  /** Sign in with Apple in a popup, with a fresh nonce each time. */
  const appleSignIn = async () => {
    await loadScript("https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js");
    const raw = randomNonce();
    const A = (window as any).AppleID.auth;
    const redirectURI = location.origin + location.pathname;
    A.init({ clientId: cfg!.apple!.serviceId, scope: "name email", redirectURI, usePopup: true, nonce: await sha256hex(raw) });
    return { r: await A.signIn(), raw, redirectURI };
  };
  const apple = () => run(async () => {
    const { r, raw, redirectURI } = await appleSignIn();
    const n = r.user?.name;
    const name = n ? [n.firstName, n.lastName].filter(Boolean).join(" ") : undefined;
    // The one-time authorization code lets the server revoke this sign-in if the account is deleted (Apple's rule).
    const code = typeof r.authorization?.code === "string" ? r.authorization.code : undefined;
    finish(await api<SignInResult>("POST", "/auth/apple", { idToken: r.authorization.id_token, nonce: raw, name, device: DEVICE,
      ...(code ? { authorizationCode: code, redirectUri: redirectURI } : {}) }));
  }, { kind: "apple" });

  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    if (step === "email") { await api("POST", "/auth/email/start", { email }); setStep("code"); return; }
    await finish(await api<SignInResult>("POST", "/auth/email/verify", { email, code, device: DEVICE }));
  }, { kind: "email", email: email.trim().toLowerCase() }); };

  // The suspended screen proves the identity again at confirmation: never with a token from the refused sign-in.
  const provers: Provers = {
    apple: async () => { const { r, raw } = await appleSignIn(); return { idToken: r.authorization.id_token, nonce: raw }; },
    google: (el, done) => {
      const nonce = randomNonce();
      const g = (window as any).google?.accounts?.id;
      if (!g || !cfg?.google) return;
      g.initialize({ client_id: cfg.google.clientId, nonce, callback: (resp: { credential: string }) => done({ idToken: resp.credential, nonce }) });
      g.renderButton(el, { theme: "outline", size: "large", text: "continue_with", width: 280 });
    },
  };
  if (suspended) return <SuspendedScreen method={suspended} provers={provers} onBack={() => { setSuspended(null); setStep("email"); setCode(""); }} />;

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
    <SignInAgreement />
    <div className="row"><button onClick={onLocal}>Play locally (hotseat or vs bots)</button></div>
  </div>;
}

/**
 * This device's solo sharing, kept apart from the account's switch above: a solo game is shared only when both are on.
 * Signing in never changes it; turning the account's sharing off turns it off too (telemetry.ts setSharing).
 */
function SoloSharingHere({ accountOn }: { accountOn: boolean }) {
  const c = useSoloChoice();
  const clash = accountOn && c !== "share" ? (c === "dont" ? "Sharing is off on this device, so local games played here aren't shared." : "Sharing isn't chosen on this device yet, so local games played here aren't shared.")
    : !accountOn && c === "share" ? "Gameplay sharing is off for your account, so local games aren't shared while you're signed in." : null;
  return <>
    <h3 className="sect">Local games on this device</h3>
    <SoloShareSwitch />
    {clash && <div className="note" role="status">{clash}</div>}
  </>;
}

interface SessionRow { id: string; platform: string | null; label: string | null; last_used_at: string; current: boolean }

export function AccountPanel({ me, setMe, onClose }: { me: Me; setMe: (u: Me | null) => void; onClose: () => void }) {
  const [handle, setHandle] = useState(me.handle);
  const [name, setName] = useState(me.name);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  // A refused name: the message sits by the fields, is announced (role="alert"), and focus goes back to the field.
  const [nameErr, setNameErr] = useState<{ message: string; field: string; tried: string; report: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null), handleRef = useRef<HTMLInputElement>(null);
  const loadSessions = () => api<{ sessions: SessionRow[] }>("GET", "/me/sessions").then((r) => setSessions(r.sessions)).catch(() => {});
  useEffect(() => { void loadSessions(); }, []);
  const patch = async (b: Partial<Me>) => {
    setErr(""); setSaved(false); setNameErr(null);
    try { setMe((await api<{ user: Me }>("PATCH", "/me", b)).user); setSaved(true); } catch (e: any) {
      if (e instanceof ApiError && e.data?.code === "name_not_allowed") {
        const field = e.data?.field === "handle" ? "handle" : "name";
        setNameErr({ message: e.message, field, tried: String(field === "handle" ? b.handle : b.name), report: e.data?.report ?? "moderation@irontide1942.com" });
        (field === "handle" ? handleRef : nameRef).current?.focus();
      } else setErr(e.message);
    }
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
    <label>Display name <input ref={nameRef} value={name} maxLength={40} onChange={(e) => setName(e.target.value)}
      aria-invalid={nameErr?.field === "name" || undefined} aria-describedby={nameErr?.field === "name" ? "name-err" : undefined} /></label>
    <label>Handle (how friends find you) <input ref={handleRef} value={handle} maxLength={20} onChange={(e) => setHandle(e.target.value.toLowerCase())}
      aria-invalid={nameErr?.field === "handle" || undefined} aria-describedby={nameErr?.field === "handle" ? "name-err" : undefined} /></label>
    <div role="alert">{nameErr && <div className="formerr" id="name-err">{nameErr.message}</div>}</div>
    {nameErr && <NameAppeal key={nameErr.tried} tried={nameErr.tried} report={nameErr.report} />}
    {me.nameNeedsChange && <div className="formerr">Your name or handle isn't allowed, so other players see it starred out. Please choose another.</div>}
    <div className="row"><button className="primary" onClick={() => patch({ name, handle })} disabled={!name.trim() || (name === me.name && handle === me.handle)}>Save</button>{saved && <span className="note">Saved.</span>}</div>
    <div className="note">Avatar</div>
    <div className="row avatars">{Object.entries(AVATARS).map(([k, g]) => (
      <button key={k} className={me.avatar === k ? "primary" : ""} aria-label={k} onClick={() => patch({ avatar: k })}>{g}</button>))}</div>
    <label className="chk"><input type="checkbox" checked={me.notify} onChange={(e) => patch({ notify: e.target.checked })} /> Email me when it's my turn</label>
    <label className="chk"><input type="checkbox" checked={me.share_analytics !== false} onChange={(e) => { setSharing(e.target.checked); void patch({ shareAnalytics: e.target.checked } as Partial<Me>); }} /> Share gameplay data to improve the bots and balance: your moves and results under a random id, not your name or email. It covers your online games; a local game (solo or hotseat) is shared only when this and "Share finished local games" below are both on (it also sends the platform and app version). Turning this off also stops sharing from this device; turning it on never turns this device on.</label>
    <h3 className="sect">Notifications</h3>
    <div className="note">A notification on your iPhone or iPad (in the Iron Tide app) when someone writes in an online game: team chat is your alliance's channel, global chat is World at war. It shows the sender's power and the message.</div>
    <label className="chk"><input type="checkbox" checked={me.push_team_chat !== false} onChange={(e) => patch({ pushTeamChat: e.target.checked } as Partial<Me>)} /> Team chat</label>
    <label className="chk"><input type="checkbox" checked={me.push_global_chat === true} onChange={(e) => patch({ pushGlobalChat: e.target.checked } as Partial<Me>)} /> Global chat</label>
    <SoloSharingHere accountOn={me.share_analytics !== false} />
    <h3 className="sect">Signed-in devices</h3>
    {sessions.map((s) => <div key={s.id} className="row">
      <span>{s.label ?? s.platform ?? "Device"}{s.current ? " (this one)" : ""} · last used {new Date(s.last_used_at).toLocaleDateString()}</span>
      {!s.current && <button className="linkish" onClick={async () => { await api("DELETE", `/me/sessions/${s.id}`).catch(() => {}); void loadSessions(); }}>Sign out</button>}
    </div>)}
    <div className="row"><button onClick={signOut}>Sign out here</button><button onClick={onClose}>Close</button></div>
    <BlockedPlayers />
    <h3 className="sect">Delete account</h3>
    <div className="note">Deletes your account, your record of wars and your sign-ins. Games you're playing carry on with the CPU in your seat. This can't be undone.</div>
    <div className="row"><input placeholder={`Type ${me.handle} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      <button className="danger" onClick={del} disabled={confirm !== me.handle}>Delete my account</button></div>
    <div role="alert">{err && <div className="formerr">{err}</div>}</div>
  </div>;
}

// ---------- "Think this is a mistake?" for a refused name ----------

/**
 * An email the player sends themself (like a chat report). Opening it needs an email app; with none set up a mailto
 * link does nothing or opens an empty setup screen, so the address and the text are shown with Copy buttons as well.
 */
function NameAppeal({ tried, report }: { tried: string; report: string }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const text = appealText(tried);
  const href = appealHref(report, tried);
  const copy = async (what: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setStatus(`${what} copied.`); }
    catch { setStatus(`Couldn't copy. Select the ${what.toLowerCase()} below and copy it.`); }
  };
  return <div className="appeal">
    <button className="linkish" aria-expanded={open} aria-controls="name-appeal" onClick={() => setOpen(!open)}>Think this is a mistake? Report it</button>
    {open && <div id="name-appeal">
      <p className="note" id="name-appeal-about">{appealDisclosure(report)}</p>
      <div className="row"><a href={href} aria-describedby="name-appeal-about">Open my email app</a></div>
      <p className="note">If no email app opens, send this text to <b>{report}</b> from any email account.</p>
      <div className="row"><button onClick={() => copy("Address", report)}>Copy address</button><button onClick={() => copy("Text", text)}>Copy text</button></div>
      <label>Text to send <textarea readOnly rows={4} value={text} /></label>
      <div role="status" className="note">{status}</div>
    </div>}
  </div>;
}

/** The home screen's Account entry for a signed-in player (also when playing locally): opens the account panel, with sign out. */
export function AccountEntry({ onSignedOut }: { onSignedOut?: () => void }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(() => !!getToken());
  useEffect(() => { if (signedIn) api<{ user: Me }>("GET", "/me").then((r) => setMe(r.user)).catch(() => setMe(null)); }, [signedIn]);
  if (!signedIn || me === null) return null;
  const update = (u: Me | null) => { if (u) { setMe(u); return; } setMe(null); setOpen(false); setSignedIn(false); onSignedOut?.(); };
  return <>
    <button type="button" className="acctbtn" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!me}>
      {me ? <>{AVATARS[me.avatar] ?? ""} @{me.handle} · Account</> : "Account"}
    </button>
    {open && me && <div className="acctpanel"><AccountPanel me={me} setMe={update} onClose={() => setOpen(false)} /></div>}
  </>;
}
