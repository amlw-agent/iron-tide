// [0.3.0 candidate 2] Blocks apply to everyone already in a game, not only its host: Open games, joining by id or code,
// Find a game, the CPU takeover in a running game and the older per-power join. A block either way between the player
// and ANY seated human refuses the join with exactly the answer a full game gives, so nothing says who blocked whom.
// Also (P2) what a block does to a game that has already started: play carries on, the blocker stops seeing the chat.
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
  host = await signIn(app, "host@be.dev", "Hana");
  guest = await signIn(app, "guest@be.dev", "Gus");
  stranger = await signIn(app, "stranger@be.dev", "Stan");
  other = await signIn(app, "other@be.dev", "Olga");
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

describe("[0.3.0 candidate 2] a block with anyone in a public lobby, not only its host", () => {
  for (const dir of ["guest blocked the newcomer", "the newcomer blocked the guest"] as const) {
    it(`${dir}: not listed, not matched, and joining answers exactly like a full seat`, async () => {
      const g = await lobbyWithGuest();
      if (dir === "guest blocked the newcomer") await block(guest, other); else await block(other, guest);
      expect(await listed(other)).not.toContain(g.id);
      expect(await listed(stranger)).toContain(g.id); // nothing changes for anyone else
      const full = await (async () => { await pool.query("delete from blocks"); const f = await fullAnswer(g.id); if (dir === "guest blocked the newcomer") await block(guest, other); else await block(other, guest); return f; })();
      const byId = await call("POST", "/lobbies/join", other.accessToken, { gameId: g.id });
      const byCode = await call("POST", "/lobbies/join", other.accessToken, { code: g.code });
      expect(byId).toEqual(full); // same status, same words: nothing tells who blocked whom
      expect(byCode).toEqual(full);
      // Find a game passes it over and opens a new lobby for them instead
      const mm = await call("POST", "/matchmaking", other.accessToken, { players: 3 });
      expect(mm.body).toMatchObject({ created: true });
      expect(mm.body.id).not.toBe(g.id);
      // a stranger still joins
      expect((await call("POST", "/lobbies/join", stranger.accessToken, { gameId: g.id })).status).toBe(200);
    });
  }

  it("the host's own block still applies (both ways), and its answer is the same as for a full seat", async () => {
    const g = await lobbyWithGuest();
    const full = await fullAnswer(g.id);
    await block(other, host);
    expect(await listed(other)).not.toContain(g.id);
    expect(await call("POST", "/lobbies/join", other.accessToken, { gameId: g.id })).toEqual(full);
  });

  it("a running game's CPU seat can't be taken over across a block with any player in it", async () => {
    const g = (await call("POST", "/lobbies", host.accessToken, { name: "Started", players: 3, hostGroup: 0, public: true })).body;
    await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id });
    await call("POST", `/games/${g.id}/start-now`, host.accessToken); // the empty group goes to the CPU (cpu_fill)
    await block(guest, other);
    const blocked = await call("POST", "/lobbies/join", other.accessToken, { gameId: g.id });
    expect(blocked).toEqual({ status: 409, body: { error: "There's no CPU seat to take over" } });
    expect((await call("POST", "/lobbies/join", stranger.accessToken, { gameId: g.id })).status).toBe(200);
    // now there is no CPU seat at all: the same words as the block
    expect(await call("POST", "/lobbies/join", other.accessToken, { gameId: g.id })).toEqual(blocked);
  });
});

describe("[0.3.0 candidate 2] the older per-power join (POST /games/join) uses the same block rule", () => {
  for (const dir of ["guest blocked the newcomer", "the newcomer blocked the guest"] as const) {
    it(`${dir}: refused with the full-game answer; a stranger joins`, async () => {
      const g = (await call("POST", "/games", host.accessToken, { name: "Per power", power: "J", seats: { G: "open", B: "open", A: "bot", R: "bot" } })).body;
      expect((await call("POST", "/games/join", guest.accessToken, { code: g.inviteCode, power: "G" })).status).toBe(200);
      const full = await call("POST", "/games/join", other.accessToken, { code: g.inviteCode, power: "G" }); // G is taken
      expect(full).toEqual({ status: 409, body: { error: "No seat is available" } });
      if (dir === "guest blocked the newcomer") await block(guest, other); else await block(other, guest);
      expect(await call("POST", "/games/join", other.accessToken, { code: g.inviteCode, power: "B" })).toEqual(full);
      expect(await call("POST", "/games/join", other.accessToken, { code: g.inviteCode })).toEqual(full);
      expect((await call("POST", "/games/join", stranger.accessToken, { code: g.inviteCode, power: "B" })).status).toBe(200);
    });
  }
});

describe("[0.3.0 candidate 2] P2: a block in a game that has already started", () => {
  it("play carries on; the blocker stops seeing the blocked player's chat; the blocked player is not told", async () => {
    const g = (await call("POST", "/lobbies", host.accessToken, { name: "Running", players: 2, hostGroup: 0, public: true })).body;
    await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id }); // full: the game starts
    let hv = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
    expect(hv.status).toBe("active");
    const gv = (await call("GET", `/games/${g.id}`, guest.accessToken)).body;
    const say = (who: S, from: string, text: string) => call("POST", `/games/${g.id}/action`, who.accessToken, { action: { type: "chat", from, channel: "all", text } });
    expect((await say(guest, gv.mine[0], "hello from Gus")).status).toBe(200);
    expect((await say(host, hv.mine[0], "hello from Hana")).status).toBe(200);
    expect((await block(host, guest)).status).toBe(200);
    hv = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
    const gv2 = (await call("GET", `/games/${g.id}`, guest.accessToken)).body;
    expect(hv.status).toBe("active"); // nobody is removed, the game goes on
    expect(hv.state.chat.map((m: any) => m.text)).toEqual(["hello from Hana"]);
    // #194's block is one-way for chat: the blocked player still sees the blocker's messages (pinned here, see report)
    expect(gv2.state.chat.map((m: any) => m.text)).toEqual(["hello from Gus", "hello from Hana"]);
    expect(JSON.stringify(gv2)).not.toMatch(/block/i);
    // both can still play their turns: the blocked player's chat goes through, only the blocker doesn't see it
    expect((await say(guest, gv.mine[0], "still here")).status).toBe(200);
    expect((await call("GET", `/games/${g.id}`, host.accessToken)).body.state.chat.map((m: any) => m.text)).toEqual(["hello from Hana"]);
  });
});
