// App Review demo accounts (reviewlogin.ts). Synthetic addresses and codes only.
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.AUTH_EMAIL_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { resetReviewLockouts } = await import("./reviewlogin");

const R1 = "review1@irontide1942.com", C1 = "482913";
const future = new Date(Date.now() + 86_400_000).toISOString(), past = new Date(Date.now() - 1000).toISOString();

describe("review accounts", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { await migrate(); app = await buildApp(); await app.ready(); });
  afterAll(async () => { delete process.env.REVIEW_LOGIN; delete process.env.REVIEW_LOGIN_UNTIL; await app.close(); await pool.end(); });
  beforeEach(() => { resetReviewLockouts(); process.env.REVIEW_LOGIN = `${R1}=${C1};outside@example.com=551203;short@irontide1942.com=12345a`; process.env.REVIEW_LOGIN_UNTIL = future; });
  const start = (email: string) => app.inject({ method: "POST", url: "/auth/email/start", payload: { email } });
  const verify = (email: string, code: string) => app.inject({ method: "POST", url: "/auth/email/verify", payload: { email, code } });
  const outbox = async (email: string) => (await pool.query("select count(*)::int n from outbox where to_email = $1", [email])).rows[0].n;

  it("signs in with the fixed code and sends no email", async () => {
    expect((await start(R1)).statusCode).toBe(200);
    expect(await outbox(R1)).toBe(0);
    const r = await verify(" Review1@IronTide1942.com ", C1);
    expect(r.statusCode).toBe(200);
    expect(r.json().user.email).toBe(R1);
    expect((await verify(R1, C1)).statusCode).toBe(200); // the code keeps working (a fixed demo code)
  });
  it("refuses a wrong code", async () => {
    expect((await verify(R1, "482914")).statusCode).toBe(401);
  });
  it("is off after REVIEW_LOGIN_UNTIL, or without it", async () => {
    process.env.REVIEW_LOGIN_UNTIL = past;
    expect((await verify(R1, C1)).statusCode).toBe(401);
    delete process.env.REVIEW_LOGIN_UNTIL;
    expect((await verify(R1, C1)).statusCode).toBe(401);
    expect((await start(R1)).statusCode).toBe(200);
    expect(await outbox(R1)).toBe(1); // a normal code was mailed instead
  });
  it("ignores other domains and short codes", async () => {
    expect((await verify("outside@example.com", "551203")).statusCode).toBe(401);
    expect((await verify("short@irontide1942.com", "12345a")).statusCode).toBe(401);
  });
  it("locks the account for the hour after five wrong codes", async () => {
    for (let i = 0; i < 5; i++) expect((await verify(R1, String(100000 + i))).statusCode).toBe(401);
    expect((await verify(R1, C1)).statusCode).toBe(401); // even the right code, until the hour is up
  });
  it("leaves ordinary email sign-in alone", async () => {
    expect((await start("player@limit.invalid")).statusCode).toBe(200);
    expect(await outbox("player@limit.invalid")).toBe(1);
    expect((await verify("player@limit.invalid", C1)).statusCode).toBe(401);
  });
});
