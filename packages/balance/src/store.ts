// The dataset: one SQLite file that keeps every batch, so runs can be compared over time.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GameRow } from "./game";

export const dbPath = () => process.env.BALANCE_DB ?? join(process.env.BALANCE_ROOT ?? process.cwd(), "data/balance/balance.db");

export function openDb(path = dbPath()) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, created TEXT, label TEXT, git TEXT, ruleset TEXT, toggles TEXT, variant TEXT, bots TEXT, games INTEGER);
    CREATE TABLE IF NOT EXISTS games (run_id INTEGER, seed INTEGER, winner TEXT, reason TEXT, rounds INTEGER, axis_vp INTEGER, allies_vp INTEGER, axis_income INTEGER, allies_income INTEGER,
      first_capital TEXT, first_capital_round INTEGER, luck_axis REAL, luck_allies REAL, axis_style TEXT, allies_style TEXT, capitals_lost TEXT, error TEXT, PRIMARY KEY (run_id, seed));
    CREATE TABLE IF NOT EXISTS battles (run_id INTEGER, seed INTEGER, round INTEGER, attacker TEXT, loc TEXT, kind TEXT, outcome TEXT, rounds INTEGER, att_value INTEGER, def_value INTEGER,
      att_lost INTEGER, def_lost INTEGER, bombard_shots INTEGER, bombard_kills INTEGER, air INTEGER);
    CREATE TABLE IF NOT EXISTS turns (run_id INTEGER, seed INTEGER, round INTEGER, power TEXT, axis_vp INTEGER, allies_vp INTEGER, axis_income INTEGER, allies_income INTEGER, units INTEGER, value INTEGER);
    CREATE TABLE IF NOT EXISTS purchases (run_id INTEGER, seed INTEGER, power TEXT, unit TEXT, n INTEGER);
    CREATE TABLE IF NOT EXISTS events (run_id INTEGER, seed INTEGER, name TEXT, n INTEGER);
    CREATE INDEX IF NOT EXISTS battles_run ON battles (run_id);
    CREATE INDEX IF NOT EXISTS turns_run ON turns (run_id);
  `);
  return db;
}

export function writer(db: DatabaseSync, runId: number) {
  const g = db.prepare("INSERT OR REPLACE INTO games VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const b = db.prepare("INSERT INTO battles VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const t = db.prepare("INSERT INTO turns VALUES (?,?,?,?,?,?,?,?,?,?)");
  const p = db.prepare("INSERT INTO purchases VALUES (?,?,?,?,?)");
  const e = db.prepare("INSERT INTO events VALUES (?,?,?,?)");
  return (rows: GameRow[]) => {
    db.exec("BEGIN");
    for (const r of rows) {
      g.run(runId, r.seed, r.winner, r.reason, r.rounds, r.axisVp, r.alliesVp, r.axisIncome, r.alliesIncome, r.firstCapitalPower, r.firstCapitalRound, r.luckAxis, r.luckAllies,
        JSON.stringify(r.styles.Axis), JSON.stringify(r.styles.Allies), JSON.stringify(r.capitalsLost), r.error);
      for (const x of r.battles) b.run(runId, r.seed, x.round, x.attacker, x.loc, x.kind, x.outcome, x.rounds, x.attValue, x.defValue, x.attLost, x.defLost, x.bombardShots, x.bombardKills, x.airInvolved);
      for (const x of r.turns) t.run(runId, r.seed, x.round, x.power, x.axisVp, x.alliesVp, x.axisIncome, x.alliesIncome, x.units, x.value);
      for (const [k, n] of Object.entries(r.bought)) { const [pw, u] = k.split(":"); p.run(runId, r.seed, pw!, u!, n); }
      for (const [k, n] of Object.entries(r.events)) e.run(runId, r.seed, k, n);
    }
    db.exec("COMMIT");
  };
}
