import fs from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN = "1000"; // these tests list often; lobby-limits.test.ts checks the real limit
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { passOverdue } = await import("./games");
const { caller, signIn } = await import("./test-helpers");
const { viewerRef } = await import("./refs");
const { lobbyClock } = await import("./listing");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cy: S, dee: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@lb.dev", "Ann");
  ben = await signIn(app, "ben@lb.dev", "Ben");
  cy = await signIn(app, "cy@lb.dev", "Cy");
  dee = await signIn(app, "dee@lb.dev", "Dee");
});
afterAll(async () => { await app.close(); await pool.end(); });

const befriend = async (a: S, b: S) => {
  expect((await call("POST", "/friends", a.accessToken, { handle: b.user.handle })).body.status).toBe("pending");
  expect((await call("POST", `/friends/${a.user.id}/accept`, b.accessToken)).body.status).toBe("accepted");
};

describe("friends", () => {
  it("finds a player by exact handle", async () => {
    expect((await call("GET", `/users/search?handle=@${ben.user.handle}`, ann.accessToken)).body.user.id).toBe(viewerRef(ann.user.id, ben.user.id)); // a reference, not the account id (refs.ts)
    expect((await call("GET", "/users/search?handle=nobody_here", ann.accessToken)).body.user).toBe(null);
    expect((await call("GET", `/users/search?handle=${ann.user.handle}`, ann.accessToken)).body.user).toBe(null); // not yourself
  });
  it("requests, lists and accepts", async () => {
    await call("POST", "/friends", ann.accessToken, { handle: ben.user.handle });
    expect((await call("GET", "/friends", ann.accessToken)).body.outgoing.map((f: any) => f.id)).toEqual([viewerRef(ann.user.id, ben.user.id)]);
    const benSide = (await call("GET", "/friends", ben.accessToken)).body;
    expect(benSide.incoming.map((f: any) => f.handle)).toEqual([ann.user.handle]);
    // asking back accepts
    expect((await call("POST", "/friends", ben.accessToken, { handle: ann.user.handle })).body.status).toBe("accepted");
    expect((await call("GET", "/friends", ann.accessToken)).body.friends.map((f: any) => f.id)).toEqual([viewerRef(ann.user.id, ben.user.id)]);
  });
  it("removes, and blocking hides a player from requests", async () => {
    await befriend(ann, dee);
    expect((await call("DELETE", `/friends/${dee.user.id}`, ann.accessToken)).status).toBe(200);
    expect((await call("GET", "/friends", dee.accessToken)).body.friends).toEqual([]);
    await call("POST", "/blocks", dee.accessToken, { userId: ann.user.id });
    expect((await call("POST", "/friends", ann.accessToken, { handle: dee.user.handle })).status).toBe(404);
    expect((await call("GET", `/users/search?handle=${dee.user.handle}`, ann.accessToken)).body.user).toBe(null);
    await call("DELETE", `/blocks/${ann.user.id}`, dee.accessToken);
  });
});

