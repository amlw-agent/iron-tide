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
export interface RollEvent { t: number; id: number; shooter: UnitType; owner: string; side: "atk" | "def"; need: number; roll: number; hit: boolean }
export interface Banner { t: number; text: string }
export interface Scene2D {
  w: number; h: number; dur: number; sea: boolean; name: string; terrain: string; biome: string;
  /** compass bearing the attackers come from (for the compass rose), and whether the attackers stand on the east side */
  bearing: number; atkEast: boolean;
  ground: Op[]; overlay: Op[]; actors: Actor[]; shots: Shot[]; rolls: RollEvent[]; banners: Banner[];
  /** drawn size of the biggest sprite, for the renderer's own scale decisions */
  unitScale: number;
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

/** Smooth closed blob around (cx, cy). */
function blob(r: R, cx: number, cy: number, rx: number, ry: number, rough = 0.28, n = 26): number[] {
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + rough * (0.5 * Math.sin(a * 2 + ph[0]!) + 0.3 * Math.sin(a * 3 + ph[1]!) + 0.2 * Math.sin(a * 5 + ph[2]!));
    out.push(r1(cx + Math.cos(a) * rx * k), r1(cy + Math.sin(a) * ry * k));
  }
  return out;
}
/** Winding line from the left edge to the right edge (or top to bottom). */
function wander(r: R, x0: number, y0: number, x1: number, y1: number, amp: number, steps = 22): number[] {
  const out: number[] = [];
  const nx = -(y1 - y0), ny = x1 - x0, len = Math.hypot(nx, ny) || 1;
  const ph = [r() * 6.28, r() * 6.28];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, w = (Math.sin(t * 7 + ph[0]!) * 0.6 + Math.sin(t * 13 + ph[1]!) * 0.4) * amp;
    out.push(r1(x0 + (x1 - x0) * t + (nx / len) * w), r1(y0 + (y1 - y0) * t + (ny / len) * w));
  }
  return out;
}

// ---------- terrain ----------
export interface Mat { base: string; hi: string; lo: string; veg: string; rock: string; style: string; tree: string; trees: number; rocks: number; contour: number; river?: boolean }
const MATS = (biomeData as unknown as { mats: Record<string, Mat> }).mats;
const SEA = (biomeData as unknown as { sea: Record<string, string> }).sea;
const REGION_BIOME = (biomeData as unknown as { regions: Record<string, string> }).regions;

export function biomeId(loc: string, terrain: string): string {
  const b = REGION_BIOME[loc]; if (b && MATS[b]) return b;
  return terrain === "mountain" ? "arid_mountain" : terrain === "desert" ? "desert" : terrain === "forest" || terrain === "jungle" ? "temperate_forest" : terrain === "tundra" ? "tundra" : "farmland";
}

