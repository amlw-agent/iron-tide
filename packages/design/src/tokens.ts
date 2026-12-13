// GENERATED from packages/design/tokens.json by `pnpm tokens`. Do not edit.
export const chrome = {
  "ink": "#15110c",
  "ink2": "#1d1812",
  "ink3": "#28211a",
  "line": "#3a3126",
  "lineSoft": "#2b241b",
  "text": "#efe6d0",
  "dim": "#a39577",
  "faint": "#75694f",
  "brass": "#d6a94a",
  "brass2": "#b8892e",
  "paper": "#eadcb6",
  "paperInk": "#2c2110",
  "good": "#4fae73",
  "bad": "#cf5a49"
} as const;
export const powerColors = {
  "J": "#d4a017",
  "B": "#7a3fb0",
  "G": "#4a5d73",
  "A": "#2f9e4f",
  "R": "#c0392b",
  "N": "#9a8f6c"
} as const;
export const fonts = {
  "ui": "Inter",
  "serif": "Cormorant Garamond",
  "caps": "Cinzel"
} as const;
export const radius = {"default":10,"small":7} as const;
/** Colour for a power id (or "N" for neutral). */
export const powerColor = (id: string): string => (powerColors as Record<string, string>)[id] ?? powerColors.N;
