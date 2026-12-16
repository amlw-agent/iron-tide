// Original, fictional national-defence covers for the war report. Nothing here copies a real insignia: each power gets
// an invented defence body, a motto and a geometric emblem drawn from simple shapes. No party or regime symbols.
import type { PowerId } from "@game/engine";

export interface Apparatus {
  /** The invented body that "published" the report. */
  body: string; office: string; motto: string;
  /** Cover colours: background, deep shade, accent, ink on the cover. */
  bg: string; deep: string; accent: string; ink: string;
  /** The emblem as inner SVG for a 200x200 box centred on 100,100, drawn in `accent` and `ink`. */
  emblem: (accent: string, ink: string) => string;
}

const star = (cx: number, cy: number, r: number, fill: string, inner = 0.4) => {
  const pts = Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * inner : r; return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`; });
  return `<polygon points="${pts.join(" ")}" fill="${fill}"/>`;
};
const ring = (r: number, stroke: string, w = 3, extra = "") => `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}" ${extra}/>`;
const petals = (n: number, r: number, w: number, fill: string) => Array.from({ length: n }, (_, i) => `<ellipse cx="100" cy="${100 - r}" rx="${w}" ry="${r * 0.42}" fill="${fill}" transform="rotate(${(i * 360) / n} 100 100)"/>`).join("");

export const APPARATUS: Record<PowerId, Apparatus> = {
  A: {
    body: "Joint Hemispheric Defence Board", office: "Office of the Chief of Combined Staffs", motto: "Strength Made at Home",
    bg: "#1f3a2a", deep: "#12241a", accent: "#e8d9a0", ink: "#f3ecd2",
    emblem: (a, i) => `${ring(88, a, 4)}${ring(78, a, 1.5)}${star(100, 98, 56, a)}<rect x="52" y="150" width="96" height="9" fill="${a}"/><rect x="60" y="164" width="80" height="4" fill="${i}" opacity=".7"/>`,
  },
  B: {
    body: "Imperial Defence Secretariat", office: "Committee of the Chiefs of Staff", motto: "Steady Through the Storm",
    bg: "#3c2457", deep: "#241437", accent: "#e6d6a2", ink: "#f2eadb",
    emblem: (a, i) => `${ring(88, a, 4)}<path d="M100 28 L160 52 V104 C160 138 132 160 100 174 C68 160 40 138 40 104 V52 Z" fill="none" stroke="${a}" stroke-width="4"/><path d="M100 28 V174 M40 100 H160" stroke="${a}" stroke-width="5"/><circle cx="100" cy="100" r="16" fill="${a}"/><circle cx="100" cy="100" r="7" fill="${i}"/>`,
  },
  R: {
    body: "Supreme Commissariat of Defence", office: "Main Directorate of the General Staff", motto: "No Step Back, No Step Wasted",
    bg: "#6e1f1a", deep: "#401210", accent: "#f0d98a", ink: "#f6e9d0",
    emblem: (a, i) => `${ring(88, a, 4)}${star(100, 96, 58, a, 0.42)}<circle cx="100" cy="96" r="18" fill="${i}" opacity=".9"/><path d="M60 150 H140" stroke="${a}" stroke-width="5"/><path d="M70 160 H130" stroke="${a}" stroke-width="3"/>`,
  },
  G: {
    body: "High Council of National Defence", office: "Office of the Supreme Staff", motto: "Order, Industry, Resolve",
    bg: "#2c333d", deep: "#171b21", accent: "#cfc6a8", ink: "#ebe6d6",
    emblem: (a, i) => `${ring(88, a, 4)}${ring(76, a, 1.5)}<path d="M100 36 L112 100 L100 164 L88 100 Z" fill="${a}"/><path d="M52 112 H148" stroke="${a}" stroke-width="7"/><path d="M60 126 L100 150 L140 126" fill="none" stroke="${i}" stroke-width="3" opacity=".8"/><circle cx="100" cy="100" r="9" fill="${i}"/>`,
  },
  J: {
    body: "Grand Defence Headquarters", office: "Section of Combined Fleet and Army Affairs", motto: "Reach Across the Water",
    bg: "#7a1f2e", deep: "#431019", accent: "#efdba0", ink: "#f8ecd8",
    emblem: (a, i) => `${ring(88, a, 4)}${petals(16, 62, 8, a)}<circle cx="100" cy="100" r="30" fill="${i}"/><circle cx="100" cy="100" r="18" fill="${a}"/>`,
  },
};
