// The per-email sign-in limit (accounts.ts): one email can't be tried from many addresses. Synthetic addresses only.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "50";
process.env.AUTH_EMAIL_RATE_LIMIT_PER_MIN = "3";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");

describe("per-email sign-in limit", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { await migrate(); app = await buildApp(); await app.ready(); });
  afterAll(async () => { await app.close(); await pool.end(); });
  const login = (ip: string, email: string) =>
    app.inject({ method: "POST", url: "/auth/login", headers: { "x-real-ip": ip }, payload: { email, password: "x" } });

  it("refuses a fourth try for one email from new addresses, and says when to retry", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await login(`198.51.100.${i}`, "Target@Limit.Invalid")).statusCode);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    const r = await login("198.51.100.50", "target@limit.invalid"); // case and spacing don't make a new email
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    expect(r.json().error).toMatch(/Too many tries/);
  });
  it("another email from the same address isn't held back", async () => {
    expect((await login("198.51.100.1", "other@limit.invalid")).statusCode).toBe(401);
  });
});
