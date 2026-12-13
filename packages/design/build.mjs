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
export const fonts = ${JSON.stringify(t.fonts, null, 2)} as const;
export const radius = ${JSON.stringify(t.radius)} as const;
/** Colour for a power id (or "N" for neutral). */
export const powerColor = (id: string): string => (powerColors as Record<string, string>)[id] ?? powerColors.N;
`;

const css = `/* ${BANNER} */
:root {
${Object.entries(t.chrome).map(([k, v]) => `  --${kebab(k)}: ${v};`).join("\n")}
${Object.entries(t.powers).map(([k, v]) => `  --power-${k.toLowerCase()}: ${v};`).join("\n")}
  --r: ${t.radius.default}px; --r-sm: ${t.radius.small}px;
}
`;

const swift = `// ${BANNER}
import SwiftUI

enum Tokens {
${Object.entries(t.chrome).map(([k, v]) => `    static let ${k} = "${v}"`).join("\n")}
    static let powers: [String: String] = [${Object.entries(t.powers).map(([k, v]) => `"${k}": "${v}"`).join(", ")}]
    static let fontUI = "${t.fonts.ui}"
    static let fontSerif = "${t.fonts.serif}"
    static let fontCaps = "${t.fonts.caps}"
    static let radius: CGFloat = ${t.radius.default}
    static let radiusSmall: CGFloat = ${t.radius.small}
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
