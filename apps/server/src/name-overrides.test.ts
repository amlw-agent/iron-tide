// Neutral display overrides for names (operator commands, shown everywhere, original kept, audited) and reports about
// names and games from Open games (stored, deduplicated, rate-limited, emailed with retries), plus Block host.
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.MODERATOR_EMAIL = "mod@names.dev";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.APNS_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "K2D5T4JT6T";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { createMailer, setMailer } = await import("./mailer");
const { settled } = await import("./background");
const { setPushSender, pushesSettled } = await import("./push");
const { retryReportNotifications, REPORTS_PER_HOUR } = await import("./safety");
const { runModeration } = await import("./moderation");
const { caller, signIn } = await import("./test-helpers");
const { viewerRef } = await import("./refs");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cy: S, dee: S, hal: S;
const pushes: { token: string; payload: any }[] = [];
const logLines: string[] = [];
const consoleLines: string[] = [];

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, chat_reports, devices, name_overrides, moderation_actions cascade");
  app = await buildApp({ logStream: { write: (l: string) => { logLines.push(l); } } });
  await app.ready();
  call = caller(app);
  setPushSender(async (_env, token, payload) => { pushes.push({ token, payload }); return 200; });
  for (const k of ["log", "error", "warn", "info"] as const) {
    const orig = console[k].bind(console);
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { consoleLines.push(a.map(String).join(" ")); orig(...a); });
  }
  ann = await signIn(app, "ann@names.dev", "Ann Rude");
  ben = await signIn(app, "ben@names.dev", "Ben");
  cy = await signIn(app, "cy@names.dev", "Cy");
  dee = await signIn(app, "dee@names.dev", "Dee");
  hal = await signIn(app, "hal@names.dev", "Hal");
  expect((await call("PATCH", "/me", ann.accessToken, { handle: "rude_ann" })).status).toBe(200);
  for (const [s, t] of [[ann, "aa"], [ben, "bb"], [cy, "cc"], [dee, "dd"]] as const) await call("POST", "/me/devices", s.accessToken, { token: t.repeat(32), env: "sandbox" });
});
afterAll(async () => { vi.restoreAllMocks(); setMailer(createMailer()); await app.close(); await pool.end(); });
afterEach(() => { setMailer(createMailer()); });

/** Run an operator command, returning its exit code and output. */
async function mod(...args: string[]) {
  const out: string[] = [];
  const code = await runModeration(args, (l) => out.push(l));
  return { code, out: out.join("\n") };
}
const befriend = async (a: S, b: S) => {
  await call("POST", "/friends", a.accessToken, { handle: b.user.handle });
  await call("POST", `/friends/${a.user.id}/accept`, b.accessToken);
};
/** ROT13, so the test file holds no slurs (as in the engine's filter tests). */
const r13 = (s: string) => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const lastMailTo = async (email: string) => (await pool.query("select subject, body from outbox where to_email = $1 order by id desc limit 1", [email])).rows[0];

