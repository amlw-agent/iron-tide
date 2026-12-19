import crypto from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool, exclusively, LOCK } = await import("./db");
const { MIGRATIONS } = await import("./migrations");
const { passOverdue } = await import("./games");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  call = caller(app);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("async multiplayer", () => {
  let ta = "", tb = "", gameId = "", code = "";
  it("signs two players in", async () => {
    ta = (await signIn(app, "a@test.dev", "Ann")).accessToken;
    tb = (await signIn(app, "b@test.dev", "Ben")).accessToken;
    expect((await call("GET", "/me", ta)).body.user.name).toBe("Ann");
  });
  it("creates a lobby, invites, joins, and starts", async () => {
    const g = await call("POST", "/games", ta, { name: "Test war", power: "J", turnHours: 24, toggles: { research: false },
      seats: { G: "bot", A: "bot", R: "bot" } });
    gameId = g.body.id; code = g.body.inviteCode;
    expect((await call("POST", `/games/${gameId}/start`, ta)).status).toBe(409); // UK seat still open
    const j = await call("POST", "/games/join", tb, { code, power: "B" });
    expect(j.status).toBe(200);
    expect((await call("GET", `/games/${gameId}`, tb)).body.seats.find((s: any) => s.power === "B").userName).toBe("Ben");
    await call("POST", `/games/${gameId}/invite`, ta, { email: "c@test.dev" });
    const s = await call("POST", `/games/${gameId}/start`, ta);
    expect(s.status).toBe(200);
    expect(s.body.status).toBe("active");
    expect(s.body.state.active).toBe("J");
    expect(s.body.state.rng).toBe(0); // dice state is never sent to clients
  });
  it("enforces turn order and validates with the engine", async () => {
    expect((await call("POST", `/games/${gameId}/action`, tb, { action: { type: "endPhase" } })).status).toBe(403);
    const bad = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "buy", unit: "battleship", n: 99 } });
    expect(bad.status).toBe(422);
    const ok = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "buy", unit: "infantry", n: 2 } });
    expect(ok.status).toBe(200);
    expect(ok.body.canUndo).toBe(true);
    const un = await call("POST", `/games/${gameId}/undo`, ta);
    expect(un.body.state.reserve.J.length).toBe(0);
    const stale = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "endPhase" }, version: 0 });
    expect(stale.status).toBe(409);
  });
  it("passes the turn, lets bots move, and emails the next human", async () => {
    let v = (await call("GET", `/games/${gameId}`, ta)).body;
    for (let i = 0; i < 6 && v.state.active === "J"; i++) v = (await call("POST", `/games/${gameId}/action`, ta, { action: { type: "endPhase" } })).body;
    expect(v.state.active).toBe("B"); // Japan -> UK (human)
    const mails = (await pool.query("select * from outbox order by id")).rows;
    expect(mails.some((m: any) => m.to_email === "b@test.dev" && m.subject.includes("Your turn"))).toBe(true);
    expect(mails.some((m: any) => m.to_email === "c@test.dev")).toBe(true);
  });
  it("auto-passes an overdue turn, then bots play until the next human", async () => {
    await pool.query("update games set turn_deadline = now() - interval '1 minute' where id=$1", [gameId]);
    expect(await passOverdue()).toBe(1);
    const v = (await call("GET", `/games/${gameId}`, ta)).body;
    expect(v.state.active).toBe("J"); // UK passed; G, A, R bots played; Japan next
    expect(v.state.round).toBe(2);
  });
});

