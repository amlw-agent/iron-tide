// Report and Block host for a game in Open games and in the lobby: per-row buttons, a report dialog (the host's name,
// the game's name, or something else) and a block confirmation. Both dialogs are modal (focus moves in, stays in,
// Escape closes, focus returns). The server keeps one report per target (a repeat is 409), at most 10 an hour, and never
// hides anything by itself: a moderator decides. iOS counterpart: SafetyButtons / ReportGameDialog in OnlineViews.swift.
// The wording is the same as #194's chat Report and Block (apps/web/src/safety.ts COPY). Once #183's a11y/modal.ts and
// #194's SafetyDialogs.tsx are on this branch's base, these dialogs move onto them and dialogFocus.ts goes.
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

/** The words shared with #194's chat Report and Block (its safety.ts COPY), so every report and block reads the same. */
export const COPY = {
  reported: "Reported. Our moderator will review it.",
  already: (what: string) => `${what} There's nothing more to do.`,
  reportBody: "What you report, the game and your reason go to our moderator. Nothing is hidden or changed until they decide, and the host isn't told who reported it.",
  blockPoints: [
    "Their chat is hidden from you in every game, on all your devices.",
    "If you are friends, the friendship ends.",
    "Neither of you can find the other by handle, send a friend request or invite, or join a game the other hosts, including through Find a game.",
    "You could still meet in a game someone else hosts. Iron Tide doesn't tell them you blocked them.",
  ],
  blockWhere: "You can unblock them in Account.",
} as const;

/** Sends a report; the answer is the line shown to the player. A repeat (409) ends as "already", as for chat reports. */
export async function sendReport(gameId: string, reason: ReportReason, note: string): Promise<string> {
  try {
    await api("POST", `/games/${gameId}/report-name`, { reason, note: note.trim() || undefined });
    return COPY.reported;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) return COPY.already(`${e.message}.`);
    if (e instanceof ApiError && e.status === 429) return "Too many reports in a short time. Wait a while, then try again.";
    return e instanceof ApiError ? e.message : "Couldn't reach the Iron Tide server, so we couldn't send the report. Check your connection and try again.";
  }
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
      <p className="note">{COPY.reportBody}</p>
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
    <ul className="note">{COPY.blockPoints.map((p) => <li key={p}>{p}</li>)}</ul>
    <p className="note">{COPY.blockWhere}</p>
    {err && <div className="formerr" role="alert">{err}</div>}
    <div className="row">
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" className="danger" onClick={async () => {
        try { await api("POST", "/blocks", { game: target.id }); onBlocked(); } catch (e) { setErr(e instanceof ApiError ? e.message : "Couldn't block. Try again."); }
      }}>Block</button>
    </div>
  </Dialog>;
}
