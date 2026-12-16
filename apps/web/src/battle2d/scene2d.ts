// Top-down 2D battle: turns a Replay (engine-resolved battle) into a plain-data scene that every client just draws.
// All art direction and choreography lives HERE (terrain from the biome table, unit layout, shot timing), so web and iOS
// render the same battle the same way: the renderers only know a handful of primitives and a few effect kinds.
// Nothing in this file decides an outcome: it pairs each die with the unit the engine says it struck.
import biomeData from "@game/design/biomes.json";
import { RULES } from "@game/engine";
import type { UnitType } from "@game/engine";
import type { Beat, Replay } from "../combat3d/replay";

export const W = 1600, H = 900;

/** Terrain / frame drawing primitives, in battlefield units (1600 x 900). Colours are #rrggbb; `a` is opacity. */
export type Op =
  | { k: "rect"; x: number; y: number; w: number; h: number; f: string; a?: number }
  | { k: "circ"; x: number; y: number; r: number; f?: string; s?: string; sw?: number; a?: number }
  | { k: "ell"; x: number; y: number; rx: number; ry: number; rot?: number; f?: string; s?: string; sw?: number; a?: number }
  | { k: "poly"; p: number[]; c?: boolean; f?: string; s?: string; sw?: number; a?: number }
  | { k: "rg"; x: number; y: number; r: number; c0: string; c1: string; a0: number; a1: number }
  | { k: "lg"; x: number; y: number; w: number; h: number; c0: string; c1: string; a0: number; a1: number; vertical?: boolean };

export interface Key { t: number; x: number; y: number }
export interface Actor {
  id: string; type: UnitType; owner: string; side: "atk" | "def"; color: string;
  /** +1 faces right, -1 faces left (the sprites are drawn facing right) */
  face: 1 | -1; air: boolean; sea: boolean;
  /** base size multiplier for this unit's sprite */
  sc: number;
  atk: number; def: number; dmg: number;
  /** aircraft never hover: they circle their station (picture pixels; position = path + ellipse offset, see `flyOff`) */
  fly?: { rx: number; ry: number; w: number; ph: number };
  /** whether the unit counts in the HUD tallies (ships bombarding a land battle do not) */
  counts: boolean;
  path: Key[]; hurtAt?: number; dieAt?: number;
}
export type ShotKind = "tracer" | "shell" | "torpedo" | "bomb" | "flak";
export interface Shot {
  kind: ShotKind; t0: number; t1: number;
  from: [number, number]; to: [number, number];
  hit: boolean; kill: boolean; big: boolean; water: boolean;
  shooter: string; target: string; arc: number;
}
export interface RollEvent { t: number; id: number; round: number; shooter: UnitType; owner: string; side: "atk" | "def"; need: number; roll: number; hit: boolean }
export interface Banner { t: number; text: string }
export interface Scene2D {
  w: number; h: number; dur: number; sea: boolean; name: string; terrain: string; biome: string;
  /** compass bearing the attackers come from (for the compass rose), and whether the attackers stand on the east side */
  bearing: number; atkEast: boolean;
  /** name of the baked backdrop picture (apps/web/public/battle2d/bg/<bg>.jpg); all coordinates below are picture pixels */
  bg: string; overlay: Op[]; actors: Actor[]; shots: Shot[]; rolls: RollEvent[]; banners: Banner[];
  /** drawn size of the biggest sprite, for the renderer's own scale decisions */
  unitScale: number;
  /** how long (seconds) an animated die tumbles before it lands; it lands exactly when its shot is fired */
  diceLead: number;
}

// ---------- tiny deterministic helpers ----------
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type R = () => number;
const r1 = (n: number) => Math.round(n * 10) / 10;
const between = (r: R, a: number, b: number) => a + (b - a) * r();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
export const mix = (a: string, b: string, t: number) => { const x = hex(a), y = hex(b); return "#" + [0, 1, 2].map((i) => Math.round(x[i]! + (y[i]! - x[i]!) * t).toString(16).padStart(2, "0")).join(""); };

// ---------- biome ----------
const MATS = (biomeData as unknown as { mats: Record<string, unknown> }).mats;
const REGION_BIOME = (biomeData as unknown as { regions: Record<string, string> }).regions;

