// Report and block across clients: what the web's chat sends (apps/web/src/safety.ts) and what another device of the
// same player (an iOS-shaped session and socket) then sees. Synthetic accounts only.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
// The operator commands arrive with #175 (feature/moderation-and-revocation). Until that is in this branch the
// list-reports check below is skipped; on the candidate (with #175) it runs.
const moderationPath = "./moderation";
const moderation: { runModeration?: (args: string[], out: (l: string) => void) => Promise<number> } | null =
  await import(/* @vite-ignore */ moderationPath).catch(() => null);

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type Session = Awaited<ReturnType<typeof signIn>>;
let annWeb: Session, annIos: Session, ben: Session;
let gameId = "";

/** A socket signed in as `token`, collecting what the server sends. */
async function socket(token: string, game?: string) {
  const ws = await app.injectWS("/ws");
  const got: any[] = [];
  const waiters: { pred: (m: any) => boolean; done: (m: any) => void }[] = [];
  ws.on("message", (raw: Buffer) => {
    const m = JSON.parse(raw.toString());
    got.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); }
  });
  const next = (pred: (m: any) => boolean, ms = 3000) => new Promise<any>((ok, fail) => {
    const hit = got.find(pred);
    if (hit) { got.splice(got.indexOf(hit), 1); return ok(hit); }
    const t = setTimeout(() => fail(new Error(`timed out; got ${JSON.stringify(got)}`)), ms);
    waiters.push({ pred, done: (m) => { clearTimeout(t); got.splice(got.indexOf(m), 1); ok(m); } });
  });
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  send({ type: "auth", token });
  await next((m) => m.type === "ready");
  if (game) { send({ type: "subscribe", game }); await next((m) => m.type === "subscribed"); }
  return { ws, got, next };
}
const chatOf = async (s: Session) => ((await call("GET", `/games/${gameId}`, s.accessToken)).body.state.chat as { text: string; from: string }[]).map((m) => m.text);

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, chat_reports cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  annWeb = await signIn(app, "ann@safety.dev", "Ann", "web");
  annIos = await signIn(app, "ann@safety.dev", undefined, "ios"); // the same account on an iPhone
  ben = await signIn(app, "ben@safety.dev", "Ben");
  const g = (await call("POST", "/games", annWeb.accessToken, { name: "Safety", power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
  gameId = g.id;
  await call("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
  await call("POST", `/games/${gameId}/start`, annWeb.accessToken);
  // friends, so the block has a friendship to end
  await call("POST", "/friends", annWeb.accessToken, { handle: ben.user.handle });
  await call("POST", `/friends/${annWeb.user.id}/accept`, ben.accessToken);
  await call("POST", `/games/${gameId}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "Synthetic message one" } });
  await call("POST", `/games/${gameId}/action`, annWeb.accessToken, { action: { type: "chat", from: "J", channel: "all", text: "Synthetic reply" } });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("a report made on the web", () => {
  it("is stored with the reason the web sends, once per message", async () => {
    const msg = (await call("GET", `/games/${gameId}`, annWeb.accessToken)).body.state.chat.find((m: any) => m.from === "B");
    const reason = "Harassment, hate or threats: synthetic detail";
    const r = await call("POST", `/games/${gameId}/report`, annWeb.accessToken, { messageId: msg.id, reason });
    expect(r.status).toBe(200);
    const row = (await pool.query("select * from chat_reports where id = $1", [r.body.id])).rows[0];
    expect(row).toMatchObject({ reporter_id: annWeb.user.id, reported_id: ben.user.id, text: "Synthetic message one", reason });
    // again, from the web or from the same player's iPhone: 409, still one report
    const again = await call("POST", `/games/${gameId}/report`, annIos.accessToken, { messageId: msg.id, reason: "Spam or cheating" });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("You've already reported this message");
    expect((await pool.query("select count(*)::int as n from chat_reports where message_id = $1 and game_id = $2", [msg.id, gameId])).rows[0].n).toBe(1);
    // another player may still report the same message
    expect((await call("POST", `/games/${gameId}/report`, ben.accessToken, { messageId: msg.id, reason: "Something else" })).status).toBe(200);
  });
  it.skipIf(!moderation?.runModeration)("shows in the operator's moderation list-reports (candidate only: needs #175)", async () => {
    const lines: string[] = [];
    expect(await moderation!.runModeration!(["list-reports"], (l) => lines.push(l))).toBe(0);
    const out = lines.join("\n");
    expect(out).toContain(`@${ben.user.handle} reported by @${annWeb.user.handle}`);
    expect(out).toContain("Harassment, hate or threats: synthetic detail");
  });
});

describe("a block made on the web", () => {
  it("hides their chat in the iPhone's fetch and tells the iPhone at once", async () => {
    const phone = await socket(annIos.accessToken, gameId);
    const benSock = await socket(ben.accessToken, gameId);
    expect(await chatOf(annIos)).toContain("Synthetic message one");

    expect((await call("POST", "/blocks", annWeb.accessToken, { game: gameId, power: "B" })).status).toBe(200);

    // the phone is told its blocked list changed and to fetch the open game again (no version: always reload)
    expect((await phone.next((m) => m.type === "user")).what).toBe("blocks");
    const ev = await phone.next((m) => m.type === "game");
    expect(ev).toEqual({ type: "game", id: gameId });
    // what the iOS client then fetches leaves Ben out
    expect(await chatOf(annIos)).toEqual(["Synthetic reply"]);
    expect((await call("GET", "/blocks", annIos.accessToken)).body.blocks.map((b: any) => b.handle)).toEqual([ben.user.handle]);
    // the friendship ended; Ben's friends list is refreshed, but he is not sent the game reload or a "blocks" event
    expect((await call("GET", "/friends", annIos.accessToken)).body.friends).toEqual([]);
    expect((await benSock.next((m) => m.type === "user")).what).toBe("friends");
    await new Promise((r) => setTimeout(r, 150));
    expect(benSock.got.filter((m) => m.type === "game" || (m.type === "user" && m.what === "blocks"))).toEqual([]);
    // and Ben still sees everything (a block only changes the blocker's view)
    expect(await chatOf(ben)).toEqual(["Synthetic message one", "Synthetic reply"]);
    phone.ws.terminate(); benSock.ws.terminate();
  });
  it("stops friend requests and handle search both ways", async () => {
    expect((await call("POST", "/friends", ben.accessToken, { handle: annWeb.user.handle })).status).toBe(404);
    expect((await call("GET", `/users/search?handle=${annWeb.user.handle}`, ben.accessToken)).body.user).toBeNull();
    expect((await call("GET", `/users/search?handle=${ben.user.handle}`, annIos.accessToken)).body.user).toBeNull();
  });
  it("unblocking (from the iPhone) brings the chat back on the web, with the same events", async () => {
    const web = await socket(annWeb.accessToken, gameId);
    expect((await call("DELETE", `/blocks/${ben.user.id}`, annIos.accessToken)).status).toBe(200);
    expect((await web.next((m) => m.type === "user")).what).toBe("blocks");
    expect(await web.next((m) => m.type === "game")).toEqual({ type: "game", id: gameId });
    expect(await chatOf(annWeb)).toEqual(["Synthetic message one", "Synthetic reply"]);
    web.ws.terminate();
  });
});
