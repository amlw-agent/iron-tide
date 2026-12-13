import { describe, expect, it } from "vitest";
import { buildSeaCells, world } from "./geo";
import { clipToSeam, parseRings, seamFreeEdges } from "./data/seam.mjs";

describe("sea zones at the map seam", () => {
  it("never overhang x=0 or x=W, so wrapped copies abut instead of overlapping", () => {
    for (const c of buildSeaCells()) for (const ring of parseRings(c.path)) for (const [x] of ring) {
      expect(x, c.id).toBeGreaterThanOrEqual(0);
      expect(x, c.id).toBeLessThanOrEqual(world.w);
    }
  });
  it("leaves the cut along the seam out of the stroked edge", () => {
    const W = 100;
    const d = clipToSeam("M-10,0L50,0L50,40L-10,40Z", W);
    expect(parseRings(d)[0]!.every(([x]) => x >= 0)).toBe(true);
    const edge = parseRings(seamFreeEdges(d, W).replace(/M/g, "M"));
    expect(edge.flat().length).toBeGreaterThan(0);
    expect(seamFreeEdges(d, W)).not.toContain("L0,40L0,0");
  });
});
