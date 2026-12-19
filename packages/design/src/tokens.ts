// GENERATED from packages/design/tokens.json by `pnpm tokens`. Do not edit.
export const chrome = {
  "ink": "#15110c",
  "ink2": "#1d1812",
  "ink3": "#28211a",
  "line": "#3a3126",
  "lineSoft": "#2b241b",
  "text": "#efe6d0",
  "dim": "#a39577",
  "faint": "#968a6e",
  "brass": "#d6a94a",
  "brass2": "#b8892e",
  "paper": "#eadcb6",
  "paperInk": "#2c2110",
  "good": "#4fae73",
  "bad": "#cf5a49",
  "warn": "#f0a03c"
} as const;
export const powerColors = {
  "J": "#d4a017",
  "B": "#7a3fb0",
  "G": "#4a5d73",
  "A": "#2f9e4f",
  "R": "#c0392b",
  "N": "#9a8f6c"
} as const;
export const teamColors = {
  "Allies": "#2f6fe0",
  "Axis": "#0a0a0b",
  "edge": "#9b9279"
} as const;
export const powerInks = {"J":"#231806","B":"#ffffff","G":"#ffffff","A":"#0d1d12","R":"#ffffff","N":"#231806"} as const;
export const fonts = {
  "ui": "Inter",
  "serif": "Cormorant Garamond",
  "caps": "Cinzel"
} as const;
export const radius = {"default":10,"small":7} as const;
/** Text sizes (px) and the minimum tap target. */
export const typeScale = {"body":15,"small":13.5,"micro":12,"target":40} as const;
/** Move arrows: a dark casing under every line keeps them readable on any terrain. */
export const arrows = {"casing":"#1b140a","casingAlpha":0.85,"width":3.6,"casingWidth":7.2} as const;
/** The currency mark (cog-coin): one even-odd path in a 24x24 box. */
export const currency = {"name":"cog-coin","viewBox":24,"path":"M20.88 9.25L23.43 10.04L23.43 13.96L20.88 14.75L20.23 16.34L21.47 18.70L18.70 21.47L16.34 20.23L14.75 20.88L13.96 23.43L10.04 23.43L9.25 20.88L7.66 20.23L5.30 21.47L2.53 18.70L3.77 16.34L3.12 14.75L0.57 13.96L0.57 10.04L3.12 9.25L3.77 7.66L2.53 5.30L5.30 2.53L7.66 3.77L9.25 3.12L10.04 0.57L13.96 0.57L14.75 3.12L16.34 3.77L18.70 2.53L21.47 5.30L20.23 7.66ZM18.20 12.00L18.15 12.81L17.99 13.60L17.73 14.37L17.37 15.10L16.92 15.77L16.38 16.38L15.77 16.92L15.10 17.37L14.37 17.73L13.60 17.99L12.81 18.15L12.00 18.20L11.19 18.15L10.40 17.99L9.63 17.73L8.90 17.37L8.23 16.92L7.62 16.38L7.08 15.77L6.63 15.10L6.27 14.37L6.01 13.60L5.85 12.81L5.80 12.00L5.85 11.19L6.01 10.40L6.27 9.63L6.63 8.90L7.08 8.23L7.62 7.62L8.23 7.08L8.90 6.63L9.63 6.27L10.40 6.01L11.19 5.85L12.00 5.80L12.81 5.85L13.60 6.01L14.37 6.27L15.10 6.63L15.77 7.08L16.38 7.62L16.92 8.23L17.37 8.90L17.73 9.63L17.99 10.40L18.15 11.19ZM15.60 12.00L15.57 12.47L15.48 12.93L15.33 13.38L15.12 13.80L14.86 14.19L14.55 14.55L14.19 14.86L13.80 15.12L13.38 15.33L12.93 15.48L12.47 15.57L12.00 15.60L11.53 15.57L11.07 15.48L10.62 15.33L10.20 15.12L9.81 14.86L9.45 14.55L9.14 14.19L8.88 13.80L8.67 13.38L8.52 12.93L8.43 12.47L8.40 12.00L8.43 11.53L8.52 11.07L8.67 10.62L8.88 10.20L9.14 9.81L9.45 9.45L9.81 9.14L10.20 8.88L10.62 8.67L11.07 8.52L11.53 8.43L12.00 8.40L12.47 8.43L12.93 8.52L13.38 8.67L13.80 8.88L14.19 9.14L14.55 9.45L14.86 9.81L15.12 10.20L15.33 10.62L15.48 11.07L15.57 11.53ZM14.00 12.00L13.98 12.26L13.93 12.52L13.85 12.77L13.73 13.00L13.59 13.22L13.41 13.41L13.22 13.59L13.00 13.73L12.77 13.85L12.52 13.93L12.26 13.98L12.00 14.00L11.74 13.98L11.48 13.93L11.23 13.85L11.00 13.73L10.78 13.59L10.59 13.41L10.41 13.22L10.27 13.00L10.15 12.77L10.07 12.52L10.02 12.26L10.00 12.00L10.02 11.74L10.07 11.48L10.15 11.23L10.27 11.00L10.41 10.78L10.59 10.59L10.78 10.41L11.00 10.27L11.23 10.15L11.48 10.07L11.74 10.02L12.00 10.00L12.26 10.02L12.52 10.07L12.77 10.15L13.00 10.27L13.22 10.41L13.41 10.59L13.59 10.78L13.73 11.00L13.85 11.23L13.93 11.48L13.98 11.74Z"} as const;
/** Colour for a power id (or "N" for neutral). */
export const powerInk = (id: string): string => (powerInks as Record<string, string>)[id] ?? powerInks.N;
export const powerColor = (id: string): string => (powerColors as Record<string, string>)[id] ?? powerColors.N;