function tree(ops: Op[], r: R, kind: string, x: number, y: number, s: number, m: Mat) {
  const dark = mix(m.veg, "#000000", 0.25), lite = mix(m.veg, "#ffffff", 0.22);
  if (kind === "conifer") {
    ops.push({ k: "ell", x: x + s * 0.45, y: y + s * 0.55, rx: s * 0.8, ry: s * 0.55, f: "#101808", a: 0.28 });
    for (let i = 0; i < 3; i++) { const q = s * (1 - i * 0.28); ops.push({ k: "poly", c: true, f: i % 2 ? lite : m.veg, s: dark, sw: 0.8, p: Array.from({ length: 8 }, (_, j) => { const a = (j / 8) * Math.PI * 2 + (j % 2 ? 0.2 : 0), rr = j % 2 ? q * 0.52 : q * 0.95; return [r1(x + Math.cos(a) * rr), r1(y + Math.sin(a) * rr)]; }).flat() }); }
  } else if (kind === "palm") {
    ops.push({ k: "ell", x: x + s * 0.4, y: y + s * 0.5, rx: s * 0.9, ry: s * 0.5, f: "#201808", a: 0.25 });
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2 + s; ops.push({ k: "ell", x: x + Math.cos(a) * s * 0.55, y: y + Math.sin(a) * s * 0.55, rx: s * 0.6, ry: s * 0.16, rot: a, f: i % 2 ? m.veg : lite, s: dark, sw: 0.6 }); }
    ops.push({ k: "circ", x, y, r: s * 0.16, f: "#5a4326" });
  } else if (kind === "scrub") {
    ops.push({ k: "ell", x: x + s * 0.3, y: y + s * 0.35, rx: s * 0.7, ry: s * 0.4, f: "#201808", a: 0.18 });
    for (let i = 0; i < 3; i++) ops.push({ k: "circ", x: x + between(r, -s * 0.4, s * 0.4), y: y + between(r, -s * 0.3, s * 0.3), r: s * between(r, 0.28, 0.45), f: i ? lite : m.veg, a: 0.9 });
  } else {
    ops.push({ k: "ell", x: x + s * 0.45, y: y + s * 0.55, rx: s * 0.95, ry: s * 0.7, f: "#101808", a: 0.28 });
    ops.push({ k: "circ", x, y, r: s, f: dark });
    ops.push({ k: "circ", x: x - s * 0.12, y: y - s * 0.14, r: s * 0.8, f: m.veg });
    ops.push({ k: "circ", x: x - s * 0.3, y: y - s * 0.34, r: s * 0.4, f: lite, a: 0.8 });
  }
}
function rock(ops: Op[], r: R, x: number, y: number, s: number, m: Mat) {
  const p = blob(r, x, y, s, s * 0.75, 0.35, 9);
  ops.push({ k: "poly", c: true, p: p.map((v, i) => (i % 2 ? v + s * 0.18 : v + s * 0.12)), f: "#000000", a: 0.22 });
  ops.push({ k: "poly", c: true, p, f: m.rock, s: mix(m.rock, "#000000", 0.4), sw: 0.9 });
  ops.push({ k: "poly", c: true, p: blob(r, x - s * 0.22, y - s * 0.22, s * 0.5, s * 0.38, 0.3, 7), f: mix(m.rock, "#ffffff", 0.35), a: 0.7 });
}

