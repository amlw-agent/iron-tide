import { describe, expect, it } from "vitest";
import { zonePowerLines } from "./index";

const u = (type: string, owner: string) => ({ id: type + owner, type, owner, loc: "x", dmg: 0, moves: 0, from: "x" }) as any;

describe("zone power totals", () => {
  it("sums attack and defense for one side", () => {
    expect(zonePowerLines([u("infantry", "R"), u("infantry", "R"), u("tank", "R"), u("aa_gun", "R")])).toEqual(["Total attack 12 · defense 13"]);
  });
  it("shows one line per side when two sides share a zone", () => {
    const l = zonePowerLines([u("infantry", "R"), u("tank", "G")]);
    expect(l.length).toBe(2);
    expect(l.join()).toMatch(/Allies · attack 3 · defense 4/);
    expect(l.join()).toMatch(/Axis · attack 6 · defense 5/);
  });
});
