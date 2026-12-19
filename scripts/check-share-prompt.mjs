// Accessibility check of the web "Share finished local games?" prompt (apps/web/src/SoloSharing.tsx): a real modal dialog,
// focus moves in, Tab and Shift-Tab stay inside, both answers look the same, Escape is neither answer, nothing uploads.
// Usage from the repo root: node scripts/check-share-prompt.mjs   (CHROMIUM_PATH=<an installed Chromium> if Playwright's
// pinned build isn't downloaded, e.g. ~/Library/Caches/ms-playwright/chromium_headless_shell-1243/.../chrome-headless-shell)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { join } from "node:path";

const ROOT = process.cwd();
const WEB = join(ROOT, "apps/web");
const PORT = 5199;
const vite = spawn("node_modules/.bin/vite", ["--port", String(PORT), "--strictPort"], { cwd: WEB, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, fail) => { vite.stdout.on("data", (d) => { if (String(d).includes("Local")) ok(); }); vite.on("exit", fail); setTimeout(ok, 15000); });
const base = `http://localhost:${PORT}/`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"} ${what}`); if (!ok) failed++; };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const uploads = [];
  page.on("request", (r) => { if (r.url().includes("/telemetry/")) uploads.push(r.url()); });
  await page.addInitScript(() => { try { localStorage.setItem("ironTide.watch3d", "0"); } catch {} });
  await page.goto(base, { waitUntil: "networkidle" });

  // the setup screen's switch: labelled, a switch, off while not chosen, with its state described
  const sw = page.getByRole("switch", { name: "Share finished local games" });
  check(await sw.count() === 1, "setup screen has one switch named 'Share finished local games'");
  check(!(await sw.isChecked()), "switch is off before any choice");
  const desc = await sw.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent);
  check(desc.startsWith("Not chosen yet"), `switch is described: "${desc.slice(0, 50)}…"`);

  // a finished solo war in the save
  await page.evaluate(async (engine) => {
    const { newGame, POWERS } = await import(engine);
    const controllers = Object.fromEntries(POWERS.map((p) => [p, p === "G" ? "human" : "bot"]));
    const game = { ...newGame(5, {}), winner: "Axis", winReason: "Test win" };
    localStorage.setItem("ironTide.save.v1", JSON.stringify({ id: "wtest5", game, history: [], acts: [], controllers, seed: 5, toggles: {}, startControllers: controllers, log: [], logOk: true, rev: 3 }));
  }, `/@fs${join(ROOT, "packages/engine/src/index.ts")}`);
  await page.reload({ waitUntil: "networkidle" });
  check(await page.getByRole("dialog", { name: "Share finished local games?" }).count() === 0, "no prompt over the war report");
  await page.getByRole("button", { name: "← Back to the map" }).click();

  const dlg = page.getByRole("dialog", { name: "Share finished local games?" });
  await dlg.waitFor({ timeout: 5000 });
  check(await dlg.getAttribute("aria-modal") === "true", "dialog is aria-modal");
  check((await dlg.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)).includes("No chat, name or email"), "dialog is described by its text");
  check((await dlg.textContent()).includes("The war that just ended: Germany, Axis won in round 1"), "the question names the war it is about");
  check(await dlg.evaluate((el) => document.activeElement === el), "focus moved into the dialog (onto the dialog itself, neither button)");
  const share = dlg.getByRole("button", { name: "Share", exact: true }), dont = dlg.getByRole("button", { name: "Don't share" });
  check(await share.count() === 1 && await dont.count() === 1, "both buttons present and labelled");
  const look = (b) => b.evaluate((el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return [s.backgroundColor, s.color, s.fontWeight, s.fontSize, s.borderColor, Math.round(r.width), Math.round(r.height), el.className].join("|"); });
  const [ls, ld] = [await look(share), await look(dont)];
  check(ls === ld, `Share and Don't share look the same (${ls})`);

  const active = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  await page.keyboard.press("Tab"); const t1 = await active();
  await page.keyboard.press("Tab"); const t2 = await active();
  await page.keyboard.press("Tab"); const t3 = await active();
  await page.keyboard.press("Tab"); const t4 = await active();
  check(t1 === "Share" && t2 === "Don't share" && t3 === "Privacy policy" && t4 === "Share", `Tab cycles inside: ${[t1, t2, t3, t4].join(" → ")}`);
  await page.keyboard.press("Shift+Tab"); const s1 = await active();
  await page.keyboard.press("Shift+Tab"); const s2 = await active();
  check(s1 === "Privacy policy" && s2 === "Don't share", `Shift+Tab cycles inside: ${s1} → ${s2}`);
  check(await page.evaluate(() => document.querySelector('[role="dialog"][aria-modal="true"]').contains(document.activeElement)), "focus stays in the dialog");

  await page.keyboard.press("Escape");
  check(await dlg.count() === 0, "Escape closes the prompt");
  const st = await page.evaluate(() => [localStorage.getItem("ironTide.soloSharing"), JSON.parse(localStorage.getItem("ironTide.soloShareWars") ?? "{}").wtest5]);
  check(st[0] === null && st[1] === "ask", `Escape is neither answer: choice=${st[0]}, war=${st[1]}`);
  const again = page.getByRole("button", { name: "Choose for this war" });
  check((await page.locator(".soloreminder").textContent()).includes("Germany, Axis won in round 1"), "the reminder names the war");
  check(await again.count() === 1, "the finished war's panel offers the question again");
  await again.click();
  await dlg.waitFor({ timeout: 3000 });
  await dont.click();
  const st2 = await page.evaluate(() => [localStorage.getItem("ironTide.soloSharing"), JSON.parse(localStorage.getItem("ironTide.soloShareWars") ?? "{}").wtest5, localStorage.getItem("ironTide.installId")]);
  check(st2[0] === "dont" && st2[1] === "never" && st2[2] === null, `Don't share recorded: ${st2.join(", ")}`);
  check(await dlg.count() === 0 && await again.count() === 0, "prompt and reminder gone after answering");
  check(uploads.length === 0, `nothing uploaded (${uploads.length} requests)`);
} finally {
  await browser.close();
  vite.kill();
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
