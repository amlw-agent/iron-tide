// [0.3.0 candidate 2] P1 (decided by the orchestrator, reversible): a block made while both players are already seated
// in an open lobby. Nobody is removed by the block; the blocker can leave with no penalty; a host who blocked a seated
// player can remove that seat, and the removed player is told only that they were removed from the lobby.
// (Its own file: the join rate limit is per app instance, and blocks-everywhere.test.ts uses most of it.)
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let host: S, guest: S, stranger: S, other: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  host = await signIn(app, "host@bl.dev", "Hana");
  guest = await signIn(app, "guest@bl.dev", "Gus");
  stranger = await signIn(app, "stranger@bl.dev", "Stan");
  other = await signIn(app, "other@bl.dev", "Olga");
});
afterAll(async () => { await app.close(); await pool.end(); });
beforeEach(async () => { await pool.query("delete from blocks"); await pool.query("delete from games"); });

const block = (by: S, who: S) => call("POST", "/blocks", by.accessToken, { userId: who.user.id });
const listed = async (who: S) => (await call("GET", "/lobbies/open", who.accessToken)).body.lobbies.map((l: any) => l.id) as string[];
/** A public 3-player lobby with the host and the guest seated (one group still open). */
async function lobbyWithGuest() {
  const g = (await call("POST", "/lobbies", host.accessToken, { name: "Open three", players: 3, hostGroup: 0, public: true })).body;
  expect((await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id })).status).toBe(200);
  const view = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
  return { id: g.id as string, code: view.inviteCode as string };
}
/** What a full seat answers: the guest's group, asked for by someone else. */
async function fullAnswer(id: string) {
  const v = (await call("GET", `/games/${id}`, host.accessToken)).body;
  const taken = v.config.groups.findIndex((grp: string[]) => grp.some((p) => v.seats.find((s: any) => s.power === p)?.kind === "human" && !v.mine.includes(p)));
  const r = await call("POST", "/lobbies/join", other.accessToken, { gameId: id, group: taken });
  expect(r.status).toBe(409);
  return r;
}

describe("[0.3.0 candidate 2] P1: a block made while both are already seated in an open lobby", () => {
  it("nobody is removed by the block; the blocker sees the seat marked, the blocked player sees nothing; Leave has no penalty", async () => {
    const g = await lobbyWithGuest();
    await block(guest, host); // the guest blocks the host, both seated
    const gv = (await call("GET", `/games/${g.id}`, guest.accessToken)).body;
    const hv = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
    expect(gv.status).toBe("lobby");
    expect(gv.seats.filter((s: any) => s.blockedByYou).every((s: any) => s.userName === "Hana")).toBe(true);
    expect(gv.seats.some((s: any) => s.blockedByYou)).toBe(true);
    expect(JSON.stringify(hv)).not.toContain("blockedByYou"); // the host isn't told
    // the blocker (not the host) leaves with one tap and no penalty: the seat opens, the lobby goes on
    expect((await call("POST", `/games/${g.id}/leave`, guest.accessToken)).body).toEqual({ ok: true, cancelled: false });
    expect((await call("GET", `/games/${g.id}`, host.accessToken)).body).toMatchObject({ status: "lobby" });
  });

  it("the host who blocked a seated player can remove that seat; the removed player is told nothing about a block", async () => {
    const g = await lobbyWithGuest();
    const guestPowers = (await call("GET", `/games/${g.id}`, guest.accessToken)).body.mine as string[];
    // not before a block: removing isn't a general kick
    expect(await call("POST", `/games/${g.id}/remove-seat`, host.accessToken, { power: guestPowers[0] })).toEqual({ status: 404, body: { error: "That seat can't be removed" } });
    await block(host, guest);
    const hv = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
    expect(hv.seats.filter((s: any) => s.blockedByYou).map((s: any) => s.power).sort()).toEqual([...guestPowers].sort());
    // only the host
    expect((await call("POST", `/games/${g.id}/remove-seat`, other.accessToken, { power: guestPowers[0] })).status).toBe(403);
    const r = await call("POST", `/games/${g.id}/remove-seat`, host.accessToken, { power: guestPowers[0] });
    expect(r.status).toBe(200);
    expect(r.body.seats.filter((s: any) => guestPowers.includes(s.power)).every((s: any) => s.kind === "open")).toBe(true);
    const gone = await call("GET", `/games/${g.id}`, guest.accessToken);
    expect(gone.status).toBe(403);
    expect(JSON.stringify(gone.body)).not.toMatch(/block/i);
    // and they can't come back while the block stands (the answer a full seat gives)
    expect((await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id })).status).toBe(409);
  });

  it("can't remove once the game has started (P2: it carries on)", async () => {
    const g = (await call("POST", "/lobbies", host.accessToken, { name: "Two", players: 2, hostGroup: 0, public: true })).body;
    await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id }); // full: started
    await block(host, guest);
    const p = (await call("GET", `/games/${g.id}`, guest.accessToken)).body.mine[0];
    expect((await call("POST", `/games/${g.id}/remove-seat`, host.accessToken, { power: p })).status).toBe(409);
  });
});
