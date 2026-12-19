// Report and Block host for a game in Open games and in the lobby: per-row buttons, a report dialog (the host's name,
// the game's name, or something else) and a block confirmation. Both dialogs are modal (focus moves in, stays in,
// Escape closes, focus returns). The server keeps one report per target, at most 10 an hour, and never hides anything
// by itself: a moderator decides. iOS counterpart: OpenGameSafety.swift.
import { useId, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";
import { useDialogFocus } from "./dialogFocus";

export interface SafetyTarget { id: string; name: string; hostHandle: string | null }

export const REPORT_REASONS = [
  { value: "player_name", label: "The host's name is offensive" },
  { value: "game_name", label: "The game name is offensive" },
  { value: "game_other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["value"];

/** The accessible names of the row actions, e.g. "Report game Open war (4 players)" and "Block host @ann_1". */
export const reportLabel = (t: SafetyTarget) => `Report game ${t.name}`;
export const blockLabel = (t: SafetyTarget) => (t.hostHandle ? `Block host @${t.hostHandle}` : `Block the host of ${t.name}`);

/** Sends a report; the answer is the line shown to the player. */
export async function sendReport(gameId: string, reason: ReportReason, note: string): Promise<string> {
  try {
    const r = await api<{ duplicate?: boolean }>("POST", `/games/${gameId}/report-name`, { reason, note: note.trim() || undefined });
    return r.duplicate ? "You've already reported this. A moderator will look at it." : "Thanks. The report went to a moderator, who decides what happens. The host isn't told who reported it.";
  } catch (e) { return e instanceof ApiError ? e.message : "Couldn't send the report. Try again."; }
}

/** Report and Block host buttons for one game. */
export function SafetyButtons({ target, onBlocked }: { target: SafetyTarget; onBlocked: () => void }) {
  const [open, setOpen] = useState<"report" | "block" | null>(null);
  return <div className="safety-actions">
    <button type="button" className="linkish" aria-label={reportLabel(target)} aria-haspopup="dialog" onClick={() => setOpen("report")}>Report</button>
    <button type="button" className="linkish" aria-label={blockLabel(target)} aria-haspopup="dialog" onClick={() => setOpen("block")}>Block host</button>
    {open === "report" && <ReportDialog target={target} onClose={() => setOpen(null)} />}
    {open === "block" && <BlockHostDialog target={target} onClose={() => setOpen(null)} onBlocked={() => { setOpen(null); onBlocked(); }} />}
  </div>;
}

/** The frame both dialogs share: a labelled modal over a dimmed backdrop. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(ref, onClose);
  return <div className="modal" onClick={onClose}>
    <div ref={ref} className="rbox safety-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
      <h2 id={titleId} className="rtitle">{title}</h2>
      {children}
    </div>
  </div>;
}

export function ReportDialog({ target, onClose, send = sendReport }: { target: SafetyTarget; onClose: () => void; send?: typeof sendReport }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const group = useId();
  return <Dialog title={`Report "${target.name}"`} onClose={onClose}>
    {done ? <>
      <p className="note" role="status">{done}</p>
      <div className="row"><button type="button" className="primary" onClick={onClose}>Close</button></div>
    </> : <>
      <fieldset className="safety-reasons">
        <legend className="note">What's wrong?</legend>
        {REPORT_REASONS.map((r) => <label key={r.value} className="chk">
          <input type="radio" name={group} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} /> {r.label}
        </label>)}
      </fieldset>
      <label className="safety-note">Details (optional)
        <textarea value={note} maxLength={300} rows={3} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="note">A moderator reads every report. Nothing is hidden until they decide, and the host isn't told who reported it.</p>
      <div className="row">
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" className="primary" disabled={!reason || busy} onClick={async () => { setBusy(true); setDone(await send(target.id, reason!, note)); setBusy(false); }}>Send report</button>
      </div>
    </>}
  </Dialog>;
}

export function BlockHostDialog({ target, onClose, onBlocked }: { target: SafetyTarget; onClose: () => void; onBlocked: () => void }) {
  const [err, setErr] = useState("");
  const who = target.hostHandle ? `@${target.hostHandle}` : "this host";
  return <Dialog title={`Block ${who}?`} onClose={onClose}>
    <p className="note">You won't see their games under Open games, Find a game won't put you with them, their chat is hidden from you, and they can't invite you or ask to be friends. You can unblock them in Account.</p>
    {err && <div className="formerr" role="alert">{err}</div>}
    <div className="row">
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" className="danger" onClick={async () => {
        try { await api("POST", "/blocks", { game: target.id }); onBlocked(); } catch (e) { setErr(e instanceof ApiError ? e.message : "Couldn't block. Try again."); }
      }}>Block</button>
    </div>
  </Dialog>;
}
