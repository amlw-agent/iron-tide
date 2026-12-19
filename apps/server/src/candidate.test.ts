// Checks for behaviour that only exists once several 0.3.0 changes meet in one build. Each PR tested its own part; these
// pin the combinations:
// - #191 (requestId before version) with #196 (advance `expect`): a lost answer retried under the same requestId never
//   advances twice or 409s, and repeated buys under new ids still all apply.
// - #175 (bans) with #181 (Open games) and #189 (join window, matchmaking): a banned host's lobby is never offered, a
//   banned guest's seat opens up again, and the banned account can't list or join anything.
// - #188 (name filter) with #181 and #189: what the OWNER and a STRANGER see of a flagged host, handle and game name in
//   Open games, the lobby view and /me (handleShown for Find a game's disclosure), and blocks hiding the lobby both ways.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN = "1000"; // lobby-limits.test.ts checks the real limit
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
const { viewerRef } = await import("./refs");
const { banUser, unbanUser } = await import("./moderation");
const { masked } = await import("./names");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
});
afterAll(async () => { await app.close(); await pool.end(); });

const open = async (who: S, q = "") => (await call("GET", `/lobbies/open${q}`, who.accessToken)).body.lobbies as any[];
const listed = async (who: S, id: string) => (await open(who)).some((l) => l.id === id);
const leaveAll = async (who: S) => {
  for (const g of (await call("GET", "/games", who.accessToken)).body.games ?? []) if (g.status === "lobby") await call("POST", `/games/${g.id}/leave`, who.accessToken);
};

describe("[0.3.0 candidate] #191 + #196: retries and double advances", () => {
  let ann: S, ben: S;
  beforeAll(async () => {
    ann = await signIn(app, "ann@cand.dev", "Ann");
    ben = await signIn(app, "ben@cand.dev", "Ben");
  });
  /** Ann holds the Axis (Japan moves first, in purchase), Ben the Allies. */
  async function game() {
    const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Candidate", players: 2, hostGroup: 1, toggles: { research: false } })).body;
    await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode });
    return g.id as string;
  }
  const view = async (id: string) => (await call("GET", `/games/${id}`, ann.accessToken)).body;
  const act = (id: string, body: object) => call("POST", `/games/${id}/action`, ann.accessToken, body);
  const rows = async (requestId: string) => Number((await pool.query("select count(*) from action_requests where request_id = $1", [requestId])).rows[0].count);
  const at = (v: any) => ({ phase: v.state.phase, round: v.state.round, active: v.state.active });

  it("a lost advance answer retried under the same requestId (and its now-stale version) returns the view once", async () => {
    const id = await game();
    const v0 = await view(id);
    expect(v0.state.phase).toBe("purchase");
    const body = { action: { type: "endPhase" }, requestId: "cand-adv-1", expect: at(v0), version: v0.version };
    const first = await act(id, body);
    expect(first.status).toBe(200);
    expect(first.body.state.phase).toBe("combat_move");
    // the client never saw that answer: Retry sends the very same request (same id, the old version, the old expect)
    const retry = await act(id, body);
    expect(retry.status).toBe(200); // #191: the duplicate is found before the stale version, so no 409
    expect(retry.body.version).toBe(first.body.version);
    expect(retry.body.state.phase).toBe("combat_move"); // #196 + #191: the attack moves are not skipped
    expect(await rows("cand-adv-1")).toBe(1);
    // and a second press under a NEW id, still expecting purchase, is #196's no-op
    const second = await act(id, { action: { type: "endPhase" }, requestId: "cand-adv-2", expect: at(v0) });
    expect(second.status).toBe(200);
    expect(second.body.version).toBe(first.body.version);
    expect((await view(id)).state.phase).toBe("combat_move");
  });

  it("repeat buys under new ids all apply, and each retried buy applies once", async () => {
    const id = await game();
    const v0 = await view(id);
    const units = (v: any) => (v.state.reserve?.J ?? []).length;
    let last = v0;
    for (let i = 1; i <= 3; i++) {
      const b = { action: { type: "buy", unit: "infantry", n: 1 }, requestId: `cand-buy-${i}`, version: last.version, expect: at(v0) };
      const r = await act(id, b);
      expect(r.status).toBe(200);
      const again = await act(id, b); // lost answer, Retry: same id and version
      expect(again.status).toBe(200);
      expect(again.body.version).toBe(r.body.version);
      expect(await rows(`cand-buy-${i}`)).toBe(1);
      last = r.body;
    }
    const end = await view(id);
    expect(units(end) - units(v0)).toBe(3); // three buys, not six; `expect` on a buy is ignored
    expect(end.version).toBe(v0.version + 3);
    expect(end.state.phase).toBe("purchase");
  });

  it("two identical advances in flight together apply once", async () => {
    const id = await game();
    const v0 = await view(id);
    const body = { action: { type: "endPhase" }, requestId: "cand-adv-3", expect: at(v0) };
    const both = await Promise.all([act(id, body), act(id, body)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const v = await view(id);
    expect(v.version).toBe(v0.version + 1);
    expect(v.state.phase).toBe("combat_move");
    expect(await rows("cand-adv-3")).toBe(1);
  });
});