export function biomeId(loc: string, terrain: string): string {
  const b = REGION_BIOME[loc]; if (b && MATS[b]) return b;
  return terrain === "mountain" ? "arid_mountain" : terrain === "desert" ? "desert" : terrain === "forest" || terrain === "jungle" ? "temperate_forest" : terrain === "tundra" ? "tundra" : "farmland";
}


/** Light framing over the picture: a soft vignette (the HUD cards carry everything else). */
function buildOverlay(): Op[] {
  const ops: Op[] = [];
  ops.push({ k: "rg", x: W / 2, y: H / 2, r: 1000, c0: "#000000", c1: "#000000", a0: 0, a1: 0.3 });
  return ops;
}

// ---------- the fixed isometric view ----------
/** The pictures are baked through one fixed isometric camera (see bake.ts). Gameplay layout lives on a flat 1600 x 900 plane; `project` puts a point of that plane on the picture. */
export const ISO = { az: 45, el: 30, w: 170, k: 0.1, coastX: 260, sun: [-90, 120, 40] as [number, number, number], inf: 1.6, lift: 96 };
const PPU = W / ISO.w, SA = Math.sin((ISO.az * Math.PI) / 180), CA = Math.cos((ISO.az * Math.PI) / 180), SE = Math.sin((ISO.el * Math.PI) / 180);
export function project(x: number, y: number): [number, number] {
  const X = (x - W / 2) * ISO.k, Z = (y - H / 2) * ISO.k;
  return [r1(W / 2 + PPU * (X * SA - Z * CA)), r1(H / 2 + PPU * SE * (X * CA + Z * SA))];
}


/** Inverse of `project` (picture pixels back to the flat plane); used by tests. */
export function unproject(px: number, py: number): [number, number] {
  const a = (px - W / 2) / PPU, b = (py - H / 2) / (PPU * SE); // a = X sa - Z ca, b = X ca + Z sa
  return [r1(W / 2 + (a * SA + b * CA) / ISO.k), r1(H / 2 + (b * SA - a * CA) / ISO.k)];
}

/** Picture rows per flat unit of x+y (the picture row only depends on x+y). */
const ROWK = PPU * SE * ISO.k * CA;
const sumAt = (py: number) => (py - H / 2) / ROWK + W / 2 + H / 2;
/** Keeps the fighting clear of the title (top) and the dice (bottom): the flat y range a column at `x` may use so that its picture rows stay on the open part of the board. */
export const SAFE_TOP = 250, SAFE_TOP_AIR = 400, SAFE_BOTTOM = 715;
function band(x: number, air: boolean, ymin = 90, ymax = H - 90): [number, number] {
  const hi = Math.min(ymax, sumAt(SAFE_BOTTOM) - x);
  const lo = Math.min(Math.max(ymin, sumAt(air ? SAFE_TOP_AIR : SAFE_TOP) - x), hi - 40);
  return [lo, hi];
}

// ---------- layout ----------
const LAND_LANE: Partial<Record<UnitType, number>> = { tank: 0, infantry: 1, artillery: 2, aa_gun: 2, mobile_aa_gun: 2, fighter: 3, bomber: 3 };
const SEA_LANE: Partial<Record<UnitType, number>> = { destroyer: 0, submarine: 0, cruiser: 1, battleship: 1, fighter: 1, carrier: 2, transport: 2, bomber: 2 };
const SEA_TYPES = new Set<UnitType>(["submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"]);
const AIR = new Set<UnitType>(["fighter", "bomber"]);
const BASE_W: Record<UnitType, number> = { infantry: 70, artillery: 118, tank: 130, aa_gun: 96, mobile_aa_gun: 96, fighter: 118, bomber: 150, submarine: 128, destroyer: 150, cruiser: 168, carrier: 190, battleship: 190, transport: 160 };

export function actorSize(a: { type: UnitType; sc: number }) { return BASE_W[a.type] * a.sc; }

