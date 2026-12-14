// Turns a run's rows into the handful of numbers that say whether the game is fair.
import type { DatabaseSync } from "node:sqlite";

/** Wilson 95% interval for k wins in n games. */
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [c - h, c + h];
}
const pct = (x: number) => (100 * x).toFixed(1) + "%";

export function report(db: DatabaseSync, runId: number): string {
  const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(runId) as Record<string, any> | undefined;
  if (!run) throw new Error("no run " + runId);
  const q = (sql: string) => db.prepare(sql).all(runId) as Record<string, any>[];
  const one = (sql: string) => q(sql)[0] ?? {};
  const out: string[] = [];
  const g = one("SELECT count(*) n, sum(winner='Axis') axis, sum(winner='Allies') allies, sum(winner='draw') draw, sum(error IS NOT NULL) errors, avg(rounds) rounds, avg(luck_axis) la, avg(luck_allies) lb FROM games WHERE run_id = ?");
  const decided = g.axis + g.allies;
  const [lo, hi] = wilson(g.axis, decided);
  out.push(`# Run ${runId}: ${run.label}`, `${run.created} · ${run.git} · ${g.n} games · toggles ${run.toggles} · bots ${run.bots}${run.variant !== "{}" ? ` · variant ${run.variant}` : ""}`, "");
  out.push(`**Axis wins ${pct(g.axis / decided)}** (95% interval ${pct(lo)} to ${pct(hi)}), Allies ${pct(g.allies / decided)}. Draws ${g.draw}, errors ${g.errors}. Average length ${g.rounds.toFixed(1)} rounds. Average dice luck: Axis ${g.la.toFixed(1)} hits, Allies ${g.lb.toFixed(1)}.`, "");
  const table = (title: string, head: string[], rows: (string | number)[][]) => {
    out.push(`## ${title}`, "", `| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`), "");
  };
  table("How games end", ["ending", "Axis", "Allies", "draw"], q("SELECT reason, sum(winner='Axis') a, sum(winner='Allies') b, sum(winner='draw') d FROM games WHERE run_id = ? GROUP BY reason").map((r) => [r.reason, r.a, r.b, r.d]));
  table("Win rate by first capital lost", ["first capital", "games", "Axis win rate", "median round"], q("SELECT coalesce(first_capital,'none') c, count(*) n, avg(winner='Axis') a, avg(first_capital_round) r FROM games WHERE run_id = ? GROUP BY c ORDER BY n DESC").map((r) => [r.c, r.n, pct(r.a), r.r ? r.r.toFixed(1) : "-"]));
  const lost: Record<string, number> = {};
  for (const r of q("SELECT capitals_lost FROM games WHERE run_id = ?")) for (const k of Object.keys(JSON.parse(r.capitals_lost))) lost[k] = (lost[k] ?? 0) + 1;
  table("How often each capital falls", ["power", "games"], ["J", "G", "B", "A", "R"].map((p) => [p, pct((lost[p] ?? 0) / g.n)]));
  table("Victory points and income by round (averages)", ["round", "Axis VP", "Allies VP", "Axis income", "Allies income", "games still going"],
    q("SELECT round, avg(axis_vp) a, avg(allies_vp) b, avg(axis_income) c, avg(allies_income) d, count(*) n FROM turns WHERE run_id = ? AND power = 'R' GROUP BY round ORDER BY round").map((r) => [r.round, r.a.toFixed(1), r.b.toFixed(1), r.c.toFixed(0), r.d.toFixed(0), r.n]));
  table("Battles (per game)", ["kind", "side attacking", "battles", "attacker wins", "value lost att/def", "avg rounds"],
    q("SELECT kind, CASE WHEN attacker IN ('J','G') THEN 'Axis' ELSE 'Allies' END side, count(*) n, avg(outcome='attacker_won') w, avg(att_lost) al, avg(def_lost) dl, avg(rounds) r FROM battles WHERE run_id = ? GROUP BY kind, side ORDER BY kind, side").map((r) => [r.kind, r.side, (r.n / g.n).toFixed(1), pct(r.w), `${r.al.toFixed(0)}/${r.dl.toFixed(0)}`, r.r.toFixed(1)]));
  const b = one("SELECT sum(bombard_shots) s, sum(bombard_kills) k, sum(air > 0) a, count(*) n FROM battles WHERE run_id = ?");
  table("Feature coverage (per game)", ["feature", "count"], [
    ["bombardment shots", (b.s / g.n).toFixed(1)], ["bombardment kills", (b.k / g.n).toFixed(1)], ["battles with aircraft", (b.a / g.n).toFixed(1)],
    ...q("SELECT name, sum(n) n FROM events WHERE run_id = ? AND name NOT LIKE 'eng:%' GROUP BY name").map((r) => [r.name, (r.n / g.n).toFixed(1)]),
  ]);
  const eng: Record<string, number> = {};
  for (const r of q("SELECT name, sum(n) n FROM events WHERE run_id = ? AND name LIKE 'eng:%' GROUP BY name")) eng[r.name.slice(4)] = r.n;
  table("What each power does (per turn taken)", ["power", "turns per game", "turns with a fight or capture", "idle turns", "attacks", "territories taken", "units bought", "times attacked"],
    ["J", "B", "G", "A", "R"].map((p) => {
      const t = eng[`${p}:turns`] || 1, per = (k: string) => ((eng[`${p}:${k}`] ?? 0) / t).toFixed(1), share = (k: string) => pct((eng[`${p}:${k}`] ?? 0) / t);
      return [p, ((eng[`${p}:turns`] ?? 0) / g.n).toFixed(1), share("fought"), share("idle"), per("attacks"), per("captures"), per("bought"), per("defended")];
    }));
  table("Purchases per game", ["power", "units bought"], q("SELECT power, group_concat(unit || ' ' || round(x, 1), ', ') u FROM (SELECT power, unit, sum(n) * 1.0 / (SELECT count(*) FROM games WHERE run_id = purchases.run_id) x FROM purchases WHERE run_id = ? GROUP BY power, unit ORDER BY power, x DESC) GROUP BY power").map((r) => [r.power, r.u]));
  const styles = (side: "axis" | "allies", key: string) => q(`SELECT json_extract(${side}_style, '$.${key}') v, avg(winner='Axis') a, count(*) n FROM games WHERE run_id = ? GROUP BY v ORDER BY v`).map((r) => [`${side} ${key} ${r.v}`, r.n, pct(r.a)]);
  table("Does the result depend on how the bots play? (Axis win rate)", ["style", "games", "Axis wins"], (["axis", "allies"] as const).flatMap((s) => ["aggression", "naval", "air", "armor"].flatMap((k) => styles(s, k))));
  return out.join("\n");
}
