// Generates every platform's design tokens from tokens.json. `--check` fails when a generated file is stale (CI).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const t = JSON.parse(readFileSync(join(here, "tokens.json"), "utf8"));
const kebab = (s) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()).replace(/(\d)/, "-$1").replace("--", "-");
const BANNER = "GENERATED from packages/design/tokens.json by `pnpm tokens`. Do not edit.";

const ts = `// ${BANNER}
export const chrome = ${JSON.stringify(t.chrome, null, 2)} as const;
export const powerColors = ${JSON.stringify(t.powers, null, 2)} as const;
export const teamColors = ${JSON.stringify(t.teams, null, 2)} as const;
export const powerInks = ${JSON.stringify(t.powerInk)} as const;
export const fonts = ${JSON.stringify(t.fonts, null, 2)} as const;
export const radius = ${JSON.stringify(t.radius)} as const;
/** Text sizes (px) and the minimum tap target. */
export const typeScale = ${JSON.stringify(Object.fromEntries(Object.entries(t.type).filter(([k]) => k !== "_")))} as const;
/** Move arrows: a dark casing under every line keeps them readable on any terrain. */
export const arrows = ${JSON.stringify(t.arrows)} as const;
/** The currency mark (cog-coin): one even-odd path in a ${t.currency.viewBox}x${t.currency.viewBox} box. */
export const currency = ${JSON.stringify(t.currency)} as const;
/** Colour for a power id (or "N" for neutral). */
export const powerInk = (id: string): string => (powerInks as Record<string, string>)[id] ?? powerInks.N;
export const powerColor = (id: string): string => (powerColors as Record<string, string>)[id] ?? powerColors.N;
`;

const css = `/* ${BANNER} */
:root {
${Object.entries(t.chrome).map(([k, v]) => `  --${kebab(k)}: ${v};`).join("\n")}
${Object.entries(t.powers).map(([k, v]) => `  --power-${k.toLowerCase()}: ${v};`).join("\n")}
${Object.entries(t.teams).map(([k, v]) => `  --team-${k.toLowerCase()}: ${v};`).join("\n")}
  --arrow-casing: ${t.arrows.casing}; --arrow-casing-alpha: ${t.arrows.casingAlpha}; --arrow-width: ${t.arrows.width}; --arrow-casing-width: ${t.arrows.casingWidth};
  --r: ${t.radius.default}px; --r-sm: ${t.radius.small}px;
  --fs-body: ${t.type.body}px; --fs-small: ${t.type.small}px; --fs-micro: ${t.type.micro}px; --target: ${t.type.target}px;
}
`;

const subpaths = t.currency.path.split("Z").filter(Boolean).map((s) => s.slice(1).split("L").map((q) => q.split(" ").map(Number)));
const swift = `// ${BANNER}
import SwiftUI

enum Tokens {
${Object.entries(t.chrome).map(([k, v]) => `    static let ${k} = "${v}"`).join("\n")}
    static let powers: [String: String] = [${Object.entries(t.powers).map(([k, v]) => `"${k}": "${v}"`).join(", ")}]
    static let teams: [String: String] = [${Object.entries(t.teams).map(([k, v]) => `"${k}": "${v}"`).join(", ")}]
    /// Label colour on a button filled with the power colour.
    static let powerInks: [String: String] = [${Object.entries(t.powerInk).map(([k, v]) => `"${k}": "${v}"`).join(", ")}]
    static let arrowCasing = "${t.arrows.casing}"
    static let arrowCasingAlpha: Float = ${t.arrows.casingAlpha}
    static let arrowWidth: Float = ${t.arrows.width}
    static let arrowCasingWidth: Float = ${t.arrows.casingWidth}
    static let fontUI = "${t.fonts.ui}"
    static let fontSerif = "${t.fonts.serif}"
    static let fontCaps = "${t.fonts.caps}"
    /// Text sizes (pt) and the minimum tap target, shared with the web.
    static let textBody: CGFloat = ${t.type.body}
    static let textSmall: CGFloat = ${t.type.small}
    static let textMicro: CGFloat = ${t.type.micro}
    static let minTarget: CGFloat = ${t.type.target}
    static let radius: CGFloat = ${t.radius.default}
    static let radiusSmall: CGFloat = ${t.radius.small}
    /// Currency mark (${t.currency.name}), polygons in a ${t.currency.viewBox}-unit box, filled even-odd.
    static let currencyBox: CGFloat = ${t.currency.viewBox}
    static let currencyPolys: [[CGPoint]] = [
${subpaths.map((s) => "        [" + s.map(([x, y]) => `CGPoint(x: ${x}, y: ${y})`).join(", ") + "]").join(",\n")}
    ]
}
`;

const out = [
  [join(here, "src/tokens.ts"), ts],
  [join(here, "src/tokens.css"), css],
  [join(here, "../../apps/ios/IronTide/Sources/UI/Tokens.swift"), swift],
];
let stale = 0;
for (const [p, body] of out) {
  if (process.argv.includes("--check")) {
    if (!existsSync(p) || readFileSync(p, "utf8") !== body) { console.error("stale: " + p); stale++; }
  } else writeFileSync(p, body);
}
if (stale) { console.error("Run `pnpm tokens` and commit the result."); process.exit(1); }