/** Smallest and largest sprite scale a renderer draws (shared by the layout below and both renderers). */
export const SC_MIN = 0.25, SC_MAX = 1.1;
/** Width in picture pixels of each baked sprite as drawn at scale 1 (half the 2x bake; see public/battle2d/sprites.json). */
const SPRITE_W: Partial<Record<UnitType, number>> = { submarine: 172, destroyer: 200, cruiser: 272, battleship: 374, carrier: 447, transport: 300, fighter: 146, bomber: 251 };
const PX_PER_FLAT = PPU * ISO.k * SA; // picture pixels a ship moves across the picture per flat unit along (or across) its hull
/** The patches of the flat plane a piece takes up, as offsets from its position: a ship's hull is one patch (hull length along x, beam along y, plus clearance so decks and masts do not cover a neighbour). An aircraft holds the patch where it is drawn, lifted off the water, and room to circle in it. */
export function footprints(type: UnitType, sc: number): { dx: number; dy: number; len: number; beam: number }[] {
  const u = Math.min(SC_MAX, Math.max(SC_MIN, sc)) * 0.8, hw = (SPRITE_W[type] ?? 200) * u;
  const len = (hw * 0.92) / (PX_PER_FLAT * 1.25);
  const beam = len * 0.2 + 36 * u / PX_PER_FLAT * 2;
  if (type !== "fighter" && type !== "bomber") return [{ dx: 0, dy: 0, len, beam }];
  const lift = (ISO.lift * u) / (2 * PX_PER_FLAT * 0.5);
  return [{ dx: -lift, dy: -lift, len: len * 1.4, beam: beam * 1.4 }];
}


/** Lays a sea battle out so that no two pieces overlap, however big the fleets: every piece gets a footprint on the flat plane
 *  (hull along x, beam along y) and is dropped on the free spot nearest its lane's preferred place; if a side cannot fit at this
 *  scale everything shrinks a little and the pack is retried. Ships never share a spot, so a crowd only ever makes them smaller. */
function packSea(rp: Replay, sc0: number): { x: number; y: number; sc: number; face: 1 | -1 }[] {
  const n = rp.units.length, out = new Array<{ x: number; y: number; sc: number; face: 1 | -1 }>(n);
  const STEP = 20, GAP = 8;
  const order = rp.units.map((_, i) => i).sort((a, b) => {
    const ua = rp.units[a]!, ub = rp.units[b]!;
    return +AIR.has(ua.type) - +AIR.has(ub.type) || (SEA_LANE[ua.type] ?? 1) - (SEA_LANE[ub.type] ?? 1) || BASE_W[ub.type] - BASE_W[ua.type] || a - b;
  });
  const midRow = (SAFE_TOP + SAFE_BOTTOM) / 2;
  for (let sc = clamp(sc0, SC_MIN, SC_MAX); ; sc *= 0.94) {
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    let ok = true;
    for (const i of order) {
      const u = rp.units[i]!, air = AIR.has(u.type), onWest = u.side === "atk";
      const fps = footprints(u.type, sc);
      const lane = SEA_LANE[u.type] ?? 1;
      const front = onWest ? 740 : 860;
      const L0 = fps[0]!.len, reach = air ? 0 : L0 / 2;
      const boxes = (cx: number, cy: number) => fps.map((f) => ({ x0: cx + f.dx - f.len / 2 - GAP, x1: cx + f.dx + f.len / 2 + GAP, y0: cy + f.dy - f.beam / 2 - GAP, y1: cy + f.dy + f.beam / 2 + GAP }));
      let best: [number, number] | null = null, bestCost = Infinity;
      for (let cx = onWest ? 40 + reach : 860 + reach; onWest ? cx + reach <= 740 : cx + reach <= W - 40; cx += STEP) {
        const target = onWest ? front - L0 / 2 - lane * 90 : front + L0 / 2 + lane * 90;
        for (let cy = 60; cy <= H - 60; cy += STEP) {
          const [px, row] = project(cx, cy);
          if (row < (air ? SAFE_TOP_AIR : SAFE_TOP) || row > SAFE_BOTTOM) continue;
          if (px - 40 < 0 || px + 40 > W) continue;
          const bs = boxes(cx, cy);
          if (placed.some((p) => bs.some((q) => q.x0 < p.x1 && q.x1 > p.x0 && q.y0 < p.y1 && q.y1 > p.y0))) continue;
          const cost = Math.abs(cx - target) * 0.7 + Math.abs(row - midRow) * 1.1 + cx * 1e-4;
          if (cost < bestCost) { bestCost = cost; best = [cx, cy]; }
        }
      }
      if (!best) { ok = false; break; }
      placed.push(...boxes(best[0], best[1]));
      out[i] = { x: r1(best[0]), y: r1(best[1]), sc, face: onWest ? 1 : -1 };
    }
    if (ok) return out;
    if (sc <= SC_MIN) {
      // no room even at the smallest size (an absurd fleet): spread what is left in a grid rather than stack it
      rp.units.forEach((u, i) => { if (!out[i]) out[i] = { x: u.side === "atk" ? 300 : 1300, y: 450, sc: SC_MIN, face: u.side === "atk" ? 1 : -1 }; });
      return out;
    }
  }
}

