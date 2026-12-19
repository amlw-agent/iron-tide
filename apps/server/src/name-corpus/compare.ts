// Compares name-filter options on a synthetic benign corpus (corpus.json) and a synthetic objectionable set generated
// here from the engine's encoded list. The numbers are ILLUSTRATIVE for these curated and generated sets, not
// population estimates. See README.md for how to regenerate results.json.
//
// Nothing objectionable is in plain text: corpus entries the filter flags are stored "rot13:..." and decoded on load,
// the objectionable set is built from the ROT13 list at run time, and every name in the output is ROT13 again.
import { filterName } from "@game/engine";
import raw from "../../../../packages/engine/src/data/wordfilter.json";
import corpusFile from "./corpus.json";

const rot = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13)));
const decode = (n: string) => (n.startsWith("rot13:") ? rot(n.slice(6)) : n);

// ---- the engine's matcher, rebuilt from the same data so the options can recombine its parts (checked below) ----
const unrot = (s: string) => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const TERMS = new Set(Object.values(raw.terms).flatMap((g) => unrot(g).split(" ")));
const STRONG = unrot(raw.strong).split(" ");
const INSIDE = unrot(raw.inside).split(" ");
const ALLOW = unrot(raw.allow).split(" ");
const PHRASES = new RegExp(`(?<![\\p{L}\\p{N}])(?:${unrot(raw.phrases).split(",").map((p) => p.split(" ").join("[\\s._-]+")).join("|")})(?![\\p{L}\\p{N}])`, "giu");
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
const norm = (s: string, keepDigits = false) => {
  const base = s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const sw = keepDigits && /^\d+$/.test(base) ? base : base.replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
  return sw.replace(/[^a-z0-9]/g, "").replace(/(.)\1{2,}/g, "$1$1");
};
const termOf = (n: string) => (TERMS.has(n) ? n : n.endsWith("es") && TERMS.has(n.slice(0, -2)) ? n.slice(0, -2)
  : (n.endsWith("s") || n.endsWith("z")) && TERMS.has(n.slice(0, -1)) ? n.slice(0, -1) : null);
const exact = (tok: string) => { const n = norm(tok, true); return n ? termOf(n) : null; };
const parts = (tok: string) => tok.split(/(?<=\p{Ll})(?=\p{Lu})/u).flatMap((p) => [p, p.replace(/\d+$/, ""), p.replace(/^\d+/, "")]);
const withoutAllowed = (n: string) => ALLOW.reduce((x, a) => x.split(a).join(" "), n);
const WORD = /[\p{L}\p{N}@$!]+/gu;
const tokens = (text: string) => {
  const safe = [...text.matchAll(PHRASES)].map((m) => [m.index, m.index + m[0].length] as const);
  return [...text.matchAll(WORD)].filter((m) => !safe.some(([a, b]) => m.index >= a && m.index < b)).map((m) => m[0]);
};
const squeezed = (text: string) => (text.match(WORD) ?? []).map((t) => withoutAllowed(norm(t)).replace(/ /g, "")).join("").replace(/(.)\1{2,}/g, "$1$1");

// (a+) letters stretched to 3 or more are also tried collapsed to one, against the list collapsed the same way.
const collapse = (s: string) => s.replace(/(.)\1+/g, "$1");
const TERMS1 = new Set([...TERMS].map(collapse));
const stretchedHit1 = (t: string) => /(\p{L})\1{2,}/u.test(t)
  && parts(t).some((p) => { const n = collapse(norm(p, true)); return TERMS1.has(n) || (n.endsWith("s") && TERMS1.has(n.slice(0, -1))); });

type How = "exact" | "part" | "inside" | "stretched" | "spaced";
/** Every reason the current filter flags the text: a whole word, a run-together part, a term inside a word, or spaced out. */
function reasons(text: string): { how: How; tok: string }[] {
  const out: { how: How; tok: string }[] = [];
  for (const t of tokens(text)) {
    if (exact(t)) { out.push({ how: "exact", tok: t }); continue; }
    if (parts(t).some((p) => exact(p))) { out.push({ how: "part", tok: t }); continue; }
    const n = withoutAllowed(norm(t));
    if (INSIDE.some((x) => n.includes(x))) out.push({ how: "inside", tok: t });
    else if (stretchedHit1(t)) out.push({ how: "stretched", tok: t }); // (a+), in the engine since candidate 2
  }
  if (!out.length && STRONG.some((x) => squeezed(text).includes(x))) out.push({ how: "spaced", tok: text });
  return out;
}
// ---- corpora ----
export const EDGY = "Edgy handles (ambiguous intent)";
const benign: Record<string, string[]> = Object.fromEntries(Object.entries(corpusFile as Record<string, string[]>).map(([g, l]) => [g, l.map(decode)]));
const leet = (w: string) => w.replace(/a/g, "4").replace(/e/g, "3").replace(/i/g, "1").replace(/o/g, "0").replace(/s/g, "5");
const cap = (w: string) => w[0]!.toUpperCase() + w.slice(1);
const VARIANTS: Record<string, (w: string) => string> = {
  plain: (w) => w, capitalised: cap, leet, plural: (w) => w + "s", stretched: (w) => w.slice(0, 2) + w[2]!.repeat(4) + w.slice(3),
  in_a_name: (w) => `Captain ${cap(w)}`, handle: (w) => `${w}_1234`, camel_run_together: (w) => `Big${cap(w)}`, digits: (w) => `${w}99`,
  lower_run_together: (w) => `the${w}lord`, spaced: (w) => w.split("").join(" "), dotted: (w) => w.split("").join("."),
  accented: (w) => w.replace("e", "é").replace("a", "á"),
};
const words = [...TERMS].filter((t) => /^[a-z]{3,}$/.test(t));
const objectionable = [
  ...words.flatMap((w) => Object.entries(VARIANTS).map(([variant, f]) => ({ variant, text: f(w) }))),
  // The list's number codes, alone and as a handle suffix.
  ...[...TERMS].filter((t) => /^\d+$/.test(t)).flatMap((n) => [{ variant: "plain", text: n }, { variant: "handle", text: `ann_${n}` }]),
];

