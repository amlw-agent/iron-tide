// Real-world orientation of a battle. The 3D scenes are built with the attackers on the west and the defenders on the east;
// this says whether the real attackers come from the east instead (so the scene is mirrored), and the compass bearing they come from.
// Pure data + maths (bearings.json is baked by scripts/build-bearings.mjs), shared by the web scene and the iOS bridge.
import { RULES } from "@game/engine";
import data from "../data/bearings.json";

const B = data as unknown as { w: number; regions: Record<string, [number, number]>; seas: Record<string, [number, number]>; land: Record<string, Record<string, number>> };
const point = (id: string): [number, number] | undefined => B.regions[id] ?? B.seas[id];
const wrap = (dx: number) => (dx > B.w / 2 ? dx - B.w : dx < -B.w / 2 ? dx + B.w : dx);
const bearingOf = (from: [number, number], to: [number, number]) => { const dx = wrap(to[0] - from[0]), dy = to[1] - from[1]; return (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360; };
const dist2 = (a: [number, number], b: [number, number]) => { const dx = wrap(b[0] - a[0]), dy = b[1] - a[1]; return dx * dx + dy * dy; };

function capitalOf(power: string): [number, number] | undefined {
  for (const [id, r] of Object.entries(RULES.regions)) if (r.hub && r.owner === power && B.regions[id]) return B.regions[id];
  return undefined;
}

export interface Bearing {
  /** Compass bearing (0 = north, 90 = east) from the battlefield to where the attackers come from. */
  deg: number;
  /** True when the attackers come from the eastern half of the compass, so the west-to-east scene is mirrored. */
  atkEast: boolean;
}

/** Where the attackers come from. For a landing: the sea side of the coast. Otherwise: the direction of the attacking power's capital. */
export function battleBearing(loc: string, attacker: string, amphib: boolean): Bearing {
  let deg = 270; // default: attackers from the west
  const cap = capitalOf(attacker);
  const coast = B.land[loc];
  if (amphib && coast) {
    // the sea zone the landing sails from: the one on this coast nearest the attacker's home
    const seas = Object.keys(coast); const pick = cap ? seas.reduce((a, b) => (dist2(B.seas[b] ?? cap, cap) < dist2(B.seas[a] ?? cap, cap) ? b : a)) : seas[0]!;
    deg = (coast[pick]! + 180) % 360;
  } else {
    const here = point(loc); if (here && cap && dist2(here, cap) > 4) deg = bearingOf(here, cap);
  }
  return { deg: Math.round(deg), atkEast: Math.sin((deg * Math.PI) / 180) > 0 };
}
