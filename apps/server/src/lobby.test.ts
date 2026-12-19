import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { passOverdue } = await import("./games");
const { caller, signIn } = await import("./test-helpers");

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
    expect((await call("GET", `/users/search?handle=@${ben.user.handle}`, ann.accessToken)).body.user.id).toBe(ben.user.id);
    expect((await call("GET", "/users/search?handle=nobody_here", ann.accessToken)).body.user).toBe(null);
    expect((await call("GET", `/users/search?handle=${ann.user.handle}`, ann.accessToken)).body.user).toBe(null); // not yourself
  });
  it("requests, lists and accepts", async () => {
    await call("POST", "/friends", ann.accessToken, { handle: ben.user.handle });
    expect((await call("GET", "/friends", ann.accessToken)).body.outgoing.map((f: any) => f.id)).toEqual([ben.user.id]);
    const benSide = (await call("GET", "/friends", ben.accessToken)).body;
    expect(benSide.incoming.map((f: any) => f.handle)).toEqual([ann.user.handle]);
    // asking back accepts
    expect((await call("POST", "/friends", ben.accessToken, { handle: ann.user.handle })).body.status).toBe("accepted");
    expect((await call("GET", "/friends", ann.accessToken)).body.friends.map((f: any) => f.id)).toEqual([ben.user.id]);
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
    expect((await call("POST", "/lobbies/join", hal.accessToken, { gameId: g.id })).status).toBe(404);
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