describe("group lobbies", () => {
  it("splits a 3-player game into groups and seats the host's group", async () => {
    const r = await call("POST", "/lobbies", ann.accessToken, { name: "Three-way", players: 3, hostGroup: 2 });
    expect(r.status).toBe(200);
    expect(r.body.groups).toEqual([["J", "G"], ["B"], ["A", "R"]]);
    const v = (await call("GET", `/games/${r.body.id}`, ann.accessToken)).body;
    expect(v.mine.sort()).toEqual(["G", "J"]);
    expect(v.config.groups).toEqual(r.body.groups);
    expect(v.seats.filter((s: any) => s.kind === "open").map((s: any) => s.power).sort()).toEqual(["A", "B", "R"]);
  });
  it("invites a friend into a seat, and starts by itself when every group has joined", async () => {
    const lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Duel", players: 2, hostGroup: 1 })).body; // Ann: Axis
    expect((await call("POST", `/games/${lobby.id}/invites`, ann.accessToken, { handle: cy.user.handle })).status).toBe(404); // not a friend
    const inv = await call("POST", `/games/${lobby.id}/invites`, ann.accessToken, { handle: ben.user.handle });
    expect(inv.body.group).toBe(1);
    const mine = (await call("GET", "/invites", ben.accessToken)).body.invites;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ gameId: lobby.id, groupLabel: "United Kingdom and United States and Russia", from: { handle: ann.user.handle } });
    const acc = await call("POST", `/invites/${mine[0].id}/accept`, ben.accessToken);
    expect(acc.body).toMatchObject({ id: lobby.id, started: true });
    const v = (await call("GET", `/games/${lobby.id}`, ben.accessToken)).body;
    expect(v.status).toBe("active");
    expect(v.mine.sort()).toEqual(["A", "B", "R"]);
    expect((await call("GET", "/invites", ben.accessToken)).body.invites).toEqual([]);
  });
  it("starts now with the CPU in empty seats, and a late player takes a CPU seat over", async () => {
    const lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Start now", players: 4 })).body;
    expect((await call("POST", `/games/${lobby.id}/start-now`, ben.accessToken)).status).toBe(403);
    const s = await call("POST", `/games/${lobby.id}/start-now`, ann.accessToken);
    expect(s.body.status).toBe("active");
    expect(s.body.seats.filter((x: any) => x.cpuFill).length).toBe(4); // B, A+R, J... every power but Ann's group
    const j = await call("POST", "/lobbies/join", cy.accessToken, { code: lobby.inviteCode, group: 3 });
    expect(j.status).toBe(200);
    const v = (await call("GET", `/games/${lobby.id}`, cy.accessToken)).body;
    expect(v.mine).toEqual(lobby.groups[3]);
    expect(v.seats.find((x: any) => x.power === lobby.groups[3][0])).toMatchObject({ kind: "human", cpuFill: false });
  });
  it("lets a guest leave a lobby and the host cancel it", async () => {
    const lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Leaving", players: 3 })).body;
    await call("POST", "/lobbies/join", dee.accessToken, { code: lobby.inviteCode });
    expect((await call("POST", `/games/${lobby.id}/leave`, dee.accessToken)).body.cancelled).toBe(false);
    expect((await call("GET", `/games/${lobby.id}`, dee.accessToken)).status).toBe(403);
    expect((await call("POST", `/games/${lobby.id}/leave`, ann.accessToken)).body.cancelled).toBe(true);
    expect((await pool.query("select 1 from games where id = $1", [lobby.id])).rowCount).toBe(0);
  });
  it("hands a leaver's running seats to the CPU and passes their turn", async () => {
    const lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Walkout", players: 2, hostGroup: 1 })).body; // Ann: J+G, moves first
    await call("POST", "/lobbies/join", ben.accessToken, { code: lobby.inviteCode });
    expect((await call("POST", `/games/${lobby.id}/leave`, ann.accessToken)).status).toBe(200);
    await passOverdue();
    const v = (await call("GET", `/games/${lobby.id}`, ben.accessToken)).body;
    expect(v.seats.filter((s: any) => s.kind === "bot").map((s: any) => s.power).sort()).toEqual(["G", "J"]);
    expect(["B", "A", "R"]).toContain(v.state.active);
  });
});

