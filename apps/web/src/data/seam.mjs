// Sea zones that cross the antimeridian seam are vectorised on a raster padded past x=0 and x=W (so the contour
// is smooth), which leaves each fragment overhanging the seam by a few units. Drawn on adjacent map copies the two
// overhangs overlap: washes stack into a darker band and the false closing edges show as a double dashed line.
// clipToSeam cuts every ring exactly at x=0 and x=W, so neighbouring copies abut with no overlap.
// The straight edges left on the seam are not real borders; seamFreeEdges() drops them for stroking.

const num = /(-?[\d.]+),(-?[\d.]+)/g;
export function parseRings(d) {
  return d.split("M").filter(Boolean).map((s) => [...s.matchAll(num)].map((m) => [parseFloat(m[1]), parseFloat(m[2])]));
}
const fmt = (v) => Math.round(v * 10) / 10;
export function ringsToPath(rings) {
  return rings.filter((r) => r.length >= 3).map((r) => "M" + r.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join("L") + "Z").join("");
}
function clipSide(ring, keep, cut) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ka = keep(a), kb = keep(b);
    if (ka) out.push(a);
    if (ka !== kb) out.push(cut(a, b));
  }
  return out;
}
export function clipToSeam(d, W) {
  const rings = parseRings(d).map((r) => {
    r = clipSide(r, (p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]);
    return clipSide(r, (p) => p[0] <= W, (a, b) => [W, a[1] + ((b[1] - a[1]) * (W - a[0])) / (b[0] - a[0])]);
  });
  return ringsToPath(rings);
}
/** Open sub-paths of `d` without the edges that lie along the seam (x=0 or x=W). */
export function seamFreeEdges(d, W) {
  const eps = 0.15, on = (a, b) => (Math.abs(a[0]) < eps && Math.abs(b[0]) < eps) || (Math.abs(a[0] - W) < eps && Math.abs(b[0] - W) < eps);
  let out = "";
  for (const r of parseRings(d)) {
    let pen = false;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (on(a, b)) { pen = false; continue; }
      if (!pen) out += `M${fmt(a[0])},${fmt(a[1])}`;
      out += `L${fmt(b[0])},${fmt(b[1])}`; pen = true;
    }
  }
  return out;
}