function layout(rp: Replay): { x: number; y: number; sc: number; face: 1 | -1 }[] {
  const out = new Array<{ x: number; y: number; sc: number; face: 1 | -1 }>(rp.units.length);
  const big = Math.max(rp.units.filter((u) => u.side === "atk").length, rp.units.filter((u) => u.side === "def").length);
  const sc = clamp(Math.sqrt(12 / Math.max(big, 6)), 0.5, 1.2) * (rp.sea ? 0.9 : 1);
  if (rp.sea) return packSea(rp, clamp(Math.sqrt(12 / Math.max(big, 6)), 0.5, 1.2));
  // in a land battle every ship lies in the sea strip off the attackers' coast; the rest stand on land
  const isWater = (u: { type: UnitType }) => !rp.sea && SEA_TYPES.has(u.type);
  const water = rp.units.map((u, i) => (isWater(u) ? i : -1)).filter((i) => i >= 0).sort((a, b) => (rp.units[a]!.side === rp.units[b]!.side ? (SEA_LANE[rp.units[a]!.type] ?? 0) - (SEA_LANE[rp.units[b]!.type] ?? 0) : rp.units[a]!.side === "atk" ? -1 : 1));
  if (water.length) {
    const rows = Math.max(1, Math.min(water.length, Math.floor(640 / (130 * sc))));
    for (let c = 0; c * rows < water.length; c++) {
      const col = water.slice(c * rows, (c + 1) * rows), px = Math.min(48 + c * 58, ISO.coastX - 50);
      const [lo, hi] = band(px, false, 100, H - 100), pitch = clamp((hi - lo) / Math.max(col.length, 1), 110, 160);
      col.forEach((ui, k) => { out[ui] = { x: r1(px), y: r1(clamp((lo + hi) / 2 + (k - (col.length - 1) / 2) * pitch + (c % 2) * pitch * 0.3, lo, hi)), sc, face: rp.units[ui]!.side === "atk" ? 1 : -1 }; });
    }
  }
  for (const side of ["atk", "def"] as const) {
    const onWest = side === "atk", dir = onWest ? 1 : -1; // direction towards the centre line
    const groups = new Map<number, number[]>();
    rp.units.forEach((u, i) => {
      if (u.side !== side || isWater(u)) return;
      const lane = (rp.sea ? SEA_LANE : LAND_LANE)[u.type] ?? 1;
      const key = Math.round(lane * 10) + (AIR.has(u.type) ? 1 : 0); const g = groups.get(key) ?? []; g.push(i); groups.set(key, g);
    });
    const lanes = [...groups.keys()].sort((a, b) => a - b);
    // split each lane into columns that fit the height of the board, then squeeze the columns to the width the side has
    const cols: number[][] = [];
    for (const key of lanes) {
      const idx = groups.get(key)!;
      const rows = Math.max(1, Math.min(idx.length, Math.floor(rp.sea ? 600 / (160 * sc) : 640 / (96 * sc))));
      for (let c = 0; c < Math.ceil(idx.length / rows); c++) cols.push(idx.slice(c * rows, (c + 1) * rows));
    }
    const x0 = onWest ? (rp.amphib ? 520 : 600) : 1040;
    const avail = onWest ? x0 - (rp.sea ? 190 : ISO.coastX + 70) : W - 150 - x0;
    const step = Math.min((rp.sea ? 205 : 118) * sc, avail / Math.max(cols.length - 1, 1));
    cols.forEach((col, li) => {
      const n = col.length, cx = x0 - dir * li * step, [lo, hi] = band(cx, col.every((ui) => AIR.has(rp.units[ui]!.type)));
      const pitch = rp.sea ? clamp((hi - lo) / Math.max(n, 1), 145 * sc, 190 * sc) : clamp(Math.min(660, hi - lo) / Math.max(n, 1), 40, 112 * sc * 1.15);
      col.forEach((ui, k) => {
        const y = (lo + hi) / 2 + (k - (n - 1) / 2) * pitch + (li % 2 ? pitch * 0.3 : 0);
        out[ui] = { x: r1(cx), y: r1(clamp(y, lo, hi)), sc, face: (dir > 0 ? 1 : -1) as 1 | -1 };
      });
    });
  }
  return out;
}

