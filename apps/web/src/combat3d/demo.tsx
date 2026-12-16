// Standalone preview of the battle cinematic with synthetic (but rule-shaped) battles.
// Open /demo3d.html?kind=land|sea|air|amphib&seed=7 while running `pnpm dev`.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { CombatCinematic } from "./CombatCinematic";
import { apply, botAction, newGame, RULES, type GameState } from "@game/engine";
import { navyBattle } from "./navyDemo";
import { replayFromReport, type Beat, type RUnit, type Replay } from "./replay";

function mulberry(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NEED: Record<string, [number, number]> = { infantry: [3, 4], artillery: [4, 4], tank: [5, 5], aa_gun: [0, 4], fighter: [6, 7], bomber: [7, 3], submarine: [6, 3], destroyer: [5, 5], cruiser: [7, 7], battleship: [8, 8], carrier: [0, 3], transport: [0, 1] };

/** A real battle fought by the engine's AI, replayed through the exact production path. */
function realBattle(seed: number, nth: number, seaOnly = false): Replay {
  let g: GameState = newGame(seed, {}); let seen = 0;
  for (let i = 0; i < 6000 && !g.winner; i++) {
    const before = g.lastReport;
    try { g = apply(g, botAction(g)); } catch { try { g = apply(g, { type: "endPhase" }); } catch { break; } }
    const r = g.lastReport;
    if (r && r !== before && r.history?.length && r.outcome !== "retreated" && (!seaOnly || (RULES.seaZones as readonly string[]).includes(r.loc)) && ++seen >= nth) return replayFromReport(r, 0)!;
  }
  throw new Error("no battle found");
}

export function demo(kind: string, seed: number) {
  if (kind === "real") return realBattle(seed, 3);
  if (kind === "navy") return replayFromReport(navyBattle(seed).lastReport!, 0)!;
  if (kind === "realsea") return realBattle(seed >> 3, (seed % 8) + 1, true);
  const r = mulberry(seed); let id = 0;
  const mk = (type: string, owner: string, side: "atk" | "def", n: number): RUnit[] => Array.from({ length: n }, () => ({ id: `u${id++}`, type: type as any, owner: owner as any, side, dmg: 0 }));
  let units: RUnit[]; let sea = false, terrain = "plains", name = "Kharkov", amphib = false;
  const fleetQ = new URLSearchParams(location.search).get("fleet"); // e.g. fleet=carrier:4,battleship:2|submarine:6 (attackers|defenders), sea battle
  if (kind === "sea" && fleetQ) { sea = true; terrain = "sea"; name = "Azores"; const [fa = "", fd = ""] = fleetQ.split("|"); const mkAll = (spec: string, owner: string, side: "atk" | "def") => spec.split(",").filter(Boolean).flatMap((e) => { const [t, n] = e.split(":"); return mk(t!, owner, side, +(n ?? 1)); }); units = [...mkAll(fa, "A", "atk"), ...mkAll(fd, "G", "def")]; }
  else if (kind === "sea") { sea = true; terrain = "sea"; name = "Coral Sea"; units = [...mk("battleship", "J", "atk", 1), ...mk("cruiser", "J", "atk", 2), ...mk("destroyer", "J", "atk", 2), ...mk("submarine", "J", "atk", 2), ...mk("fighter", "J", "atk", 3), ...mk("carrier", "A", "def", 1), ...mk("battleship", "A", "def", 1), ...mk("destroyer", "A", "def", 3), ...mk("cruiser", "A", "def", 1), ...mk("transport", "A", "def", 1), ...mk("fighter", "A", "def", 2)]; }
  else if (kind === "air") { terrain = "desert"; name = "Tobruk"; units = [...mk("bomber", "G", "atk", 3), ...mk("fighter", "G", "atk", 3), ...mk("tank", "G", "atk", 3), ...mk("infantry", "B", "def", 6), ...mk("aa_gun", "B", "def", 2), ...mk("fighter", "B", "def", 2), ...mk("artillery", "B", "def", 2)]; }
  else if (kind === "amphib") { terrain = "island"; name = "Guadalcanal"; amphib = true; units = [...mk("infantry", "A", "atk", 6), ...mk("tank", "A", "atk", 2), ...mk("battleship", "A", "atk", 1), ...mk("cruiser", "A", "atk", 1), ...mk("fighter", "A", "atk", 2), ...mk("infantry", "J", "def", 6), ...mk("artillery", "J", "def", 2), ...mk("aa_gun", "J", "def", 1)]; }
  else { terrain = ["plains", "forest", "mountain", "tundra", "jungle"][seed % 5]!; name = "Smolensk"; units = [...mk("infantry", "G", "atk", 7), ...mk("tank", "G", "atk", 4), ...mk("artillery", "G", "atk", 2), ...mk("fighter", "G", "atk", 2), ...mk("infantry", "R", "def", 8), ...mk("tank", "R", "def", 2), ...mk("artillery", "R", "def", 2), ...mk("aa_gun", "R", "def", 2)]; }
  const alive = new Set(units.map((u) => u.id)); const hp = new Map(units.map((u) => [u.id, ["battleship", "carrier"].includes(u.type) ? 2 : 1]));
  const live = (s: "atk" | "def") => units.filter((u) => u.side === s && alive.has(u.id));
  const rounds: Replay["rounds"] = [];
  for (let round = 1; round <= 3 && live("atk").length && live("def").length; round++) {
    const beats: Beat[] = []; const hits: Record<"atk" | "def", Beat[]> = { atk: [], def: [] };
    for (const side of ["atk", "def"] as const) for (const u of live(side)) {
      const need = NEED[u.type]![side === "atk" ? 0 : 1]; if (!need) continue; const rr = 1 + Math.floor(r() * 10); const hit = rr <= need;
      const foe = live(side === "atk" ? "def" : "atk"); const t = foe[Math.floor(r() * foe.length)]!;
      const b: Beat = { round, kind: "main", shooterId: u.id, shooterType: u.type, shooterSide: side, need, roll: rr, hit, targetId: t.id, targetType: t.type, targetSide: t.side, destroyed: false };
      beats.push(b); if (hit) hits[side].push(b);
    }
    for (const side of ["atk", "def"] as const) { const foe = side === "atk" ? "def" : "atk"; for (const b of hits[side]) { const pool = live(foe).sort((x, y) => (x.type === "infantry" ? 0 : 1) - (y.type === "infantry" ? 0 : 1)); const t = pool[0]; if (!t) break; const left = hp.get(t.id)! - 1; hp.set(t.id, left); b.targetId = t.id; b.targetType = t.type; b.targetSide = t.side; b.destroyed = left <= 0; if (left <= 0) alive.delete(t.id); } }
    rounds.push({ round, beats });
  }
  return { bearing: 270, atkEast: new URLSearchParams(location.search).get("east") === "1", key: `${kind}${seed}`, loc: new URLSearchParams(location.search).get("loc") ?? "x", name, sea, terrain, amphib, units, rounds, seed: seed * 7919 + 13, attackerOwner: units[0]!.owner, defenderOwner: units.find((u) => u.side === "def")!.owner } as Replay;
}

function App() {
  const q = new URLSearchParams(location.search); const [kind, setKind] = useState(q.get("kind") ?? "land"); const [seed, setSeed] = useState(+(q.get("seed") ?? 7)); const [open, setOpen] = useState(true); const [n, setN] = useState(0);
  return <>
    <div className="bar">{["land", "sea", "air", "amphib", "real"].map((k) => <button key={k} onClick={() => { setKind(k); setOpen(true); setN(n + 1); }}>{k}</button>)}<button onClick={() => { setSeed(seed + 1); setOpen(true); setN(n + 1); }}>reseed ({seed})</button></div>
    {open && <CombatCinematic key={`${kind}${seed}${n}`} replay={demo(kind, seed)} outcome="Victory" onClose={() => setOpen(false)} />}
  </>;
}
if (!(window as unknown as { __noDemo?: boolean }).__noDemo) createRoot(document.getElementById("root")!).render(<App />);