describe("Find a game", () => {
  it("opens a public lobby, then pairs the next player into it and starts", async () => {
    const first = await call("POST", "/matchmaking", cy.accessToken, { players: 2 });
    expect(first.body.created).toBe(true);
    const again = await call("POST", "/matchmaking", cy.accessToken, { players: 2 }); // not into your own
    expect(again.body.created).toBe(true);
    const second = await call("POST", "/matchmaking", dee.accessToken, { players: 2 });
    expect(second.body).toMatchObject({ id: first.body.id, created: false, started: true });
  });
  it("lists open public lobbies to browse, and joins the side picked", async () => {
    const pub = (await call("POST", "/lobbies", cy.accessToken, { name: "Open four", players: 4, hostGroup: 3, public: true, turnHours: 12 })).body;
    const priv = (await call("POST", "/lobbies", cy.accessToken, { name: "Closed four", players: 4 })).body;
    const list = async (who: S, q = "") => (await call("GET", `/lobbies/open${q}`, who.accessToken)).body.lobbies as any[];
    const seen = (await list(dee)).find((l) => l.id === pub.id);
    expect(seen).toMatchObject({ name: "Open four", players: 4, turnHours: 12, host: { handle: cy.user.handle } });
    expect(seen.groups.map((g: any) => [g.label, g.open, g.player])).toEqual([
      ["Germany", false, cy.user.handle], ["United Kingdom", true, null], ["United States and Russia", true, null], ["Japan", true, null]]);
    expect((await list(dee)).some((l) => l.id === priv.id)).toBe(false); // private lobbies stay hidden
    expect((await list(cy)).some((l) => l.id === pub.id)).toBe(false); // not your own
    expect((await list(dee, "?players=4")).some((l) => l.id === pub.id)).toBe(true);
    expect((await list(dee, "?players=3")).some((l) => l.id === pub.id)).toBe(false);
    const j = await call("POST", "/lobbies/join", dee.accessToken, { gameId: pub.id, group: 2 });
    expect(j.body).toMatchObject({ id: pub.id, group: 2, started: false });
    expect((await list(dee)).some((l) => l.id === pub.id)).toBe(false); // you're in it now
    expect((await list(ann)).find((l) => l.id === pub.id).groups[2]).toMatchObject({ open: false, player: dee.user.handle });
  });
  it("never pairs players who blocked each other", async () => {
    await call("POST", "/blocks", ann.accessToken, { userId: ben.user.id });
    const a = await call("POST", "/matchmaking", ann.accessToken, { players: 5 });
    const b = await call("POST", "/matchmaking", ben.accessToken, { players: 5 });
    expect(b.body.id).not.toBe(a.body.id);
  });
});

