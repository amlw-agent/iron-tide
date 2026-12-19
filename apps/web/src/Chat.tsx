import { useEffect, useRef, useState } from "react";
import { RULES, CHAT_MAX, filterText, teamOfPower, visibleChat, type Action, type ChatChannel, type ChatMessage, type GameState, type PowerId } from "@game/engine";
import { powerColor } from "./MapView";
import { announce } from "./a11y/announce";
import { BlockDialog, ReportDialog } from "./SafetyDialogs";
import { authorLabel, blockPlayer, COPY, reportMessage, type Author, type ChatSafety } from "./safety";

export { teamOfPower, visibleChat };

/** Which message's actions are open, and which dialog (if any) is up for it. */
type Open = { id: number; dialog?: "report" | "block" } | null;

/**
 * Chat drawer. In an online game (`safety` given) each message from another human player has an actions button with
 * Report message and Block: the row itself is focusable too (Enter or Space opens the actions, Up and Down move between
 * messages). Your own messages, the CPU's and empty seats' have none. iOS: ChatView.swift (context menu on a message).
 */
export function Chat({ game, speakers, as, setAs, act, seen, safety }: {
  game: GameState; speakers: PowerId[]; as: PowerId; setAs: (p: PowerId) => void; act: (a: Action, quiet?: boolean) => boolean; seen: (id: number) => void;
  safety?: ChatSafety;
}) {
  const team = teamOfPower(as);
  const [tab, setTab] = useState<ChatChannel>("all");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<Open>(null);
  /** Reported in this visit: the Report action becomes "Reported". */
  const [reported, setReported] = useState<Set<number>>(() => new Set());
  /** Players just blocked: hidden at once, before the game view comes back without them. */
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const authorOf = (m: ChatMessage): Author | null => (!safety || speakers.includes(m.from) ? null : safety.authorOf(m.from));
  const msgs = visibleChat(game, team).filter((m) => m.channel === tab && !hidden.has(authorOf(m)?.userId ?? ""));
  const last = visibleChat(game, team).slice(-1)[0]?.id ?? 0;
  const teamLabel = team === "Allies" ? "Allies" : "Axis";

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); seen(last); }, [msgs.length, tab, last]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = () => {
    const t = text.trim(); if (!t) return;
    if (act({ type: "chat", from: as, channel: tab, text: t }, false)) setText("");
  };
  const row = (id: number | undefined) => (id === undefined ? null : list.current?.querySelector<HTMLElement>(`[data-mid="${id}"]`) ?? null);
  const actionsButton = (id: number) => row(id)?.querySelector<HTMLElement>(".mact") ?? row(id);
  const focusMenu = (id: number) => requestAnimationFrame(() => row(id)?.querySelector<HTMLElement>(".cmenu button")?.focus());
  const toggle = (id: number, viaKeyboard = false) => {
    setOpen((o) => (o?.id === id && !o.dialog ? null : { id }));
    if (viaKeyboard) focusMenu(id);
  };
  const closeMenu = (id: number) => { setOpen(null); actionsButton(id)?.focus(); };

  const sel = open ? msgs.find((m) => m.id === open.id) : undefined;
  const selAuthor = sel ? authorOf(sel) : null;
  /** After a block: the next message that stays, else the one before, else the message box. */
  const afterBlock = (blocked: Author) => {
    const i = msgs.findIndex((m) => m.id === sel?.id);
    const stays = (m: ChatMessage) => authorOf(m)?.userId !== blocked.userId;
    return msgs.slice(i + 1).find(stays) ?? msgs.slice(0, Math.max(0, i)).reverse().find(stays);
  };
  /** Where focus goes once the block dialog closes (a ref: the dialog reads it as it unmounts). */
  const blockNext = useRef<number | undefined>(undefined);

  return (
    <div className="chat">
      <div className="chips">
        <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>World at war</button>
        <button className={tab === "team" ? "on" : ""} onClick={() => setTab("team")}>{teamLabel} only</button>
      </div>
      <div className="chatlist" ref={list}>
        {!msgs.length && <p className="dempty">{tab === "all" ? "Nothing said yet. Everyone at the table can read this channel." : `Only the ${teamLabel} can read this channel.`}</p>}
        {msgs.map((m, i) => {
          const a = authorOf(m), power = RULES.factions[m.from].name;
          const body = filterText(m.text).masked;
          if (!a) return (
            <div key={m.id} data-mid={m.id} tabIndex={-1} className={`cmsg ${speakers.includes(m.from) ? "own" : ""}`}>
              <i style={{ background: powerColor(m.from) }} />
              <div><b>{power}</b><small>Round {m.round}</small><p>{body}</p></div>
            </div>);
          const who = authorLabel(a), menuOpen = open?.id === m.id && !open.dialog, textId = `cm-${m.id}`;
          return (
            <div key={m.id} data-mid={m.id} tabIndex={0} role="group" className="cmsg acts"
              aria-label={`Message from ${power}${a.handle ? `, @${a.handle}` : ""}, round ${m.round}`} aria-describedby={textId} aria-keyshortcuts="Enter Space"
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(m.id, true); }
                else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const step = e.key === "ArrowDown" ? 1 : -1;
                  for (let j = i + step; j >= 0 && j < msgs.length; j += step) { const r = row(msgs[j]!.id); if (r && r.tabIndex === 0) { r.focus(); break; } }
                }
              }}>
              <i style={{ background: powerColor(m.from) }} />
              <div><b>{power}</b>{a.handle && <span className="who2">@{a.handle}</span>}<small>Round {m.round}</small><p id={textId}>{body}</p></div>
              <button type="button" className="mact" aria-label={`Actions for message from ${who}`} aria-expanded={menuOpen} aria-controls={menuOpen ? `cmenu-${m.id}` : undefined}
                onClick={(e) => toggle(m.id, e.detail === 0)}>⋯</button>
              {menuOpen && <div id={`cmenu-${m.id}`} className="cmenu" role="group" aria-label={`Actions for message from ${who}`}
                onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); closeMenu(m.id); } }}>
                {reported.has(m.id) ? <span className="done">Reported</span>
                  : <button type="button" onClick={() => setOpen({ id: m.id, dialog: "report" })}>Report message</button>}
                <button type="button" className="danger" onClick={() => setOpen({ id: m.id, dialog: "block" })}>Block {who}</button>
              </div>}
            </div>);
        })}
      </div>
      {open?.dialog === "report" && sel && selAuthor && safety && <ReportDialog who={authorLabel(selAuthor)} quote={filterText(sel.text).masked}
        signInHref={`/?game=${safety.gameId}`}
        send={(reason) => reportMessage(safety.gameId, sel.id, reason)}
        fallback={() => row(sel.id)}
        onClose={(r) => {
          const id = sel.id;
          if (r !== "cancel") setReported((s) => new Set(s).add(id));
          setOpen(null);
          if (r === "done") setTimeout(() => announce(COPY.reportedShort), 60);
        }} />}
      {open?.dialog === "block" && sel && selAuthor && safety && <BlockDialog who={authorLabel(selAuthor)}
        signInHref={`/?game=${safety.gameId}`}
        block={async () => { await blockPlayer(safety.gameId, selAuthor.power); blockNext.current = afterBlock(selAuthor)?.id; }}
        fallback={() => row(blockNext.current) ?? input.current}
        onClose={(r) => {
          setOpen(null);
          if (r !== "done") return;
          const who = authorLabel(selAuthor), userId = selAuthor.userId;
          setHidden((h) => new Set(h).add(userId));
          setTimeout(() => announce(COPY.blocked(who)), 60);
          // the server now leaves their messages out of this game view, and the other devices reload theirs (user event)
          void safety.reload().finally(() => setHidden((h) => { const n = new Set(h); n.delete(userId); return n; }));
        }} />}
      <div className="chatform">
        {speakers.length > 1 && (
          <label className="aslbl">Speaking as
            <select value={as} onChange={(e) => setAs(e.target.value as PowerId)}>{speakers.map((p) => <option key={p} value={p}>{RULES.factions[p].name}</option>)}</select>
          </label>
        )}
        <div className="row">
          <input ref={input} value={text} maxLength={CHAT_MAX} placeholder={tab === "all" ? "Message the world…" : `Message the ${teamLabel}…`} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") send(); }} />
          <button className="primary" onClick={send} disabled={!text.trim()}>Send</button>
        </div>
        {speakers.length > 1 && <small className="chatnote">Hotseat: pick who is speaking. Alliance messages are hidden from the other side while they play.</small>}
      </div>
    </div>
  );
}
