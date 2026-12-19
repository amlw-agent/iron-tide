// Accessibility check of the web "Share finished local games?" prompt (apps/web/src/SoloSharing.tsx): a real modal dialog,
// focus moves in, Tab and Shift-Tab stay inside, the page behind is inert (no control outside the dialog is reachable by
// keyboard or in the accessibility tree), both answers look the same, Escape is neither answer, nothing uploads, and
// focus returns afterwards. A second run checks per-war consent with the inert prompt: Escape, then the generic Settings
// switch on, sends nothing for the put-off war; Share on that war's own question then sends it exactly once.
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
// Controls outside the open dialog that the keyboard or a screen reader could still reach (none while it is modal).
const reachableOutside = (page) => page.evaluate(() => {
  const d = document.querySelector('[role="dialog"][aria-modal="true"]');
  const sel = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
  return Array.from(document.querySelectorAll(sel)).filter((el) => !d.contains(el) && !el.closest("[inert]") && !el.closest('[aria-hidden="true"]'))
    .map((el) => el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30) || el.tagName);
});
// The controls a screen reader can reach, from Chromium's own accessibility tree (CDP), which leaves out inert content
// (Playwright's aria snapshot does not). Returns their names; while the prompt is open they must all be the dialog's.
const CONTROL = new Set(["button", "link", "switch", "checkbox", "combobox", "textbox", "slider", "menuitem", "DisclosureTriangle", "tab", "radio", "spinbutton"]);
async function screenReaderControls(page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  return nodes.filter((n) => !n.ignored && CONTROL.has(n.role?.value)).map((n) => `${n.role.value} "${n.name?.value ?? ""}"`);
}
const seedWar = (page, id) => page.evaluate(async ([engine, id]) => {
  const { newGame, POWERS } = await import(engine);
  const controllers = Object.fromEntries(POWERS.map((p) => [p, p === "G" ? "human" : "bot"]));
  const game = { ...newGame(5, {}), winner: "Axis", winReason: "Test win" };
  localStorage.setItem("ironTide.save.v1", JSON.stringify({ id, game, history: [], acts: [], controllers, seed: 5, toggles: {}, startControllers: controllers, log: [], logOk: true, rev: 3 }));
}, [`/@fs${join(ROOT, "packages/engine/src/index.ts")}`, id]);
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
  check((await dlg.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)).includes("This war: sent only if you choose Share."), "dialog is described by the war and its two scope lines");
  check((await dlg.textContent()).includes("Future local games: follow your choice"), "the scope line for later games is shown");
  check((await dlg.textContent()).includes("The war that just ended: Germany, Axis won in round 1"), "the question names the war it is about");
  check(await dlg.evaluate((el) => document.activeElement === el), "focus moved into the dialog (onto the dialog itself, neither button)");
  const behind = await reachableOutside(page);
  check(behind.length === 0, `the page behind is inert: ${behind.length} controls outside the dialog reachable${behind.length ? ` (${behind.slice(0, 6).join(", ")})` : ""}`);
  const srCtl = await screenReaderControls(page);
  const mine = ['button "Share"', `button "Don't share"`, 'link "Privacy policy"'];
  check(srCtl.length >= 4 && mine.every((c) => srCtl.includes(c)) && srCtl.every((c) => mine.includes(c) || /details/i.test(c)),
    `Chromium's accessibility tree lists only the dialog's controls: ${srCtl.join(", ")}`);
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
  await page.keyboard.press("Tab"); const t5 = await active();
  check(t1 === "Share" && t2 === "Don't share" && t3 === "Show details" && t4 === "Privacy policy" && t5 === "Share", `Tab cycles inside: ${[t1, t2, t3, t4, t5].join(" → ")}`);
  await page.keyboard.press("Shift+Tab"); const s1 = await active();
  await page.keyboard.press("Shift+Tab"); const s2 = await active();
  check(s1 === "Privacy policy" && s2 === "Show details", `Shift+Tab cycles inside: ${s1} → ${s2}`);
  const sum = dlg.locator("summary");
  check(await sum.getAttribute("aria-expanded") === "false" && await sum.getAttribute("aria-controls") === await dlg.locator("details p").getAttribute("id"), "the details control says it is closed and what it controls");
  await page.keyboard.press("Enter"); // open from the keyboard
  check(await dlg.evaluate((el) => el.querySelector("details").open && el.querySelector("details p").textContent.includes("No chat, name or email")), "Enter opens the details, which hold the full text");
  await page.waitForFunction((v) => document.querySelector(".soloprompt summary")?.getAttribute("aria-expanded") === v, "true", { timeout: 2000 }).catch(() => {}); // the toggle event comes a moment later
  check(await sum.getAttribute("aria-expanded") === "true" && (await sum.textContent()).trim() === "Hide details", "aria-expanded and the label follow it (Hide details)");
  check(await dlg.evaluate((el) => getComputedStyle(el.querySelector("summary .chev")).transform !== "none"), "the chevron turns when open");
  await page.keyboard.press(" "); // Space closes it again
  await page.waitForFunction((v) => document.querySelector(".soloprompt summary")?.getAttribute("aria-expanded") === v, "false", { timeout: 2000 }).catch(() => {}); // the toggle event comes a moment later
  check(await sum.getAttribute("aria-expanded") === "false" && (await sum.textContent()).trim() === "Show details", "Space closes it (Show details)");
  await page.keyboard.press("Enter");
  // legible at phone width: body-size text and at least 4.5:1 contrast for every text part
  await page.setViewportSize({ width: 400, height: 800 });
  const legible = await dlg.evaluate((el) => {
    const lum = (c) => { const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bg = lum(getComputedStyle(el).backgroundColor);
    return [".soloprompt-war", ".soloprompt-scope", ".soloprompt-details p", ".soloprompt-details summary", ".soloprompt-link"].map((q) => {
      const n = el.querySelector(q), s = getComputedStyle(n), f = lum(s.color);
      return { q, size: parseFloat(s.fontSize), ratio: Math.round(((Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05)) * 10) / 10, lh: parseFloat(s.lineHeight) / parseFloat(s.fontSize), h: n.getBoundingClientRect().height };
    });
  });
  const dp = legible.find((x) => x.q === ".soloprompt-details p"), ds = legible.find((x) => x.q === ".soloprompt-details summary");
  check(dp.ratio >= 7 && dp.lh >= 1.5, `details text at 7:1 or more with line height 1.5 or more (${dp.ratio}:1, ${dp.lh.toFixed(2)})`);
  check(ds.h >= 44, `details control is a 44 px target (${Math.round(ds.h)} px)`);
  check(legible.every((x) => x.size >= 15 && x.ratio >= 4.5), `body-size text with 4.5:1 or more at 400 px: ${legible.map((x) => `${x.q} ${x.size}px ${x.ratio}:1`).join(", ")}`);
  check(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth), "no sideways overflow at 400 px");
  const [ls4, ld4] = [await look(share), await look(dont)];
  check(ls4 === ld4, "both answers still look the same at 400 px");
  check(await page.evaluate(() => document.querySelector('[role="dialog"][aria-modal="true"]').contains(document.activeElement)), "focus stays in the dialog");

  await page.keyboard.press("Escape");
  check(await dlg.count() === 0, "Escape closes the prompt");
  check(await page.evaluate(() => document.querySelectorAll("[inert]").length) === 0, "closing releases the page (nothing left inert)");
  check(await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body && !document.activeElement.closest(".soloprompt")), `focus returns to the page: ${await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.trim().slice(0, 30) || document.activeElement?.tagName)}`);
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

  // Per-war consent with the inert prompt: put off (Escape), then the generic switch on, then that war's own question.
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p2 = await ctx2.newPage();
  const sent = [];
  await p2.route("**/telemetry/**", (route) => { sent.push(route.request().url()); route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }); });
  await p2.addInitScript(() => { try { localStorage.setItem("ironTide.watch3d", "0"); } catch {} });
  await p2.goto(base, { waitUntil: "networkidle" });
  await seedWar(p2, "wtest6");
  await p2.reload({ waitUntil: "networkidle" });
  await p2.getByRole("button", { name: "← Back to the map" }).click();
  const q1 = p2.getByRole("dialog", { name: "Share finished local games?" });
  await q1.waitFor({ timeout: 5000 });
  check((await reachableOutside(p2)).length === 0, "consent run: the page behind the first question is inert");
  await p2.keyboard.press("Escape");
  const wars2 = () => p2.evaluate(() => [localStorage.getItem("ironTide.soloSharing"), JSON.parse(localStorage.getItem("ironTide.soloShareWars") ?? "{}").wtest6]);
  check(JSON.stringify(await wars2()) === JSON.stringify([null, "ask"]), `consent run: Escape is neither answer (${await wars2()})`);
  // the generic switch in the game's settings drawer (Players, rulebook, new game)
  const more = p2.getByRole("button", { name: "More" });
  if (await more.isVisible()) { await more.click(); await p2.getByRole("menuitem", { name: /Players, rulebook, new game/ }).click(); }
  else await p2.getByRole("button", { name: "Settings and new game" }).click();
  const sw2 = p2.getByRole("switch", { name: "Share finished local games" });
  await sw2.check();
  await p2.keyboard.press("Escape"); // close the drawer
  await p2.waitForTimeout(1500);
  const afterGeneric = await wars2();
  check(afterGeneric[0] === "share" && afterGeneric[1] === "ask" && sent.length === 0, `consent run: a generic Share doesn't release the put-off war (choice=${afterGeneric[0]}, war=${afterGeneric[1]}, ${sent.length} uploads)`);
  await p2.getByRole("button", { name: "Choose for this war" }).click();
  const q2 = p2.getByRole("dialog", { name: "Share this war?" });
  await q2.waitFor({ timeout: 3000 });
  const behind2 = await reachableOutside(p2);
  check(behind2.length === 0, `consent run: the page behind "Share this war?" is inert (${behind2.length} reachable)`);
  await q2.getByRole("button", { name: "Share this war", exact: true }).click();
  await p2.waitForFunction(() => JSON.parse(localStorage.getItem("ironTide.soloShareWars") ?? "{}").wtest6 === "done", null, { timeout: 8000 }).catch(() => {});
  await p2.waitForTimeout(1500);
  const end2 = await wars2();
  check(end2[0] === "share" && end2[1] === "done" && sent.length === 1, `consent run: Share on the war's own question sends it exactly once (war=${end2[1]}, ${sent.length} uploads)`);
  await ctx2.close();
} finally {
  await browser.close();
  vite.kill();
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
