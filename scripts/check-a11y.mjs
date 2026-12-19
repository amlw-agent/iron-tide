// Keyboard and screen-reader checks on the built web app, at a phone width and a desktop width.
// Usage: pnpm --filter @game/web build && CHROMIUM_PATH=… node scripts/check-a11y.mjs [baseUrl]
// - every dialog: focus moves in, Tab / Shift-Tab stay inside, the page behind is inert, Escape closes, focus returns, aria wiring
// - a keyboard-only move and attack, from choosing a territory to the order in the saved game
// - the map: a fast drag and fling keeps the world in view; Recentre restores the fit
// - axe-core, when a copy is found (AXE_PATH, or node_modules/axe-core): violations are listed, serious/critical ones fail
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const dist = process.env.DIST ?? join(process.cwd(), "apps/web/dist");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".bin": "application/octet-stream", ".svg": "image/svg+xml" };
let server, base = process.argv[2];
if (!base) {
  server = createServer((req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    let f = join(dist, p);
    if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }); res.end(readFileSync(f));
  }).listen(0);
  base = `http://localhost:${server.address().port}/`;
}
const AXE = [process.env.AXE_PATH, join(process.cwd(), "node_modules/axe-core/axe.min.js")].find((p) => p && existsSync(p));

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) passed++; else { failed++; console.log(`  ✗ ${what}`); } };

/** Where focus is: inside which dialog, which element, and whether it sits in an inert part of the page. */
const focusInfo = (page) => page.evaluate(() => {
  const a = document.activeElement, d = a?.closest('[role="dialog"],[role="alertdialog"]');
  return { dialog: d ? (document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent ?? d.getAttribute("aria-label")) : null, inert: !!a?.closest("[inert]"),
    text: (a?.getAttribute("aria-label") || a?.textContent || a?.tagName || "").trim().slice(0, 60) };
});
const dialogAria = (page) => page.evaluate(() => [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map((d) => ({
  modal: d.getAttribute("aria-modal"), label: document.getElementById(d.getAttribute("aria-labelledby") ?? "")?.textContent?.trim() || d.getAttribute("aria-label") })));

/** Open a dialog with `open` (keyboard), then check it. `trigger` is the locator focus must come back to. */
async function checkDialog(page, name, { open, trigger, modal = true, title }) {
  await open();
  await page.waitForTimeout(150);
  let f = await focusInfo(page);
  ok(f.dialog && (!title || f.dialog.includes(title)), `${name}: focus moves into the dialog (got ${JSON.stringify(f)})`);
  const aria = (await dialogAria(page)).find((d) => !title || d.label?.includes(title));
  ok(aria && aria.label, `${name}: has an accessible name (aria-labelledby)`);
  if (modal) {
    ok(aria?.modal === "true", `${name}: aria-modal="true"`);
    for (const back of [false, true]) for (let i = 0; i < 14; i++) {
      await page.keyboard.press(back ? "Shift+Tab" : "Tab");
      f = await focusInfo(page);
      if (!f.dialog || f.inert) { ok(false, `${name}: ${back ? "Shift-Tab" : "Tab"} #${i + 1} left the dialog (focus on ${f.text})`); break; }
    }
    passed++;
    // every part of the page behind it (not just the first found): the setup list, the map, the header (top bar) and the
    // panel, unless the part holds the dialog itself
    const behind = await page.evaluate(() => {
      const open = [...document.querySelectorAll('[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')];
      return [...document.querySelectorAll(".setup select, .map, header.top, .panel")]
        .filter((s) => !open.some((d) => s.contains(d))).filter((s) => !s.closest("[inert]")).map((s) => s.className || s.tagName);
    });
    ok(!behind.length, `${name}: the page behind is inert (not inert: ${behind.join(", ")})`);
    const header = await page.evaluate(() => [...document.querySelectorAll("header.top button")].filter((b) => !b.closest("[inert]")).length);
    ok(header === 0, `${name}: no header button is reachable behind it (${header} reachable)`);
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  const still = (await dialogAria(page)).some((d) => !title || d.label?.includes(title));
  ok(!still, `${name}: Escape closes it`);
  if (trigger) ok(await trigger.evaluate((el) => el === document.activeElement), `${name}: focus returns to the control that opened it (now on ${(await focusInfo(page)).text})`);
}
const press = async (loc, key = "Enter") => { await loc.focus(); await loc.press(key); };
const announced = (page) => page.locator('[data-testid="announcer"]').innerText();
const save = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("ironTide.save.v1") ?? "null"));