// ---------- timeline ----------
const SHOT_KIND = (t: UnitType, beat: Beat, targetAir: boolean, sea: boolean): { kind: ShotKind; dur: number; arc: number; big: boolean } => {
  if (beat.kind === "aa") return { kind: "flak", dur: 0.3, arc: 0, big: true };
  if (t === "submarine") return { kind: "torpedo", dur: 0.9, arc: 0, big: true };
  if (t === "artillery" || beat.kind === "bombard") return { kind: "shell", dur: 0.62, arc: 120, big: true };
  if (t === "battleship" || t === "cruiser") return { kind: "shell", dur: 0.55, arc: sea ? 60 : 90, big: true };
  if (t === "destroyer") return { kind: "shell", dur: 0.4, arc: 36, big: false };
  if (t === "bomber") return { kind: "bomb", dur: 0.55, arc: 40, big: true };
  if (t === "aa_gun" || t === "mobile_aa_gun") return targetAir ? { kind: "flak", dur: 0.3, arc: 0, big: false } : { kind: "tracer", dur: 0.2, arc: 0, big: false };
  if (t === "tank") return { kind: "tracer", dur: 0.2, arc: 0, big: true };
  return { kind: "tracer", dur: 0.18, arc: 0, big: false };
};

export function buildScene2D(rp: Replay): Scene2D {
  const r = rng(rp.seed ^ 0x9e3779b1);
  const hasShips = !rp.sea && rp.units.some((u) => SEA_TYPES.has(u.type));
  const biome = rp.sea ? "sea" : biomeId(rp.loc, rp.terrain);
  const bg = rp.sea ? "sea" : hasShips || rp.amphib ? `${biome}_coast` : biome;
  const pos = layout(rp);
  const colorOf = (o: string) => (o === "N" ? "#8a8f94" : RULES.factions[o as keyof typeof RULES.factions]?.color ?? "#999999");
  const byId = new Map<string, number>();
  const actors: Actor[] = rp.units.map((u, i) => {
    const p = pos[i]!;
    byId.set(u.id, i);
    return { id: u.id, type: u.type, owner: u.owner, side: u.side, color: colorOf(u.owner), face: p.face, air: AIR.has(u.type), sea: SEA_TYPES.has(u.type), sc: p.sc, atk: u.atk ?? 0, def: u.def ?? 0, dmg: u.dmg, counts: rp.sea || !SEA_TYPES.has(u.type) || u.side === "def", path: [{ t: 0, x: p.x, y: p.y }] };
  });
  // aircraft cannot hover: each circles its station, in a staggered phase so a flight does not move as one
  const fr = rng(rp.seed ^ 0x51ed270b);
  let nAir = 0;
  for (const a of actors) if (a.air) { const k = nAir++; a.fly = { rx: r1(58 + fr() * 34), ry: r1(24 + fr() * 14), w: r1(0.75 + fr() * 0.35), ph: r1(k * 2.4 + fr() * 1.2) }; }
  const at = (a: Actor, t: number) => { let k = a.path[0]!; for (const q of a.path) if (q.t <= t) k = q; return k; };
  const shots: Shot[] = [], rolls: RollEvent[] = [], banners: Banner[] = [];
  let t = 0.9, rollId = 0;
  banners.push({ t: 0, text: rp.name });
  const lastShot = new Map<string, number>();
  let lastRound = 0;
  for (const rd of rp.rounds) {
    banners.push({ t, text: rd.round === 0 ? "Opening fire" : `Round ${rd.round}` });
    // the lines close up a little each round
    if (rd.round > 0 && !rp.sea) for (const a of actors) {
      if (a.dieAt !== undefined && a.dieAt < t) continue;
      const cur = at(a, t), dir = a.face, step = a.air ? 0 : a.sea ? 14 : 26;
      const nx = clamp(cur.x + dir * step * (a.sc + 0.2), a.sea && !rp.sea ? 0 : ISO.coastX + 60, W - 120);
      if (!(a.sea && !rp.sea) && Math.abs(nx - W / 2) > 70) a.path.push({ t, x: r1(cur.x), y: cur.y }, { t: t + 0.7, x: r1(nx), y: r1(cur.y + between(r, -4, 4)) });
    }
    const beats = rd.beats;
    // Each phase (flak, bombardment, strikes, main exchange) fires weakest to strongest, the two sides together: the nth weakest
    // attacker's die and the nth weakest defender's die land at the same moment, so the dice and the guns stay in step.
    const phases: Beat[][] = [];
    for (const b of beats) { let ph = phases.find((p) => p[0]!.kind === b.kind); if (!ph) phases.push((ph = [])); ph.push(b); }
    const slots: Beat[][] = [];
    for (const ph of phases) {
      const strength = (x: Beat[]) => x.map((b, i) => ({ b, i })).sort((p, q) => p.b.need - q.b.need || p.i - q.i).map((p) => p.b);
      const atkB = strength(ph.filter((b) => b.shooterSide === "atk")), defB = strength(ph.filter((b) => b.shooterSide === "def"));
      for (let i = 0; i < Math.max(atkB.length, defB.length); i++) slots.push([atkB[i], defB[i]].filter((b): b is Beat => !!b));
    }
    const span = clamp(0.5 + slots.length * 0.2, 0.9, 3.6);
    let end = t + 0.7;
    slots.forEach((slot, si0) => {
      const slotT = t + 0.7 + (slots.length > 1 ? (si0 / (slots.length - 1)) * span : 0);
      for (const b of slot) {
      const si = byId.get(b.shooterId), ti = byId.get(b.targetId);
      if (si === undefined || ti === undefined) continue;
      const s = actors[si]!, tg = actors[ti]!;
      const t0 = slotT + between(r, 0, 0.04);
      const sp = at(s, t0), tp = at(tg, t0 + 0.2);
      const k = SHOT_KIND(s.type, b, tg.air, rp.sea);
      let tx = tp.x, ty = tp.y;
      if (!b.hit) { const ang = r() * 6.28, d = between(r, 36, 90) * Math.max(0.7, tg.sc); tx += Math.cos(ang) * d; ty += Math.sin(ang) * d; }
      const dist = Math.hypot(tx - sp.x, ty - sp.y);
      const dur = k.kind === "shell" || k.kind === "torpedo" ? k.dur + dist / 2400 : k.dur;
      const mz = actorSize(s) * 0.4;
      const dx = (tx - sp.x) / (dist || 1), dy = (ty - sp.y) / (dist || 1);
      shots.push({ kind: k.kind, t0, t1: t0 + dur, from: [r1(sp.x + dx * mz), r1(sp.y + dy * mz)], to: [r1(tx), r1(ty)], hit: b.hit, kill: b.destroyed, big: k.big, water: rp.sea || (SEA_TYPES.has(tg.type) && !AIR.has(tg.type)), shooter: s.id, target: tg.id, arc: k.arc });
      rolls.push({ t: t0, id: ++rollId, round: rd.round, shooter: s.type, owner: s.owner, side: b.shooterSide, need: b.need, roll: b.roll, hit: b.hit });
      lastShot.set(s.id, Math.max(lastShot.get(s.id) ?? 0, t0));
      if (b.hit) { if (b.destroyed) tg.dieAt = Math.min(tg.dieAt ?? 1e9, t0 + dur + 0.04); else tg.hurtAt = Math.min(tg.hurtAt ?? 1e9, t0 + dur); }
      end = Math.max(end, t0 + dur + 0.8);
      }
    });
    // a unit that falls in a round still gets to fire in that round (shooting is simultaneous)
    for (const a of actors) if (a.dieAt !== undefined && a.dieAt >= t) { const ls = lastShot.get(a.id); if (ls !== undefined && a.dieAt < ls + 0.25) a.dieAt = ls + 0.25; }
    t = end + 0.25;
    lastRound = rd.round;
  }
  void lastRound;
  const dur = t + 0.5;
  for (const a of actors) { a.path = a.path.sort((x, y) => x.t - y.t).map((k) => { const [px, py] = project(k.x, k.y); return { t: k.t, x: px, y: py }; }); }
  // shots leave and strike at body height, not at the feet
  const byIdA = new Map(actors.map((a) => [a.id, a]));
  for (const sh of shots) {
    const sa = byIdA.get(sh.shooter)!, ta = byIdA.get(sh.target)!;
    const f = project(sh.from[0], sh.from[1]), o = project(sh.to[0], sh.to[1]);
    // a circling aircraft is wherever its loop has taken it when the shot leaves, or lands
    const [fox, foy] = flyOff(sa, sh.t0), [tox, toy] = flyOff(ta, sh.t1);
    sh.from = [r1(f[0] + fox), r1(f[1] + foy - (sa.air ? ISO.lift * 0.9 : sa.type === "infantry" ? 16 : 20))];
    sh.to = [r1(o[0] + tox), r1(o[1] + toy - (ta.air && sh.hit ? ISO.lift * 0.9 : sh.hit ? 14 : 0))];
  }
  rolls.sort((a, b) => a.t - b.t || a.id - b.id);
  return { diceLead: 0.45, w: W, h: H, dur, sea: rp.sea, name: rp.name, terrain: rp.terrain, biome, bearing: rp.bearing, atkEast: rp.atkEast, bg, overlay: buildOverlay(), actors, shots, rolls, banners, unitScale: 1 };
}

