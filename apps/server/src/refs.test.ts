// [0.3.0 candidate 2] P3: other players' account ids never reach a client. Game views (seats, host), friends, handle
// search and the blocked list carry a per-viewer reference instead (refs.ts); the routes that take another player
// resolve it among the viewer's own rows. The field names are unchanged, so the web and iOS apps need no change.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
const { viewerRef, resolveRef } = await import("./refs");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cy: S, dee: S;
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** Every account id in a response other than the viewer's own (game and request ids are allowed). */
const otherIds = (body: unknown, viewer: S, everyone: S[]) =>
  (JSON.stringify(body).match(UUIDS) ?? []).filter((x) => x !== viewer.user.id && everyone.some((p) => p.user.id === x));

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@refs.dev", "Ann");
  ben = await signIn(app, "ben@refs.dev", "Ben");
  cy = await signIn(app, "cy@refs.dev", "Cy");
  dee = await signIn(app, "dee@refs.dev", "Dee");
});
afterAll(async () => { await app.close(); await pool.end(); });
const all = () => [ann, ben, cy, dee];

describe("[0.3.0 candidate 2] P3: no other player's account id in what a player receives", () => {
  it("a reference is the same for one viewer, different for each viewer, and never the id", () => {
    expect(viewerRef(ann.user.id, ben.user.id)).toBe(viewerRef(ann.user.id, ben.user.id));
    expect(viewerRef(ann.user.id, ben.user.id)).not.toBe(viewerRef(cy.user.id, ben.user.id));
    expect(viewerRef(ann.user.id, ben.user.id)).toMatch(/^p_[0-9a-f]{24}$/);
    expect(viewerRef(ann.user.id, ann.user.id)).toBe(ann.user.id); // your own id stays yours
    expect(resolveRef(ann.user.id, viewerRef(ann.user.id, ben.user.id), [cy.user.id, ben.user.id])).toBe(ben.user.id);
    expect(resolveRef(ann.user.id, viewerRef(cy.user.id, ben.user.id), [ben.user.id])).toBeNull(); // someone else's reference
    expect(resolveRef(ann.user.id, "'; drop table users; --", [ben.user.id])).toBeNull();
  });

  it("friends: requests, lists, search, accept and remove work by reference; no account id is sent", async () => {
    expect((await call("POST", "/friends", ann.accessToken, { handle: ben.user.handle })).body.status).toBe("pending");
    const incoming = (await call("GET", "/friends", ben.accessToken)).body;
    expect(otherIds(incoming, ben, all())).toEqual([]);
    expect(incoming.incoming[0].id).toBe(viewerRef(ben.user.id, ann.user.id));
    // someone else's reference for Ann doesn't accept her request
    expect((await call("POST", `/friends/${viewerRef(cy.user.id, ann.user.id)}/accept`, ben.accessToken)).status).toBe(404);
    expect((await call("POST", `/friends/${incoming.incoming[0].id}/accept`, ben.accessToken)).body.status).toBe("accepted");
    const found = (await call("GET", `/users/search?handle=${ben.user.handle}`, cy.accessToken)).body;
    expect(otherIds(found, cy, all())).toEqual([]);
    expect(found.user.id).toBe(viewerRef(cy.user.id, ben.user.id));
    // removing by reference (and, from an open tab that still holds one, by the account id itself)
    await call("POST", "/friends", cy.accessToken, { handle: dee.user.handle });
    expect((await call("DELETE", `/friends/${viewerRef(cy.user.id, dee.user.id)}`, cy.accessToken)).status).toBe(200);
    expect((await call("GET", "/friends", cy.accessToken)).body.outgoing).toEqual([]);
    await call("POST", "/friends", cy.accessToken, { handle: dee.user.handle });
    expect((await call("DELETE", `/friends/${dee.user.id}`, cy.accessToken)).status).toBe(200);
    expect((await call("GET", "/friends", cy.accessToken)).body.outgoing).toEqual([]);
  });

  it("game views: seats and host are references for everyone but the viewer; invites by a friend card's reference", async () => {
    const lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Refs war", players: 3, hostGroup: 0, invite: [viewerRef(ann.user.id, ben.user.id)] })).body;
    expect((await call("GET", "/invites", ben.accessToken)).body.invites.map((i: any) => i.gameId)).toEqual([lobby.id]); // the invite from the card
    expect((await call("POST", "/lobbies/join", ben.accessToken, { code: lobby.inviteCode })).status).toBe(200);
    const asBen = (await call("GET", `/games/${lobby.id}`, ben.accessToken)).body;
    const asAnn = (await call("GET", `/games/${lobby.id}`, ann.accessToken)).body;
    expect(otherIds(asBen, ben, all())).toEqual([]);
    expect(otherIds(asAnn, ann, all())).toEqual([]);
    expect(asBen.hostId).toBe(viewerRef(ben.user.id, ann.user.id)); // not the host: a reference, equal to the host's seat's
    expect(asBen.seats.find((s: any) => s.userId === asBen.hostId)).toMatchObject({ userName: "Ann" });
    expect(asAnn.hostId).toBe(ann.user.id); // the host sees their own id, so "am I the host" is unchanged in the apps
    expect(asBen.seats.filter((s: any) => asBen.mine.includes(s.power)).every((s: any) => s.userId === ben.user.id)).toBe(true);
    // the friend card's reference invites into this lobby; someone else's reference for the same friend doesn't
    const dg = (await call("POST", "/lobbies", ben.accessToken, { name: "Second", players: 2, hostGroup: 0 })).body;
    expect((await call("POST", `/games/${dg.id}/invites`, ben.accessToken, { userId: viewerRef(cy.user.id, ann.user.id) })).status).toBe(404);
    expect((await call("POST", `/games/${dg.id}/invites`, ben.accessToken, { userId: viewerRef(ben.user.id, ann.user.id) })).status).toBe(200);
  });

  it("blocks: the list carries references, Unblock takes one (or the id); someone else's reference doesn't unblock", async () => {
    await call("POST", "/blocks", dee.accessToken, { handle: cy.user.handle });
    const list = (await call("GET", "/blocks", dee.accessToken)).body;
    expect(otherIds(list, dee, all())).toEqual([]);
    expect(list.blocks[0].id).toBe(viewerRef(dee.user.id, cy.user.id));
    expect((await call("DELETE", `/blocks/${viewerRef(ann.user.id, cy.user.id)}`, dee.accessToken)).status).toBe(404);
    expect((await call("DELETE", `/blocks/${list.blocks[0].id}`, dee.accessToken)).status).toBe(200);
    expect((await call("GET", "/blocks", dee.accessToken)).body.blocks).toEqual([]);
    await call("POST", "/blocks", dee.accessToken, { handle: cy.user.handle });
    expect((await call("DELETE", `/blocks/${cy.user.id}`, dee.accessToken)).status).toBe(200);
  });
});
