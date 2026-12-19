import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.APNS_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "K2D5T4JT6T";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setPushSender, pushUser } = await import("./push");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
const sent: { env: string; token: string; payload: any }[] = [];
let status = 200;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, devices cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  setPushSender(async (env, token, payload) => { sent.push({ env, token, payload }); return status; });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("push", () => {
  it("registers a device and pushes the turn to it, without private text", async () => {
    const ann = await signIn(app, "ann@push.dev", "Ann");
    const ben = await signIn(app, "ben@push.dev", "Ben");
    expect((await call("POST", "/me/devices", ann.accessToken, { token: "ab".repeat(32), env: "sandbox" })).body).toEqual({ ok: true, push: true });
    expect((await call("POST", "/me/devices", ann.accessToken, { token: "not hex" })).status).toBe(400);
    const g = (await call("POST", "/lobbies", ben.accessToken, { name: "Pushy", players: 2, hostGroup: 1, invite: [] })).body; // Ben: Axis, moves first
    await call("POST", "/lobbies/join", ann.accessToken, { code: g.inviteCode });
    sent.length = 0;
    // Ben plays Japan and Germany through to Britain's turn, which is Ann's
    let v = (await call("GET", `/games/${g.id}`, ben.accessToken)).body;
    let guard = 0;
    while (v.mine.includes(v.state.active) && guard++ < 30) {
      const phase = v.state.phase;
      let r = await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: phase === "research" ? { type: "research", attempts: 0 } : { type: "endPhase" } });
      if (r.status !== 200) r = await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: { type: "endPhase" } });
      v = r.body;
    }
    expect(v.state.active).toBe("B");
    const turn = sent.find((s) => s.payload.kind === "turn");
    expect(turn).toMatchObject({ env: "sandbox", token: "ab".repeat(32), payload: { game: g.id, aps: { alert: { title: "Your turn" } } } });
    expect(turn!.payload.aps.alert.body).toMatch(/United Kingdom, round 1 in "Pushy"/);
  });
  it("forgets a token Apple says is dead, and devices go with their session", async () => {
    const cy = await signIn(app, "cy@push.dev", "Cy");
    await call("POST", "/me/devices", cy.accessToken, { token: "cd".repeat(32) });
    status = 410;
    await pushUser(cy.user.id, { kind: "friends", title: "t", body: "b" });
    status = 200;
    expect((await pool.query("select count(*)::int n from devices where user_id = $1", [cy.user.id])).rows[0].n).toBe(0);
    await call("POST", "/me/devices", cy.accessToken, { token: "ef".repeat(32) });
    await call("POST", "/auth/logout", cy.accessToken);
    expect((await pool.query("select count(*)::int n from devices where user_id = $1", [cy.user.id])).rows[0].n).toBe(0);
  });
});
