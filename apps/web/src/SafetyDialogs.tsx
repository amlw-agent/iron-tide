// The Report and Block confirmations. One look and one wording for everything a player can report or block (a chat
// message now; a name, an open game or its host can reuse these with their own `subject` and `send`). Both are modals
// from a11y/modal.ts: focus moves in and stays in, Escape cancels, focus goes back to the opener (or `fallback` when the
// opener has gone, e.g. the message that was blocked away). iOS: the .alert in ChatView.swift.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModal } from "./a11y/modal";
import { COPY, REPORT_REASONS, reportDetailMax, reportReason, safetyFailure, type ReportReasonId, type SafetyFailure } from "./safety";

/** A reason the player can pick. Chat uses the community-rules list (safety.ts REPORT_REASONS); Open games its own. */
export interface ReasonChoice { id: string; label: string }
import "./safety.css";

export type DialogResult = "done" | "cancel" | "already";

function Failure({ f, retry, signInHref }: { f: SafetyFailure; retry: () => void; signInHref?: string }) {
  return <div className="sferr" role="alert">
    <p>{f.message}</p>
    {f.retry && <button type="button" onClick={retry}>Retry</button>}
    {f.signIn && <a className="sfbtn" href={signInHref ?? "/"}>Sign in again</a>}
  </div>;
}

/**
 * Report something to the moderator, with a reason from the community rules and optional detail.
 * `who`: "@ben" or the power's name. `quote`: the reported text, shown so the player sees what they are reporting.
 * `send(reason, picked)` posts it (reason: "<label>: <detail>" for chat; picked: the reason's id and the detail, for a
 * server that takes them apart). A 409 (already reported, or already removed by a moderator) ends as "already".
 * `reasons`, `about` and `detailMax` let Open games (#192) use the same dialog with its own reasons and limit.
 */
