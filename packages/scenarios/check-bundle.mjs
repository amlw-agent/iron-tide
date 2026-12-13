// Replays every scenario through the iOS engine bundle (apps/ios/.../engine.js) with Node. This is the same script the
// app runs in JavaScriptCore; on a Linux runner it proves the bundle is current and the scenarios pass through the bridge.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const ctx = vm.createContext({ console });
// JavaScriptCore has no structuredClone: the app installs this same shim (EngineHost.swift) before loading the bundle.
vm.runInContext(`function structuredClone(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) { const a = new Array(v.length); for (let i = 0; i < v.length; i++) a[i] = structuredClone(v[i]); return a; }
  const o = {}; for (const k in v) { const x = v[k]; if (x !== undefined) o[k] = structuredClone(x); } return o;
}`, ctx);
vm.runInContext(readFileSync(join(here, "../../apps/ios/IronTide/Resources/Generated/engine.js"), "utf8"), ctx);
const dir = join(here, "scenarios");
let n = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const text = readFileSync(join(dir, f), "utf8");
  const sc = JSON.parse(text);
  const out = JSON.parse(vm.runInContext(`IronTide.dispatch(${JSON.stringify(JSON.stringify({ kind: "scenario", scenario: sc }))})`, ctx));
  assert.equal(out.error, null, f);
  assert.deepEqual(out.summary, sc.expect.summary, f + " summary");
  assert.deepEqual(out.checkpoints, sc.expect.checkpoints, f + " digests");
  n++;
}
console.log(`iOS engine bundle reproduces ${n} scenarios`);