/** The battle mat: ground, features, then (separately) the frame. The attackers' edge is `west` (the scene mirrors for the east). */
function buildGround(rp: Replay, r: R, hasShips: boolean, west: boolean): { ops: Op[]; biome: string } {
  const ops: Op[] = [];
  const biome = rp.sea ? "sea" : biomeId(rp.loc, rp.terrain);
  if (rp.sea) {
    ops.push({ k: "rect", x: 0, y: 0, w: W, h: H, f: SEA.mid! });
    ops.push({ k: "lg", x: 0, y: 0, w: W, h: H, c0: SEA.light!, c1: SEA.deep!, a0: 0.55, a1: 0.7, vertical: true });
    for (let i = 0; i < 9; i++) ops.push({ k: "poly", p: blob(r, between(r, 0, W), between(r, 0, H), between(r, 160, 360), between(r, 60, 140), 0.35), c: true, f: i % 2 ? SEA.light! : SEA.deep!, a: 0.1 });
    for (let i = 0; i < 90; i++) { const x = between(r, -20, W), y = between(r, 10, H), l = between(r, 26, 70); ops.push({ k: "poly", p: [x, y, x + l * 0.3, y - 6, x + l * 0.65, y - 5, x + l, y + 1], s: SEA.foam!, sw: between(r, 0.8, 1.6), a: between(r, 0.12, 0.32) }); }
    if (rp.terrain === "arctic" || /arctic|north_atl|bering|labrador|barents|norwegian/.test(rp.loc)) for (let i = 0; i < 7; i++) ops.push({ k: "poly", c: true, p: blob(r, between(r, 100, W - 100), between(r, 100, H - 100), between(r, 30, 80), between(r, 20, 50), 0.4, 12), f: "#eef4f6", s: "#c4d4da", sw: 1.2 });
    return { ops, biome };
  }
  const m = MATS[biome]!;
  ops.push({ k: "rect", x: 0, y: 0, w: W, h: H, f: m.base });
  // mottling and grain
  for (let i = 0; i < 26; i++) ops.push({ k: "poly", p: blob(r, between(r, 0, W), between(r, 0, H), between(r, 120, 320), between(r, 80, 220), 0.35), c: true, f: i % 2 ? m.hi : m.lo, a: between(r, 0.1, 0.2) });
  for (let i = 0; i < 520; i++) ops.push({ k: "circ", x: between(r, 0, W), y: between(r, 0, H), r: between(r, 0.7, 2.2), f: r() < 0.5 ? m.lo : m.hi, a: between(r, 0.1, 0.28) });

  ops.push({ k: "rg", x: W * 0.3, y: H * 0.25, r: 700, c0: "#ffffff", c1: "#ffffff", a0: 0.16, a1: 0 }, { k: "rg", x: W * 0.8, y: H * 0.85, r: 760, c0: "#000000", c1: "#000000", a0: 0.14, a1: 0 });
  const style = m.style;
  if (style === "fields") {
    const cols = 6, rows = 4, rot = between(r, -0.12, 0.12);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = (i / cols) * W + between(r, -14, 14), y = (j / rows) * H + between(r, -10, 10), w = W / cols - 12, h = H / rows - 12;
      const tone = [m.hi, m.lo, mix(m.base, m.veg, 0.35), mix(m.base, "#d9c68a", 0.5)][Math.floor(r() * 4)]!;
      ops.push({ k: "poly", c: true, p: [x, y, x + w, y + h * rot, x + w, y + h, x, y + h - h * rot].map((v) => r1(v + 6)), f: tone, a: between(r, 0.18, 0.34), s: mix(m.lo, "#000000", 0.25), sw: 0.8 });
      const n = Math.floor(h / 11);
      for (let k = 1; k < n; k++) ops.push({ k: "poly", p: [x + 8, y + 6 + k * 11, x + w - 6, y + 6 + k * 11 + (w - 14) * rot * 0.1], s: mix(tone, "#000000", 0.3), sw: 0.7, a: 0.18 });
    }
    ops.push({ k: "poly", p: wander(r, -10, between(r, 300, 600), W + 10, between(r, 300, 600), 90), s: "#d9cba0", sw: 8, a: 0.85 });
  } else if (style === "dunes") {
    for (let i = 0; i < 16; i++) {
      const x = between(r, -100, W - 200), y = between(r, 20, H - 40), l = between(r, 280, 620), p: number[] = [];
      for (let k = 0; k <= 16; k++) { const t = k / 16; p.push(r1(x + l * t), r1(y + Math.sin(t * Math.PI * 3 + i) * 22 - Math.sin(t * Math.PI) * 18)); }
      ops.push({ k: "poly", p: p.map((v, q) => (q % 2 ? v + 5 : v)), s: m.lo, sw: 5, a: 0.22 });
      ops.push({ k: "poly", p, s: m.hi, sw: 3.2, a: 0.7 });
    }
  } else if (style === "grass") {
    for (let i = 0; i < 360; i++) { const x = between(r, 0, W), y = between(r, 0, H); ops.push({ k: "poly", p: [x, y, x - 3, y - 8, x, y, x + 1, y - 10, x, y, x + 4, y - 7], s: i % 3 ? m.veg : m.lo, sw: 1, a: between(r, 0.3, 0.55) }); }
  } else if (style === "drifts") {
    for (let i = 0; i < 18; i++) ops.push({ k: "poly", c: true, p: blob(r, between(r, 0, W), between(r, 0, H), between(r, 80, 220), between(r, 20, 50), 0.3), f: "#ffffff", s: m.lo, sw: 1.2, a: 0.55 });
  } else if (style === "island") {
    ops.length = 0;
    ops.push({ k: "rect", x: 0, y: 0, w: W, h: H, f: SEA.mid! }, { k: "lg", x: 0, y: 0, w: W, h: H, c0: SEA.light!, c1: SEA.deep!, a0: 0.55, a1: 0.7, vertical: true });
    for (let i = 0; i < 60; i++) { const x = between(r, 0, W), y = between(r, 0, H), l = between(r, 24, 60); ops.push({ k: "poly", p: [x, y, x + l * 0.3, y - 5, x + l * 0.65, y - 4, x + l, y + 1], s: SEA.foam!, sw: 1.2, a: between(r, 0.1, 0.25) }); }
    const isl = blob(r, W / 2, H / 2, 640, 340, 0.22, 40);
    ops.push({ k: "poly", c: true, p: blob(r, W / 2, H / 2, 690, 380, 0.22, 40), f: SEA.light!, a: 0.5 });
    ops.push({ k: "poly", c: true, p: isl.map((v, i) => r1(v + (i % 2 ? 3 : 2))), f: SEA.foam!, a: 0.9 });
    ops.push({ k: "poly", c: true, p: blob(r, W / 2, H / 2, 620, 322, 0.22, 40), f: SEA.sand! });
    ops.push({ k: "poly", c: true, p: blob(r, W / 2, H / 2, 540, 270, 0.25, 36), f: m.base });
    for (let i = 0; i < 8; i++) ops.push({ k: "poly", p: blob(r, between(r, 300, W - 300), between(r, 250, H - 250), between(r, 90, 220), between(r, 60, 140), 0.3), c: true, f: i % 2 ? m.hi : m.lo, a: 0.18 });
  }
  if (m.contour > 0) {
    for (let c = 0; c < m.contour; c++) {
      const cx = between(r, 200, W - 200), cy = between(r, 160, H - 160), rx0 = between(r, 120, 260), ry0 = rx0 * between(r, 0.5, 0.8), seed = r() * 100;
      const rr = rng(Math.floor(seed * 1000));
      const base = blob(rr, cx, cy, rx0, ry0, 0.3, 30);
      for (let k = 5; k >= 1; k--) { const f = k / 5, p = base.map((v, i) => r1(i % 2 ? cy + (v - cy) * f : cx + (v - cx) * f)); const sh = p.map((v, i) => r1(v + (i % 2 ? 3 : -3) * (1 - f) * 2)); ops.push({ k: "poly", c: true, p: sh, f: mix(m.base, m.hi, 1 - f), a: 0.22 }, { k: "poly", c: true, p, s: mix(m.lo, "#000000", 0.2), sw: k === 5 ? 1.4 : 0.9, a: 0.5 }); }
      if (biome === "alpine") ops.push({ k: "poly", c: true, p: base.map((v, i) => r1(i % 2 ? cy + (v - cy) * 0.28 : cx + (v - cx) * 0.28)), f: "#f4f7f8", a: 0.85 });
    }
  }
  if (m.river || (style !== "dunes" && style !== "island" && style !== "drifts" && r() < 0.45)) {
    const horiz = r() < 0.5, p = horiz ? wander(r, -20, between(r, 200, 700), W + 20, between(r, 200, 700), 120) : wander(r, between(r, 500, 1100), -20, between(r, 500, 1100), H + 20, 140);
    ops.push({ k: "poly", p, s: mix(m.base, "#000000", 0.35), sw: m.river ? 26 : 16, a: 0.4 });
    ops.push({ k: "poly", p, s: SEA.mid!, sw: m.river ? 19 : 11, a: 0.95 });
    ops.push({ k: "poly", p, s: SEA.light!, sw: m.river ? 8 : 4, a: 0.7 });
  }
  // trees, in clumps so they read as woods and hedgerows, not noise
  if (m.tree !== "none") {
    const dens = rp.sea ? 0 : m.trees;
    const clumps = Math.max(2, Math.round(dens / 12));
    for (let c = 0; c < clumps; c++) {
      const cx = between(r, 60, W - 60), cy = between(r, 60, H - 60), n = Math.round(dens / clumps) + 2, spread = between(r, 50, 130);
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28, d = Math.sqrt(r()) * spread;
        tree(ops, r, m.tree, cx + Math.cos(a) * d * 1.3, cy + Math.sin(a) * d, between(r, 9, 16) * (m.tree === "scrub" ? 0.75 : m.tree === "conifer" ? 1.15 : 1), m);
      }
    }
  }
  for (let i = 0; i < m.rocks; i++) rock(ops, r, between(r, 40, W - 40), between(r, 40, H - 40), between(r, 4, 13), m);
  // a friendly sea strip behind the attackers when ships take part (shore bombardment), or a landing beach
  if (hasShips || rp.amphib) {
    const xEdge = rp.amphib ? 300 : 150, shore: number[] = [];
    for (let i = 0; i <= 24; i++) shore.push(r1(xEdge + Math.sin(i * 0.9) * 26 + Math.sin(i * 0.37 + 1) * 18), r1((i / 24) * H));
    const sea = [0, 0, ...shore, 0, H];
    const sand = [0, 0, ...shore.map((v, i) => (i % 2 ? v : v + 22)), 0, H];
    ops.push({ k: "poly", c: true, p: sand, f: SEA.sand! });
    ops.push({ k: "poly", c: true, p: sea, f: SEA.mid! });
    ops.push({ k: "lg", x: 0, y: 0, w: xEdge + 40, h: H, c0: SEA.deep!, c1: SEA.light!, a0: 0.7, a1: 0.2 });
    ops.push({ k: "poly", p: shore, s: SEA.foam!, sw: 3, a: 0.9 });
    ops.push({ k: "poly", p: shore.map((v, i) => (i % 2 ? v : v - 14)), s: SEA.foam!, sw: 1.5, a: 0.5 });
    for (let i = 0; i < 40; i++) { const x = between(r, 0, xEdge - 40), y = between(r, 10, H), l = between(r, 24, 56); ops.push({ k: "poly", p: [x, y, x + l * 0.3, y - 5, x + l * 0.65, y - 4, x + l, y + 1], s: SEA.foam!, sw: 1.2, a: between(r, 0.12, 0.3) }); }
  }
  // the sea strip is built on the left edge; mirror the lot when the attackers come from the east
  return { ops: west ? ops : mirror(ops), biome };
}

