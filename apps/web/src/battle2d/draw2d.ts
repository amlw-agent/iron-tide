// Canvas painter for a Scene2D at time t. Stateless: the picture is a pure function of (scene, t), so it can be
// stepped, screenshotted and compared. The iOS client implements the same drawing rules in SwiftUI (see Battle2DView.swift).
import { actorSize, aliveAt, posAt, type Actor, type Op, type Scene2D, type Shot } from "./scene2d";

export type Sprites = Map<string, HTMLImageElement>;
export const spriteKey = (a: { owner: string; type: string }) => `${a.owner}_${a.type}`;

const rgba = (hex: string, a = 1) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };

function path(ctx: CanvasRenderingContext2D, p: number[], closed?: boolean) {
  ctx.beginPath(); ctx.moveTo(p[0]!, p[1]!);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i]!, p[i + 1]!);
  if (closed) ctx.closePath();
}

export function drawOps(ctx: CanvasRenderingContext2D, ops: Op[]) {
  for (const o of ops) {
    ctx.globalAlpha = 1;
    switch (o.k) {
      case "rect": ctx.globalAlpha = o.a ?? 1; ctx.fillStyle = o.f; ctx.fillRect(o.x, o.y, o.w, o.h); break;
      case "circ": ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); ctx.globalAlpha = o.a ?? 1; if (o.f) { ctx.fillStyle = o.f; ctx.fill(); } if (o.s) { ctx.strokeStyle = o.s; ctx.lineWidth = o.sw ?? 1; ctx.stroke(); } break;
      case "ell": ctx.beginPath(); ctx.ellipse(o.x, o.y, o.rx, o.ry, o.rot ?? 0, 0, Math.PI * 2); ctx.globalAlpha = o.a ?? 1; if (o.f) { ctx.fillStyle = o.f; ctx.fill(); } if (o.s) { ctx.strokeStyle = o.s; ctx.lineWidth = o.sw ?? 1; ctx.stroke(); } break;
      case "poly": path(ctx, o.p, o.c); ctx.globalAlpha = o.a ?? 1; ctx.lineJoin = "round"; ctx.lineCap = "round"; if (o.f) { ctx.fillStyle = o.f; ctx.fill(); } if (o.s) { ctx.strokeStyle = o.s; ctx.lineWidth = o.sw ?? 1; ctx.stroke(); } break;
      case "rg": { const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r); g.addColorStop(0.45, rgba(o.c0, o.a0)); g.addColorStop(1, rgba(o.c1, o.a1)); ctx.fillStyle = g; ctx.fillRect(o.x - o.r, o.y - o.r, o.r * 2, o.r * 2); break; }
      case "lg": { const g = o.vertical ? ctx.createLinearGradient(0, o.y, 0, o.y + o.h) : ctx.createLinearGradient(o.x, 0, o.x + o.w, 0); g.addColorStop(0, rgba(o.c0, o.a0)); g.addColorStop(1, rgba(o.c1, o.a1)); ctx.fillStyle = g; ctx.fillRect(o.x, o.y, o.w, o.h); break; }
    }
  }
  ctx.globalAlpha = 1;
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };
const ramp = (x: number) => Math.max(0, Math.min(1, x));

