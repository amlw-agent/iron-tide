import { useEffect, useRef, useState } from "react";
import { RULES, CHAT_MAX, type Action, type ChatChannel, type GameState, type PowerId, type Team } from "@game/engine";
import { powerColor } from "./MapView";

export const teamOfPower = (p: PowerId): Team => RULES.factions[p].team;
/** Messages a viewer on `team` may see: the world channel plus their own alliance's channel. */
export const visibleChat = (game: GameState, team: Team) => (game.chat ?? []).filter((m) => m.channel === "all" || teamOfPower(m.from) === team);

export function Chat({ game, speakers, as, setAs, act, seen }: {
  game: GameState; speakers: PowerId[]; as: PowerId; setAs: (p: PowerId) => void; act: (a: Action, quiet?: boolean) => boolean; seen: (id: number) => void;
}) {
  const team = teamOfPower(as);
  const [tab, setTab] = useState<ChatChannel>("all");
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const msgs = visibleChat(game, team).filter((m) => m.channel === tab);
  const last = visibleChat(game, team).slice(-1)[0]?.id ?? 0;
  const teamLabel = team === "Allies" ? "Allies" : "Axis";

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); seen(last); }, [msgs.length, tab, last]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = () => {
    const t = text.trim(); if (!t) return;
    if (act({ type: "chat", from: as, channel: tab, text: t }, true)) setText("");
  };
  return (
    <div className="chat">
      <div className="chips">
        <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>World at war</button>
        <button className={tab === "team" ? "on" : ""} onClick={() => setTab("team")}>{teamLabel} only</button>
      </div>
      <div className="chatlist" ref={list}>
        {!msgs.length && <p className="dempty">{tab === "all" ? "Nothing said yet. Everyone at the table can read this channel." : `Only the ${teamLabel} can read this channel.`}</p>}
        {msgs.map((m) => (
          <div key={m.id} className={`cmsg ${speakers.includes(m.from) ? "own" : ""}`}>
            <i style={{ background: powerColor(m.from) }} />
            <div><b>{RULES.factions[m.from].name}</b><small>Round {m.round}</small><p>{m.text}</p></div>
          </div>
        ))}
      </div>
      <div className="chatform">
        {speakers.length > 1 && (
          <label className="aslbl">Speaking as
            <select value={as} onChange={(e) => setAs(e.target.value as PowerId)}>{speakers.map((p) => <option key={p} value={p}>{RULES.factions[p].name}</option>)}</select>
          </label>
        )}
        <div className="row">
          <input value={text} maxLength={CHAT_MAX} placeholder={tab === "all" ? "Message the world…" : `Message the ${teamLabel}…`} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") send(); }} />
          <button className="primary" onClick={send} disabled={!text.trim()}>Send</button>
        </div>
        {speakers.length > 1 && <small className="chatnote">Hotseat: pick who is speaking. Alliance messages are hidden from the other side while they play.</small>}
      </div>
    </div>
  );
}