describe("name overrides", () => {
  let lobby: string, shown: { name: string; handle: string };

  it("refuses an override without a reason category or an operator", async () => {
    expect((await mod("override-name", "user", "@rude_ann", "--operator", "john")).code).toBe(2);
    expect((await mod("override-name", "user", "@rude_ann", "--reason", "rude", "--operator", "john")).code).toBe(2);
    expect((await mod("override-name", "user", "@rude_ann", "--reason", "offensive")).code).toBe(2);
    expect((await mod("override-name", "user", "@nobody_here", "--reason", "offensive", "--operator", "john")).code).toBe(1);
    expect((await mod("override-name", "planet", "x", "--reason", "offensive", "--operator", "john")).code).toBe(2);
    expect((await pool.query("select count(*)::int n from name_overrides")).rows[0].n).toBe(0);
  });

  it("shows a neutral name for the player in every view, list, push and email, and keeps the original", async () => {
    lobby = (await call("POST", "/lobbies", ann.accessToken, { name: "Ann's war", players: 3, public: true })).body.id;
    await call("POST", "/lobbies/join", ben.accessToken, { gameId: lobby, group: 1 });
    await befriend(ann, cy);

    const r = await mod("override-name", "user", "@rude_ann", "--reason", "offensive", "--operator", "john");
    expect(r.code).toBe(0);
    const { rows: [u] } = await pool.query("select name, handle, shown_name, shown_handle from users where id = $1", [ann.user.id]);
    expect(u).toMatchObject({ name: "Ann Rude", handle: "rude_ann" }); // the original is kept, untouched
    expect(u.shown_name).toMatch(/^Player \d{4}$/);
    expect(u.shown_handle).toBe(u.shown_name.replace("Player ", "player-"));
    shown = { name: u.shown_name, handle: u.shown_handle };
    expect(r.out).toContain(shown.name);
    expect(r.out).not.toContain("Ann Rude"); // the operator's output never repeats the original

    const hidden = (x: unknown) => { const j = JSON.stringify(x); expect(j).not.toContain("Ann Rude"); expect(j).not.toContain("rude_ann"); };
    // the game view (the lobby): seats carry the shown name and handle
    const view = (await call("GET", `/games/${lobby}`, ben.accessToken)).body;
    expect(view.seats.find((s: any) => s.userId === viewerRef(ben.user.id, ann.user.id))).toMatchObject({ userName: shown.name, handle: shown.handle });
    hidden(view);
    // Open games: the host and the sides
    const open = (await call("GET", "/lobbies/open", dee.accessToken)).body.lobbies.find((l: any) => l.id === lobby);
    expect(open.host.handle).toBe(shown.handle);
    expect(open.groups[0].player).toBe(shown.handle);
    hidden(open);
    // friends and search (the real handle still finds the player, who is shown neutrally)
    const friends = (await call("GET", "/friends", cy.accessToken)).body.friends;
    expect(friends[0]).toMatchObject({ id: viewerRef(cy.user.id, ann.user.id), name: shown.name, handle: shown.handle });
    hidden(friends);
    const found = (await call("GET", "/users/search?handle=rude_ann", dee.accessToken)).body.user;
    expect(found).toMatchObject({ id: viewerRef(dee.user.id, ann.user.id), name: shown.name, handle: shown.handle });
    hidden(found);
    // invitations: the list, the push and the email
    pushes.length = 0;
    const g2 = (await call("POST", "/lobbies", ann.accessToken, { name: "Second", players: 2, invite: [] })).body.id;
    expect((await call("POST", `/games/${g2}/invites`, ann.accessToken, { userId: cy.user.id })).status).toBe(200);
    const inv = (await call("GET", "/invites", cy.accessToken)).body.invites[0];
    expect(inv.from).toEqual({ handle: shown.handle, name: shown.name });
    await pushesSettled();
    const invitePush = pushes.find((p) => p.token === "cc".repeat(32) && p.payload.kind === "invite");
    expect(invitePush!.payload.aps.alert.body).toContain(shown.name);
    hidden(pushes);
    const mail = await lastMailTo("cy@names.dev");
    expect(mail.subject).toContain(shown.name);
    expect(`${mail.subject}${mail.body}`).not.toContain("Ann Rude");
    expect(mail.body).toContain(`@${shown.handle}`);
    // a friend request push
    pushes.length = 0;
    await call("POST", "/friends", ann.accessToken, { handle: dee.user.handle });
    await pushesSettled();
    expect(pushes.find((p) => p.payload.kind === "friends")!.payload.aps.alert.body).toBe(`${shown.name} (@${shown.handle}) wants to be friends`);
    // the blocked list
    await call("POST", "/blocks", dee.accessToken, { userId: ann.user.id });
    const blocks = (await call("GET", "/blocks", dee.accessToken)).body.blocks;
    expect(blocks[0]).toMatchObject({ name: shown.name, handle: shown.handle });
    await call("DELETE", `/blocks/${ann.user.id}`, dee.accessToken);
  });

  it("tells the player, who still sees their own name in the account", async () => {
    const me = (await call("GET", "/me", ann.accessToken)).body;
    expect(me.user).toMatchObject({ name: "Ann Rude", handle: "rude_ann", shown_name: shown.name, shown_handle: shown.handle });
    expect(me.nameOverride).toMatchObject({ field: "both", shownName: shown.name, shownHandle: shown.handle });
    expect(JSON.stringify(me.nameOverride)).not.toContain("john"); // never who did it
    expect((await call("GET", "/me", ben.accessToken)).body.nameOverride).toBe(null);
  });

  it("neither frees nor reserves a handle", async () => {
    expect((await call("PATCH", "/me", dee.accessToken, { handle: "rude_ann" })).status).toBe(409); // still Ann's
    expect((await call("PATCH", "/me", dee.accessToken, { handle: shown.handle })).status).toBe(400); // not a handle at all
    expect((await call("GET", `/users/search?handle=${shown.handle}`, dee.accessToken)).body.user).toBe(null);
  });

  it("refuses a second override, and audits each step", async () => {
    expect((await mod("override-name", "user", ann.user.id, "--reason", "hate", "--operator", "john")).code).toBe(1);
    const { rows } = await pool.query("select action, operator, reason, target_type, target_id, game_id, message_id from moderation_actions order by id");
    expect(rows).toEqual([{ action: "override_name", operator: "john", reason: "offensive", target_type: "user", target_id: ann.user.id, game_id: null, message_id: null }]);
    expect((await mod("list-overrides")).out).toContain("@rude_ann");
  });

  it("clears on a new name and handle only if both pass the filter", async () => {
    // the override covers name and handle: a new name alone, or a name the filter catches, leaves it in force
    await call("PATCH", "/me", ann.accessToken, { name: "Ann" });
    expect((await call("GET", "/me", ann.accessToken)).body.nameOverride).not.toBe(null);
    await call("PATCH", "/me", ann.accessToken, { name: `Ann ${r13("fyhg")}`, handle: "ann_new" });
    expect((await call("GET", "/me", ann.accessToken)).body.nameOverride).not.toBe(null);
    const r = await call("PATCH", "/me", ann.accessToken, { name: "Ann Smith", handle: "ann_smith" });
    expect(r.body.nameOverride).toBe(null);
    expect(r.body.user).toMatchObject({ name: "Ann Smith", handle: "ann_smith", shown_name: null, shown_handle: null });
    const seat = (await call("GET", `/games/${lobby}`, ben.accessToken)).body.seats.find((s: any) => s.userId === viewerRef(ben.user.id, ann.user.id));
    expect(seat).toMatchObject({ userName: "Ann Smith", handle: "ann_smith" });
    const { rows: [a] } = await pool.query("select action, operator, reason from moderation_actions order by id desc limit 1");
    expect(a).toEqual({ action: "clear_override", operator: "player", reason: "renamed" });
    expect((await pool.query("select cleared_by from name_overrides where target_id = $1", [ann.user.id])).rows[0].cleared_by).toBe("player");
  });

  it("an operator clear restores the original everywhere", async () => {
    expect((await mod("override-name", "user", "@ann_smith", "--reason", "impersonation", "--field", "name", "--text", "Commander", "--operator", "john")).code).toBe(0);
    let seat = (await call("GET", `/games/${lobby}`, ben.accessToken)).body.seats.find((s: any) => s.userId === viewerRef(ben.user.id, ann.user.id));
    expect(seat).toMatchObject({ userName: "Commander", handle: "ann_smith" }); // name only: the handle shows
    expect((await mod("clear-override", "user", "@ann_smith", "--operator", "john", "--reason", "nope")).code).toBe(2);
    expect((await mod("clear-override", "user", "@ann_smith", "--operator", "john", "--reason", "mistake")).code).toBe(0);
    expect((await mod("clear-override", "user", "@ann_smith", "--operator", "john")).code).toBe(1); // nothing left to clear
    seat = (await call("GET", `/games/${lobby}`, ben.accessToken)).body.seats.find((s: any) => s.userId === viewerRef(ben.user.id, ann.user.id));
    expect(seat).toMatchObject({ userName: "Ann Smith", handle: "ann_smith" });
    const { rows } = await pool.query("select action, reason from moderation_actions where target_id = $1 order by id", [ann.user.id]);
    expect(rows.map((r) => `${r.action}:${r.reason}`)).toEqual(["override_name:offensive", "clear_override:renamed", "override_name:impersonation", "clear_override:mistake"]);
  });

  it("shows a neutral game name in views, lists, pushes and emails; clear restores it", async () => {
    const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Vile name", players: 2, public: true })).body;
    expect((await mod("override-name", "game", g.id, "--reason", "offensive", "--field", "name", "--operator", "john")).code).toBe(2); // games have no field
    expect((await mod("override-name", "game", g.id, "--reason", "offensive", "--text", r13("fyhg"), "--operator", "john")).code).toBe(2);
    expect((await mod("override-name", "game", g.id, "--reason", "offensive", "--operator", "john")).code).toBe(0);
    expect((await pool.query("select name from games where id = $1", [g.id])).rows[0].name).toBe("Vile name");
    expect((await call("GET", `/games/${g.id}`, ann.accessToken)).body.name).toBe("Open war");
    expect((await call("GET", "/games", ann.accessToken)).body.games.find((x: any) => x.id === g.id).name).toBe("Open war");
    expect((await call("GET", "/lobbies/open", dee.accessToken)).body.lobbies.find((l: any) => l.id === g.id).name).toBe("Open war");
    pushes.length = 0;
    await call("POST", "/lobbies/join", dee.accessToken, { gameId: g.id }); // the game starts: the first player's turn is pushed and emailed
    await pushesSettled();
    const turn = pushes.find((p) => p.payload.kind === "turn");
    expect(turn!.payload.aps.alert.body).toContain('"Open war"');
    expect(JSON.stringify(pushes)).not.toContain("Vile");
    const { rows: mails } = await pool.query("select subject, body from outbox where subject like 'Your turn%' order by id desc limit 1");
    expect(mails[0].subject).toContain('"Open war"');
    expect((await pool.query("select count(*)::int n from moderation_actions where target_id = $1 and game_id = $1", [g.id])).rows[0].n).toBe(1);
    expect((await mod("clear-override", "game", g.id, "--operator", "john", "--reason", "appeal-upheld")).code).toBe(0);
    expect((await call("GET", `/games/${g.id}`, ann.accessToken)).body.name).toBe("Vile name");
  });
});

