// Language filter shared by every client (web, iOS bridge, server): one list, one matcher, for chat and for names.
// The list (src/data/wordfilter.json) is ROT13-encoded so the repository is not full of slurs; it is decoded once on load.
// Whole-word matching (so "Niger", "class" or "Japanese" are fine), with common disguises undone: capitals, accents,
// 0/1/3/4/5/7/@/$/! swaps and stretched letters. A few unmistakable terms are also caught when spaced or dotted out.
// Names (filterName) add two checks, because a handle is one word: words run together ("BigWord99") are split, and the
// longer unmistakable terms ("inside") are caught inside a word. Ordinary words that contain a listed term ("allow",
// e.g. Scunthorpe) are taken out first, so they never match.
import raw from "./data/wordfilter.json";

const unrot = (s: string): string => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const TERMS = new Set(Object.values(raw.terms).flatMap((g) => unrot(g).split(" ")));
const STRONG = unrot(raw.strong).split(" ");
const INSIDE = unrot(raw.inside).split(" ");
const ALLOW = unrot(raw.allow).split(" ");
/** Proper names in which a listed word is innocent (a surname, a species). The words inside them are not checked. */
const PHRASES = new RegExp(`(?<![\\p{L}\\p{N}])(?:${unrot(raw.phrases).split(",").map((p) => p.split(" ").join("[\\s._-]+")).join("|")})(?![\\p{L}\\p{N}])`, "giu");

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
/** Lowercase, drop accents, undo digit/symbol swaps, keep letters (and digits no swap covers), squeeze runs of 3+ to 2. */
const norm = (s: string, keepDigits = false): string => {
  const base = s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const swapped = keepDigits && /^\d+$/.test(base) ? base : base.replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
  return swapped.replace(/[^a-z0-9]/g, "").replace(/(.)\1{2,}/g, "$1$1");
};

const hit = (token: string): boolean => {
  const n = norm(token, true);
  if (!n) return false;
  if (TERMS.has(n)) return true;
  return (n.endsWith("s") && TERMS.has(n.slice(0, -1))) || (n.endsWith("es") && TERMS.has(n.slice(0, -2))) || (n.endsWith("z") && TERMS.has(n.slice(0, -1)));
};

/** A normalised word with the ordinary words that contain a listed term (ALLOW) cut out. */
const withoutAllowed = (n: string): string => ALLOW.reduce((x, a) => x.split(a).join(" "), n);
const WORD = /[\p{L}\p{N}@$!]+/gu;
/** The whole text squeezed together (for the spaced-out check), minus allowed words. */
const squeezedText = (text: string): string =>
  (text.match(WORD) ?? []).map((t) => withoutAllowed(norm(t)).replace(/ /g, "")).join("").replace(/(.)\1{2,}/g, "$1$1");
const strongIn = (text: string): boolean => { const sq = squeezedText(text); return STRONG.some((t) => sq.includes(t)); };
/** Stars out each word `bad` flags (words inside an allowed phrase are skipped). */
function starWords(text: string, bad: (tok: string) => boolean): { flagged: boolean; masked: string } {
  const safe: [number, number][] = [...text.matchAll(PHRASES)].map((m) => [m.index, m.index + m[0].length]);
  let flagged = false;
  const masked = text.replace(WORD, (tok, at: number) =>
    safe.some(([a, b]) => at >= a && at < b) || !bad(tok) ? tok : ((flagged = true), "*".repeat(tok.length)));
  return { flagged, masked };
}

export interface FilterResult { clean: boolean; /** The text with each flagged word starred out (the whole text is hidden if the word was spaced or dotted out). */ masked: string }

export function filterText(text: string): FilterResult {
  const { flagged, masked } = starWords(text, hit);
  if (flagged) return { clean: false, masked };
  if (strongIn(text)) return { clean: false, masked: "*".repeat(Math.min(text.length, 12)) };
  return { clean: true, masked: text };
}

/** Parts of a run-together word: "BigWord99" -> "Big", "Word99", "Word". */
const parts = (tok: string): string[] => tok.split(/(?<=\p{Ll})(?=\p{Lu})/u).flatMap((p) => [p, p.replace(/\d+$/, ""), p.replace(/^\d+/, "")]);
/** Runs of a letter squeezed to one ("aaa" -> "a"). */
const collapse = (s: string): string => s.replace(/(.)\1+/g, "$1");
/** The list collapsed the same way, for words stretched past recognition ("waaaaaaord"). */
const TERMS1 = new Set([...TERMS].map(collapse));
/**
 * (a+) A word with a letter stretched to 3 or more is also tried with every run collapsed to one letter, against the
 * list collapsed the same way: norm() keeps a double ("aa"), which misses a listed word that has a single letter there.
 * Only words that contain such a stretch are tried, so ordinary names (with at most doubled letters) are never affected.
 */
const stretchedHit = (tok: string): boolean => /(\p{L})\1{2,}/u.test(tok)
  && parts(tok).some((p) => { const n = collapse(norm(p, true)); return TERMS1.has(n) || (n.endsWith("s") && TERMS1.has(n.slice(0, -1))); });
/** Whole-word hit on the word or any of its parts, an unmistakable term inside it, or a stretched listed word (a+). */
const nameHit = (tok: string): boolean => {
  if (parts(tok).some(hit)) return true;
  const n = withoutAllowed(norm(tok));
  return INSIDE.some((t) => n.includes(t)) || stretchedHit(tok);
};

/**
 * The filter for text other players see as a name: display names, handles, game names. Stricter than chat (see the
 * top of this file). `masked` stars out each flagged word, or the whole name when a term was spaced or dotted out.
 */
export function filterName(text: string): FilterResult {
  const { flagged, masked } = starWords(text, nameHit);
  if (flagged) return { clean: false, masked };
  if (strongIn(text)) return { clean: false, masked: "*".repeat(Math.min(Math.max(text.length, 3), 12)) };
  return { clean: true, masked: text };
}
export const isCleanName = (text: string): boolean => filterName(text).clean;
/** The answer when a player picks a name the filter rejects: why, and what to do. */
export const NAME_MESSAGE = "That name can't be used. Try a different spelling or another name.";

export const isClean = (text: string): boolean => filterText(text).clean;
export const FILTER_MESSAGE = "That message has language that isn't allowed here. Please reword it.";

/** Where players send chat reports. A report is only ever an email the player sends themself. */
export const REPORT_EMAIL = "moderation@irontide1942.com";
