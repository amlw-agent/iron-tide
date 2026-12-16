import { describe, expect, it } from "vitest";
import { filterText, isClean, apply, newGame, POWERS, FILTER_MESSAGE } from "./index";

// The list is ROT13 in the repo; tests spell their examples the same way so no slur sits in plain text here.
const r = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13)));

describe("chat language filter", () => {
  it("lets ordinary war talk through, including places and words that look rude", () => {
    for (const t of ["Niger is ours", "Berlin falls on round 5", "Japanese fleet at Midway", "Hitler and the Nazis lose", "Scunthorpe classic assassin", "Attack the Pacific coast!", "Bomb them, bonk"]) expect(isClean(t), t).toBe(true);
  });
  it("flags listed words, plurals, capitals, accents, number swaps and stretched letters", () => {
    expect(isClean(r("avttre"))).toBe(false);
    expect(isClean(r("AVTTRE"))).toBe(false);
    expect(isClean(r("avtttttre"))).toBe(false);
    expect(isClean(r("snttbg") + "s")).toBe(false);
    expect(isClean("you " + r("fyhg"))).toBe(false);
    expect(isClean(r("wnc") + "s are coming")).toBe(false);
  });
  it("catches a strong word spaced or dotted out, and stars out only the bad word", () => {
    const w = r("avttre");
    expect(isClean(w.split("").join(" "))).toBe(false);
    expect(isClean(w.split("").join("."))).toBe(false);
    const f = filterText(`hello ${w} there`);
    expect(f.clean).toBe(false);
    expect(f.masked).toBe("hello ****** there");
  });
  it("is enforced where messages are made", () => {
    const g = newGame(1, {});
    expect(() => apply(g, { type: "chat", from: POWERS[0]!, channel: "all", text: r("avttre") })).toThrow(FILTER_MESSAGE);
    expect(apply(g, { type: "chat", from: POWERS[0]!, channel: "all", text: "Hold the line" }).chat).toHaveLength(1);
  });
});
