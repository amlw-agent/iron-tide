// Standalone preview of the battle cinematic with synthetic (but rule-shaped) battles.
// Open /demo3d.html?kind=land|sea|air|amphib&seed=7 while running `pnpm dev`.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import type { CombatEvent } from "@game/engine";
import { CombatCinematic } from "./CombatCinematic";
import { buildReplay, type RUnit } from "./replay";

function mulberry(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NEED: Record<string, [number, number]> = { infantry: [3, 4], artillery: [4, 4], tank: [5, 5], aa_gun: [0, 4], fighter: [6, 7], bomber: [7, 3], submarine: [6, 3], destroyer: [5, 5], cruiser: [7, 7], battleship: [8, 8], carrier: [0, 3], transport: [0, 1] };

export function demo(kind: string, seed: number) {
  const r = mulberry(seed); let id = 0;
  const mk = (type: string, owner: string, side: "atk" | "def", n: number): RUnit[] => Array.from({ length: n }, () => ({ id: `u${id++}`, type: type as any, owner: owner as any, side, dmg: 0 }));
  let units: RUnit[]; let sea = false, terrain = "plains", name = "Kharkov", amphib = false;
  if (kind === "sea") { sea = true; terrain = "sea"; name = "Coral Sea"; units = [...mk("battleship", "J", "atk", 1), ...mk("cruiser", "J", "atk", 2), ...mk("destroyer", "J", "atk", 2), ...mk("submarine", "J", "atk", 2), ...mk("fighter", "J", "atk", 3), ...mk("carrier", "A", "def", 1), ...mk("battleship", "A", "def", 1), ...mk("destroyer", "A", "def", 3), ...mk("cruiser", "A", "def", 1), ...mk("transport", "A", "def", 1), ...mk("fighter", "A", "def", 2)]; }
  else if (kind === "air") { terrain = "desert"; name = "Tobruk"; units = [...mk("bomber", "G", "atk", 3), ...mk("fighter", "G", "atk", 3), ...mk("tank", "G", "atk", 3), ...mk("infantry", "B", "def", 6), ...mk("aa_gun", "B", "def", 2), ...mk("fighter", "B", "def", 2), ...mk("artillery", "B", "def", 2)]; }
  else if (kind === "amphib") { terrain = "island"; name = "Guadalcanal"; amphib = true; units = [...mk("infantry", "A", "atk", 6), ...mk("tank", "A", "atk", 2), ...mk("battleship", "A", "atk", 1), ...mk("cruiser", "A", "atk", 1), ...mk("fighter", "A", "atk", 2), ...mk("infantry", "J", "def", 6), ...mk("artillery", "J", "def", 2), ...mk("aa_gun", "J", "def", 1)]; }
  else { terrain = ["plains", "forest", "mountain", "tundra", "jungle"][seed % 5]!; name = "Smolensk"; units = [...mk("infantry", "G", "atk", 7), ...mk("tank", "G", "atk", 4), ...mk("artillery", "G", "atk", 2), ...mk("fighter", "G", "atk", 2), ...mk("infantry", "R", "def", 8), ...mk("tank", "R", "def", 2), ...mk("artillery", "R", "def", 2), ...mk("aa_gun", "R", "def", 2)]; }
  const ev: CombatEvent[] = []; const alive = new Set(units.map((u) => u.id)); const hp = new Map(units.map((u) => [u.id, ["battleship", "carrier"].includes(u.type) ? 2 : 1]));
  const live = (s: "atk" | "def") => units.filter((u) => u.side === s && alive.has(u.id));
  for (let round = 1; round <= 3 && live("atk").length && live("def").length; round++) {
    ev.push({ t: "round", loc: "x", round });
    const hits: Record<"atk" | "def", number> = { atk: 0, def: 0 };
    for (const side of ["atk", "def"] as const) for (const u of live(side)) {
      const need = NEED[u.type]![side === "atk" ? 0 : 1]; if (!need) continue; const rr = 1 + Math.floor(r() * 10); const hit = rr <= need;
      ev.push({ t: "shot", kind: "main", side, unitId: u.id, unitType: u.type, need, roll: rr, hit }); if (hit) hits[side]++;
    }
    for (const side of ["atk", "def"] as const) { const foe = side === "atk" ? "def" : "atk"; for (let h = 0; h < hits[side]; h++) { const pool = live(foe).sort((a, b) => (a.type === "infantry" ? 0 : 1) - (b.type === "infantry" ? 0 : 1)); const t = pool[0]; if (!t) break; const left = hp.get(t.id)! - 1; hp.set(t.id, left); ev.push({ t: "impact", targetSide: foe, targetId: t.id, targetType: t.type, destroyed: left <= 0 }); if (left <= 0) alive.delete(t.id); } }
  }
  return buildReplay(`${kind}${seed}`, "x", name, sea, terrain, amphib, units, ev);
}

function App() {
  const q = new URLSearchParams(location.search); const [kind, setKind] = useState(q.get("kind") ?? "land"); const [seed, setSeed] = useState(+(q.get("seed") ?? 7)); const [open, setOpen] = useState(true); const [n, setN] = useState(0);
  return <>
    <div className="bar">{["land", "sea", "air", "amphib"].map((k) => <button key={k} onClick={() => { setKind(k); setOpen(true); setN(n + 1); }}>{k}</button>)}<button onClick={() => { setSeed(seed + 1); setOpen(true); setN(n + 1); }}>reseed ({seed})</button></div>
    {open && <CombatCinematic key={`${kind}${seed}${n}`} replay={demo(kind, seed)} outcome="Victory" onClose={() => setOpen(false)} />}
  </>;
}
createRoot(document.getElementById("root")!).render(<App />);
