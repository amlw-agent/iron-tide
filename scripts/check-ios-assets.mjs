// Fails when apps/ios/IronTide/Resources/Generated is stale: rebuilds it and compares with what was there.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const dir = "apps/ios/IronTide/Resources/Generated";
const sums = (d = dir, o = {}) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? sums(p, o) : (o[p] = createHash("sha1").update(readFileSync(p)).digest("hex")); } return o; };
const before = sums();
execFileSync("node", ["apps/ios/scripts/build-assets.mjs"], { stdio: "inherit" });
const after = sums();
const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]);
if (changed.length) { console.error("::error::iOS generated assets are stale. Run `pnpm ios:assets` and commit:\n" + changed.join("\n")); process.exit(1); }
console.log("iOS generated assets are current");