describe("Open games (public lobbies)", () => {
  let eve: S, fay: S, gus: S, hal: S;
  beforeAll(async () => {
    eve = await signIn(app, "eve@lb.dev", "Eve");
    fay = await signIn(app, "fay@lb.dev", "Fay");
    gus = await signIn(app, "gus@lb.dev", "Gus");
    hal = await signIn(app, "hal@lb.dev", "Hal");
  });
  const list = async (who: S, q = "") => (await call("GET", `/lobbies/open${q}`, who.accessToken)).body.lobbies as any[];
  const listed = async (who: S, id: string) => (await list(who)).some((l) => l.id === id);
  const lobby = async (host: S, body: Record<string, unknown>) => (await call("POST", "/lobbies", host.accessToken, { name: "Test", players: 2, ...body })).body;

  it("needs a signed-in player", async () => {
    expect((await call("GET", "/lobbies/open", "")).status).toBe(401);
  });
  it("lists only games made public: never by default or with public off", async () => {
    const plain = await lobby(eve, {});
    const off = await lobby(eve, { public: false });
    const on = await lobby(eve, { public: true });
    expect(await listed(fay, plain.id)).toBe(false);
    expect(await listed(fay, off.id)).toBe(false);
    expect(await listed(fay, on.id)).toBe(true);
    expect((await call("GET", `/games/${plain.id}`, eve.accessToken)).body.config.public).toBe(false);
    for (const g of [plain, off, on]) await call("POST", `/games/${g.id}/leave`, eve.accessToken);
    expect(await listed(fay, on.id)).toBe(false); // the host cancelled it
  });
  it("never seats anyone in a private game by its id; its code still works", async () => {
    const priv = await lobby(eve, { players: 3 });
    const r = await call("POST", "/lobbies/join", fay.accessToken, { gameId: priv.id });
    expect(r.status).toBe(404);
    const v = (await call("GET", `/games/${priv.id}`, eve.accessToken)).body;
    expect(v.seats.filter((x: any) => x.kind === "human").map((x: any) => x.userId)).toEqual([eve.user.id]);
    expect((await call("POST", "/lobbies/join", fay.accessToken, { code: priv.inviteCode })).status).toBe(200);
    await call("POST", `/games/${priv.id}/leave`, eve.accessToken);
  });
  it("drops a game once it is full or started, and refuses a side that is taken", async () => {
    const three = await lobby(eve, { players: 3, public: true });
    expect((await call("POST", "/lobbies/join", fay.accessToken, { gameId: three.id, group: 1 })).body).toMatchObject({ group: 1, started: false });
    const taken = await call("POST", "/lobbies/join", gus.accessToken, { gameId: three.id, group: 1 });
    expect(taken.status).toBe(409);
    expect((await list(gus)).find((l) => l.id === three.id).groups.map((g: any) => g.open)).toEqual([false, false, true]);
    expect((await call("POST", "/lobbies/join", gus.accessToken, { gameId: three.id, group: 2 })).body.started).toBe(true);
    expect(await listed(hal, three.id)).toBe(false); // full and running
    expect((await call("POST", "/lobbies/join", hal.accessToken, { gameId: three.id })).status).toBe(409); // no CPU seat to take

    const early = await lobby(eve, { players: 2, public: true });
    await call("POST", `/games/${early.id}/start-now`, eve.accessToken);
    expect(await listed(hal, early.id)).toBe(false); // started with the CPU: no longer a lobby
  });
  it("lists a seat again when a guest leaves", async () => {
    const g = await lobby(eve, { players: 3, public: true });
    await call("POST", "/lobbies/join", fay.accessToken, { gameId: g.id });
    await call("POST", `/games/${g.id}/leave`, fay.accessToken);
    expect(await listed(fay, g.id)).toBe(true);
    expect((await list(gus)).find((l) => l.id === g.id).groups.filter((x: any) => x.open)).toHaveLength(2);
    await call("POST", `/games/${g.id}/leave`, eve.accessToken);
  });
  it("hides a game across a block either way, and refuses joining it", async () => {
    const g = await lobby(eve, { players: 2, public: true });
    await call("POST", "/blocks", eve.accessToken, { userId: hal.user.id }); // host blocks the viewer
    expect(await listed(hal, g.id)).toBe(false);
    expect((await call("POST", "/lobbies/join", hal.accessToken, { gameId: g.id })).status).toBe(409); // candidate 2: the answer a full seat gives (blocks-everywhere.test.ts)
    await call("DELETE", `/blocks/${hal.user.id}`, eve.accessToken);
    expect(await listed(hal, g.id)).toBe(true);
    await call("POST", "/blocks", gus.accessToken, { userId: eve.user.id }); // the viewer blocks the host
    expect(await listed(gus, g.id)).toBe(false);
    await call("DELETE", `/blocks/${eve.user.id}`, gus.accessToken);
    await call("POST", `/games/${g.id}/leave`, eve.accessToken);
  });
  it("shows handles only, and treats a bad size filter as any size", async () => {
    const g = await lobby(eve, { players: 2, public: true });
    const l = (await list(fay, "?players=9")).find((x) => x.id === g.id);
    expect(l.host).toEqual({ handle: eve.user.handle });
    expect(JSON.stringify(l)).not.toContain("eve@lb.dev"); // no email
    expect(JSON.stringify(l)).not.toContain(g.inviteCode); // the list never hands out invite codes
    await call("POST", `/games/${g.id}/leave`, eve.accessToken);
  });
  it("removes a deleted host's lobbies from the list", async () => {
    const g = await lobby(hal, { players: 2, public: true });
    expect(await listed(fay, g.id)).toBe(true);
    const del = await call("DELETE", "/me", hal.accessToken);
    expect(del.status).toBe(200);
    expect(await listed(fay, g.id)).toBe(false);
  });
});

