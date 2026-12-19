// Asking before finished local games (solo and hotseat) are shared, and the switch to change it later (rules in
// telemetry.ts). iOS twin: SoloShareDialog and SoloShareToggle in SoloSharing.swift. Keep the wording the same on both.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { answerWar, onSoloSharing, setSoloChoice, soloChoice, warLabel, warShare, type SoloChoice } from "./telemetry";
import "./SoloSharing.css";

export const SHARE_TITLE = "Share finished local games?";
export const SHARE_TEXT = "Help balance Iron Tide and improve the CPU by sharing finished local games (solo and hotseat). We send each game's settings, moves and result, the platform and app version, and a random ID: one made for this device, or your account's gameplay ID if you're signed in. No chat, name or email. Nothing is sent unless you choose Share. You can change this any time in Settings; turning it off stops future uploads, but can't stop one already on its way or delete games already sent.";
export const WAR_TITLE = "Share this war?";
export const WAR_TEXT = "It wasn't shared because you hadn't answered when it ended. Share sends only this war: its settings, moves and result, the platform and app version, and a random ID. No chat, name or email. Your setting for other games doesn't change.";
/** The two scope lines above the details: what happens to this war, and to games that end later. */
export const SCOPE = {
  general: [["This war", "sent only if you choose Share."], ["Future local games", "follow your choice; change it any time in Settings."]],
  war: [["This war", "sent only if you choose Share this war."], ["Future local games", "not changed by this answer."]],
} as const;
const PRIVACY_URL = "https://irontide1942.com/privacy";

/** This device's choice, kept in step with every other screen that changes it. */
export function useSoloChoice(): SoloChoice {
  return useSyncExternalStore(onSoloSharing, soloChoice, () => null);
}
/** Whether the war with this id is waiting for its own answer. */
export function useAwaitingAnswer(id: string | undefined): boolean {
  return useSyncExternalStore(onSoloSharing, () => !!id && warShare(id) === "ask" && !!warLabel(id), () => false);
}

export function choiceNote(c: SoloChoice) {
  return c === "share" ? "On: local games that end from now on are shared."
    : c === "dont" ? "Off: nothing from this device is shared."
    : "Not chosen yet: nothing is shared until you choose.";
}

/** The permanent switch: setup screen, in-game settings and the account panel. Off until the player turns it on. */
export function SoloShareSwitch() {
  const c = useSoloChoice();
  const note = useId();
  return <div className="soloswitch">
    <label className="chk"><input type="checkbox" role="switch" checked={c === "share"} aria-checked={c === "share"} aria-describedby={note}
      onChange={(e) => setSoloChoice(e.target.checked ? "share" : "dont")} /> Share finished local games</label>
    <p id={note} className="soloswitch-note">{choiceNote(c)} Solo and hotseat games: settings, moves and result with a random ID; never chat, your name or email. A war you didn't answer for is only sent if you choose Share on that war's own question. Turning it off can't stop an upload already on its way or delete games already sent. <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a></p>
  </div>;
}

/**
 * The question about one finished war, shown after its report is closed, and again from its panel's reminder. It names the
 * war. While the device choice is not made, it also sets it ("Share finished local games?"); once it is, it only answers
 * for this war ("Share this war?"). Both answers look and weigh the same, and neither has focus at first. Escape closes it
 * without an answer: the war keeps waiting and nothing is sent.
 */
export function SoloSharePrompt({ warId, onClose }: { warId: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const title = useId(), body = useId();
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  const [general] = useState(() => soloChoice() === null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const label = warLabel(warId);
  useEffect(() => {
    box.current?.focus();
    return () => { before?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!label) return null; // a war the question can't name is never offered
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab") return;
    const f = Array.from(box.current?.querySelectorAll<HTMLElement>("button, summary, a[href]") ?? []);
    if (!f.length) return;
    const first = f[0]!, last = f[f.length - 1]!, at = document.activeElement;
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (at === last || !box.current?.contains(at))) { e.preventDefault(); first.focus(); }
  };
  const choose = (c: "share" | "dont") => { answerWar(warId, c); if (general) setSoloChoice(c); onClose(); };
  return <div className="rmodal soloprompt">
    <div ref={box} className="rbox" role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={body} tabIndex={-1} onKeyDown={keys}>
      <div className="rhead"><span className="rbadge">Gameplay sharing</span><h3 id={title}>{general ? SHARE_TITLE : WAR_TITLE}</h3></div>
      <div id={body}>
        <p className="soloprompt-war"><b>{general ? "The war that just ended:" : "This war:"}</b> {label}</p>
        <dl className="soloprompt-scope">
          {(general ? SCOPE.general : SCOPE.war).map(([k, v]) => <div key={k}><dt>{k}:</dt> <dd>{v}</dd></div>)}
        </dl>
      </div>
      <div className="soloprompt-choices">
        <button type="button" onClick={() => choose("share")}>{general ? "Share" : "Share this war"}</button>
        <button type="button" onClick={() => choose("dont")}>{general ? "Don't share" : "Don't share this war"}</button>
      </div>
      <details className="soloprompt-details" open={detailsOpen} onToggle={(e) => setDetailsOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary aria-expanded={detailsOpen} aria-controls={detailsId}>
          <svg className="chev" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {detailsOpen ? "Hide details" : "Show details"}
        </summary>
        <p id={detailsId}>{general ? `${SHARE_TEXT} Your answer also applies to this war.` : WAR_TEXT}</p>
      </details>
      <a className="soloprompt-link" href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a>
    </div>
  </div>;
}

/** A line on the finished war's panel while that war has no answer, naming it, to open its question again. */
export function SoloShareReminder({ warId, onOpen }: { warId: string; onOpen: () => void }) {
  const label = warLabel(warId);
  if (!label) return null;
  return <p className="note soloreminder">This war ({label}) hasn't been shared: you haven't answered for it. <button type="button" className="linkish" onClick={onOpen}>Choose for this war</button></p>;
}