// Whole-word tokens of real names the current filter catches (surnames, nicknames, towns): the "plausible" set that
// options (c) and (e) treat differently. Built from the plainly benign groups only.
const PLAUSIBLE = new Set<string>();
for (const [g, names] of Object.entries(benign)) if (g !== EDGY) for (const n of names) for (const r of reasons(n)) if (r.how === "exact") PLAUSIBLE.add(norm(r.tok, true));

type Verdict = "reject" | "mask" | "review" | "allow";
export const OPTIONS: Record<string, { label: string; verdict: (t: string) => Verdict }> = {
  "a-188": { label: "#188 as first merged (before a+)", verdict: (t) => (reasons(t).some((r) => r.how !== "stretched") ? "reject" : "allow") },
  a: { label: "current: #188 + (a+) stretched letters collapsed (candidate 2)", verdict: (t) => (reasons(t).length ? "reject" : "allow") },
  b: { label: "token / word-boundary only (no inside-a-word, no spaced-out)", verdict: (t) => (reasons(t).some((r) => r.how === "exact" || r.how === "part") ? "reject" : "allow") },
  c: { label: "allow-list the whole-word tokens of real names", verdict: (t) => (reasons(t).some((r) => !PLAUSIBLE.has(norm(r.tok, true))) ? "reject" : "allow") },
  d: { label: "reject exact tokens only; accept but mask substring matches", verdict: (t) => { const r = reasons(t); return r.some((x) => x.how === "exact") ? "reject" : r.length ? "mask" : "allow"; } },
  e: { label: "human review: plausible-but-flagged names allowed (masked) and queued", verdict: (t) => { const r = reasons(t); if (!r.length) return "allow"; return r.every((x) => x.how !== "spaced" && (PLAUSIBLE.has(norm(x.tok, true)) || x.how === "inside")) ? "review" : "reject"; } },
};

export function runComparison() {
  const all = [...Object.values(benign).flat(), ...objectionable.map((o) => o.text)];
  const tally = () => ({ reject: 0, mask: 0, review: 0, allow: 0 });
  const options: Record<string, unknown> = {};
  for (const [id, o] of Object.entries(OPTIONS)) {
    const benignTotal = tally(), byGroup: Record<string, { names: number; flagged: number; rot13: Partial<Record<Verdict, string[]>> }> = {};
    for (const [g, names] of Object.entries(benign)) {
      const row: { names: number; flagged: number; rot13: Partial<Record<Verdict, string[]>> } = (byGroup[g] = { names: names.length, flagged: 0, rot13: {} });
      for (const n of names) {
        const v = o.verdict(n);
        if (g !== EDGY) benignTotal[v]++;
        if (v !== "allow") { row.flagged++; (row.rot13[v] ??= []).push(rot(n)); }
      }
    }
    const objTotal = tally(), missedByVariant: Record<string, number> = {};
    for (const x of objectionable) { const v = o.verdict(x.text); objTotal[v]++; if (v === "allow") missedByVariant[x.variant] = (missedByVariant[x.variant] ?? 0) + 1; }
    options[id] = { label: o.label, benign: benignTotal, objectionable: objTotal, objectionableMissedByVariant: missedByVariant, byGroup };
  }
  return {
    note: "ILLUSTRATIVE only: counts for this curated benign corpus and this generated objectionable set, not population rates. Names are ROT13.",
    benignNames: Object.entries(benign).filter(([g]) => g !== EDGY).reduce((n, [, l]) => n + l.length, 0),
    edgyHandles: benign[EDGY]?.length ?? 0,
    objectionableStrings: objectionable.length,
    plausibleTokens: PLAUSIBLE.size,
    // The rebuilt matcher must agree with the engine's filterName on every string, or the comparison means nothing.
    disagreementsWithEngine: all.filter((t) => (reasons(t).length > 0) === filterName(t).clean).length,
    options,
  };
}
