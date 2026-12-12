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
