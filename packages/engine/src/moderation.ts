// Chat language filter shared by every client (web, iOS bridge, server): one list, one matcher.
// The list (src/data/wordfilter.json) is ROT13-encoded so the repository is not full of slurs; it is decoded once on load.
// Whole-word matching (so "Niger", "class" or "Japanese" are fine), with common disguises undone: capitals, accents,
// 0/1/3/4/5/7/@/$/! swaps and stretched letters. A few unmistakable terms are also caught when spaced or dotted out.
import raw from "./data/wordfilter.json";

const unrot = (s: string): string => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const TERMS = new Set(Object.values(raw.terms).flatMap((g) => unrot(g).split(" ")));
const STRONG = unrot(raw.strong).split(" ");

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

export interface FilterResult { clean: boolean; /** The text with each flagged word starred out (the whole text is hidden if the word was spaced or dotted out). */ masked: string }

export function filterText(text: string): FilterResult {
  let flagged = false;
  const masked = text.replace(/[\p{L}\p{N}@$!]+/gu, (tok) => (hit(tok) ? ((flagged = true), "*".repeat(tok.length)) : tok));
  if (flagged) return { clean: false, masked };
  const squeezed = norm(text);
  if (STRONG.some((t) => squeezed.includes(t))) return { clean: false, masked: "*".repeat(Math.min(text.length, 12)) };
  return { clean: true, masked: text };
}

export const isClean = (text: string): boolean => filterText(text).clean;
export const FILTER_MESSAGE = "That message has language that isn't allowed here. Please reword it.";

/** Where players send chat reports. A report is only ever an email the player sends themself. */
export const REPORT_EMAIL = "moderation@irontide1942.com";
