import { describe, expect, it } from "vitest";
import map from "./data/ironTide.json";
import { filterText, filterName, isClean, isCleanName, apply, newGame, POWERS, RULES, FILTER_MESSAGE, NAME_MESSAGE } from "./index";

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

describe("name filter (display names, handles, game names)", () => {
  // At least 50 ordinary names, including the classic substring traps, the country and place names in the game, and
  // words that merely look rude. None may be rejected.
  const benign = ["Cassandra", "Essex", "Grape", "Shitake", "Dickens", "Hancock", "Assassin's Creed", "Scunthorpe", "Penistone",
    "Sussex", "Middlesex", "Cockburn", "Matsushita", "Arsenal", "Cumbria", "Titus", "Kuntz", "Slutsky", "Slutsk", "Fire Retardant",
    "Snigger", "Niggardly", "Dick Van Dyke", "Van Dyke", "Royal Troon", "Homo sapiens", "Pakistan", "Japan", "Japanese", "Niger",
    "Nigeria", "Spice Islands", "Raccoon", "Tycoon", "Coonan", "Shemar", "Klitschko", "Analise", "Cumberbatch", "Hitchcock",
    "Wankel", "Butts", "Fanny Price", "Willy Wonka", "Sexton", "Lipschitz", "Weiner", "Babcock", "Moorcock", "Bumstead",
    "Anderson", "Ann Smith", "annsmith_4821", "ann_1234", "Jean-Luc", "Zoë", "José", "Nguyen", "Phuc", "Dong", "Fuchs", "Shitov",
    "Mohammed", "Wang", "Kok", "Analyst", "Therapist", "Grapefruit", "Pass the salt", "Spickard", "Spicer", "Japhet", "Gookin",
    "Wopat", "Dagostino", "Santiago", "Chinkapin", "Squawk", "Hymietown", "Coolidge", "Skansen", "McCoonan", "DeShawn", "LeBron",
    "MacKenzie", "OBrien", "Operation Overlord", "Open war (3 players)", "Stalingrad 1942", "Big Red One"];
  it("passes ordinary names, the classic substring traps and every name in the game", () => {
    expect(benign.length).toBeGreaterThanOrEqual(50);
    expect(benign.filter((n) => !isCleanName(n))).toEqual([]);
    const ours = [...Object.values(RULES.factions).map((f) => f.name), ...Object.values(RULES.regions).map((x) => x.name),
      ...Object.values(map.sea_names), ...RULES.canals.map((c) => c.name), ...RULES.impassable.map((x) => x.name), ...Object.keys(RULES.units)];
    expect(ours.length).toBeGreaterThan(50);
    expect(ours.filter((n) => !isCleanName(n))).toEqual([]);
  });
  it("knowingly rejects a surname or nickname that is also a listed word on its own (the player picks another)", () => {
    for (const n of ["Greg " + r("Qlxr"), "Carrie " + r("Pbba"), r("Xvxr") + " Sanchez"]) expect(isCleanName(n), n).toBe(false);
  });
  it("rejects listed words alone, run together, with digits, in a handle, disguised or spaced out", () => {
    const w = r("snttbg"), s = r("avttre");
    for (const n of [w, `Big ${w}`, `Big${w[0]!.toUpperCase()}${w.slice(1)}99`, `${w}99`, `the_${w}_1234`, r("ovt") + r("fxnax") + "42",
      "x" + r("ergneq") + "x", "$" + r("yhg"), r("e3gneq"), s.split("").join(" "), s.split("").join("."), "Scunthorpe" + r("phag")]) expect(isCleanName(n), n).toBe(false);
  });
  it("(a+) catches a listed word stretched past a double letter, in names only, and leaves doubled names alone", () => {
    const w = r("snttbg"); // a listed word with a doubled letter; stretching its first letter leaves a "double" norm() keeps
    const stretched = w.slice(0, 2) + w[2]!.repeat(4) + w.slice(3);
    expect(isCleanName(stretched)).toBe(false);
    expect(isCleanName(`Big${stretched[0]!.toUpperCase()}${stretched.slice(1)}`)).toBe(false);
    expect(filterName(`ann ${stretched}`).masked).toBe(`ann ${"*".repeat(stretched.length)}`);
    for (const n of ["Aaron", "Mississippi", "Llewellyn", "Hannah", "Brooooklyn", "Zzzap", "Woooo", "Grrr Ann"]) expect(isCleanName(n), n).toBe(true);
  });
  it("masks only the flagged word, or the whole name when spaced out", () => {
    expect(filterName(`Big ${r("snttbg")} 7`).masked).toBe("Big ****** 7");
    expect(filterName(`ann_${r("fyhg")}`).masked).toBe("ann_****");
    expect(filterName(r("avttre").split("").join(" ")).masked).toBe("***********");
    expect(filterName("Ann Smith")).toEqual({ clean: true, masked: "Ann Smith" });
    expect(NAME_MESSAGE).toBe("That name can't be used. Try a different spelling or another name.");
  });
  it("chat keeps whole-word matching but no longer flags ordinary words that contain a listed word", () => {
    for (const t of ["Don't snigger", "a niggardly offer", "Dick Van Dyke", "Homo sapiens"]) expect(isClean(t), t).toBe(true);
    expect(isClean(`hey ${r("avttre")}`)).toBe(false);
    expect(isClean(`Scunthorpe ${r("avttre").split("").join(" ")}`)).toBe(false);
  });
});
