// Asking before finished solo games are shared, and the switch to change it later (rules in telemetry.ts).
// iOS twin: SoloShareDialog and SoloShareToggle in SoloSharing.swift. Keep the wording the same on both.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { onSoloSharing, setSoloChoice, soloChoice, warShare, type SoloChoice } from "./telemetry";
import "./SoloSharing.css";

export const SHARE_TITLE = "Share finished local games?";
export const SHARE_TEXT = "Help balance Iron Tide and improve the CPU by sharing finished local games (solo and hotseat). We send each game's settings, moves and result, the platform and app version, and a random ID: one made for this device, or your account's gameplay ID if you're signed in. No chat, name or email. Nothing is sent unless you choose Share. You can change this any time in Settings; turning it off stops future uploads, but can't stop one already on its way or delete games already sent.";
const PRIVACY_URL = "https://irontide1942.com/privacy";

/** This device's choice, kept in step with every other screen that changes it. */
export function useSoloChoice(): SoloChoice {
  return useSyncExternalStore(onSoloSharing, soloChoice, () => null);
}
/** Whether the war with this id is waiting for the first answer. */
export function useAwaitingAnswer(id: string | undefined): boolean {
  return useSyncExternalStore(onSoloSharing, () => !!id && warShare(id) === "ask", () => false);
}

export function choiceNote(c: SoloChoice) {
  return c === "share" ? "On: finished local games on this device are shared."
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
    <p id={note} className="soloswitch-note">{choiceNote(c)} Solo and hotseat games: settings, moves and result with a random ID; never chat, your name or email. Turning it off can't stop an upload already on its way or delete games already sent. <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a></p>
  </div>;
}

/**
 * The one-time question, shown after a finished war's report is closed. Share and Don't share look and weigh the same,
 * and neither has focus at first. Escape closes it without an answer: the war keeps waiting and nothing is sent.
 */
export function SoloSharePrompt({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const title = useId(), body = useId();
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    box.current?.focus();
    return () => { before?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab") return;
    const f = Array.from(box.current?.querySelectorAll<HTMLElement>("button, a[href]") ?? []);
    if (!f.length) return;
    const first = f[0]!, last = f[f.length - 1]!, at = document.activeElement;
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (at === last || !box.current?.contains(at))) { e.preventDefault(); first.focus(); }
  };
  const choose = (c: "share" | "dont") => { setSoloChoice(c); onClose(); };
  return <div className="rmodal soloprompt">
    <div ref={box} className="rbox" role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={body} tabIndex={-1} onKeyDown={keys}>
      <div className="rhead"><span className="rbadge">Gameplay sharing</span><h3 id={title}>{SHARE_TITLE}</h3></div>
      <p id={body} className="rnote">{SHARE_TEXT}</p>
      <div className="soloprompt-choices">
        <button type="button" onClick={() => choose("share")}>Share</button>
        <button type="button" onClick={() => choose("dont")}>Don't share</button>
      </div>
      <a className="soloprompt-link" href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Privacy policy</a>
    </div>
  </div>;
}

/** A line on the finished war's panel while the question is unanswered, to open it again. */
export function SoloShareReminder({ onOpen }: { onOpen: () => void }) {
  return <p className="note soloreminder">Sharing finished local games isn't chosen yet, so this game hasn't been sent. <button type="button" className="linkish" onClick={onOpen}>Choose</button></p>;
}
