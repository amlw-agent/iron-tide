import { useMemo, useState } from "react";
import { RULES, POWERS, type DiaryEntry, type GameState, type PowerId } from "@game/engine";
import { powerColor } from "./MapView";

const ICON: Record<string, string> = { round: "◆", income: "¤", research: "✦", purchase: "⚒", move: "➤", battle: "⚔", capture: "⚑", raid: "✈", deploy: "⛯", note: "•", industry: "⚙", intel: "◉" };

/** Per-turn chronicle built from the engine's structured event log. */
export function Diary({ game, mine, onJump }: { game: GameState; mine: PowerId | null; onJump: (loc: string) => void }) {
  const all = (game.diary ?? []).filter((e) => !e.only || e.only === mine); // private notes stay with their owner
  const [who, setWho] = useState<PowerId | "all">("all");
  const [since, setSince] = useState<"recent" | "all">("recent");
  const [kinds, setKinds] = useState<"key" | "everything">("key");

  const turns = useMemo(() => {
    const out: { round: number; power: PowerId; items: DiaryEntry[] }[] = [];
    for (const e of all) {
      const last = out[out.length - 1];
      if (last && last.round === e.round && last.power === e.power) last.items.push(e);
      else out.push({ round: e.round, power: e.power, items: [e] });
    }
    return out.reverse();
  }, [all]);

  // "recent" = everything since this player's previous turn started (or the last full round)
  const cutoff = useMemo(() => {
    if (since === "all") return -1;
    const p = mine ?? game.active;
    const idx = turns.findIndex((t) => t.power === p && !(t.round === game.round && t.power === game.active));
    return idx < 0 ? Math.min(12, turns.length) : idx + 1;
  }, [turns, since, mine, game.round, game.active]);

  const shown = (cutoff < 0 ? turns : turns.slice(0, cutoff))
    .filter((t) => who === "all" || t.power === who)
    .map((t) => ({ ...t, items: t.items.filter((e) => kinds === "everything" || e.kind !== "move") }))
    .filter((t) => t.items.length);

  return (
    <div className="diary">
      <div className="dfilters">
        <div className="chips">
          <button className={who === "all" ? "on" : ""} onClick={() => setWho("all")}>All</button>
          {POWERS.map((p) => <button key={p} className={who === p ? "on" : ""} onClick={() => setWho(p)}><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</button>)}
        </div>
        <div className="chips">
          <button className={since === "recent" ? "on" : ""} onClick={() => setSince("recent")}>Since my last turn</button>
          <button className={since === "all" ? "on" : ""} onClick={() => setSince("all")}>Whole war</button>
          <button className={kinds === "everything" ? "on" : ""} onClick={() => setKinds(kinds === "key" ? "everything" : "key")}>{kinds === "key" ? "Show troop moves" : "Hide troop moves"}</button>
        </div>
      </div>
      {!shown.length && <p className="dempty">Nothing to report yet.</p>}
      {shown.map((t, i) => (
        <section key={i} className="dturn">
          <h4><i style={{ background: powerColor(t.power) }} />{RULES.factions[t.power].name}<span>Round {t.round}</span></h4>
          <ul>
            {[...t.items].map((e, j) => (
              <li key={j} className={`k-${e.kind} ${e.result ? "r-" + e.result : ""} ${e.loc ? "jump" : ""}`} onClick={() => e.loc && onJump(e.loc)} role={e.loc ? "button" : undefined}>
                <b>{ICON[e.kind] ?? "•"}</b><span>{e.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
