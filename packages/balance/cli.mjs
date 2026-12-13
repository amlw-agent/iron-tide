// Balance harness: bundles the TypeScript once (so editing the engine mid-run cannot change a batch), then runs it.
//   node cli.mjs run [--games 1000] [--label name] [--research] [--variant file.json] [--workers N] [--bots new:old]
//   node cli.mjs report [runId ...]
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const esbuild = createRequire(createRequire(join(here, "../../apps/web/package.json")).resolve("vite"))("esbuild");
const dir = mkdtempSync(join(tmpdir(), "balance-"));
const outfile = join(dir, "main.mjs");
await esbuild.build({
  entryPoints: [join(here, "src/main.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error",
  alias: { "@game/engine": join(here, "../engine/src/index.ts") },
});
process.env.BALANCE_ROOT ??= join(here, "../..");
const { main } = await import(outfile);
try { await main(process.argv.slice(2), outfile); } finally { rmSync(dir, { recursive: true, force: true }); }
