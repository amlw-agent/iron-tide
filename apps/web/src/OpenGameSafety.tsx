// Report and Block host for a game in Open games and in the lobby: per-row buttons that open #194's Report and Block
// dialogs (SafetyDialogs.tsx, modal through #183's a11y/modal.ts: focus moves in and stays in, the page behind is inert,
// Escape closes, focus returns). The server keeps one report per target (a repeat is 409, shown as "already reported,
// nothing more to do", as for a chat message), at most 10 an hour, and never hides anything by itself: a moderator
// decides. The words are #194's (safety.ts COPY). iOS counterpart: SafetyButtons / ReportGameDialog in OnlineViews.swift.
import { useRef, useState } from "react";
import { api } from "./api";
import { BlockDialog, ReportDialog } from "./SafetyDialogs";
import { COPY as SAFETY } from "./safety";

export interface SafetyTarget { id: string; name: string; hostHandle: string | null }

export const REPORT_REASONS = [
  { id: "player_name", label: "The host's name is offensive" },
  { id: "game_name", label: "The game name is offensive" },
  { id: "game_other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];
/** The server keeps up to 300 characters of detail with a name or game report. */
export const NOTE_MAX = 300;

/** The accessible names of the row actions, e.g. "Report game Open war (4 players)" and "Block host @ann_1". */
export const reportLabel = (t: SafetyTarget) => `Report game ${t.name}`;
export const blockLabel = (t: SafetyTarget) => (t.hostHandle ? `Block host @${t.hostHandle}` : `Block the host of ${t.name}`);
export const hostLabel = (t: SafetyTarget) => (t.hostHandle ? `@${t.hostHandle}` : "this host");

/** #194's words, plus the one line that differs: what a name or game report sends. */
export const COPY = {
  reported: SAFETY.reported,
  reportBody: "What you report, the game and your reason go to our moderator. Nothing is hidden or changed until they decide, and the host isn't told who reported it.",
  blockPoints: SAFETY.blockPoints,
  blockWhere: SAFETY.blockWhere,
} as const;

/** Sends a report about the game or its host. Errors are thrown for the dialog (safetyFailure(e, "report", "game")). */
export const sendNameReport = (gameId: string, reason: ReportReason, note: string) =>
  api("POST", `/games/${gameId}/report-name`, { reason, note: note.trim() || undefined });
export const blockHost = (gameId: string) => api("POST", "/blocks", { game: gameId });

/** Report and Block host buttons for one game. */
export function SafetyButtons({ target, onBlocked, send = sendNameReport, block = blockHost }: {
  target: SafetyTarget; onBlocked: () => void; send?: typeof sendNameReport; block?: typeof blockHost;
}) {
  const [open, setOpen] = useState<"report" | "block" | null>(null);
  const row = useRef<HTMLDivElement>(null);
  // after a block the row may be gone (the game leaves Open games): focus goes to the list's first control instead
  const fallback = () => row.current?.isConnected ? row.current.querySelector("button") : document.querySelector<HTMLElement>("main button, button");
  return <div className="safety-actions" ref={row}>
    <button type="button" className="linkish" aria-label={reportLabel(target)} aria-haspopup="dialog" onClick={() => setOpen("report")}>Report</button>
    <button type="button" className="linkish" aria-label={blockLabel(target)} aria-haspopup="dialog" onClick={() => setOpen("block")}>Block host</button>
    {open === "report" && <ReportDialog who={hostLabel(target)} title={`Report "${target.name}"`} body={COPY.reportBody} reasons={REPORT_REASONS}
      about="game" detailMax={NOTE_MAX} send={(_, p) => send(target.id, p.id as ReportReason, p.detail)} onClose={() => setOpen(null)} fallback={fallback} />}
    {open === "block" && <BlockDialog who={hostLabel(target)} block={() => block(target.id)} fallback={fallback}
      onClose={(r) => { setOpen(null); if (r === "done") onBlocked(); }} />}
  </div>;
}
