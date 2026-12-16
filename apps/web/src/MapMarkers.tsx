import { memo, useMemo } from "react";
import { RULES, CAPITALS, CAPITAL_NAMES, canalState, type GameState, type PowerId } from "@game/engine";
import { barrierGeo, project, regionGeo } from "./geo";

type Color = (p: PowerId | "N") => string;
const ABBR: Record<string, string> = { J: "JP", B: "UK", G: "DE", A: "US", R: "SU" };
const darkText = (c: string) => c.toLowerCase() === "#d4a017";

/** Flag marker for owned territories that hold no units (units themselves already imply control). Never drawn on sea. */
export const ControlLayer = memo(function ControlLayer({ game, color, sx, detail }: { game: GameState; color: Color; sx: number; detail: boolean }) {
  const occupied = useMemo(() => new Set(game.units.map((u) => u.loc)), [game.units]);
  return (
    <g pointerEvents="none" className="ctrlayer">
      {regionGeo.map((r) => {
        const o = game.owners[r.id] as PowerId | "N";
        if (o === "N" || occupied.has(r.id)) return null;
        const c = color(o);
        const dy = (detail ? 24 : 15) * sx;
        return (
          <g key={r.id} transform={`translate(${r.x} ${r.y + dy}) scale(${sx * 1.25})`}>
            <title>{`${RULES.regions[r.id]!.name}: controlled by ${RULES.factions[o].name} (no units present)`}</title>
            <ellipse cx={0.6} cy={9.6} rx={9} ry={2} fill="rgba(20,14,6,.28)" />
            <line x1={-7} y1={-9} x2={-7} y2={9} className="flagpole" />
            <path d="M-7 -9 H8 Q5.4 -5.2 8 -1.4 H-7 Z" fill={c} className="flagcloth" />
            <text x={0.5} y={-3.6} className="flagtxt" fill={darkText(c) ? "#2a1d00" : "#fff"}>{ABBR[o] ?? o}</text>
          </g>
        );
      })}
    </g>
  );
});

/** Capital cities: a tower ringed in the capital's own power colour, filled with whoever holds it now. */
export const CapitalLayer = memo(function CapitalLayer({ game, color, sx }: { game: GameState; color: Color; sx: number }) {
  return (
    <g pointerEvents="none" className="capitallayer">
      {(Object.keys(CAPITALS) as PowerId[]).map((p) => {
        const r = regionGeo.find((g) => g.id === CAPITALS[p]);
        if (!r) return null;
        const holder = game.owners[r.id] as PowerId | "N";
        const lost = holder !== p;
        return (
          <g key={p} transform={`translate(${r.x - 17 * sx} ${r.y - 15 * sx}) scale(${sx * 1.1})`}>
            <title>{`${CAPITAL_NAMES[p]}, capital of ${RULES.factions[p].name}${lost ? `: held by ${holder === "N" ? "no one" : RULES.factions[holder].name}, so ${RULES.factions[p].name} collects half income` : ""}`}</title>
            <circle r={8.2} fill="#f6ecd2" stroke={color(p)} strokeWidth={2.2} strokeDasharray={lost ? "3 2" : undefined} />
            <path d="M-4.5 4.5 V-1 H-2.8 V-3.2 H-1.4 V-1 H1.4 V-3.2 H2.8 V-1 H4.5 V4.5 Z M-1.2 4.5 V1.5 H1.2 V4.5" fill={lost ? color(holder) : color(p)} stroke="#2a1f10" strokeWidth={0.6} />
            <path d="M0 -3.4 V-7 M0 -7 H2.8 L1.8 -5.6 L2.8 -4.4 H0" fill="none" stroke="#2a1f10" strokeWidth={0.7} />
          </g>
        );
      })}
    </g>
  );
});

/** Canals: where they are, whether they are open, and which side holds the controlling territory. */
export const CanalLayer = memo(function CanalLayer({ game, color, sx, showText }: { game: GameState; color: Color; sx: number; showText: boolean }) {
  const pts = useMemo(() => RULES.canals.map((c) => { const [lon, lat] = c.id === "panama" ? [-79.6, 9.1] : [32.55, 30.4]; const [x, y] = project(lon, lat); return { c, x, y }; }), []);
  return (
    <g pointerEvents="none" className="canallayer">
      {pts.map(({ c, x, y }) => {
        const st = canalState(game, c);
        const holder = game.owners[c.requires_owner_of] as PowerId | "N";
        const col = st.enabled ? color(holder) : "#6f6a5c";
        const other = st.team === "Axis" ? "Allied" : "Axis";
        const own = st.team === "Axis" ? "Axis" : "Allied";
        const tip = st.enabled ? `${c.name}: open to ${own} ships, closed to ${other} ships (${RULES.regions[c.requires_owner_of]!.name} is ${own}-held)` : `${c.name}: closed to all ships (canal rule switched off)`;
        const line1 = c.name, line2 = st.enabled ? `OPEN · ${own.toUpperCase()}` : "CLOSED · ALL";
        const w = Math.max(line1.length, line2.length) * 5.3 + 14;
        return (
          <g key={c.id} transform={`translate(${x} ${y}) scale(${sx * 1.35})`}>
            <title>{tip}</title>
            {/* channel icon: two banks and a waterway, ringed in the controlling power's colour */}
            <circle r={9.5} fill="#f6ecd2" stroke={col} strokeWidth={2.4} />
            <path d="M-5 -6 V6 M5 -6 V6" stroke="#5a4a2c" strokeWidth={1.6} strokeLinecap="round" />
            <path d="M-2.2 -5 Q0 -2.5 -2.2 0 T-2.2 5 M2.2 -5 Q4.4 -2.5 2.2 0 T2.2 5" fill="none" stroke="#3f7f9a" strokeWidth={1.1} transform="translate(-1.1 0)" />
            {!st.enabled && <path d="M-8 -8 L8 8 M-8 8 L8 -8" stroke="#8c1d18" strokeWidth={2.2} strokeLinecap="round" />}
            {showText && (
              <g transform="translate(0 -26)">
                <rect x={-w / 2} y={-8.5} width={w} height={22} rx={4} className="canalplate" style={{ stroke: col }} />
                <text y={1.5} className="canal-t1">{line1}</text>
                <text y={10.5} className="canal-t2" fill={st.enabled ? "#2a1f10" : "#8c1d18"}>{line2}</text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
});

/** Impassable borders: a dashed ridge line with little peaks. Highlighted when one of its territories is selected. */
export const BarrierLayer = memo(function BarrierLayer({ game, sx }: { game: GameState; sx: number; selected?: string | null }) {
  if (game.toggles.impassable_borders === false) return null;
  return (
    <g pointerEvents="none" className="barrierlayer">
      {barrierGeo.map((b) => {
        const hot = false; // ridges stay brown whatever is selected
        return (
          <g key={b.id} className={hot ? "barrier hot" : "barrier"}>
            <title>{`${b.name}: impassable to land units. ${b.why} Aircraft may cross.`}</title>
            <path d={b.line} className="barrier-line" style={{ strokeWidth: (hot ? 3.2 : 2.2) * sx * 1.2 }} />
            {b.marks.map(([x, y], i) => (
              <path key={i} transform={`translate(${x} ${y}) scale(${sx * (hot ? 1.5 : 1.15)})`} d="M-5 3 L-1.5 -4 L1 0 L3 -2.5 L6 3 Z" className="barrier-peak" />
            ))}
          </g>
        );
      })}
    </g>
  );
});
