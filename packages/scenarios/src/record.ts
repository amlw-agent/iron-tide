import { apply, botAction, newGame, type Action, type GameState } from "@game/engine";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reportKey, runScenario, type Scenario } from "./run";

const dir = join(process.cwd(), "scenarios");
mkdirSync(dir, { recursive: true });
type Toggles = Scenario["toggles"];
const ALL_ON: Toggles = { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true, impassable_borders: true, arctic_winter: true };
const ALL_OFF: Toggles = { research: false, power_abilities: false, loot: false, neutral_penalty: false, panama_canal: false, suez_canal: false, impassable_borders: false, arctic_winter: false };

/** Let the bots play, stopping when `stop` says so (or at the cap / a winner). Returns the actions played. */
function play(seed: number, toggles: Toggles, cap: number, stop?: (g: GameState, n: number) => boolean): Action[] {
  let g = newGame(seed >>> 0, toggles as Partial<GameState["toggles"]>);
  const acts: Action[] = [];
  while (!g.winner && acts.length < cap) {
    let a = botAction(g);
    try { g = apply(g, a); } catch { a = { type: "endPhase" }; g = apply(g, a); }
    acts.push(a);
    if (stop?.(g, acts.length)) break;
  }
  return acts;
}
/** Index (1-based action count) at which `pred` first holds, scanning seeds from `from`. */
function find(toggles: Toggles, pred: (g: GameState, prev: GameState) => boolean, cap = 3000): { seed: number; n: number } {
  for (let seed = 1; seed < 30; seed++) {
    let g = newGame(seed, toggles as Partial<GameState["toggles"]>), n = 0;
    while (!g.winner && n < cap) {
      const prev = g; let a = botAction(g);
      try { g = apply(g, a); } catch { g = apply(g, { type: "endPhase" }); }
      n++;
      if (pred(g, prev)) return { seed, n };
    }
  }
  throw new Error("no such moment found");
}

const only = process.argv[2]; // optional: record just one scenario by name
function save(name: string, description: string, toggles: Toggles, gen: () => { seed: number; actions: Action[] }, every: number) {
  if (only && only !== name) return;
  const { seed, actions } = gen();
  const r = runScenario({ seed, toggles, actions, every });
  if (r.error) throw new Error(name + ": " + r.error);
  const sc: Scenario = { name, description, seed, toggles, actions, every, expect: { checkpoints: r.checkpoints, summary: r.summary } };
  writeFileSync(join(dir, name + ".json"), JSON.stringify(sc) + "\n");
  console.log(name.padEnd(28), actions.length, "actions", JSON.stringify(r.summary));
}
const war = (seed: number, toggles: Toggles, cap: number) => () => ({ seed, actions: play(seed, toggles, cap) });
const moment = (toggles: Toggles, pred: (g: GameState, prev: GameState) => boolean, after: number) => () => {
  const m = find(toggles, pred); return { seed: m.seed, actions: play(m.seed, toggles, m.n + after) };
};
const newReport = (g: GameState, p: GameState) => reportKey(g) !== "" && reportKey(g) !== reportKey(p);
const fuelLine = (g: GameState) => (g.diary ?? []).slice(-3).some((e) => e.text.includes("ran out of fuel"));

save("bot-war-default", "A whole war between bots on the default rules, to a winner.", {}, war(5, {}, 6000), 100);
save("bot-war-all-toggles", "Every optional rule on (research, abilities, loot, canals, ice).", ALL_ON, war(12345, ALL_ON, 2500), 100);
save("bot-war-no-toggles", "Every optional rule off: the bare base game.", ALL_OFF, war(77, ALL_OFF, 2500), 100);
save("amphibious-landing", "The first amphibious assault of a bot war, plus the turns after it.", ALL_ON, moment(ALL_ON, (g, p) => newReport(g, p) && !!g.lastReport!.amphib, 40), 10);
save("aircraft-out-of-fuel", "The first aircraft lost for ending a turn with nowhere to land.", ALL_ON, moment(ALL_ON, (g, p) => fuelLine(g) && !fuelLine(p), 30), 10);

/** A scripted ferry: Japan sails an empty transport, loads troops, sails again and lands them, all in one attack-move phase. */
const ferry = () => {
  const seed = 3; let g = newGame(seed, ALL_ON as Partial<GameState["toggles"]>);
  const acts: Action[] = [];
  const go = (a: Action) => { g = apply(g, a); acts.push(a); };
  while (g.active !== "J" || g.phase !== "combat_move") go({ type: "endPhase" });
  const tr = g.units.find((u) => u.owner === "J" && u.type === "transport" && u.loc === "japan_sea")!;
  const inf = g.units.find((u) => u.owner === "J" && u.type === "infantry" && u.loc === "rising_isles")!;
  go({ type: "move", unitIds: [tr.id], to: "jp_east" });
  go({ type: "move", unitIds: [inf.id], to: "jp_east" });
  go({ type: "move", unitIds: [tr.id], to: "e_china" });
  go({ type: "move", unitIds: [inf.id], to: "formosa" });
  for (let i = 0; i < 12; i++) go({ type: "endPhase" });
  return { seed, actions: acts };
};
save("transport-ferry", "Transport sails empty, loads troops, sails again and unloads in one attack-move phase.", ALL_ON, ferry, 5);
