// Original board-game-miniature silhouettes for the 12 unit types. Each piece is drawn facing right
// (ships and aircraft from above, like the plastic pieces of a tabletop wargame) and is built from:
//   sil-X : silhouette paths with no fill, so the owner colour (currentColor) flows into them
//   det-X : painted detail (canopies, turrets, hatches) in translucent black / white so it works on any colour
// The composite  pc-X  stacks a soft cast shadow, the coloured body with a dark moulded edge, a plastic sheen
// gradient and the detail. One <defs> block serves the whole map; tokens are just <use>, so panning stays cheap.
import type { UnitType } from "@game/engine";

/** Drawn width of each piece (height is always PIECE_H). */
export const PIECE_W: Record<UnitType, number> = {
  infantry: 18, artillery: 30, tank: 30, aa_gun: 26, mobile_aa_gun: 26, fighter: 30, bomber: 38,
  submarine: 36, destroyer: 38, cruiser: 42, carrier: 46, battleship: 46, transport: 40,
};
export const PIECE_H = 26;

const D = "fill=\"rgba(10,8,4,.5)\"";
const L = "fill=\"rgba(255,255,255,.4)\"";
const both = (d: string) => `<path d="${d}"/><path d="${d}" transform="matrix(1 0 0 -1 0 26)"/>`;

const SIL: Record<UnitType, string> = {
  infantry: `<path d="M.8 24.2a8.2 2.1 0 1 0 16.4 0a8.2 2.1 0 1 0-16.4 0z"/><path d="M5.8 8.2h5.6l1.3 6.8-1.2.5.3 8.3H8.9l-.1-5-1 5H5.3l.6-8.6-1-.4z"/><circle cx="8.8" cy="5.4" r="2.9"/><path d="M5.2 5.2a3.7 3.7 0 0 1 7.2 0z"/><path d="M3.6 12.6l12.8-3.2.5 1.5L4.5 14.5z"/>`,
  artillery: `<path d="M7 11l-6-6 2-1.8 6.4 6.4z"/><path d="M7 15l-6 6 2 1.8 6.4-6.4z"/><rect x="7.4" y="3.8" width="4.4" height="3.6" rx="1.2"/><rect x="7.4" y="18.6" width="4.4" height="3.6" rx="1.2"/><path d="M7.5 8.4h4.6v9.2H7.5z"/><path d="M12 11.8l16.8.5v1.6L12 14.2z"/>`,
  tank: `<rect x="1.6" y="3" width="25" height="5" rx="2.5"/><rect x="1.6" y="18" width="25" height="5" rx="2.5"/><path d="M3 7.6h22q1.6 0 1.6 1.8v7.2q0 1.8-1.6 1.8H3q-1.4 0-1.4-1.6V9.2Q1.6 7.6 3 7.6z"/><path d="M8.6 9h9q2.2 0 2.2 2.2v3.6q0 2.2-2.2 2.2h-9q-2.2 0-2.2-2.2v-3.6Q6.4 9 8.6 9z"/><path d="M20 11.9h9.4v2.2H20z"/>`,
  aa_gun: `<rect x="1" y="11.4" width="22" height="3.2" rx="1.4" transform="rotate(45 12 13)"/><rect x="1" y="11.4" width="22" height="3.2" rx="1.4" transform="rotate(-45 12 13)"/><circle cx="12" cy="13" r="5.4"/><path d="M13.6 10.6l11.2-4.2.8 1.9-11.2 4.2z"/><path d="M13.6 15.4l11.2 4.2.8-1.9-11.2-4.2z"/>`,
  mobile_aa_gun: `<rect x="2" y="9.4" width="20" height="3" rx="1.4" transform="rotate(45 12 11)"/><rect x="2" y="9.4" width="20" height="3" rx="1.4" transform="rotate(-45 12 11)"/><circle cx="12" cy="11" r="2.4"/><rect x="4" y="19" width="18" height="3.2" rx="1.4"/><circle cx="7" cy="22.2" r="2"/><circle cx="19" cy="22.2" r="2"/>`,
  fighter: `<path d="M1.6 13q1.4-1.6 7.4-1.8l17.6-.2q3 .6 3 2t-3 2L9 14.8q-6-.2-7.4-1.8z"/>${both("M11 11.4L15.4 1.4h4.4l-.6 10z")}${both("M3 12.2L2.4 7h3.8l1.8 4.8z")}`,
  bomber: `<path d="M.8 13q1.6-1.6 7.4-1.8l23-.3q4.4.8 5.6 2.1-1.2 1.3-5.6 2.1l-23-.3Q2.4 14.6.8 13z"/>${both("M13 11.4L16.2.6h5.8l.6 10.8z")}${both("M3 12.2L1.8 6h6l1.6 5.8z")}`,
  submarine: `<path d="M.8 13Q.8 10.2 6 10h24q5 .4 5.4 3-.4 2.6-5.4 3H6Q.8 15.8.8 13z"/><ellipse cx="19" cy="13" rx="4.8" ry="3.4"/>`,
  destroyer: `<path d="M1 10.4l27.6-.6Q34.6 10.8 37.4 13q-2.8 2.2-8.8 3.2L1 15.6z"/><circle cx="29" cy="13" r="2.1"/><circle cx="8.6" cy="13" r="2.3"/><path d="M17 11.2h6.4v3.6H17z"/><path d="M11.6 11.8h3.2v2.4h-3.2z"/>`,
  cruiser: `<path d="M1 9.4l30-.6Q37.4 10.4 41.4 13q-4 2.6-10.4 4.2L1 16.6z"/><circle cx="34" cy="13" r="2.5"/><circle cx="26.6" cy="13" r="2.3"/><circle cx="8.6" cy="13" r="2.5"/><path d="M16.6 10.4h6.4v5.2h-6.4z"/><path d="M11.6 11h3.2v4h-3.2z"/>`,
  battleship: `<path d="M1 8.4l33-.7Q42 9.4 45.4 13q-3.4 3.6-11.4 5.3L1 17.6z"/><circle cx="38.4" cy="13" r="3"/><circle cx="31" cy="13" r="3"/><circle cx="9.4" cy="13" r="3"/><circle cx="3.8" cy="13" r="2.4"/><path d="M18 9.6h8.4v6.8H18z"/><path d="M13.4 10.6h3v4.8h-3z"/>`,
  carrier: `<path d="M1 6.8h42l2.6 2.8v6.8L43 19.2H1z"/><path d="M25 2.8h10.4v4H25z"/>`,
  transport: `<path d="M1 8.6h29.4L39 13l-8.6 4.4H1z"/><path d="M25.4 10h5v6h-5z"/><path d="M26.4 6.4h2.6v3.8h-2.6z"/>`,
};