function flipX(p: number[]) { return p.map((v, i) => (i % 2 ? v : r1(W - v))); }
function mirror(ops: Op[]): Op[] {
  return ops.map((o) => {
    switch (o.k) {
      case "rect": return { ...o, x: r1(W - o.x - o.w) };
      case "circ": return { ...o, x: r1(W - o.x) };
      case "ell": return { ...o, x: r1(W - o.x), rot: o.rot === undefined ? undefined : -o.rot };
      case "poly": return { ...o, p: flipX(o.p) };
      case "rg": return { ...o, x: r1(W - o.x) };
      case "lg": return { ...o, x: r1(W - o.x - o.w), c0: o.vertical ? o.c0 : o.c1, c1: o.vertical ? o.c1 : o.c0, a0: o.vertical ? o.a0 : o.a1, a1: o.vertical ? o.a1 : o.a0 };
    }
  });
}

/** Printed-board furniture over the terrain: a soft vignette, a ruled border with tick marks, grid ticks and a compass rose that points to where the attackers came from. */
function buildOverlay(bearing: number): Op[] {
  const ops: Op[] = [];
  ops.push({ k: "rg", x: W / 2, y: H / 2, r: 1040, c0: "#000000", c1: "#000000", a0: 0, a1: 0.5 });
  ops.push({ k: "rect", x: 0, y: 0, w: W, h: 22, f: "#1c1810", a: 0.88 }, { k: "rect", x: 0, y: H - 22, w: W, h: 22, f: "#1c1810", a: 0.88 }, { k: "rect", x: 0, y: 0, w: 22, h: H, f: "#1c1810", a: 0.88 }, { k: "rect", x: W - 22, y: 0, w: 22, h: H, f: "#1c1810", a: 0.88 });
  ops.push({ k: "poly", c: true, p: [22, 22, W - 22, 22, W - 22, H - 22, 22, H - 22], s: "#d6b66a", sw: 2, a: 0.95 });
  ops.push({ k: "poly", c: true, p: [30, 30, W - 30, 30, W - 30, H - 30, 30, H - 30], s: "#d6b66a", sw: 0.8, a: 0.6 });
  for (let i = 1; i < 16; i++) { const x = (i * W) / 16; ops.push({ k: "poly", p: [x, 22, x, i % 4 ? 30 : 38], s: "#d6b66a", sw: 1, a: 0.8 }, { k: "poly", p: [x, H - 22, x, H - (i % 4 ? 30 : 38)], s: "#d6b66a", sw: 1, a: 0.8 }); }
  for (let j = 1; j < 9; j++) { const y = (j * H) / 9; ops.push({ k: "poly", p: [22, y, j % 3 ? 30 : 38, y], s: "#d6b66a", sw: 1, a: 0.8 }, { k: "poly", p: [W - 22, y, W - (j % 3 ? 30 : 38), y], s: "#d6b66a", sw: 1, a: 0.8 }); }
  // compass rose (north is up; the red arrow points the way the attackers came from)
  const cx = W - 112, cy = H - 108, R = 52, tip = (deg: number, rr: number) => [r1(cx + Math.sin((deg * Math.PI) / 180) * rr), r1(cy - Math.cos((deg * Math.PI) / 180) * rr)];
  ops.push({ k: "circ", x: cx, y: cy, r: R + 8, f: "#1c1810", a: 0.55 }, { k: "circ", x: cx, y: cy, r: R, s: "#d6b66a", sw: 1.2, a: 0.9 });
  for (const d of [0, 90, 180, 270]) ops.push({ k: "poly", c: true, p: [...tip(d, R), ...tip(d + 90, R * 0.22), cx, cy, ...tip(d - 90, R * 0.22)], f: d === 0 ? "#e9d9a8" : "#a8946a", a: 0.9 });
  ops.push({ k: "poly", c: true, p: [...tip(bearing, R + 14), ...tip(bearing + 150, R * 0.45), ...tip(bearing - 150, R * 0.45)], f: "#c8442c", s: "#2a0d08", sw: 1 });
  return ops;
}

