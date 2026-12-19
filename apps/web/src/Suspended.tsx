// Shown when sign-in is refused because the account is suspended: the notice, what deleting the account does, and a
// confirmation dialog that proves the identity again (fresh Apple or Google sign-in, or a fresh emailed code) before
// POST /auth/delete-suspended. That route never signs anyone in.
import { useEffect, useRef, useState } from "react";
import { api, ApiError, setTokens } from "./api";
import { COPY, CONFIRM_WORD, SUPPORT_EMAIL, confirmed, dialogKey, failure, next, type Event, type Failure, type Method, type Step } from "./suspendedFlow";

/** How the dialog proves the identity. Supplied by the sign-in screen, which knows the providers' settings. */
export interface Provers {
  /** Runs Sign in with Apple again with a fresh nonce; resolves to the new ID token and that nonce. */
  apple?: () => Promise<{ idToken: string; nonce: string }>;
  /** Renders Google's button into `el` with a fresh nonce; calls back with the new credential. */
  google?: (el: HTMLElement, done: (p: { idToken: string; nonce: string }) => void) => void;
}

export function SuspendedScreen({ method, provers, onBack, initial = "notice" }: { method: Method; provers: Provers; onBack: () => void; initial?: Step }) {
  const [step, setStep] = useState<Step>(initial);
  const [fail, setFail] = useState<Failure | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const go = (ev: Event) => setStep((s) => next(s, ev));

  const remove = async (proof: Record<string, string>) => {
    go("submit");
    try {
      await api("POST", "/auth/delete-suspended", { provider: method.kind, ...proof });
      setTokens(null); // nothing should be stored, but make sure no session survives on this device
      go("succeeded");
    } catch (e) {
      setFail(e instanceof ApiError ? failure(e.status, e.data.code) : failure(0));
      go("failed");
    }
  };

  if (step === "deleted") return <div className="setup" role="status">
    <h1>{COPY.doneTitle}</h1>
    <p className="sub">{COPY.doneBody}</p>
    <div className="row"><button className="primary big" onClick={onBack}>{COPY.done}</button></div>
  </div>;

  return <div className="setup">
    <h1>{COPY.title}</h1>
    <p className="sub">{COPY.body.split(SUPPORT_EMAIL)[0]}<a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>{COPY.body.split(SUPPORT_EMAIL)[1]}</p>
    {step === "notice" && <div className="row">
      <button ref={opener} className="danger" onClick={() => go("delete")}>{COPY.deleteButton}</button>
      <button onClick={onBack}>{COPY.back}</button>
    </div>}
    {step !== "notice" && <Explain />}
    {step === "explain" && <div className="row">
      <button ref={opener} className="danger" onClick={() => go("continue")} autoFocus>{COPY.continue}</button>
      <button onClick={() => go("cancel")}>{COPY.cancel}</button>
    </div>}
    {(step === "confirm" || step === "working") && <ConfirmDialog method={method} provers={provers} busy={step === "working"} onCancel={() => { go("cancel"); }} onProof={remove} returnFocus={opener} />}
    {step === "failed" && fail && <div role="alert">
      <div className="formerr">{fail.message}</div>
      <div className="row">
        {fail.retry && <button className="primary" onClick={() => go("retry")}>{COPY.retry}</button>}
        <button onClick={() => go("cancel")}>{COPY.cancel}</button>
      </div>
    </div>}
  </div>;
}

export function Explain() {
  return <section aria-labelledby="del-explain">
    <h2 id="del-explain">{COPY.explainTitle}</h2>
    <h3>{COPY.deletedHeading}</h3>
    <ul>{COPY.deleted.map((t) => <li key={t}>{t}</li>)}</ul>
    <h3>{COPY.keptHeading}</h3>
    <ul>{COPY.kept.map((t) => <li key={t}>{t}</li>)}</ul>
    <p><strong>{COPY.finality}</strong></p>
    <p><strong>{COPY.notLifted}</strong></p>
  </section>;
}

/** The final confirmation: an alert dialog that holds focus, closes on Escape and gives focus back when it closes. */
export function ConfirmDialog({ method, provers, busy, onCancel, onProof, returnFocus }: {
  method: Method; provers: Provers; busy: boolean; onCancel: () => void; onProof: (p: Record<string, string>) => void; returnFocus?: React.RefObject<HTMLElement | null>;
}) {
  const [typed, setTyped] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const google = useRef<HTMLDivElement>(null);
  const ok = confirmed(typed);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => { (returnFocus?.current ?? before)?.focus?.(); };
  }, []);
  // Google's own button is the final action for Google accounts, rendered (with a fresh nonce) once DELETE is typed.
  useEffect(() => {
    if (method.kind === "google" && ok && google.current && provers.google) provers.google(google.current, (p) => onProof({ idToken: p.idToken, nonce: p.nonce }));
  }, [ok]);

  const onKey = (e: React.KeyboardEvent) => {
    const els = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") ?? []);
    const r = dialogKey(e.key, e.shiftKey, els.indexOf(document.activeElement as HTMLElement), els.length);
    if (r.cancel) { e.preventDefault(); onCancel(); }
    else if (r.focus !== undefined) { e.preventDefault(); els[r.focus]?.focus(); }
  };
  const apple = async () => {
    setErr("");
    try { const p = await provers.apple!(); onProof({ idToken: p.idToken, nonce: p.nonce }); }
    catch { setErr("Apple didn't confirm it was you. Try again."); }
  };
  const sendCode = async () => {
    if (method.kind !== "email") return;
    setErr("");
    try { await api("POST", "/auth/email/start", { email: method.email }); setCodeSent(true); }
    catch (e) { setErr(e instanceof ApiError ? failure(e.status, e.data.code).message : failure(0).message); }
  };

  return <div className="modal" onKeyDown={onKey}>
    <div className="rbox" ref={box} role="alertdialog" aria-modal="true" aria-labelledby="del-confirm-title" aria-describedby="del-confirm-body">
      <h2 id="del-confirm-title">{COPY.confirmTitle}</h2>
      <p id="del-confirm-body">{COPY.confirmBody[method.kind]} {COPY.finality} {COPY.notLifted}</p>
      <label>{COPY.typeLabel}
        <input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" aria-describedby="del-confirm-body" placeholder={CONFIRM_WORD} disabled={busy} />
      </label>
      {method.kind === "email" && codeSent && <>
        <div className="note">{COPY.codeSent(method.email)}</div>
        <label>{COPY.codeLabel}
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} disabled={busy} />
        </label>
      </>}
      {err && <div className="formerr" role="alert">{err}</div>}
      <div className="row">
        {method.kind === "apple" && <button className="danger" disabled={!ok || busy} onClick={apple}>{COPY.deletePermanently}</button>}
        {method.kind === "email" && !codeSent && <button className="danger" disabled={!ok || busy} onClick={sendCode}>{COPY.sendCode}</button>}
        {method.kind === "email" && codeSent && <button className="danger" disabled={!ok || busy || code.length !== 6} onClick={() => onProof({ email: method.email, code })}>{COPY.deletePermanently}</button>}
        {method.kind === "google" && ok && <><div className="note">{COPY.googleHint}</div><div ref={google} className="gsi" /></>}
        <button onClick={onCancel} disabled={busy}>{COPY.cancel}</button>
      </div>
    </div>
  </div>;
}