export function ReportDialog({ who, quote, title = COPY.reportTitle, body, send, onClose, fallback, signInHref, reasons, about = "message", detailMax }: {
  who: string; quote?: string; title?: string; body?: string; send: (reason: string, picked: { id: string; detail: string }) => Promise<unknown>;
  onClose: (r: DialogResult) => void; fallback?: () => HTMLElement | null | undefined; signInHref?: string;
  reasons?: readonly ReasonChoice[]; about?: "message" | "game"; detailMax?: number;
}) {
  const choices: readonly ReasonChoice[] = reasons ?? REPORT_REASONS;
  const box = useRef<HTMLDivElement>(null);
  const head = useId(), desc = useId(), detailId = useId(), countId = useId();
  const [reason, setReason] = useState<string | null>(null);
  const [detail, setDetail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "already">("idle");
  const [fail, setFail] = useState<SafetyFailure | null>(null);
  const result = useRef<DialogResult>("cancel");
  const close = () => onClose(state === "sent" ? "done" : state === "already" ? "already" : result.current);
  useModal(box, { onEscape: close, fallback });
  const go = async () => {
    if (!reason || state === "sending") return;
    setState("sending"); setFail(null);
    const text = reasons ? (detail.trim() ? `${choices.find((r) => r.id === reason)!.label}: ${detail.trim()}` : choices.find((r) => r.id === reason)!.label) : reportReason(reason as ReportReasonId, detail);
    try { await send(text, { id: reason, detail: detail.trim() }); setState("sent"); result.current = "done"; }
    catch (e) {
      const f = safetyFailure(e, "report", about);
      setFail(f);
      setState((e as { status?: number })?.status === 409 ? "already" : "idle");
    }
  };
  // The finished states replace the form, so focus moves to their only button (the form's controls are gone).
  const doneBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (state === "sent" || state === "already") doneBtn.current?.focus(); }, [state]);
  return createPortal(
    <div className="rmodal sfmodal" onClick={close}>
      <div ref={box} tabIndex={-1} className="rbox sfbox" role="dialog" aria-modal="true" aria-labelledby={head} aria-describedby={desc} onClick={(e) => e.stopPropagation()}>
        <div className="rhead"><span className="rbadge">Report</span><h3 id={head}>{title}</h3></div>
        {state === "sent" ? <>
          <p id={desc} className="sfok" role="status">{COPY.reported}</p>
          <div className="row"><button ref={doneBtn} className="primary" onClick={close}>Done</button></div>
        </> : state === "already" ? <>
          <p id={desc} className="sfok" role="status">{fail?.message}</p>
          <div className="row"><button ref={doneBtn} onClick={close}>Close</button></div>
        </> : <>
          {quote !== undefined && <blockquote className="sfquote"><span className="sr-only">Message: </span>{quote}</blockquote>}
          <p id={desc} className="rnote">{body ?? COPY.reportBody(who)}</p>
          <fieldset className="sfreasons" disabled={state === "sending"}>
            <legend>Why are you reporting it?</legend>
            {choices.map((r, i) => <label key={r.id} className="sfreason">
              <input type="radio" name={`reason-${head}`} value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} data-autofocus={i === 0 || undefined} />
              <span>{r.label}</span>
            </label>)}
          </fieldset>
          <label className="sfdetail" htmlFor={detailId}>What happened (optional)</label>
          <textarea id={detailId} className="sfdetailbox" rows={3} value={detail} disabled={state === "sending"} aria-describedby={countId}
            maxLength={detailMax ?? (reason ? reportDetailMax(reason as ReportReasonId) : reportDetailMax("impersonation"))} onChange={(e) => setDetail(e.target.value)} />
          <small id={countId} className="sfcount">Only our moderator reads this.</small>
          {fail && <Failure f={fail} retry={go} signInHref={signInHref} />}
          <div className="row">
            <button className="primary" onClick={go} disabled={!reason} aria-disabled={state === "sending" || undefined} aria-describedby={!reason ? `${head}-need` : undefined}>{state === "sending" ? "Sending…" : "Send report"}</button>
            <button onClick={close}>Cancel</button>
          </div>
          {!reason && <small id={`${head}-need`} className="sfcount">Choose a reason to send the report.</small>}
        </>}
      </div>
    </div>, document.body);
}

/** Block a player, after saying exactly what that does. Focus starts on Cancel (the safe choice). */
export function BlockDialog({ who, block, onClose, fallback, signInHref, points = COPY.blockPoints, title }: {
  who: string; block: () => Promise<unknown>; onClose: (r: DialogResult) => void;
  fallback?: () => HTMLElement | null | undefined; signInHref?: string; points?: readonly string[]; title?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const head = useId(), desc = useId();
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<SafetyFailure | null>(null);
  useModal(box, { onEscape: () => onClose("cancel"), fallback });
  const go = async () => {
    if (busy) return;
    setBusy(true); setFail(null);
    try { await block(); onClose("done"); }
    catch (e) { setFail(safetyFailure(e, "block")); setBusy(false); }
  };
  return createPortal(
    <div className="rmodal sfmodal" onClick={() => onClose("cancel")}>
      <div ref={box} tabIndex={-1} className="rbox sfbox" role="alertdialog" aria-modal="true" aria-labelledby={head} aria-describedby={desc} onClick={(e) => e.stopPropagation()}>
        <div className="rhead"><span className="rbadge">Block</span><h3 id={head}>{title ?? COPY.blockTitle(who)}</h3></div>
        <ul id={desc} className="sfpoints">{points.map((p) => <li key={p}>{p}</li>)}</ul>
        <p className="rnote">{COPY.blockWhere}</p>
        {fail && <Failure f={fail} retry={go} signInHref={signInHref} />}
        <div className="row">
          <button className="danger" onClick={go} aria-disabled={busy || undefined}>{busy ? "Blocking…" : `Block ${who}`}</button>
          <button data-autofocus onClick={() => onClose("cancel")}>Cancel</button>
        </div>
      </div>
    </div>, document.body);
}