describe("Join window: expired public lobbies stop being offered, and are never changed", () => {
  // The clock is pinned far ahead of every other lobby in this database, so they have all expired and only the lobbies
  // these tests date (by setting created_at on their own synthetic rows) can be listed or matched.
  const T = new Date(Date.UTC(2031, 0, 1, 12, 0, 0, 0));
  const H = 3_600_000;
  const realNow = lobbyClock.now;
  let host: S, guest: S, other: S, friend: S;
  beforeAll(async () => {
    lobbyClock.now = () => T;
    host = await signIn(app, "jw-host@lb.dev", "Host");
    guest = await signIn(app, "jw-guest@lb.dev", "Guest");
    other = await signIn(app, "jw-other@lb.dev", "Other");
    friend = await signIn(app, "jw-friend@lb.dev", "Friend");
  });
  afterAll(() => { lobbyClock.now = realNow; });

  const make = async (who: S, body: Record<string, unknown> = {}) =>
    (await call("POST", "/lobbies", who.accessToken, { name: "Window", players: 4, public: true, ...body })).body as { id: string; inviteCode: string; groups: string[][] };
  const dateIt = (id: string, createdAt: Date) => pool.query("update games set created_at = $2 where id = $1", [id, createdAt]); // test setup only
  const listed = async (who: S, id: string) => ((await call("GET", "/lobbies/open", who.accessToken)).body.lobbies as any[]).some((l) => l.id === id);
  /** Everything stored about a lobby: its games row (every column), its seats and its invitations. */
  const snapshot = async (id: string) => ({
    game: (await pool.query("select row_to_json(g) as r from games g where g.id = $1", [id])).rows[0]?.r ?? null,
    seats: (await pool.query("select row_to_json(s) as r from seats s where s.game_id = $1 order by s.power", [id])).rows.map((x) => x.r),
    invites: (await pool.query("select row_to_json(i) as r from game_invites i where i.game_id = $1 order by i.id", [id])).rows.map((x) => x.r),
  });
  const leave = (who: S, id: string) => call("POST", `/games/${id}/leave`, who.accessToken);
  const leaveLobbies = async (who: S) => {
    for (const g of (await call("GET", "/games", who.accessToken)).body.games) if (g.status === "lobby") await leave(who, g.id);
  };

  it("skips an expired lobby in Find a game and Open games, opens a new one, and leaves the old row exactly as it was", async () => {
    const old = await make(host);
    await dateIt(old.id, new Date(T.getTime() - 25 * H)); // default joinHours: 24
    const before = await snapshot(old.id);
    expect(before.game).toMatchObject({ status: "lobby", host_id: host.user.id });
    expect(await listed(guest, old.id)).toBe(false);
    const m = await call("POST", "/matchmaking", guest.accessToken, { players: 4 });
    expect(m.status).toBe(200);
    expect(m.body.created).toBe(true); // nothing else qualifies, so the player hosts a new public lobby
    expect(m.body.id).not.toBe(old.id);
    expect((await call("GET", `/games/${m.body.id}`, guest.accessToken)).body).toMatchObject({ status: "lobby", hostId: guest.user.id, config: { public: true, players: 4 } });
    expect((await call("POST", "/lobbies/join", other.accessToken, { gameId: old.id })).status).toBe(404); // from a stale Open games list
    expect(await snapshot(old.id)).toEqual(before); // not closed, cancelled, reseated or touched in any way
    await leaveLobbies(guest);
    await leave(host, old.id);
  });

  it("still matches and lists a fresh lobby", async () => {
    const fresh = await make(host);
    await dateIt(fresh.id, new Date(T.getTime() - 1 * H));
    expect(await listed(guest, fresh.id)).toBe(true);
    expect((await call("GET", `/games/${fresh.id}`, host.accessToken)).body.publicListing).toBe("listed");
    const m = await call("POST", "/matchmaking", guest.accessToken, { players: 4 });
    expect(m.body).toMatchObject({ id: fresh.id, created: false, started: false });
    await leave(host, fresh.id);
  });

  it("expires at exactly joinHours: listed 1 ms before, not at the boundary", async () => {
    const a = await make(host); // joinHours 24 (the default)
    const b = await make(host, { joinHours: 2 });
    const c = await make(host);
    await pool.query("update games set config = config - 'joinHours' where id = $1", [c.id]); // an older row without joinHours counts as 24
    await dateIt(a.id, new Date(T.getTime() - 24 * H + 1));
    await dateIt(b.id, new Date(T.getTime() - 2 * H + 1));
    await dateIt(c.id, new Date(T.getTime() - 24 * H + 1));
    for (const g of [a, b, c]) expect(await listed(guest, g.id)).toBe(true);
    lobbyClock.now = () => new Date(T.getTime() + 1); // exactly created_at + joinHours for all three
    try {
      for (const g of [a, b, c]) expect(await listed(guest, g.id)).toBe(false);
      expect([a.id, b.id, c.id]).not.toContain((await call("POST", "/matchmaking", guest.accessToken, { players: 4 })).body.id);
      expect((await call("POST", "/lobbies/join", other.accessToken, { gameId: b.id })).status).toBe(404);
      for (const g of [a, b, c]) expect((await call("GET", `/games/${g.id}`, host.accessToken)).body.publicListing).toBe("expired");
    } finally { lobbyClock.now = () => T; }
    expect((await call("GET", `/games/${a.id}`, host.accessToken)).body.publicListing).toBe("listed");
    await leaveLobbies(guest);
    for (const g of [a, b, c]) await leave(host, g.id);
  });

  it("still lets the invite code and invitations into an expired lobby, and the host can Start now", async () => {
    await befriend(host, friend);
    const old = await make(host, { invite: [friend.user.id] }); // friend invited to group 1
    await dateIt(old.id, new Date(T.getTime() - 48 * H));
    expect((await call("GET", `/games/${old.id}`, host.accessToken)).body.publicListing).toBe("expired");
    const byCode = await call("POST", "/lobbies/join", other.accessToken, { code: old.inviteCode, group: 2 });
    expect(byCode.status).toBe(200);
    expect(byCode.body).toMatchObject({ id: old.id, started: false });
    const inv = (await call("GET", "/invites", friend.accessToken)).body.invites.find((i: any) => i.gameId === old.id);
    expect((await call("POST", `/invites/${inv.id}/accept`, friend.accessToken)).body).toMatchObject({ id: old.id, group: 1, started: false });
    expect(await listed(guest, old.id)).toBe(false);
    expect((await call("POST", `/games/${old.id}/start-now`, host.accessToken)).body.status).toBe("active");
    expect((await call("GET", `/games/${old.id}`, host.accessToken)).body.publicListing).toBeUndefined(); // no longer a lobby
  });

  it("marks only public lobbies; a private one joins by code as before", async () => {
    const priv = await make(host, { public: false });
    await dateIt(priv.id, new Date(T.getTime() - 48 * H));
    expect((await call("GET", `/games/${priv.id}`, host.accessToken)).body.publicListing).toBeUndefined();
    expect((await call("POST", "/lobbies/join", other.accessToken, { code: priv.inviteCode })).status).toBe(200);
    await leave(host, priv.id);
  });

  it("still hides a fresh lobby across a block", async () => {
    const g = await make(host);
    await dateIt(g.id, new Date(T.getTime() - 1 * H));
    await call("POST", "/blocks", host.accessToken, { userId: other.user.id });
    expect(await listed(other, g.id)).toBe(false);
    expect((await call("POST", "/matchmaking", other.accessToken, { players: 4 })).body.id).not.toBe(g.id);
    await call("DELETE", `/blocks/${other.user.id}`, host.accessToken);
    expect(await listed(other, g.id)).toBe(true);
    await leaveLobbies(other);
    await leave(host, g.id);
  });

  // Bans exist only on feature/moderation-and-revocation. This runs by itself once that branch is merged in (the 0.3.0
  // candidate): a banned host's lobbies must never be listed or matched, fresh or not.
  const moderation = fs.existsSync(new URL("./moderation.ts", import.meta.url));
  it.skipIf(!moderation)("[0.3.0 candidate] never offers a banned host's lobby", async () => {
    const banned = await signIn(app, "jw-banned@lb.dev", "Banned");
    const g = await make(banned);
    await dateIt(g.id, new Date(T.getTime() - 1 * H));
    expect(await listed(guest, g.id)).toBe(true);
    const { banUser } = await import(/* @vite-ignore */ "./moderation" as string);
    await banUser(banned.user.id, "other", { note: "test" });
    expect(await listed(guest, g.id)).toBe(false);
    expect((await call("POST", "/matchmaking", guest.accessToken, { players: 4 })).body.id).not.toBe(g.id);
    await leaveLobbies(guest);
  });
});

