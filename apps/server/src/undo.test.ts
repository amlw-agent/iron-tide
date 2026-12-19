// Undo with a requestId is applied once: a retry after a lost answer, or the same undo sent twice, undoes one order.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cat: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@undo.dev", "Ann");
  ben = await signIn(app, "ben@undo.dev", "Ben");
  cat = await signIn(app, "cat@undo.dev", "Cat");
});
afterAll(async () => { await app.close(); await pool.end(); });

/** Ann (Japan, in purchase) has bought `n` infantry. */
async function game(n: number) {
  const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Undo", players: 2, hostGroup: 1, toggles: { research: false } })).body;
  await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode });
  for (let i = 0; i < n; i++) await call("POST", `/games/${g.id}/action`, ann.accessToken, { action: { type: "buy", unit: "infantry", n: 1 } });
  return g.id as string;
}
const bought = async (id: string) => (await call("GET", `/games/${id}`, ann.accessToken)).body.state.reserve.J.length;
const undo = (id: string, body?: object, who: S = ann) => call("POST", `/games/${id}/undo`, who.accessToken, body);

describe("undo with a requestId", () => {
  it("a lost answer and a retry with the same id undo once", async () => {
    const id = await game(2);
    const first = await undo(id, { requestId: "u-1" }); // applied; pretend the answer was lost
    expect(first.status).toBe(200);
    const retry = await undo(id, { requestId: "u-1" });
    expect(retry.status).toBe(200);
    expect(retry.body.version).toBe(first.body.version);
    expect(await bought(id)).toBe(1);
  });

  it("the same undo sent twice at once undoes once", async () => {
    const id = await game(3);
    const both = await Promise.all([undo(id, { requestId: "u-2" }), undo(id, { requestId: "u-2" })]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await bought(id)).toBe(2);
  });

  it("two intentional undos (different ids) undo twice", async () => {
    const id = await game(2);
    await undo(id, { requestId: "u-3" });
    await undo(id, { requestId: "u-4" });
    expect(await bought(id)).toBe(0);
  });

  it("a retry when nothing is left to undo gets the view, not 'Nothing to undo'", async () => {
    const id = await game(1);
    await undo(id, { requestId: "u-5" });
    const retry = await undo(id, { requestId: "u-5" });
    expect(retry.status).toBe(200);
    expect(retry.body.canUndo).toBe(false);
    expect((await undo(id, { requestId: "u-6" })).status).toBe(409); // a new undo still says so
  });

  it("a refused undo does not use up its id", async () => {
    const id = await game(0);
    expect((await undo(id, { requestId: "u-7" })).status).toBe(409);
    await call("POST", `/games/${id}/action`, ann.accessToken, { action: { type: "buy", unit: "infantry", n: 1 } });
    expect((await undo(id, { requestId: "u-7" })).status).toBe(200);
    expect(await bought(id)).toBe(0);
  });

  it("someone without a seat gets no view from a repeated id", async () => {
    const id = await game(1);
    await undo(id, { requestId: "u-8" });
    const r = await undo(id, { requestId: "u-8" }, cat);
    expect(r.status).toBe(403);
    expect(r.body.state).toBeUndefined();
  });
});

describe("undo without a requestId (older clients) is unchanged", () => {
  it("each undo undoes one order", async () => {
    const id = await game(2);
    expect((await undo(id)).status).toBe(200);
    expect((await undo(id)).status).toBe(200);
    expect(await bought(id)).toBe(0);
    expect((await undo(id)).status).toBe(409);
  });
  it("an empty or odd body is treated as no requestId", async () => {
    const id = await game(2);
    expect((await undo(id, {})).status).toBe(200);
    expect((await undo(id, { requestId: 42 })).status).toBe(200);
    expect(await bought(id)).toBe(0);
  });
});
