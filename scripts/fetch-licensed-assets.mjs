// Copies the paid art from the private johntylernyc/iron-tide-assets repo into the git-ignored places the builds look.
// Nothing fetched here may be committed to this public repo. Without access (public clones, CI without the
// ASSETS_TOKEN secret) it says so and succeeds: the builds then use the free models.
//   pnpm assets:fetch
import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = process.env.ASSETS_REPO || "https://github.com/johntylernyc/iron-tide-assets.git";
const dir = join(root, ".licensed-assets");
const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
// CI passes a read-only token; it goes through the environment so it never appears in a command line or a saved remote
if (process.env.ASSETS_TOKEN) Object.assign(env, {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
  GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${process.env.ASSETS_TOKEN}`).toString("base64")}`,
});
const git = (...args) => execFileSync("git", args, { env, stdio: ["ignore", "ignore", "pipe"] });

try {
  if (existsSync(join(dir, ".git"))) git("-C", dir, "pull", "-q", "--ff-only");
  else git("clone", "-q", "--depth", "1", repo, dir);
} catch {
  console.log(existsSync(join(dir, ".git")) ? "licensed assets: could not update, using the copy already here" : "licensed assets: no access, building with the free models");
}

for (const [from, to] of [["web-public", "apps/web/public"], ["ios", "apps/ios/IronTide/Resources/Licensed"]]) {
  if (!existsSync(join(dir, from))) continue;
  cpSync(join(dir, from), join(root, to), { recursive: true });
  console.log(`licensed assets: ${from} -> ${to}`);
}