// ---------- layout ----------
const LAND_LANE: Partial<Record<UnitType, number>> = { tank: 0, infantry: 1, artillery: 2, aa_gun: 2, fighter: 3, bomber: 3 };
const SEA_LANE: Partial<Record<UnitType, number>> = { destroyer: 0, submarine: 0, cruiser: 1, battleship: 1, fighter: 1, carrier: 2, transport: 2, bomber: 2 };
const SEA_TYPES = new Set<UnitType>(["submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"]);
const AIR = new Set<UnitType>(["fighter", "bomber"]);
const BASE_W: Record<UnitType, number> = { infantry: 70, artillery: 118, tank: 130, aa_gun: 96, fighter: 118, bomber: 150, submarine: 128, destroyer: 150, cruiser: 168, carrier: 190, battleship: 190, transport: 160 };

export function actorSize(a: { type: UnitType; sc: number }) { return BASE_W[a.type] * a.sc; }

function layout(rp: Replay, west: boolean, ships: boolean): { x: number; y: number; sc: number; face: 1 | -1 }[] {
  const out = new Array<{ x: number; y: number; sc: number; face: 1 | -1 }>(rp.units.length);
  const big = Math.max(rp.units.filter((u) => u.side === "atk").length, rp.units.filter((u) => u.side === "def").length);
  const sc = clamp(Math.sqrt(12 / Math.max(big, 6)), 0.42, 1.3) * (rp.sea ? 0.9 : 1);
  for (const side of ["atk", "def"] as const) {
    const onWest = (side === "atk") === west, dir = onWest ? 1 : -1; // direction towards the centre line
    const groups = new Map<number, number[]>();
    rp.units.forEach((u, i) => {
      if (u.side !== side) return;
      const isShip = SEA_TYPES.has(u.type);
      // ships supporting a land battle lie off the attacker's coast
      const lane = isShip && !rp.sea && side === "atk" ? 5.6 + (SEA_LANE[u.type] ?? 0) * 0.1 : (rp.sea ? SEA_LANE : LAND_LANE)[u.type] ?? 1;
      const key = Math.round(lane * 10); const g = groups.get(key) ?? []; g.push(i); groups.set(key, g);
    });
    const lanes = [...groups.keys()].sort((a, b) => a - b);
    // split each lane into columns that fit the height of the board, then squeeze the columns to the width the side has
    const cols: { idx: number[]; ship: boolean }[] = [];
    for (const key of lanes) {
      const idx = groups.get(key)!;
      const ship = key >= 56 && !rp.sea && side === "atk";
      const rows = Math.max(1, Math.min(idx.length, Math.floor(640 / (96 * sc))));
      for (let c = 0; c < Math.ceil(idx.length / rows); c++) cols.push({ idx: idx.slice(c * rows, (c + 1) * rows), ship });
    }
    const x0 = onWest ? (rp.amphib && side === "atk" ? 500 : 560) : (rp.amphib && side === "atk" ? 1100 : 1040);
    const landCols = cols.filter((c) => !c.ship).length;
    const avail = onWest ? x0 - 150 : W - 150 - x0;
    const step = Math.min((rp.sea ? 128 : 118) * sc, avail / Math.max(landCols - 1, 1));
    let li = 0, si = 0;
    for (const col of cols) {
      const n = col.idx.length, pitch = clamp(660 / Math.max(n, 1), 40, 112 * sc * 1.15);
      const px = col.ship ? (onWest ? 70 + si * 70 : W - 70 - si * 70) : x0 - dir * li * step;
      col.idx.forEach((ui, k) => {
        const y = H / 2 + (k - (n - 1) / 2) * pitch + (li % 2 && !col.ship ? pitch * 0.3 : 0);
        out[ui] = { x: r1(px), y: r1(clamp(y, 90, H - 90)), sc, face: (dir > 0 ? 1 : -1) as 1 | -1 };
      });
      if (col.ship) si++; else li++;
    }
  }
  void ships;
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
  if (t === "aa_gun") return targetAir ? { kind: "flak", dur: 0.3, arc: 0, big: false } : { kind: "tracer", dur: 0.2, arc: 0, big: false };
  if (t === "tank") return { kind: "tracer", dur: 0.2, arc: 0, big: true };
  return { kind: "tracer", dur: 0.18, arc: 0, big: false };
};

