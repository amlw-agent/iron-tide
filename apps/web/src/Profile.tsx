import { useState } from "react";
import { POWERS, RULES, type PowerId, type Team } from "@game/engine";
import { summarize, type FinishedWar, type Record3 } from "@game/warbook";
import { loadProfile } from "./profileStore";
import { powerColor } from "./MapView";

const rec = (r: Record3) => `${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ""}`;
const RESULT = { win: "Won", loss: "Lost", draw: "Draw" } as const;

/** Share the report as a file through the system share sheet; where that isn't offered, open the print dialog (Save as PDF). */
async function shareReport(html: string, frame: HTMLIFrameElement | null, name: string) {
  try {
    const file = new File([html], `${name}.html`, { type: "text/html" });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if ((e as Error).name === "AbortError") return; }
  frame?.contentWindow?.print();
}

/** A finished war's report document, with Save as PDF and Share. Everything stays on this device. */
export function ReportViewer({ html, title, onClose }: { html: string; title: string; onClose: () => void }) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  return (
    <div className="reportview" role="dialog" aria-label="War report document">
      <div className="rvbar">
        <b>{title}</b>
        <span>
          <button onClick={() => frame?.contentWindow?.print()}>Save as PDF</button>
          <button className="primary" onClick={() => void shareReport(html, frame, title.replace(/\s+/g, "-").toLowerCase())}>Share</button>
          <button onClick={onClose} aria-label="Close">✕</button>
        </span>
      </div>
      <iframe ref={setFrame} title={title} srcDoc={html} sandbox="allow-same-origin allow-modals" />
    </div>
  );
}

/** Profile on the home screen: your record and your last five finished wars. Kept on this device only. */
export function ProfileCard({ refresh = 0 }: { refresh?: number }) {
  void refresh;
  const [open, setOpen] = useState<FinishedWar | null>(null);
  const profile = loadProfile();
  const s = summarize(profile);
  const pr = (p: PowerId) => s.byPower[p];
  return (
    <section className="profile">
      <h3>Your profile</h3>
      {s.total.played === 0 ? <p className="hint">Finish a war and your record and its war report appear here. Everything stays on this device.</p> : (
        <>
          <div className="pstats">
            <div><b>{s.total.wins}</b><span>Wins</span></div>
            <div><b>{s.total.losses}</b><span>Losses</span></div>
            <div><b>{rec(s.byTeam.Allies)}</b><span>As Allies</span></div>
            <div><b>{rec(s.byTeam.Axis)}</b><span>As Axis</span></div>
          </div>
          <div className="pchips">{POWERS.filter((p) => pr(p).played > 0).map((p) => <span key={p}><i style={{ background: powerColor(p) }} />{RULES.factions[p].name} {rec(pr(p))}</span>)}</div>
          <h4>Last {s.recent.length === 1 ? "game" : `${s.recent.length} games`}</h4>
          <ul className="plist">{s.recent.map((w) => (
            <li key={w.id}>
              <i style={{ background: powerColor(w.power) }} />
              <span><b className={w.result}>{RESULT[w.result]}</b> as {RULES.factions[w.power].name} <small>{w.team} · {w.rounds} rounds · {new Date(w.finishedAt).toLocaleDateString()}</small></span>
              {w.html ? <button onClick={() => setOpen(w)}>War report</button> : <small>report not kept</small>}
            </li>))}</ul>
        </>
      )}
      {open?.html && <ReportViewer html={open.html} title={`${RULES.factions[open.power].name} war report`} onClose={() => setOpen(null)} />}
    </section>
  );
}
export type { Team };
