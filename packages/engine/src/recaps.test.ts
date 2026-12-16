import { describe, expect, it } from "vitest";
import { warRecaps, recapView, type BattleRecord } from "./war";
import type { GameState } from "./types";

const rec = (o: Partial<BattleRecord>): BattleRecord => ({ loc: "germany", round: 1, att: "USA" as never, def: "Germany" as never, result: "won", rounds: 2, attValue: 10, defValue: 10, attLost: 5, defLost: 5, attLuck: 0, defLuck: 0, dice: 8, ...o });
const game = (b: BattleRecord[]) => ({ warBattles: b } as unknown as GameState);

describe("war recaps", () => {
  it("picks the biggest, luckiest, unluckiest and most lopsided battle", () => {
    const r = warRecaps(game([
      rec({ loc: "germany", attValue: 30, defValue: 20 }),
      rec({ loc: "japan", attLuck: 25, defLuck: -30, attLost: 2, defLost: 40 }),
      rec({ loc: "germany", round: 3 }),
    ]));
    expect(r.biggest?.loc).toBe("germany");
    expect(r.luckiest?.luck).toBe(2.5); expect(r.luckiest?.power).toBe("USA");
    expect(r.unluckiest?.luck).toBe(-3); expect(r.unluckiest?.power).toBe("Germany");
    expect(r.lopsided?.loc).toBe("japan"); expect(r.lopsided?.gap).toBe(38);
    expect(r.contested).toHaveLength(1); expect(r.contested[0]!.battles).toBe(2);
  });
  it("is empty for a war without records (old saves)", () => {
    const v = recapView({} as GameState);
    expect(v.cards).toEqual([]); expect(v.regions).toEqual([]);
  });
});
