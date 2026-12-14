// Entry point for the harness (see cli.mjs). The same bundle is the main process and each worker thread.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { RULES } from "@game/engine";
import type { Team } from "@game/engine";
import { playGame, styleFor, type BotKind, type GameRow, type GameSpec } from "./game";
import { applyVariant, type Variant } from "./variant";
import { dbPath, openDb, writer } from "./store";
import { report, wilson } from "./report";

if (!isMainThread) {
  applyVariant(workerData.variant as Variant);
  parentPort!.on("message", (spec: GameSpec | null) => {
    if (!spec) process.exit(0);
    let row: GameRow | { seed: number; crash: string };
    try { row = playGame(spec); } catch (e) { row = { seed: spec.seed, crash: String((e as Error).stack ?? e) }; }
    parentPort!.postMessage(row);
  });
}

export interface RunOptions { games: number; firstSeed: number; label: string; research: boolean; variant: Variant; workers: number; bots: Record<Team, BotKind>; aggression?: Record<Team, number> }

export async function runBatch(o: RunOptions, bundle: string): Promise<{ runId: number; axis: number; allies: number; draw: number; seconds: number; crashes: string[] }> {
  const db = openDb();
  const toggles = { research: o.research, ...o.variant.toggles };
  let git = "unknown";
  try { git = execSync("git rev-parse --short HEAD && git status --porcelain --untracked-files=no packages/engine", { cwd: process.env.BALANCE_ROOT, encoding: "utf8" }).trim().replace(/\n[\s\S]*/, "+edits"); } catch { /* not a checkout */ }
  const ruleset = createHash("sha1").update(JSON.stringify([RULES.units, RULES.regions, RULES.setupLand, RULES.setupSea])).digest("hex").slice(0, 8);
  const runId = Number(db.prepare("INSERT INTO runs (created,label,git,ruleset,toggles,variant,bots,games) VALUES (?,?,?,?,?,?,?,?)").run(
    new Date().toISOString(), o.label, git, ruleset, JSON.stringify(toggles), JSON.stringify(o.variant), JSON.stringify(o.bots), o.games).lastInsertRowid);
  const save = writer(db, runId);
  const t0 = Date.now();
  let next = 0, done = 0;
  const tally = { axis: 0, allies: 0, draw: 0 };
  const crashes: string[] = [];
  let buffer: GameRow[] = [];
  const spec = (i: number): GameSpec => {
    const seed = o.firstSeed + i;
    const styles = { Axis: styleFor(seed, 1), Allies: styleFor(seed, 2) };
    if (o.aggression) { styles.Axis.aggression = o.aggression.Axis; styles.Allies.aggression = o.aggression.Allies; }
    return { seed, toggles, bots: o.bots, styles };
  };
  await Promise.all(Array.from({ length: Math.min(o.workers, o.games) }, () => new Promise<void>((ok, bad) => {
    const w = new Worker(bundle, { workerData: { variant: o.variant } });
    const feed = () => w.postMessage(next < o.games ? spec(next++) : null);
    w.on("message", (r: GameRow | { seed: number; crash: string }) => {
      done++;
      if ("crash" in r) crashes.push(`seed ${r.seed}: ${r.crash}`);
      else {
        buffer.push(r);
        if (r.winner === "Axis") tally.axis++; else if (r.winner === "Allies") tally.allies++; else tally.draw++;
        if (buffer.length >= 50) { save(buffer); buffer = []; }
      }
      if (done % 250 === 0) console.error(`${done}/${o.games} games, Axis ${((100 * tally.axis) / Math.max(1, tally.axis + tally.allies)).toFixed(1)}%`);
      feed();
    });
    w.on("error", bad);
    w.on("exit", () => ok());
    feed();
  })));
  save(buffer);
  db.close();
  return { runId, ...tally, seconds: (Date.now() - t0) / 1000, crashes };
}

export async function main(argv: string[], bundle: string) {
  const cmd = argv[0];
  const opt = (name: string, dflt: string) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1]! : dflt; };
  const writeReport = (id: number) => {
    const db = openDb();
    const text = report(db, id);
    db.close();
    const file = join(dirname(dbPath()), "reports", `run-${id}.md`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text + "\n");
    return { text, file };
  };
  if (cmd === "report") {
    for (const id of argv.slice(1)) console.log(writeReport(Number(id)).text);
    return;
  }
  if (cmd !== "run") throw new Error("usage: cli.mjs run|report");
  const vfile = opt("variant", "");
  const variant: Variant = vfile ? JSON.parse(readFileSync(resolve(vfile.startsWith("/") ? vfile : join(process.cwd(), vfile)), "utf8")) : {};
  const [ax, al] = opt("bots", "current:current").split(":") as [BotKind, BotKind];
  const o: RunOptions = {
    games: Number(opt("games", "1000")), firstSeed: Number(opt("seed", "1")), label: opt("label", vfile || "baseline"), research: argv.includes("--research"),
    variant, workers: Number(opt("workers", String(Math.max(1, availableParallelism() - 2)))), bots: { Axis: ax, Allies: al },
  };
  // --aggression 1.6:1.6 pins how bold each side is, to check which way of playing is strongest
  const aggr = opt("aggression", "");
  if (aggr) { const [x, y] = aggr.split(":").map(Number); o.aggression = { Axis: x!, Allies: y! }; }
  const r = await runBatch(o, bundle);
  const decided = r.axis + r.allies;
  const [lo, hi] = wilson(r.axis, decided);
  const { file } = writeReport(r.runId);
  console.log(`run ${r.runId} "${o.label}": ${o.games} games in ${r.seconds.toFixed(0)}s · Axis ${((100 * r.axis) / decided).toFixed(1)}% [${(100 * lo).toFixed(1)}, ${(100 * hi).toFixed(1)}] · Allies ${r.allies} draws ${r.draw} · report ${file}`);
  if (r.crashes.length) console.log(`${r.crashes.length} crashed games, first:\n${r.crashes[0]}`);
}