describe("foundations", () => {
  it("reports health with the database up", async () => {
    expect(await call("GET", "/health")).toEqual({ status: 200, body: { ok: true } });
    // the web app calls the API under /api on the same origin
    expect(await call("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
  });
  it("migration ids are unique and ascending, and every migration from 0.3.0 candidate 2 (10 on) is additive", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    expect(ids.slice(-5)).toEqual([10, 11, 12, 13, 14]); // #185, #190, #186, #192 in merge order, then Android push (14)
    for (const m of MIGRATIONS.filter((x) => x.id >= 10)) {
      // comments out; "alter column ... drop not null" (relaxing a constraint, old code still works) is the only drop
      const sql = m.sql.replace(/--[^\n]*/g, "").replace(/alter column \w+ drop not null/gi, "");
      expect(sql, `migration ${m.id}`).not.toMatch(/\b(drop|rename|truncate|delete\s+from|update\s+\w+\s+set)\b/i);
    }
  });
  it("re-running migrations is a no-op", async () => {
    expect(await migrate()).toBe(0);
    const { rows } = await pool.query("select id from schema_migrations order by id");
    expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
  });
  it("stores only a hash of session tokens", async () => {
    const r = await signIn(app, "a@test.dev");
    const { rows } = await pool.query("select access_hash, refresh_hash from sessions");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((x) => x.access_hash === r.accessToken || x.refresh_hash === r.refreshToken)).toBe(false);
    expect(rows.some((x) => x.access_hash === crypto.createHash("sha256").update(r.accessToken).digest("hex"))).toBe(true);
  });
  it("rejects malformed bodies with 400", async () => {
    expect((await call("POST", "/auth/login", undefined, { email: 5 })).status).toBe(400);
  });
  it("rate-limits sign-in attempts", async () => {
    process.env.AUTH_RATE_LIMIT_PER_MIN = "3";
    const strict = await buildApp();
    let last = 0;
    for (let i = 0; i < 5; i++) last = (await strict.inject({ method: "POST", url: "/auth/login", payload: { email: "a@test.dev", password: "wrong-pass" } })).statusCode;
    await strict.close();
    process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
    expect(last).toBe(429);
  });
  it("runs a locked job on one caller only", async () => {
    let ran = 0;
    const slow = () => new Promise<void>((r) => { ran++; setTimeout(r, 200); });
    const [a, b] = await Promise.all([exclusively(LOCK.timers, slow), exclusively(LOCK.timers, slow)]);
    expect([a, b].filter(Boolean).length).toBe(1);
    expect(ran).toBe(1);
  });
});

describe("privacy policy page", () => {
  it("serves docs/PRIVACY.md as a page at /privacy", async () => {
    for (const url of ["/privacy", "/privacy/", "/api/privacy"]) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/^text\/html/);
      expect(r.body).toContain("<title>Iron Tide privacy policy</title>");
      expect(r.body).toContain("<h1>Iron Tide privacy policy</h1>");
    }
  });
  it("serves docs/COMMUNITY.md as a page at /community", async () => {
    for (const url of ["/community", "/community/", "/api/community"]) {
      const r = await app.inject({ method: "GET", url });
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/^text\/html/);
      expect(r.body).toContain("<title>Iron Tide community rules</title>");
      expect(r.body).toContain("<h1>Iron Tide community rules</h1>");
      expect(r.body).toContain('<a href="mailto:moderation@irontide1942.com">moderation@irontide1942.com</a>');
      expect(r.body).toContain('<a href="mailto:support@irontide1942.com">support@irontide1942.com</a>');
      expect(r.body).not.toMatch(/<script/i);
    }
  });
  it("keeps the community rules' Version line in step with COMMUNITY_VERSION, with a Changes entry for it", async () => {
    const { COMMUNITY_VERSION } = await import("@game/engine");
    const { findDoc } = await import("./privacy");
    const md = (await import("node:fs")).readFileSync(findDoc("COMMUNITY")!, "utf8");
    expect(/^Version: (\S+)$/m.exec(md)?.[1]).toBe(COMMUNITY_VERSION);
    expect(md.slice(md.indexOf("## Changes"))).toContain(`- ${COMMUNITY_VERSION}:`);
  });
  it("renders the markdown it uses and escapes HTML", async () => {
    const { renderMarkdown } = await import("./privacy");
    const html = renderMarkdown("## Hi\n\n- **Bold** `code`\n  more\n\nMail a@b.com or see https://x.dev/p. <script>");
    expect(html).toBe('<h2>Hi</h2>\n<ul><li><strong>Bold</strong> <code>code</code> more</li></ul>\n'
      + '<p>Mail <a href="mailto:a@b.com">a@b.com</a> or see <a href="https://x.dev/p">https://x.dev/p</a>. &lt;script&gt;</p>');
  });
});
