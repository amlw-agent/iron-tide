// Camera math for the web map (MapView.tsx), kept pure so it can be tested at any viewport size.
//
// The map SVG is laid out at k × the viewport (k = zoom) and moved by (x, y). Inside it the world (W × H map units) is
// drawn with preserveAspectRatio "meet": ppu pixels per unit at k = 1, centred, so on a narrow portrait screen the 2:1
// world is a short band in the middle of a much taller SVG. Bounds therefore follow the world's real rendered extent,
// not the SVG's: the world can never be dragged or flung off the screen, and when it is shorter than the viewport it
// sits centred and does not pan vertically. East and west the world wraps, so x is only normalised, never clamped.
// iOS: MapView.swift clamp() already bounds by the world's rendered height (world.y * scale).

export interface Cam { k: number; x: number; y: number }
/** Viewport size in CSS pixels, and pixels per map unit at zoom 1. */
export interface View { w: number; h: number; ppu: number }
export interface World { W: number; H: number }

export const MAX_ZOOM = 6;

/** pixels per map unit at zoom 1 (the SVG's "meet" fit) */
export const fitPpu = (w: number, h: number, world: World) => Math.min(w / world.W, h / world.H);

/** Smallest zoom: the world spans the whole width, so no territory shows twice at once (endless scrolling still works). */
export const minZoom = (v: View, world: World) => Math.max(1, v.w / (v.ppu * world.W));

/** The world's top and bottom on screen for a camera. */
export function worldRows(c: Cam, v: View, world: World): { top: number; bottom: number } {
  const top = c.y + c.k * (v.h - v.ppu * world.H) / 2;
  return { top, bottom: top + c.k * v.ppu * world.H };
}

/** The camera y range at zoom k: the world covers the viewport top to bottom, or is centred when shorter than it. */
export function yRange(k: number, v: View, world: World): [number, number] {
  const tall = k * v.ppu * world.H, inset = k * (v.h - v.ppu * world.H) / 2;
  if (tall <= v.h) { const y = (v.h - tall) / 2 - inset; return [y, y]; }
  return [v.h - tall - inset, -inset];
}

/** Keep x inside one world width (the tiles drawn cover it) by whole world widths, which looks identical. */
export function wrapX(x: number, k: number, v: View, world: World): number {
  const tw = v.ppu * world.W * k, m = (v.w * k - tw) / 2;
  return -(m + ((((-x - m) % tw) + tw) % tw));
}

export function clampCam(c: Cam, v: View, world: World): Cam {
  const k = Math.min(MAX_ZOOM, Math.max(minZoom(v, world), c.k));
  const [lo, hi] = yRange(k, v, world);
  return { k, x: wrapX(c.x, k, v, world), y: Math.min(hi, Math.max(lo, c.y)) };
}

/** The starting view (and what Recentre returns to): a tall narrow screen is filled top to bottom (the world then scrolls
 * sideways); otherwise the whole width of the world is shown. */
export function fitCam(v: View, world: World): Cam {
  const k = Math.max(1, v.h / ((v.w * world.H) / world.W)), k0 = minZoom(v, world);
  const c = v.w / v.h < 1.1 && k > 1.05 ? { k, x: (v.w / 2) * (1 - k), y: (v.h / 2) * (1 - k) } : { k: k0, x: 0, y: Math.max(0, (v.h - v.h * k0) / 2) };
  return clampCam(c, v, world);
}

/** One momentum step: the camera after `dt` ms at velocity (vx, vy) px/ms, and the velocity left. A component that
 * reaches a bound stops there (no overshoot, no bounce). */
export function flingStep(c: Cam, vx: number, vy: number, dt: number, v: View, world: World): { cam: Cam; vx: number; vy: number } {
  const raw = { k: c.k, x: c.x + vx * dt, y: c.y + vy * dt };
  const cam = clampCam(raw, v, world);
  const f = Math.pow(0.94, dt / 16);
  return { cam, vx: vx * f, vy: Math.abs(cam.y - raw.y) > 0.01 ? 0 : vy * f };
}