export function buildScene2D(rp: Replay): Scene2D {
  const r = rng(rp.seed ^ 0x9e3779b1);
  const west = !rp.atkEast;
  const hasShips = !rp.sea && rp.units.some((u) => SEA_TYPES.has(u.type));
  const g = buildGround(rp, r, hasShips, west);
  const pos = layout(rp, west, hasShips);
  const colorOf = (o: string) => (o === "N" ? "#8a8f94" : RULES.factions[o as keyof typeof RULES.factions]?.color ?? "#999999");
  const byId = new Map<string, number>();
  const actors: Actor[] = rp.units.map((u, i) => {
    const p = pos[i]!;
    byId.set(u.id, i);
    return { id: u.id, type: u.type, owner: u.owner, side: u.side, color: colorOf(u.owner), face: p.face, air: AIR.has(u.type), sea: SEA_TYPES.has(u.type), sc: p.sc, atk: u.atk ?? 0, def: u.def ?? 0, dmg: u.dmg, counts: rp.sea || !SEA_TYPES.has(u.type) || u.side === "def", path: [{ t: 0, x: p.x, y: p.y }] };
  });
  const at = (a: Actor, t: number) => { let k = a.path[0]!; for (const q of a.path) if (q.t <= t) k = q; return k; };
  const shots: Shot[] = [], rolls: RollEvent[] = [], banners: Banner[] = [];
  let t = 0.9, rollId = 0;
  banners.push({ t: 0, text: rp.name });
  const lastShot = new Map<string, number>();
  let lastRound = 0;
  for (const rd of rp.rounds) {
    banners.push({ t, text: rd.round === 0 ? "Opening fire" : `Round ${rd.round}` });
    // the lines close up a little each round
    if (rd.round > 0) for (const a of actors) {
      if (a.dieAt !== undefined && a.dieAt < t) continue;
      const cur = at(a, t), dir = a.face, step = a.air ? 0 : a.sea ? 14 : 26;
      const nx = clamp(cur.x + dir * step * (a.sc + 0.2), 120, W - 120);
      if (Math.abs(nx - W / 2) > 70) a.path.push({ t, x: r1(cur.x), y: cur.y }, { t: t + 0.7, x: r1(nx), y: r1(cur.y + between(r, -4, 4)) });
    }
    const beats = rd.beats;
    const span = clamp(0.5 + beats.length * 0.11, 0.9, 3.4);
    // interleave attackers and defenders so the fire reads as an exchange
    const atkB = beats.filter((b) => b.shooterSide === "atk"), defB = beats.filter((b) => b.shooterSide === "def");
    const ordered: Beat[] = [];
    for (let i = 0; i < Math.max(atkB.length, defB.length); i++) { if (atkB[i]) ordered.push(atkB[i]!); if (defB[i]) ordered.push(defB[i]!); }
    let end = t + 0.7;
    ordered.forEach((b, i) => {
      const si = byId.get(b.shooterId), ti = byId.get(b.targetId);
      if (si === undefined || ti === undefined) return;
      const s = actors[si]!, tg = actors[ti]!;
      const t0 = t + 0.7 + (ordered.length > 1 ? (i / (ordered.length - 1)) * span : 0) + between(r, 0, 0.08);
      const sp = at(s, t0), tp = at(tg, t0 + 0.2);
      const k = SHOT_KIND(s.type, b, tg.air, rp.sea);
      let tx = tp.x, ty = tp.y;
      if (!b.hit) { const ang = r() * 6.28, d = between(r, 36, 90) * Math.max(0.7, tg.sc); tx += Math.cos(ang) * d; ty += Math.sin(ang) * d; }
      const dist = Math.hypot(tx - sp.x, ty - sp.y);
      const dur = k.kind === "shell" || k.kind === "torpedo" ? k.dur + dist / 2400 : k.dur;
      const mz = actorSize(s) * 0.4;
      const dx = (tx - sp.x) / (dist || 1), dy = (ty - sp.y) / (dist || 1);
      shots.push({ kind: k.kind, t0, t1: t0 + dur, from: [r1(sp.x + dx * mz), r1(sp.y + dy * mz)], to: [r1(tx), r1(ty)], hit: b.hit, kill: b.destroyed, big: k.big, water: rp.sea || (SEA_TYPES.has(tg.type) && !AIR.has(tg.type)), shooter: s.id, target: tg.id, arc: k.arc });
      rolls.push({ t: t0, id: ++rollId, shooter: s.type, owner: s.owner, side: b.shooterSide, need: b.need, roll: b.roll, hit: b.hit });
      lastShot.set(s.id, Math.max(lastShot.get(s.id) ?? 0, t0));
      if (b.hit) { if (b.destroyed) tg.dieAt = Math.min(tg.dieAt ?? 1e9, t0 + dur + 0.04); else tg.hurtAt = Math.min(tg.hurtAt ?? 1e9, t0 + dur); }
      end = Math.max(end, t0 + dur + 0.8);
    });
    // a unit that falls in a round still gets to fire in that round (shooting is simultaneous)
    for (const a of actors) if (a.dieAt !== undefined && a.dieAt >= t) { const ls = lastShot.get(a.id); if (ls !== undefined && a.dieAt < ls + 0.25) a.dieAt = ls + 0.25; }
    t = end + 0.25;
    lastRound = rd.round;
  }
  void lastRound;
  const dur = t + 0.5;
  for (const a of actors) { a.path = a.path.sort((x, y) => x.t - y.t); }
  return { w: W, h: H, dur, sea: rp.sea, name: rp.name, terrain: rp.terrain, biome: g.biome, bearing: rp.bearing, atkEast: rp.atkEast, ground: g.ops, overlay: buildOverlay(rp.bearing), actors, shots, rolls, banners, unitScale: 1 };
}

// ---------- evaluation helpers shared by every web renderer and the tests ----------
export const ease = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
export function posAt(a: Actor, t: number): { x: number; y: number } {
  const p = a.path;
  if (t <= p[0]!.t) return p[0]!;
  for (let i = 1; i < p.length; i++) if (t < p[i]!.t) { const q = p[i - 1]!, n = p[i]!, f = ease((t - q.t) / Math.max(n.t - q.t, 1e-6)); return { x: q.x + (n.x - q.x) * f, y: q.y + (n.y - q.y) * f }; }
  return p[p.length - 1]!;
}
export const aliveAt = (a: Actor, t: number) => a.dieAt === undefined || t < a.dieAt;
export function tallies(s: Scene2D, t: number) {
  const out = { atk: 0, def: 0, atkPower: { a: 0, d: 0 }, defPower: { a: 0, d: 0 } };
  for (const a of s.actors) if (a.counts && aliveAt(a, t)) { out[a.side]++; const p = a.side === "atk" ? out.atkPower : out.defPower; p.a += a.atk; p.d += a.def; }
  return out;
}