// ---------- evaluation helpers shared by every web renderer and the tests ----------
export const ease = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
/** Where an aircraft is on its loop (picture pixels from its station); it keeps flying until it is shot down. */
export function flyOff(a: Actor, t: number): [number, number] {
  const f = a.fly; if (!f) return [0, 0];
  const th = f.w * (a.dieAt === undefined ? t : Math.min(t, a.dieAt)) + f.ph;
  return [f.rx * Math.cos(th), f.ry * Math.sin(th)];
}
/** +1 faces right: an aircraft banks round the loop, so its nose follows its motion; everything else keeps its facing. */
export function faceAt(a: Actor, t: number): 1 | -1 {
  const f = a.fly; if (!f) return a.face;
  const th = f.w * (a.dieAt === undefined ? t : Math.min(t, a.dieAt)) + f.ph;
  return Math.sin(th) <= 0 ? 1 : -1;
}
function stationAt(a: Actor, t: number): { x: number; y: number } {
  const p = a.path;
  if (t <= p[0]!.t) return p[0]!;
  for (let i = 1; i < p.length; i++) if (t < p[i]!.t) { const q = p[i - 1]!, n = p[i]!, f = ease((t - q.t) / Math.max(n.t - q.t, 1e-6)); return { x: q.x + (n.x - q.x) * f, y: q.y + (n.y - q.y) * f }; }
  return p[p.length - 1]!;
}
export function posAt(a: Actor, t: number): { x: number; y: number } {
  const p = stationAt(a, t); if (!a.fly) return p;
  const [ox, oy] = flyOff(a, t); return { x: p.x + ox, y: p.y + oy };
}
export const aliveAt = (a: Actor, t: number) => a.dieAt === undefined || t < a.dieAt;
export function tallies(s: Scene2D, t: number) {
  const out = { atk: 0, def: 0, atkPower: { a: 0, d: 0 }, defPower: { a: 0, d: 0 } };
  for (const a of s.actors) if (a.counts && aliveAt(a, t)) { out[a.side]++; const p = a.side === "atk" ? out.atkPower : out.defPower; p.a += a.atk; p.d += a.def; }
  return out;
}
