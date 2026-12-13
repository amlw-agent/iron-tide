// Records the scenario files in ./scenarios by letting the engine's bots play. Re-run only when a rules change is
// INTENDED to change game outcomes; commit the new files together with that change and say so in the PR.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const esbuild = createRequire(createRequire(join(here, "../../apps/web/package.json")).resolve("vite"))("esbuild");
const outfile = join(mkdtempSync(join(tmpdir(), "rec-")), "record.mjs");
await esbuild.build({
  entryPoints: [join(here, "src/record.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error",
  alias: { "@game/engine": join(here, "../engine/src/index.ts") }, banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
await import(outfile);
