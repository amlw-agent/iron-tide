// Recorded game scenarios: a seed, toggles and the exact list of actions played, plus the engine's state digest at
// checkpoints. EVERY client replays these (web/Node via vitest, iOS via the bundled engine in JavaScriptCore) and
// must reproduce the digests exactly. A mismatch means the platforms have drifted apart, and fails CI.
import { apply, newGame, type Action, type GameState } from "@game/engine";

export interface Scenario {
  name: string;
  description: string;
  seed: number;
  toggles: Record<string, boolean | number>;
  actions: Action[];
  /** Digest is taken after every `every` actions and after the last one. */
  every: number;
  expect: { checkpoints: { step: number; digest: string }[]; summary: Summary };
}
export interface Summary { round: number; active: string; phase: string; winner: string | null; units: number; battles: number; amphibious: number; fuelLosses: number }
export interface Result { checkpoints: { step: number; digest: string }[]; summary: Summary; error: string | null }

/** Key-order independent serialisation, so the digest never depends on how an engine happened to build an object. */
function canon(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  const o = v as Record<string, unknown>;
  return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(o[k])).join(",") + "}";
}
/** Two FNV-1a passes with different offsets -> 64 bits, as hex. Plain integer maths: identical in V8 and JavaScriptCore. */
export function digest(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0; b = (b ^ (b >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
export const stateDigest = (g: GameState) => digest(canon(g));

/** Identity of the latest battle report (the engine clones state on every action, so object identity means nothing). */
export const reportKey = (g: GameState) => { const r = g.lastReport; return r?.history?.length ? `${g.round}|${g.active}|${r.loc}|${r.history.length}` : ""; };

export function summarize(g: GameState, stats = { battles: 0, amphibious: 0, fuelLosses: 0 }): Summary {
  return { round: g.round, active: g.active, phase: g.phase, winner: g.winner ?? null, units: g.units.length, ...stats };
}

export function runScenario(sc: Pick<Scenario, "seed" | "toggles" | "actions" | "every">): Result {
  let g = newGame(sc.seed >>> 0, sc.toggles as Partial<GameState["toggles"]>);
  const checkpoints: { step: number; digest: string }[] = [];
  const stats = { battles: 0, amphibious: 0, fuelLosses: 0 };
  let last = "", diaryLen = (g.diary ?? []).length;
  let error: string | null = null;
  for (let i = 0; i < sc.actions.length; i++) {
    try { g = apply(g, sc.actions[i]!); } catch (e) { error = `step ${i}: ${(e as Error).message}`; break; }
    const k = reportKey(g);
    if (k && k !== last) { stats.battles++; if (g.lastReport!.amphib) stats.amphibious++; }
    last = k;
    const d = g.diary ?? [];
    if (d.length > diaryLen) stats.fuelLosses += d.slice(diaryLen).filter((e) => e.text.includes("ran out of fuel")).length;
    diaryLen = d.length;
    if ((i + 1) % sc.every === 0 || i === sc.actions.length - 1) checkpoints.push({ step: i + 1, digest: stateDigest(g) });
  }
  return { checkpoints, summary: summarize(g, stats), error };
}