const DET: Record<UnitType, string> = {
  infantry: `<path d="M6.4 9.4h4.6l.4 3.4H6.6z" ${D}/><path d="M5.4 5.2h6.9" stroke="rgba(0,0,0,.35)" stroke-width=".6"/><path d="M4 12.6l12.4-3.1" stroke="rgba(0,0,0,.55)" stroke-width=".7"/><path d="M6.5 8.6h3" stroke="rgba(255,255,255,.55)" stroke-width=".9"/>`,
  artillery: `<path d="M12 12.8l16.8.1" stroke="rgba(255,255,255,.5)" stroke-width=".7"/><rect x="7.4" y="3.8" width="4.4" height="3.6" rx="1.2" ${D}/><rect x="7.4" y="18.6" width="4.4" height="3.6" rx="1.2" ${D}/><path d="M8.4 9h2.6" stroke="rgba(255,255,255,.5)" stroke-width=".9"/>`,
  tank: `<rect x="1.6" y="3" width="25" height="5" rx="2.5" ${D}/><rect x="1.6" y="18" width="25" height="5" rx="2.5" ${D}/><path d="M4 5.5h20M4 20.5h20" stroke="rgba(255,255,255,.22)" stroke-width=".8" stroke-dasharray="1.4 1.6"/><circle cx="12.6" cy="13" r="2.1" ${D}/><path d="M8 10.2h8" stroke="rgba(255,255,255,.4)" stroke-width=".8" stroke-linecap="round"/>`,
  aa_gun: `<circle cx="12" cy="13" r="2.2" ${D}/><path d="M15 9.6l10-3.7M15 16.4l10 3.7" stroke="rgba(255,255,255,.4)" stroke-width=".6"/>`,
  mobile_aa_gun: `<circle cx="12" cy="11" r="1.6" fill="rgba(10,8,4,.5)"/><circle cx="7" cy="22.2" r=".8" fill="rgba(255,255,255,.4)"/><circle cx="19" cy="22.2" r=".8" fill="rgba(255,255,255,.4)"/>`,
  fighter: `<ellipse cx="19.4" cy="13" rx="3.3" ry="1.5" fill="rgba(20,30,45,.62)"/><path d="M29.6 9.4v7.2" stroke="rgba(20,16,10,.5)" stroke-width="1.1"/><path d="M12.5 3.4l-1 8M12.5 22.6l-1-8" stroke="rgba(0,0,0,.25)" stroke-width=".6"/><circle cx="21" cy="3.6" r="1.1" ${L}/>`,
  bomber: `<ellipse cx="28" cy="13" rx="3.2" ry="1.5" fill="rgba(20,30,45,.62)"/><path d="M36.6 10.6v4.8" stroke="rgba(20,16,10,.35)" stroke-width="1"/><rect x="14.6" y="3.6" width="5.4" height="2.4" rx="1" ${D}/><rect x="14.6" y="9.2" width="5.4" height="2.2" rx="1" ${D}/><rect x="14.6" y="14.6" width="5.4" height="2.2" rx="1" ${D}/><rect x="14.6" y="20" width="5.4" height="2.4" rx="1" ${D}/><circle cx="3" cy="13" r="1.1" ${D}/>`,
  submarine: `<path d="M4 13h11.6M22.6 13h10" stroke="rgba(0,0,0,.28)" stroke-width=".7"/><rect x="17" y="11.6" width="4" height="2.8" rx="1" ${D}/><circle cx="29" cy="13" r=".9" ${D}/>`,
  destroyer: `<path d="M29 13h5.6M8.6 13H3.6" stroke="rgba(10,8,4,.7)" stroke-width="1"/><path d="M20.2 11.2v3.6" stroke="rgba(255,255,255,.45)" stroke-width=".7"/><circle cx="13.2" cy="13" r=".9" ${D}/><path d="M3 12.4h6" stroke="rgba(255,255,255,.25)" stroke-width=".6"/>`,
  cruiser: `<path d="M34 13h7M26.6 13h6M8.6 13H3" stroke="rgba(10,8,4,.7)" stroke-width="1.1"/><path d="M19.8 10.4v5.2" stroke="rgba(255,255,255,.45)" stroke-width=".7"/><circle cx="13.2" cy="13" r="1" ${D}/><path d="M3 11.2h8" stroke="rgba(255,255,255,.25)" stroke-width=".6"/>`,
  battleship: `<path d="M38.4 13H45M31 13h5.4M9.4 13H4M3.8 13H0.6" stroke="rgba(10,8,4,.72)" stroke-width="1.2"/><path d="M38.4 11.6h5M31 11.6h5M38.4 14.4h5M31 14.4h5" stroke="rgba(10,8,4,.6)" stroke-width=".7"/><path d="M22.2 9.6v6.8" stroke="rgba(255,255,255,.45)" stroke-width=".7"/><circle cx="14.9" cy="13" r="1" ${D}/><path d="M3 10.6h16M24 10.6h8" stroke="rgba(255,255,255,.22)" stroke-width=".6"/>`,
  carrier: `<path d="M2 7.6h40.6l2 2.2v6.4l-2 2.2H2z" fill="rgba(10,8,4,.34)"/><path d="M5 13h35" stroke="rgba(255,255,255,.7)" stroke-width=".9" stroke-dasharray="3 2.4"/><path d="M2.6 9.6v6.8" stroke="rgba(255,255,255,.4)" stroke-width=".7"/><rect x="26.6" y="3.8" width="3.6" height="2" ${D}/><path d="M33 3.5v2.6" stroke="rgba(255,255,255,.5)" stroke-width=".7"/>`,
  transport: `<rect x="4.4" y="10.4" width="5.4" height="5.2" rx=".6" ${D}/><rect x="11.4" y="10.4" width="5.4" height="5.2" rx=".6" ${D}/><rect x="18.4" y="10.4" width="5" height="5.2" rx=".6" ${D}/><path d="M26.6 8.2h2.4" stroke="rgba(255,255,255,.55)" stroke-width=".7"/><path d="M33.5 13h4" stroke="rgba(10,8,4,.3)" stroke-width=".6"/>`,
};

const TYPES = Object.keys(PIECE_W) as UnitType[];
const EDGE = `stroke="rgba(18,12,5,.88)" stroke-width=".9" stroke-linejoin="round"`;

/** One <defs> body for the whole layer. */
export const PIECE_DEFS = `
<linearGradient id="pc-sheen" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${PIECE_H}">
  <stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".42" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".38"/>
</linearGradient>
<radialGradient id="pc-chip" cx=".35" cy=".28" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".4"/></radialGradient>
${TYPES.map((t) => `<g id="sil-${t}">${SIL[t]}</g>
<g id="pc-${t}"><use href="#sil-${t}" fill="rgba(20,14,6,.32)" transform="translate(1.1 2.1)"/><use href="#sil-${t}" fill="currentColor" ${EDGE}/><use href="#sil-${t}" fill="url(#pc-sheen)"/>${DET[t]}</g>`).join("\n")}
`;