/** A fake real mail provider for name reports: records them, or fails with a provider status. Everything else goes to the outbox. */
function fakeProvider(fail: { status: number | null } = { status: null }) {
  const sent: { to: string; subject: string; text: string }[] = [];
  const outbox = createMailer();
  setMailer({ name: "http", send: async (m) => {
    if (!m.subject.startsWith("Iron Tide name report")) return outbox.send(m);
    if (fail.status) throw new Error(`mail provider ${fail.status}`);
    sent.push(m);
  } });
  return sent;
}

describe("reports about names and games", () => {
  let lobby: string, priv: string;
  beforeAll(async () => {
    lobby = (await call("POST", "/lobbies", cy.accessToken, { name: "Cy's open war", players: 4, public: true })).body.id;
    priv = (await call("POST", "/lobbies", cy.accessToken, { name: "Cy's private war", players: 2 })).body.id;
  });

  it("stores the report, emails the moderator through the retry path, and changes nothing", async () => {
    const fail = { status: 503 as number | null };
    const sent = fakeProvider(fail);
    const r = await call("POST", `/games/${lobby}/report-name`, dee.accessToken, { reason: "game_name", note: "slur in the name" });
    expect(r.status).toBe(200);
    await settled();
    let row = (await pool.query("select * from chat_reports where id = $1", [r.body.id])).rows[0];
    expect(row).toMatchObject({ reporter_id: dee.user.id, reported_id: cy.user.id, game_id: lobby, message_id: null, text: "Cy's open war",
      reason: "slur in the name", target_type: "game_name", status: "open", notify_state: "retrying" });
    expect(sent).toHaveLength(0);
    // the provider recovers; the timer job retries once the wait is over
    fail.status = null;
    await pool.query("update chat_reports set next_notify_at = now() where id = $1", [r.body.id]);
    expect(await retryReportNotifications()).toBe(1);
    row = (await pool.query("select notify_state, notify_attempts from chat_reports where id = $1", [r.body.id])).rows[0];
    expect(row).toEqual({ notify_state: "sent", notify_attempts: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("mod@names.dev");
    expect(sent[0]!.subject).toBe(`Iron Tide name report #${r.body.id}`);
    expect(sent[0]!.text).toContain(`Reported by @${dee.user.handle}: the game name is offensive`);
    expect(sent[0]!.text).toContain(`override-name game ${lobby}`);
    expect(sent[0]!.text).not.toContain("@names.dev"); // no addresses
    // nothing hidden or changed: the lobby is listed as before, no override
    expect((await call("GET", "/lobbies/open", ben.accessToken)).body.lobbies.find((l: any) => l.id === lobby).name).toBe("Cy's open war");
    expect((await pool.query("select count(*)::int n from name_overrides where target_id = $1", [lobby])).rows[0].n).toBe(0);
    // the operator sees the reporter; the reported player sees nothing of it
    expect((await mod("show-report", String(r.body.id))).out).toContain(`Reporter:  @${dee.user.handle}`);
    const hostSees = JSON.stringify([(await call("GET", `/games/${lobby}`, cy.accessToken)).body, (await call("GET", "/me", cy.accessToken)).body]);
    expect(hostSees).not.toContain(dee.user.handle);
    expect(hostSees).not.toContain(dee.user.id);
  });

  it("keeps one report per reporter per target", async () => {
    const again = await call("POST", `/games/${lobby}/report-name`, dee.accessToken, { reason: "game_other", note: "and more" });
    expect(again).toEqual({ status: 409, body: { error: "You've already reported this game" } }); // as for a repeated chat report
    const name = await call("POST", `/games/${lobby}/report-name`, dee.accessToken, { reason: "player_name" });
    expect(name.status).toBe(200);
    expect(await call("POST", `/games/${lobby}/report-name`, dee.accessToken, { reason: "player_name" })).toEqual({ status: 409, body: { error: "You've already reported this player's name" } });
    const { rows } = await pool.query("select target_type, reported_id, text from chat_reports where reporter_id = $1 order by id", [dee.user.id]);
    expect(rows.map((x) => x.target_type)).toEqual(["game_name", "player_name"]);
    expect(rows[1]).toMatchObject({ reported_id: cy.user.id, text: `Cy (@${cy.user.handle})` });
    // the database itself refuses a second row for the same target
    await expect(pool.query("insert into chat_reports (reporter_id, reported_id, game_id, target_type) values ($1, $2, $3, 'game_other')", [dee.user.id, cy.user.id, lobby])).rejects.toThrow(/chat_reports_dedupe_idx/);
    // another reporter about the same target is a separate report
    expect((await call("POST", `/games/${lobby}/report-name`, ben.accessToken, { reason: "game_name" })).status).toBe(200);
    await settled();
  });

  it("refuses your own game, games you can't see, and unknown reasons", async () => {
    expect((await call("POST", `/games/${lobby}/report-name`, cy.accessToken, { reason: "game_name" })).status).toBe(400);
    expect((await call("POST", `/games/${priv}/report-name`, dee.accessToken, { reason: "game_name" })).status).toBe(404);
    expect((await call("POST", `/games/${lobby}/report-name`, dee.accessToken, { reason: "ugly" })).status).toBe(400);
    expect((await call("POST", `/games/${lobby}/report-name`, undefined, { reason: "game_name" })).status).toBe(401);
  });

  it("allows at most REPORTS_PER_HOUR an hour per reporter", async () => {
    const ids: string[] = [];
    for (let i = 0; i <= REPORTS_PER_HOUR; i++) ids.push((await call("POST", "/lobbies", hal.accessToken, { name: `Hal ${i}`, players: 5, public: true })).body.id);
    const codes: number[] = [];
    for (const id of ids) codes.push((await call("POST", `/games/${id}/report-name`, ben.accessToken, { reason: "game_name" })).status);
    // Ben already filed one report above, so the 10th new one is refused
    expect(codes.filter((c) => c === 200)).toHaveLength(REPORTS_PER_HOUR - 1);
    expect(codes.slice(REPORTS_PER_HOUR - 1)).toEqual([429, 429]);
    expect((await pool.query("select count(*)::int n from chat_reports where reporter_id = $1", [ben.user.id])).rows[0].n).toBe(REPORTS_PER_HOUR);
    // an hour later the window has moved on
    await pool.query("update chat_reports set created_at = now() - interval '61 minutes' where reporter_id = $1", [ben.user.id]);
    expect((await call("POST", `/games/${ids[REPORTS_PER_HOUR]}/report-name`, ben.accessToken, { reason: "game_name" })).status).toBe(200);
    await settled();
  });

  it("Block host hides the host's lobbies from Open games and Find a game", async () => {
    const only = (await call("POST", "/lobbies", cy.accessToken, { name: "Cy trio", players: 3, public: true })).body.id;
    expect((await call("GET", "/lobbies/open?players=3", ann.accessToken)).body.lobbies.map((l: any) => l.id)).toContain(only);
    expect((await call("POST", "/blocks", ann.accessToken, { game: priv })).status).toBe(404); // a private game you aren't in
    expect((await call("POST", "/blocks", ann.accessToken, { game: only })).body).toEqual({ ok: true });
    expect((await call("GET", "/blocks", ann.accessToken)).body.blocks.map((b: any) => b.id)).toEqual([viewerRef(ann.user.id, cy.user.id)]);
    const ids = (await call("GET", "/lobbies/open", ann.accessToken)).body.lobbies.map((l: any) => l.id);
    expect(ids).not.toContain(only);
    expect(ids).not.toContain(lobby);
    const m = (await call("POST", "/matchmaking", ann.accessToken, { players: 3 })).body;
    expect(m.created).toBe(true); // a new lobby, not Cy's
    expect(m.id).not.toBe(only);
    // and the other way: Cy no longer sees Ann's lobbies
    expect((await call("GET", "/lobbies/open", cy.accessToken)).body.lobbies.map((l: any) => l.id)).not.toContain(m.id);
  });
});

describe("privacy", () => {
  it("logs no names, handles, emails or report text", async () => {
    await settled();
    const all = [...logLines, ...consoleLines].join("\n");
    expect(logLines.length).toBeGreaterThan(10); // the request log was on
    for (const secret of ["Ann Rude", "rude_ann", "ann_smith", "@names.dev", "Vile name", "slur in the name", "Cy's open war", "Commander", "Player "])
      expect(all).not.toContain(secret);
  });
});

describe("an override with #188's output masking (combined names.ts)", () => {
  it("override first, masking after; clearing shows a clean name again, and a failing one only starred out", async () => {
    const bad = `Big ${r13("fyhg")}`; // a stored name the name filter refuses (stored directly: PATCH /me would refuse it)
    const eve = await signIn(app, "eve@names.dev", "Eve");
    await pool.query("update users set name = $2 where id = $1", [eve.user.id, bad]);
    const g = (await call("POST", "/lobbies", eve.accessToken, { name: "Eve war", players: 2, public: true })).body.id;
    await call("POST", "/lobbies/join", ben.accessToken, { gameId: g });
    const seat = async (viewer: S) => (await call("GET", `/games/${g}`, viewer.accessToken)).body.seats.find((s: any) => s.userId === viewerRef(viewer.user.id, eve.user.id));
    // before any override: #188 stars it out for others, the owner sees it as stored and is asked for a new one
    expect((await seat(ben)).userName).toBe(`Big ${"*".repeat(4)}`);
    expect((await call("GET", "/me", eve.accessToken)).body.user.nameNeedsChange).toBe(true);
    // the override replaces the display string for everyone (the owner too); masking leaves the neutral text alone
    expect((await mod("override-name", "user", eve.user.id, "--reason", "offensive", "--field", "name", "--operator", "john")).code).toBe(0);
    const neutral = (await pool.query("select shown_name from users where id = $1", [eve.user.id])).rows[0].shown_name;
    expect((await seat(ben)).userName).toBe(neutral);
    expect((await seat(eve)).userName).toBe(neutral);
    // cleared while the stored name still fails: others see the masked form, never the raw name; the owner is prompted
    expect((await mod("clear-override", "user", eve.user.id, "--operator", "john")).code).toBe(0);
    expect((await seat(ben)).userName).toBe(`Big ${"*".repeat(4)}`);
    expect(JSON.stringify((await call("GET", "/friends", ben.accessToken)).body)).not.toContain(r13("fyhg"));
    const me = (await call("GET", "/me", eve.accessToken)).body;
    expect(me).toMatchObject({ user: { name: bad, nameNeedsChange: true }, nameOverride: null });
    // the stored name now passes (renamed out of band, e.g. by an older client): clearing shows it as it is
    expect((await mod("override-name", "user", eve.user.id, "--reason", "offensive", "--field", "name", "--operator", "john")).code).toBe(0);
    await pool.query("update users set name = 'Eve Stone' where id = $1", [eve.user.id]);
    expect((await mod("clear-override", "user", eve.user.id, "--operator", "john")).code).toBe(0);
    expect((await seat(ben)).userName).toBe("Eve Stone");
    expect((await call("GET", "/me", eve.accessToken)).body.user.nameNeedsChange).toBe(false);
  });
});