// The name filter (#188, fix/filter-user-names) exists only in the 0.3.0 candidate. This runs by itself once names.ts is
// merged in, with the integration patch described in #189: /me says how other players see your handle (handleShown),
// and Open games stars out other players' names and handles like every other list.
const namesFilter = fs.existsSync(new URL("./names.ts", import.meta.url));
describe.skipIf(!namesFilter)("[0.3.0 candidate] Open games and Find a game with the name filter", () => {
  // Offensive examples are ROT13, as in names.test.ts.
  const r = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13)));
  let masked: (s: string) => string;
  let clean: S, flagged: S, viewer: S, blocker: S;
  beforeAll(async () => {
    ({ masked } = await import(/* @vite-ignore */ "./names" as string));
    clean = await signIn(app, "nf-clean@lb.dev", "Clean");
    flagged = await signIn(app, "nf-flagged@lb.dev", "Flagged");
    viewer = await signIn(app, "nf-viewer@lb.dev", "Viewer");
    blocker = await signIn(app, "nf-blocker@lb.dev", "Blocker");
    // A stored handle and name from before the filter (written straight to the database, as #188's tests do).
    await pool.query("update users set handle = $2, name = $3 where id = $1", [flagged.user.id, `${r("fyhg")}_99`, `Big ${r("snttbg")}`]);
  });
  const open = async (who: S) => (await call("GET", "/lobbies/open", who.accessToken)).body.lobbies as any[];

  it("Find a game's disclosure: your own handle as others see it (as stored when clean, starred out when flagged)", async () => {
    const mine = (await call("GET", "/me", clean.accessToken)).body.user;
    expect(mine.handleShown).toBe(mine.handle); // unmasked: it's what everyone sees
    const theirs = (await call("GET", "/me", flagged.accessToken)).body.user;
    expect(theirs.handle).toBe(`${r("fyhg")}_99`); // the owner still sees the stored handle in their account
    expect(theirs.handleShown).toBe(masked(theirs.handle)); // but the disclosure says what Open games will show
    expect(theirs.handleShown).not.toBe(theirs.handle);
    expect(theirs.nameNeedsChange).toBe(true);
  });

  it("stars out other hosts' names, handles and game names in Open games, and never shows a blocked host", async () => {
    const g = (await call("POST", "/lobbies", flagged.accessToken, { name: "Window", players: 3, public: true })).body;
    await pool.query("update games set name = $2, created_at = $3 where id = $1", [g.id, `${r("fyhg")} war`, new Date(lobbyClock.now().getTime() - 3_600_000)]);
    const seen = (await open(viewer)).find((l) => l.id === g.id);
    expect(seen.host.handle).toBe(masked(`${r("fyhg")}_99`));
    expect(seen.name).toBe(masked(`${r("fyhg")} war`));
    expect(seen.groups[0].player).toBe(masked(`${r("fyhg")}_99`));
    expect(JSON.stringify(seen)).not.toContain(r("fyhg"));
    await call("POST", "/blocks", blocker.accessToken, { userId: flagged.user.id });
    expect((await open(blocker)).some((l) => l.id === g.id)).toBe(false);
    expect((await call("POST", "/matchmaking", blocker.accessToken, { players: 3 })).body.id).not.toBe(g.id);
    await call("DELETE", `/blocks/${flagged.user.id}`, blocker.accessToken);
    await call("POST", `/games/${g.id}/leave`, flagged.accessToken);
    for (const x of (await call("GET", "/games", blocker.accessToken)).body.games) if (x.status === "lobby") await call("POST", `/games/${x.id}/leave`, blocker.accessToken);
  });
});