describe("[0.3.0 candidate] #175 + #181 + #189: banned players and Open games", () => {
  let host: S, guest: S, looker: S, other: S;
  beforeAll(async () => {
    host = await signIn(app, "ban-host@cand.dev", "Banned host");
    guest = await signIn(app, "ban-guest@cand.dev", "Banned guest");
    looker = await signIn(app, "looker@cand.dev", "Looker");
    other = await signIn(app, "other@cand.dev", "Other");
  });

  it("a banned host's public lobby is neither listed nor matched, and the ban takes effect at once", async () => {
    const g = (await call("POST", "/lobbies", host.accessToken, { name: "Soon banned", players: 3, public: true })).body;
    expect(await listed(looker, g.id)).toBe(true);
    await banUser(host.user.id, "other", { note: "test: candidate" });
    expect(await listed(looker, g.id)).toBe(false);
    const m = await call("POST", "/matchmaking", looker.accessToken, { players: 3 });
    expect(m.body.id).not.toBe(g.id);
    expect((await call("POST", "/lobbies/join", other.accessToken, { gameId: g.id, group: 2 })).status).toBe(404);
    // the banned account is signed out everywhere: it can't list, create or join
    expect((await call("GET", "/lobbies/open", host.accessToken)).status).toBe(401);
    expect((await call("POST", "/matchmaking", host.accessToken, { players: 3 })).status).toBe(401);
    // lifting the ban doesn't bring the old lobby back (it was cancelled), and old sessions stay dead
    await unbanUser(host.user.id);
    expect(await listed(looker, g.id)).toBe(false);
    expect((await call("GET", "/lobbies/open", host.accessToken)).status).toBe(401);
    await leaveAll(looker);
  });

  it("a banned guest's seat in someone else's public lobby opens up again", async () => {
    const g = (await call("POST", "/lobbies", other.accessToken, { name: "Guest banned", players: 3, public: true })).body;
    expect((await call("POST", "/lobbies/join", guest.accessToken, { gameId: g.id, group: 2 })).status).toBe(200);
    const before = (await open(looker)).find((l) => l.id === g.id);
    expect(before.groups.find((x: any) => x.index === 2)).toMatchObject({ open: false, player: guest.user.handle });
    await banUser(guest.user.id, "other", { note: "test: candidate" });
    const after = (await open(looker)).find((l) => l.id === g.id);
    expect(after.groups.find((x: any) => x.index === 2)).toMatchObject({ open: true, player: null });
    expect(JSON.stringify(after)).not.toContain(guest.user.handle);
    await call("POST", `/games/${g.id}/leave`, other.accessToken);
  });
});