/** The world's rows on screen against the map's box (from the SVG's laid-out size and its "meet" fit). */
const worldRows = (page) => page.evaluate(() => {
  const svg = document.querySelector(".mapsvg"), m = document.querySelector(".map").getBoundingClientRect(), r = svg.getBoundingClientRect();
  const [, , W, H] = svg.getAttribute("viewBox").split(" ").map(Number), s = Math.min(r.width / W, r.height / H);
  const top = r.top + (r.height - s * H) / 2, bottom = top + s * H;
  return { top: top - m.top, bottom: bottom - m.top, h: m.height, cover: (Math.min(m.bottom, bottom) - Math.max(m.top, top)) / Math.min(m.height, bottom - top) };
});

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : { args: ["--no-sandbox"] });
for (const vp of [{ width: 400, height: 800 }, { width: 1440, height: 900 }]) {
  console.log(`\n${vp.width}×${vp.height}`);
  const narrow = vp.width <= 800;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => { try { localStorage.setItem("ironTide.watch3d", "0"); } catch { /* */ } });
  await page.goto(base, { waitUntil: "networkidle" });

  // About / AI use (John's report: Tab reached Japan's selector behind it, Escape did nothing)
  const about = page.getByRole("button", { name: "About and AI use" });
  await checkDialog(page, "About / AI use", { open: () => press(about), trigger: about, title: "About this game" });

  // a local hotseat game, then the research and purchase phases with their confirmations
  await press(page.getByRole("button", { name: "Hotseat (all human)" }));
  await press(page.getByRole("button", { name: /^Start (new )?game$/ }));
  await page.waitForSelector(".map");
  const skip = page.getByRole("button", { name: "Skip", exact: true });
  if (await skip.count()) {
    await press(skip);
    await page.waitForTimeout(150);
    if (await page.locator('[role="alertdialog"]').count()) {
      ok(await page.evaluate(() => !!document.querySelector("header.top")?.closest("[inert]")), "research move-on confirmation: the header behind it is inert");
      await press(page.locator('[role="alertdialog"] .primary'));
    }
  }
  const research = page.locator(".rbox[role=dialog]");
  if (await research.count()) {
    ok(await page.evaluate(() => !!document.querySelector("header.top")?.closest("[inert]")), "research result: the header behind it is inert");
    await page.keyboard.press("Escape");
  }
  const done = page.getByRole("button", { name: "Done buying" });
  await done.waitFor();
  await checkDialog(page, "Confirm before moving on (ConfirmAdvance)", { open: () => press(done), trigger: done, title: "" });
  await press(done); await page.waitForTimeout(150);
  ok((await focusInfo(page)).text === "Go back", "ConfirmAdvance: focus starts on Go back (the safe choice)");
  await press(page.locator('[role="alertdialog"] .primary'));
  await page.waitForSelector(".route");

  // settings drawer (modal), war report (modal), diary (non-modal), from the header (the More menu on narrow screens)
  const viaMenu = async (item, wideName) => {
    if (!(await page.getByRole("button", { name: "More" }).isVisible())) { const b = page.locator(`.menu button:has-text("${wideName}"), .menu button[aria-label="${wideName}"]`).first(); return { open: () => press(b), trigger: b }; }
    const more = page.getByRole("button", { name: "More" });
    return { trigger: more, open: async () => {
      await press(more); await page.waitForTimeout(80);
      for (let i = 0; i < 6; i++) { const t = await page.evaluate(() => document.activeElement?.textContent); if (t === item) break; await page.keyboard.press("ArrowDown"); }
      await page.keyboard.press("Enter");
    } };
  };
  await checkDialog(page, "Settings drawer", { ...(await viaMenu("Players, rulebook, new game", "Settings and new game")), title: "Players" });
  await checkDialog(page, "War report drawer", { ...(await viaMenu("War report", "Report")), title: "War report" });
  await checkDialog(page, "War diary (non-modal)", { ...(await viaMenu("War diary", "Diary")), title: "War diary", modal: false });

  // keyboard-only move: Next territory → pick one infantry → Move to → order in the saved game
  const next = page.getByRole("button", { name: "Next territory with units to move" });
  let picked = false;
  for (let i = 0; i < 14 && !picked; i++) {
    await press(next);
    const more = page.locator('.panel button[aria-label="Pick one more Infantry"]');
    if (await more.count() && await more.first().isEnabled()) { await press(more.first()); picked = true; }
  }
  ok(picked, "move route: Next reaches a territory with infantry, picked by keyboard");
  await page.waitForTimeout(100);
  ok(/^1 infantry picked/.test(await announced(page)), `move route: "1 infantry picked" is announced (got "${await announced(page)}")`);
  ok(await page.locator(".panel.open, .panel").first().isVisible(), "move route: the panel stays open while picking by keyboard");
  const from = (await save(page))?.game?.units?.length;
  const moveRow = page.locator(".panel .destlist button:not([data-attack])").first();
  const to = await moveRow.getAttribute("data-id");
  const before = (await save(page)).game.units.filter((u) => u.loc === to && u.owner === "J" && u.type === "infantry").length;
  await press(moveRow);
  await page.waitForTimeout(250);
  const after = (await save(page)).game.units.filter((u) => u.loc === to && u.owner === "J" && u.type === "infantry").length;
  ok(after === before + 1 && from, `move route: the move happened (infantry in ${to}: ${before} → ${after})`);
  ok(/^Moved 1 infantry to /.test(await announced(page)), `move route: the move is announced (got "${await announced(page)}")`);
  ok((await focusInfo(page)).text.startsWith("Next territory"), `move route: focus goes back to Next (on ${(await focusInfo(page)).text})`);

  // keyboard-only attack: pick, choose an attack row, the attack card takes focus, Confirm attack
  let attackRow = null;
  for (let i = 0; i < 14 && !attackRow; i++) {
    await press(next);
    const more = page.locator('.panel button[aria-label="Pick one more Infantry"]');
    if (!(await more.count()) || !(await more.first().isEnabled())) continue;
    await press(more.first()); await page.waitForTimeout(80);
    const a = page.locator(".panel .destlist button[data-attack]").first();
    if (await a.count()) attackRow = a; else await page.keyboard.press("Escape");
  }
  ok(!!attackRow, "move route: an attack destination is offered and marked");
  if (attackRow) {
    const target = await attackRow.getAttribute("data-id");
    ok(/^Attack .+% to win/.test(await attackRow.getAttribute("aria-label")), `move route: the attack row says its odds (${await attackRow.getAttribute("aria-label")})`);
    await press(attackRow); await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.activeElement?.matches(".plan h3")), "attack card: focus moves to its heading");
    await press(page.locator(".panel .plan").getByRole("button", { name: "Cancel" }));
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => !!document.activeElement?.closest(".destlist")), "attack card: Cancel returns focus to the destination list");
    await press(page.locator(`.panel .destlist button[data-id="${target}"]`)); await page.waitForTimeout(200);
    await press(page.locator(".panel .plan").getByRole("button", { name: "Confirm attack" })); await page.waitForTimeout(300);
    const g = (await save(page)).game;
    ok(g.units.some((u) => u.loc === target && u.owner === "J"), `attack: Japanese units now stand in ${target}`);
    ok((await announced(page)).startsWith("Attack on "), `attack: announced (got "${await announced(page)}")`);
  }

  // map: a fast drag and fling must leave the world in view; Recentre restores the fit
  if (narrow) {
    const s0 = await page.locator(".panel.open").count();
    if (s0) await page.locator(".grab").click();
    await page.waitForTimeout(400);
  }
  const re = page.getByRole("button", { name: "Recentre map" });
  await press(re); await page.waitForTimeout(400);
  const fit = await worldRows(page);
  const m = await page.locator(".map").boundingBox();
  const cx = m.x + m.width / 2, cy = m.y + m.height * 0.3;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 6; i++) { await page.mouse.move(cx, cy + i * 40); await page.waitForTimeout(8); }
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const flung = await worldRows(page);
  ok(flung.cover > 0.95, `map: after a fast 240 px drag and fling the world still fills the view (${Math.round(flung.cover * 100)}%, top ${Math.round(flung.top)})`);
  await press(re); await page.waitForTimeout(400);
  const back = await worldRows(page);
  ok(Math.abs(back.top - fit.top) < 2 && Math.abs(back.bottom - fit.bottom) < 2, `map: Recentre restores the fit (${Math.round(back.top)}..${Math.round(back.bottom)} vs ${Math.round(fit.top)}..${Math.round(fit.bottom)})`);
  await page.locator(".map").focus(); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("0"); await page.waitForTimeout(400);
  const k0 = await worldRows(page);
  ok(Math.abs(k0.top - fit.top) < 2, "map: the 0 key recentres too");

  if (AXE) {
    await page.addScriptTag({ path: AXE });
    const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, at: v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(" | ") })));
    if (process.env.AXE_DETAIL) for (const v of r) console.log(`    ${v.id}: ${v.at}`);
    console.log(`  axe-core: ${r.length ? r.map((v) => `${v.id} (${v.impact}, ${v.n})`).join(", ") : "no violations"}`);
    ok(!r.some((v) => v.impact === "critical"), "axe-core: no critical violations in the game screen");
  }
  // the battle window opens by itself in the combat phase: modal, Escape closes it, Open battle reopens it with focus back there
  const toCombat = page.locator(".panel").getByRole("button", { name: "Go to combat" }).first();
  if (await toCombat.count()) {
    await press(toCombat); await page.waitForTimeout(200);
    if (await page.locator('[role="alertdialog"]').count()) await press(page.locator('[role="alertdialog"] .primary'));
    await page.waitForTimeout(300);
    ok(((await focusInfo(page)).dialog ?? "").startsWith("Battle for"), `battle window: focus is inside when it opens (${JSON.stringify(await focusInfo(page))})`);
    await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    const reopen = page.locator(".panel").getByRole("button", { name: "Open battle" }).first();
    ok(await reopen.count() > 0, "battle window: Escape closes it (the battle stays pending)");
    if (await reopen.count()) await checkDialog(page, "Battle window", { open: () => press(reopen), trigger: reopen, title: "Battle for" });
  }
  ok(!errors.length, `no page errors (${errors.join(" | ")})`);
  await ctx.close();
}
await browser.close(); server?.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
