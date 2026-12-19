import { describe, expect, it } from "vitest";
import { clampCam, fitCam, fitPpu, flingStep, minZoom, worldRows, wrapX, yRange, MAX_ZOOM, type Cam, type View } from "./mapCamera";
import proj from "./data/projection.json";

const WORLD = { W: proj.w, H: proj.h };
const view = (w: number, h: number): View => ({ w, h, ppu: fitPpu(w, h, WORLD) });
const SIZES: [number, number][] = [[400, 800], [800, 530], [1440, 900], [390, 664], [1180, 820]];
const ZOOMS = [1, 1.4, 2, 3, 4.5, 6];
/** Share of the viewport's height the world covers. */
const coverY = (c: Cam, v: View) => { const r = worldRows(c, v, WORLD); return (Math.min(v.h, r.bottom) - Math.max(0, r.top)) / Math.min(v.h, r.bottom - r.top); };

describe("map camera bounds", () => {
  it("keep the world on screen at every size and zoom, however far it is dragged", () => {
    for (const [w, h] of SIZES) {
      const v = view(w, h);
      for (const k of ZOOMS) for (const y of [-1e5, -3000, -500, 0, 500, 3000, 1e5]) {
        const c = clampCam({ k, x: 0, y }, v, WORLD), r = worldRows(c, v, WORLD);
        expect(coverY(c, v), `${w}x${h} k${k} y${y}`).toBeGreaterThan(0.999); // as much of the world as fits is in view
        if (r.bottom - r.top >= v.h) { expect(r.top).toBeLessThanOrEqual(0.001); expect(r.bottom).toBeGreaterThanOrEqual(v.h - 0.001); }
        else expect(Math.abs(r.top - (v.h - r.bottom))).toBeLessThan(0.001); // shorter than the screen: centred
      }
    }
  });
  it("lock vertical panning when the world is shorter than the viewport (phone portrait, zoomed out)", () => {
    const v = view(400, 800);
    const [lo, hi] = yRange(1, v, WORLD);
    expect(lo).toBe(hi);
    expect(clampCam({ k: 1, x: 0, y: 230 }, v, WORLD).y).toBe(lo);
  });
  it("stop John's 230 px downward drag at 400 x 800 at the world's top edge instead of leaving blank sea", () => {
    const v = view(400, 800), start = fitCam(v, WORLD);
    const after = clampCam({ ...start, y: start.y + 230 }, v, WORLD), r = worldRows(after, v, WORLD);
    expect(r.top).toBeLessThanOrEqual(0.001);
    expect(r.bottom).toBeGreaterThanOrEqual(v.h - 0.001);
    // the old bound ([h - h*k, 0]) let the same camera sit with most of the world below the screen
    const old = Math.min(0, Math.max(v.h - v.h * start.k, start.y + 1200));
    expect(worldRows({ ...start, y: old }, v, WORLD).top).toBeGreaterThan(v.h * 0.9);
  });
  it("clamp zoom between the width fit and the maximum", () => {
    for (const [w, h] of SIZES) {
      const v = view(w, h);
      expect(clampCam({ k: 0.2, x: 0, y: 0 }, v, WORLD).k).toBe(minZoom(v, WORLD));
      expect(clampCam({ k: 40, x: 0, y: 0 }, v, WORLD).k).toBe(MAX_ZOOM);
    }
  });
  it("fit the starting view inside the bounds, and fill a portrait phone top to bottom", () => {
    for (const [w, h] of SIZES) { const v = view(w, h), f = fitCam(v, WORLD); expect(clampCam(f, v, WORLD)).toEqual(f); }
    const v = view(400, 800), r = worldRows(fitCam(v, WORLD), v, WORLD);
    expect(r.top).toBeCloseTo(0, 3); expect(r.bottom).toBeCloseTo(800, 3);
  });
  it("still wraps east and west: x stays within one world width and never stops", () => {
    for (const [w, h] of SIZES) for (const k of ZOOMS) {
      const v = view(w, h), tw = v.ppu * WORLD.W * k;
      for (const x of [-5 * tw, -tw / 3, 0, tw / 2, 7 * tw]) {
        const nx = wrapX(x, k, v, WORLD);
        const frac = ((((x - nx) / tw) % 1) + 1) % 1;
        expect(Math.min(frac, 1 - frac)).toBeLessThan(1e-6); // shifted by whole world widths only
        expect(wrapX(nx, k, v, WORLD)).toBeCloseTo(nx, 6); // already normal
      }
    }
  });
  it("end a fast fling at the bound without overshoot", () => {
    const v = view(400, 800);
    let c = fitCam(v, WORLD), vx = 1.5, vy = 4; // px per ms, a hard downward flick
    for (let i = 0; i < 200 && Math.hypot(vx, vy) > 0.03; i++) {
      const s = flingStep(c, vx, vy, 16, v, WORLD); c = s.cam; vx = s.vx; vy = s.vy;
      const r = worldRows(c, v, WORLD);
      expect(r.top).toBeLessThanOrEqual(0.001); expect(r.bottom).toBeGreaterThanOrEqual(v.h - 0.001);
    }
    expect(vy).toBe(0); // the vertical part stopped at the edge
  });
});
