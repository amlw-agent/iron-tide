import { RULES, POWERS } from "./data";
import { def, incomeOf, holdsCapital, powerTeam, vpOf, hasFacility, hubCapacity, facilityMax } from "./query";
import { isSea } from "./data";
import type { GameState, PowerId, Team, UnitType } from "./types";

export interface PowerStat {
  power: PowerId; team: Team; income: number; credits: number; regions: number; hubs: number; vp: number;
  /** False while an enemy holds this power's capital (income is halved). */
  capital: boolean;
  units: number; value: number; byType: Partial<Record<UnitType, number>>;
  land: number; air: number; sea: number; atkPower: number; defPower: number;
}
export interface TeamStat { team: Team; income: number; credits: number; regions: number; hubs: number; vp: number; vpToWin: number; units: number; value: number; land: number; air: number; sea: number; atkPower: number; defPower: number }

export function powerStats(s: GameState): PowerStat[] {
  return POWERS.map((p) => {
    const mine = s.units.filter((u) => u.owner === p);
    const regs = Object.entries(s.owners).filter(([id, o]) => o === p && !isSea(id) && RULES.regions[id]);
    const byType: PowerStat["byType"] = {};
    let land = 0, air = 0, sea = 0, atk = 0, dfn = 0, value = 0;
    for (const u of mine) {
      byType[u.type] = (byType[u.type] ?? 0) + 1;
      const d = def(u.type); value += d.cost; atk += d.atk; dfn += d.def_;
      if (d.dom === "land") land++; else if (d.dom === "air") air++; else sea++;
    }
    return {
      power: p, team: powerTeam(p), income: incomeOf(s, p), credits: s.credits[p], regions: regs.length,
      hubs: regs.filter(([id]) => hasFacility(s, id)).length, vp: regs.reduce((n, [id]) => n + RULES.regions[id]!.vp, 0),
      capital: holdsCapital(s, p), units: mine.length, value, byType, land, air, sea, atkPower: atk, defPower: dfn,
    };
  });
}
export function teamStats(s: GameState): TeamStat[] {
  const ps = powerStats(s);
  return (["Axis", "Allies"] as Team[]).map((t) => {
    const m = ps.filter((p) => p.team === t);
    const sum = (f: (p: PowerStat) => number) => m.reduce((n, p) => n + f(p), 0);
    return { team: t, income: sum((p) => p.income), credits: sum((p) => p.credits), regions: sum((p) => p.regions), hubs: sum((p) => p.hubs),
      vp: vpOf(s, t), vpToWin: s.toggles.victory_vp, units: sum((p) => p.units), value: sum((p) => p.value), land: sum((p) => p.land), air: sum((p) => p.air), sea: sum((p) => p.sea),
      atkPower: sum((p) => p.atkPower), defPower: sum((p) => p.defPower) };
  });
}