describe("[0.3.0 candidate] #188 + #181 + #189: what the owner and a stranger see", () => {
  // Offensive examples are ROT13, as in names.test.ts.
  const r = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13)));
  const BAD = r("fyhg");
  let owner: S, stranger: S, blocked: S;
  let lobbyId: string;
  beforeAll(async () => {
    owner = await signIn(app, "owner@cand.dev", "Owner");
    stranger = await signIn(app, "stranger@cand.dev", "Stranger");
    blocked = await signIn(app, "blocked@cand.dev", "Blocked");
    lobbyId = (await call("POST", "/lobbies", owner.accessToken, { name: "Clean name", players: 3, public: true })).body.id;
    // a handle, name and game name stored before the filter existed (written straight to the database)
    await pool.query("update users set handle = $2, name = $3 where id = $1", [owner.user.id, `${BAD}_77`, `Captain ${BAD}`]);
    await pool.query("update games set name = $2 where id = $1", [lobbyId, `${BAD} front`]);
  });

  it("the owner: their own lobby isn't in Open games, and their views show what they stored, with the prompt", async () => {
    expect(await listed(owner, lobbyId)).toBe(false); // never your own
    const me = (await call("GET", "/me", owner.accessToken)).body.user;
    expect(me.handle).toBe(`${BAD}_77`);
    expect(me.name).toBe(`Captain ${BAD}`);
    expect(me.nameNeedsChange).toBe(true);
    expect(me.handleShown).toBe(masked(`${BAD}_77`)); // Find a game's disclosure names what others will see
    expect(me.handleShown).not.toContain(BAD);
    const v = (await call("GET", `/games/${lobbyId}`, owner.accessToken)).body;
    expect(v.name).toBe(`${BAD} front`);
    expect(v.seats.find((s: any) => s.userId === owner.user.id).handle).toBe(`${BAD}_77`);
    expect(v.publicListing).toBe("listed");
  });

  it("a stranger: Open games and the lobby view star out the host's handle and the game's name", async () => {
    const row = (await open(stranger)).find((l) => l.id === lobbyId);
    expect(row.name).toBe(masked(`${BAD} front`));
    expect(row.host.handle).toBe(masked(`${BAD}_77`));
    expect(row.groups.find((g: any) => g.player)?.player).toBe(masked(`${BAD}_77`));
    expect(JSON.stringify(row)).not.toContain(BAD);
    const j = await call("POST", "/lobbies/join", stranger.accessToken, { gameId: lobbyId, group: 2 });
    expect(j.status).toBe(200);
    const v = (await call("GET", `/games/${lobbyId}`, stranger.accessToken)).body;
    expect(v.name).toBe(masked(`${BAD} front`));
    const hostSeat = v.seats.find((s: any) => s.userId === viewerRef(stranger.user.id, owner.user.id));
    expect(hostSeat.handle).toBe(masked(`${BAD}_77`));
    expect(hostSeat.userName).toBe(masked(`Captain ${BAD}`));
    expect(JSON.stringify({ name: v.name, seats: v.seats })).not.toContain(BAD);
    // the stranger sees their own seat as stored, and the owner sees the stranger's clean handle unchanged
    expect(v.seats.find((s: any) => s.userId === stranger.user.id).handle).toBe(stranger.user.handle);
    await call("POST", `/games/${lobbyId}/leave`, stranger.accessToken);
  });

  it("a block either way hides the lobby from Open games and matchmaking", async () => {
    expect(await listed(blocked, lobbyId)).toBe(true);
    await call("POST", "/blocks", owner.accessToken, { userId: blocked.user.id });
    expect(await listed(blocked, lobbyId)).toBe(false);
    expect((await call("POST", "/matchmaking", blocked.accessToken, { players: 3 })).body.id).not.toBe(lobbyId);
    await call("DELETE", `/blocks/${blocked.user.id}`, owner.accessToken);
    await leaveAll(blocked);
    await call("POST", "/blocks", blocked.accessToken, { userId: owner.user.id }); // the other direction
    expect(await listed(blocked, lobbyId)).toBe(false);
    expect((await call("POST", "/matchmaking", blocked.accessToken, { players: 3 })).body.id).not.toBe(lobbyId);
    await call("DELETE", `/blocks/${owner.user.id}`, blocked.accessToken);
    await leaveAll(blocked);
    expect(await listed(blocked, lobbyId)).toBe(true);
  });
});