function drawActor(ctx: CanvasRenderingContext2D, s: Scene2D, a: Actor, t: number, img: HTMLImageElement | undefined, recoil: number) {
  const dead = a.dieAt !== undefined && t >= a.dieAt, since = dead ? t - a.dieAt! : 0;
  const p = posAt(a, t), w = actorSize(a);
  const idle = dead ? 0 : Math.sin(t * 1.7 + hash(a.id) * 6.28) * (a.air ? 3 : a.sea ? 2.4 : 0.8);
  const lift = a.air ? 20 : 0;
  const x = p.x - a.face * recoil * 7, y = p.y + idle;
  // scorch where it fell
  if (dead) { ctx.globalAlpha = Math.min(0.4, since * 1.2); ctx.fillStyle = "#14100a"; ctx.beginPath(); ctx.ellipse(p.x, p.y + 4, w * 0.3, w * 0.14, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  if (dead && a.air && since > 0.6) return;
  // ground shadow and the round base that carries the owner's colour
  const fade = dead ? (a.air ? 1 - ramp(since / 0.5) : 0.38) : 1;
  ctx.globalAlpha = 0.28 * fade; ctx.fillStyle = "#0a0804"; ctx.beginPath(); ctx.ellipse(x + 4 + lift * 0.5, y + w * 0.16 + lift, w * 0.42, w * 0.17, 0, 0, Math.PI * 2); ctx.fill();
  if (!a.air) { ctx.globalAlpha = 0.9 * fade; ctx.strokeStyle = a.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(x, y + w * 0.12, w * 0.46, w * 0.2, 0, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 0.18 * fade; ctx.fillStyle = a.color; ctx.fill(); }
  ctx.globalAlpha = fade;
  const hurt = a.hurtAt !== undefined && t >= a.hurtAt;
  if (img && img.complete && img.naturalWidth) {
    const h = (w * img.naturalHeight) / img.naturalWidth;
    ctx.save(); ctx.translate(x, y - lift); if (a.face < 0) ctx.scale(-1, 1);
    if (dead && a.air) { ctx.rotate(since * 2.2); ctx.scale(1 + since * 0.3, 1 + since * 0.3); }
    ctx.drawImage(img, -w / 2, -h * 0.62, w, h);
    ctx.restore();
  } else { ctx.fillStyle = a.color; ctx.fillRect(x - w / 2, y - w * 0.3, w, w * 0.6); }
  ctx.globalAlpha = 1;
  // smoke: a lingering column from damaged and wrecked pieces
  if (hurt || dead) {
    const t0 = dead ? a.dieAt! : a.hurtAt!, age = t - t0;
    for (let i = 0; i < 4; i++) { const q = ((age * 0.5 + i * 0.25) % 1), k = hash(a.id + i); ctx.globalAlpha = (1 - q) * (dead ? 0.5 : 0.32); ctx.fillStyle = dead ? "#2b2824" : "#6c6860"; ctx.beginPath(); ctx.arc(p.x + (k - 0.5) * w * 0.4 + q * 14, p.y - lift - q * 46, 5 + q * 15, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
}

function drawShot(ctx: CanvasRenderingContext2D, sh: Shot, t: number) {
  const [fx, fy] = sh.from, [tx, ty] = sh.to, dur = sh.t1 - sh.t0;
  const f = (t - sh.t0) / dur;
  // muzzle flash
  if (t >= sh.t0 && t < sh.t0 + 0.14) { const q = (t - sh.t0) / 0.14; ctx.globalAlpha = 1 - q; ctx.fillStyle = "#ffe9a8"; ctx.beginPath(); ctx.arc(fx, fy, (sh.big ? 13 : 8) * (0.6 + q), 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#ff9a3a"; ctx.beginPath(); ctx.arc(fx, fy, (sh.big ? 7 : 4) * (0.6 + q), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  if (f >= 0 && f <= 1) {
    const hx = fx + (tx - fx) * f, hy = fy + (ty - fy) * f, ang = Math.atan2(ty - fy, tx - fx);
    if (sh.kind === "tracer") {
      const tail = Math.max(0, f - 0.35), ax = fx + (tx - fx) * tail, ay = fy + (ty - fy) * tail;
      ctx.lineCap = "round"; ctx.globalAlpha = 0.45; ctx.strokeStyle = "#ffcf6a"; ctx.lineWidth = sh.big ? 6 : 4; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.globalAlpha = 1; ctx.strokeStyle = "#fff6d6"; ctx.lineWidth = sh.big ? 2.6 : 1.6; ctx.stroke();
    } else if (sh.kind === "shell" || sh.kind === "bomb") {
      const lift = Math.sin(f * Math.PI) * sh.arc, sx = hx, sy = hy - lift;
      ctx.globalAlpha = 0.25; ctx.fillStyle = "#000"; ctx.beginPath(); ctx.ellipse(hx, hy + 3, 6, 3, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      for (let i = 1; i <= 5; i++) { const g = Math.max(0, f - i * 0.03), gl = Math.sin(g * Math.PI) * sh.arc; ctx.globalAlpha = 0.5 - i * 0.08; ctx.fillStyle = "#e8e2d0"; ctx.beginPath(); ctx.arc(fx + (tx - fx) * g, fy + (ty - fy) * g - gl, 3.4 - i * 0.4, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1; ctx.fillStyle = sh.kind === "bomb" ? "#232323" : "#ffe9b0"; ctx.beginPath(); ctx.arc(sx, sy, sh.kind === "bomb" ? 4.5 : 3.6, 0, Math.PI * 2); ctx.fill();
    } else if (sh.kind === "torpedo") {
      ctx.strokeStyle = "#eaf4f6"; ctx.lineWidth = 3; ctx.setLineDash([9, 7]); ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(hx, hy); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      ctx.save(); ctx.translate(hx, hy); ctx.rotate(ang); ctx.fillStyle = "#2c3338"; ctx.fillRect(-9, -2.4, 18, 4.8); ctx.restore();
    } else if (sh.kind === "flak") {
      ctx.globalAlpha = 0.35; ctx.strokeStyle = "#ffe9a8"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(hx, hy); ctx.stroke(); ctx.globalAlpha = 1;
    }
  }
  // impact
  const age = t - sh.t1;
  if (age >= 0 && age < 1.4) {
    if (sh.kind === "flak") {
      const q = ramp(age / 0.9); ctx.globalAlpha = (1 - q) * 0.8; ctx.fillStyle = sh.hit ? "#2a2724" : "#58534c"; ctx.beginPath(); ctx.arc(tx, ty - 16, 8 + q * 20, 0, Math.PI * 2); ctx.fill();
      if (age < 0.12) { ctx.globalAlpha = 1 - age / 0.12; ctx.fillStyle = "#ffd36a"; ctx.beginPath(); ctx.arc(tx, ty - 16, 12, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1; return;
    }
    const R = sh.big ? 1.5 : 1;
    if (sh.hit) {
      const q = ramp(age / 0.5);
      if (age < 0.5) { ctx.globalAlpha = 1 - q; ctx.fillStyle = "#fff1b8"; ctx.beginPath(); ctx.arc(tx, ty, (10 + q * 30) * R, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = "#ff8a2a"; ctx.beginPath(); ctx.arc(tx, ty, (6 + q * 20) * R, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#ffd890"; ctx.lineWidth = 2; for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28 + sh.t0, d0 = 12 * R + q * 20, d1 = d0 + 16 + q * 26; ctx.beginPath(); ctx.moveTo(tx + Math.cos(a) * d0, ty + Math.sin(a) * d0); ctx.lineTo(tx + Math.cos(a) * d1, ty + Math.sin(a) * d1); ctx.stroke(); } }
      const sm = ramp(age / 1.4); ctx.globalAlpha = (1 - sm) * 0.5; ctx.fillStyle = "#34302a"; ctx.beginPath(); ctx.arc(tx, ty - sm * 26, (12 + sm * 26) * R, 0, Math.PI * 2); ctx.fill();
    } else {
      const q = ramp(age / 0.9);
      ctx.globalAlpha = (1 - q) * 0.7;
      if (sh.water) { ctx.strokeStyle = "#e8f1f2"; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(tx, ty, (8 + q * 32) * R, (4 + q * 15) * R, 0, 0, Math.PI * 2); ctx.stroke(); ctx.fillStyle = "#e8f1f2"; ctx.beginPath(); ctx.arc(tx, ty - q * 14, 7 * (1 - q) * R, 0, Math.PI * 2); ctx.fill(); }
      else { ctx.fillStyle = "#b8a37a"; ctx.beginPath(); ctx.arc(tx, ty - q * 10, (8 + q * 18) * R, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }
}

/** Paints the whole battle at time `t`. `ground` is an optional pre-rendered terrain canvas. */
export function drawScene(ctx: CanvasRenderingContext2D, s: Scene2D, t: number, sprites: Sprites, ground?: CanvasImageSource) {
  if (ground) ctx.drawImage(ground, 0, 0, s.w, s.h); else drawOps(ctx, s.ground);
  // shell scars stay on the ground once the blast has gone
  for (const sh of s.shots) if (sh.hit && !sh.water && sh.kind !== "flak" && t >= sh.t1) { const k = Math.min(1, (t - sh.t1) / 0.4) * (sh.big ? 1 : 0.6); ctx.globalAlpha = 0.3 * k; ctx.fillStyle = "#17110a"; ctx.beginPath(); ctx.ellipse(sh.to[0], sh.to[1] + 3, 15 * (sh.big ? 1.3 : 0.8), 8 * (sh.big ? 1.3 : 0.8), 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  const recoil = new Map<string, number>();
  for (const sh of s.shots) { const q = (t - sh.t0) / 0.18; if (q >= 0 && q < 1) recoil.set(sh.shooter, Math.max(recoil.get(sh.shooter) ?? 0, Math.sin(q * Math.PI))); }
  const order = [...s.actors].sort((a, b) => (a.air ? 1 : 0) - (b.air ? 1 : 0) || posAt(a, t).y - posAt(b, t).y);
  for (const a of order) drawActor(ctx, s, a, t, sprites.get(spriteKey(a)), recoil.get(a.id) ?? 0);
  for (const sh of s.shots) if (t >= sh.t0 - 0.01 && t < sh.t1 + 1.5) drawShot(ctx, sh, t);
  drawOps(ctx, s.overlay);
  void aliveAt;
}
