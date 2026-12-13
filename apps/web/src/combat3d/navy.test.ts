import { describe, expect, it } from "vitest";
import { replayFromReport } from "./replay";
import { navyBattle } from "./navyDemo";

describe("navy battle", () => {
  it("converts a real turn-1 Japan sea battle", () => {
    const g = navyBattle(1);
    const r = g.lastReport!; expect(r.history?.length).toBeGreaterThan(0);
    const rep = replayFromReport(r, 0)!; expect(rep.sea).toBe(true); expect(rep.rounds.length).toBeGreaterThan(0);
    console.log(JSON.stringify({ loc: r.loc, units: rep.units.length, rounds: rep.rounds.map((x) => [x.round, x.beats.length]) }));
  });
});
import { navyRounds } from "./navyDemo";
describe("navy battle round by round", () => {
  it("every increment converts", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let done = 0;
      for (const r of navyRounds(seed)) {
        if (!r?.history) continue;
        const rep = replayFromReport(r, done);
        if (r.history.length > done) { expect(rep, `seed ${seed} from ${done}`).toBeTruthy(); expect(rep!.rounds.length).toBeGreaterThan(0); }
        done = r.history.length;
      }
    }
  });
});
describe("replay matches engine casualties exactly", () => {
  it("destroyed beats equal casualties for each side, and both sides' dice are present", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const g = navyBattle(seed); const r = g.lastReport!;
      const rep = replayFromReport(r, 0)!;
      const main = rep.rounds.filter((x) => x.round > 0);
      for (const rd of main) {
        const d = r.history!.find((h) => h.n === rd.round)!;
        const killsOnDef = rd.beats.filter((b) => b.shooterSide === "atk" && b.destroyed).length, killsOnAtk = rd.beats.filter((b) => b.shooterSide === "def" && b.destroyed).length;
        expect(killsOnDef).toBe(d.defCas.length); expect(killsOnAtk).toBe(d.attCas.length);
        expect(rd.beats.filter((b) => b.shooterSide === "def").length).toBe(d.defRolls.filter((x) => x.need > 0).length);
      }
    }
  });
});
