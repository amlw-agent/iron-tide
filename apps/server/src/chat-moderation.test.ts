// Hiding one chat message: every view, undo, unhide, the audit, the live event, retention and chat pushes.
// Synthetic players and messages only.
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.APNS_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "K2D5T4JT6T";
delete process.env.MODERATION_PURGE;
delete process.env.MODERATION_RETENTION_DAYS;
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { MIGRATIONS } = await import("./migrations");
const { runModeration } = await import("./moderation");
const { REMOVED_TEXT, hideMessage, moderationRetentionTick, purgeEnabled, retentionDays } = await import("./chat-moderation");
const { notifyChat, loadSeats } = await import("./games");
const { setPushSender, pushesSettled } = await import("./push");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let ann: Awaited<ReturnType<typeof signIn>>, ben: Awaited<ReturnType<typeof signIn>>, cy: Awaited<ReturnType<typeof signIn>>;
const sent: { token: string; payload: any }[] = [];
let onSend: (() => Promise<void>) | null = null;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, chat_reports, moderation_actions, hidden_messages cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  setPushSender(async (_env, token, payload) => { sent.push({ token, payload }); if (onSend) { const f = onSend; onSend = null; await f(); } return 200; });
  ann = await signIn(app, "ann@hide.dev", "Ann");
  ben = await signIn(app, "ben@hide.dev", "Ben");
  cy = await signIn(app, "cy@hide.dev", "Cy");
});
afterAll(async () => { await app.close(); await pool.end(); });
afterEach(() => { vi.restoreAllMocks(); delete process.env.MODERATION_PURGE; delete process.env.MODERATION_RETENTION_DAYS; onSend = null; });

const run = async (...args: string[]) => { const out: string[] = []; const code = await runModeration(args, (l) => out.push(l)); return { code, text: out.join("\n") }; };
const view = async (gameId: string, who: { accessToken: string }) => (await call("GET", `/games/${gameId}`, who.accessToken)).body;
const chatOf = async (gameId: string, who: { accessToken: string }) => (await view(gameId, who)).state.chat as any[];
/** Every table that holds the text anywhere (any column, any json), so "only in the audit table" is checked for real. */
async function tablesHolding(text: string): Promise<string[]> {
  const { rows } = await pool.query("select tablename from pg_tables where schemaname = 'public'");
  const hits: string[] = [];
  for (const { tablename } of rows) {
    const { rowCount } = await pool.query(`select 1 from "${tablename}" t where t::text like '%' || $1 || '%' limit 1`, [text]);
    if (rowCount) hits.push(tablename);
  }
  return hits.sort();
}

/** Ann: Japan (Axis, moves first). Ben: United Kingdom, Cy: United States (Allies). Germany and the Soviet Union: CPU. */
async function table(tag: string) {
  const g = (await call("POST", "/games", ann.accessToken, { name: `Hide ${tag}`, power: "J", seats: { G: "bot", R: "bot" } })).body;
  await call("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
  await call("POST", "/games/join", cy.accessToken, { code: g.inviteCode, power: "A" });
  expect((await call("POST", `/games/${g.id}/start`, ann.accessToken)).status).toBe(200);
  const say = async (who: { accessToken: string }, from: string, channel: "all" | "team", text: string) => {
    const r = await call("POST", `/games/${g.id}/action`, who.accessToken, { action: { type: "chat", from, channel, text } });
    expect(r.status).toBe(200);
    return (r.body.state.chat as any[]).at(-1);
  };
  return { id: g.id as string, say };
}

describe("hide-message", () => {
  it("shows every viewer the placeholder in the same slot, and keeps the original only in the audit table", async () => {
    const t = await table("all");
    await t.say(ann, "J", "all", "before it");
    const bad = await t.say(ann, "J", "all", "zebra-original-alpha");
    await t.say(ben, "B", "all", "after it");
    const before = await view(t.id, ann);
    const h = await run("hide-message", t.id, String(bad.id), "--reason", "harassment", "--operator", "op-test");
    expect(h.code).toBe(0);
    expect(h.text).toContain(`Hid message ${bad.id} in game ${t.id}`);
    for (const who of [ann, ben, cy]) {
      const chat = await chatOf(t.id, who);
      expect(chat.map((m) => m.text)).toEqual(["before it", REMOVED_TEXT, "after it"]);
      // same id, sender, channel, round and time: only the text changed, plus a flag older apps ignore
      expect(chat[1]).toEqual({ ...bad, text: REMOVED_TEXT, removed: true });
    }
    // The game itself didn't move.
    const after = await view(t.id, ann);
    expect(after.version).toBe(before.version + 1);
    for (const k of ["active", "round", "phase"]) expect(after.state[k]).toEqual(before.state[k]);
    expect([after.deadline, after.canUndo, after.status]).toEqual([before.deadline, before.canUndo, before.status]);
    expect(await tablesHolding("zebra-original-alpha")).toEqual(["hidden_messages"]);
    expect((await pool.query("select original_text, sender_power, channel from hidden_messages where game_id = $1", [t.id])).rows)
      .toEqual([{ original_text: "zebra-original-alpha", sender_power: "J", channel: "all" }]);
    // a second hide is refused; reporting the placeholder is refused
    expect((await run("hide-message", t.id, String(bad.id), "--reason", "spam", "--operator", "op-test")).code).toBe(1);
    expect((await call("POST", `/games/${t.id}/report`, ben.accessToken, { messageId: bad.id, reason: "x" })).status).toBe(409);
  });

  it("keeps alliance messages to the alliance, placeholder included", async () => {
    const t = await table("team");
    const m = await t.say(ben, "B", "team", "zebra-team-secret");
    expect((await run("hide-message", t.id, String(m.id), "--reason", "other", "--operator", "op-test")).code).toBe(0);
    expect((await chatOf(t.id, cy)).map((x) => x.text)).toEqual([REMOVED_TEXT]);
    expect(await chatOf(t.id, ann)).toEqual([]); // the Axis never see Allied chat, hidden or not
  });

  it("restores the message with unhide-message", async () => {
    const t = await table("unhide");
    const m = await t.say(ann, "J", "all", "zebra-restorable");
    await run("hide-message", t.id, String(m.id), "--reason", "spam", "--operator", "op-test");
    const v = (await view(t.id, ben)).version;
    const u = await run("unhide-message", t.id, String(m.id), "--reason", "mistake", "--operator", "op-test");
    expect(u.code).toBe(0);
    expect(u.text).toContain(`Restored message ${m.id}`);
    for (const who of [ann, ben, cy]) expect((await chatOf(t.id, who)).at(-1)).toEqual(m); // exactly as sent, no flag
    expect((await view(t.id, ben)).version).toBe(v + 1);
    expect((await pool.query("select 1 from hidden_messages where game_id = $1", [t.id])).rowCount).toBe(0);
    expect((await pool.query("select action, reason from moderation_actions where game_id = $1 order by id", [t.id])).rows)
      .toEqual([{ action: "hide_message", reason: "spam" }, { action: "unhide_message", reason: "mistake" }]);
    expect((await run("unhide-message", t.id, String(m.id), "--operator", "op-test")).code).toBe(1); // not hidden any more
  });

  it("can't be undone back into view", async () => {
    const t = await table("undo");
    // Japan's research is not undoable; then the message, then an undoable move whose snapshot holds the original chat
    expect((await call("POST", `/games/${t.id}/action`, ann.accessToken, { action: { type: "research", attempts: 0 } })).status).toBe(200);
    const m = await t.say(ann, "J", "all", "zebra-undo-ghost");
    const moved = await call("POST", `/games/${t.id}/action`, ann.accessToken, { action: { type: "endPhase" } });
    expect(moved.status).toBe(200);
    expect(moved.body.canUndo).toBe(true);
    const { rows: [g0] } = await pool.query("select jsonb_array_length(history) as n from games where id = $1", [t.id]);
    expect(g0.n).toBeGreaterThan(0);
    await run("hide-message", t.id, String(m.id), "--reason", "hate", "--operator", "op-test");
    expect(await tablesHolding("zebra-undo-ghost")).toEqual(["hidden_messages"]); // the undo snapshots were scrubbed too
    const { rows: [g1] } = await pool.query("select jsonb_array_length(history) as n from games where id = $1", [t.id]);
    expect(g1.n).toBe(g0.n); // undo depth unchanged
    const undone = await call("POST", `/games/${t.id}/undo`, ann.accessToken);
    expect(undone.status).toBe(200);
    expect(undone.body.state.phase).toBe((await view(t.id, ann)).state.phase);
    for (const who of [ann, ben, cy]) expect((await chatOf(t.id, who)).find((x) => x.id === m.id)).toMatchObject({ text: REMOVED_TEXT, removed: true });
    expect(await tablesHolding("zebra-undo-ghost")).toEqual(["hidden_messages"]);
  });

  it("raises the live game event with the new version", async () => {
    const t = await table("live");
    const m = await t.say(ann, "J", "all", "zebra-live");
    const ws = await app.injectWS("/ws");
    const got: any[] = [];
    ws.on("message", (raw: Buffer) => got.push(JSON.parse(raw.toString())));
    const wait = async (pred: (x: any) => boolean) => { for (let i = 0; i < 100 && !got.some(pred); i++) await new Promise((r) => setTimeout(r, 30)); return got.find(pred); };
    ws.send(JSON.stringify({ type: "auth", token: ben.accessToken }));
    expect(await wait((x) => x.type === "ready")).toBeTruthy();
    ws.send(JSON.stringify({ type: "subscribe", game: t.id }));
    expect(await wait((x) => x.type === "subscribed")).toBeTruthy();
    const r = await hideMessage(t.id, m.id, { reason: "spam", operator: "op-test" });
    const ev = await wait((x) => x.type === "game" && x.version === r.version);
    expect(ev).toEqual({ type: "game", id: t.id, version: r.version });
    expect(r.version).toBe((await view(t.id, ben)).version);
    ws.terminate();
  });

  it("still leaves out a blocked sender's messages", async () => {
    const t = await table("block");
    const m = await t.say(ann, "J", "all", "zebra-blocked");
    await t.say(cy, "A", "all", "hello");
    await call("POST", "/blocks", ben.accessToken, { userId: ann.user.id });
    try {
      await run("hide-message", t.id, String(m.id), "--reason", "harassment", "--operator", "op-test");
      expect((await chatOf(t.id, ben)).map((x) => x.text)).toEqual(["hello"]); // neither the original nor the placeholder
      expect((await chatOf(t.id, cy)).map((x) => x.text)).toEqual([REMOVED_TEXT, "hello"]);
    } finally { await call("DELETE", `/blocks/${ann.user.id}`, ben.accessToken); }
  });

  it("writes the audit row, resolves the linked report, and logs ids only", async () => {
    const t = await table("audit");
    const m = await t.say(ann, "J", "all", "zebra-audited");
    const rep = (await call("POST", `/games/${t.id}/report`, ben.accessToken, { messageId: m.id, reason: "rude" })).body.id;
    const show = await run("show-report", String(rep));
    expect(show.text).toContain(`moderation hide-message ${t.id} ${m.id} --reason <`);
    const logs = [vi.spyOn(console, "log").mockImplementation(() => {}), vi.spyOn(console, "error").mockImplementation(() => {}), vi.spyOn(console, "warn").mockImplementation(() => {})];
    const h = await run("hide-message", t.id, String(m.id), "--reason", "Harassment", "--report", String(rep), "--operator", "Op Person");
    const u = await run("unhide-message", t.id, String(m.id), "--operator", "Op Person");
    const h2 = await run("hide-message", t.id, String(m.id), "--reason", "threat", "--operator", "Op Person");
    expect([h.code, u.code, h2.code]).toEqual([0, 0, 0]);
    expect(h.text).toContain(`Report #${rep} marked actioned.`);
    const { rows } = await pool.query("select action, operator, game_id, message_id, reason, report_id, created_at from moderation_actions where game_id = $1 order by id", [t.id]);
    expect(rows.map(({ created_at, ...r }) => r)).toEqual([
      { action: "hide_message", operator: "Op Person", game_id: t.id, message_id: m.id, reason: "harassment", report_id: String(rep) },
      { action: "unhide_message", operator: "Op Person", game_id: t.id, message_id: m.id, reason: "other", report_id: null },
      { action: "hide_message", operator: "Op Person", game_id: t.id, message_id: m.id, reason: "threat", report_id: null },
    ]);
    for (const r of rows) expect(r.created_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
    const report = (await pool.query("select status, resolution, resolved_at from chat_reports where id = $1", [rep])).rows[0];
    expect(report).toMatchObject({ status: "actioned", resolution: `message hidden (action #${(await pool.query("select min(id) as id from moderation_actions where game_id = $1", [t.id])).rows[0].id})` });
    expect(report.resolved_at).toBeTruthy();
    expect((await run("show-report", String(rep))).text).toContain("Message:   hidden from players");
    // Nothing printed or logged carries the text, a handle, an email or the operator.
    const printed = [h.text, u.text, h2.text, ...logs.flatMap((s) => s.mock.calls.map((c) => c.join(" ")))].join("\n");
    for (const secret of ["zebra-audited", ann.user.handle, ben.user.handle, "@hide.dev", "Ann", "Op Person"]) expect(printed).not.toContain(secret);
    // The report keeps its own copy (it is the report), and so does its moderator email: in the outbox table here,
    // because no mail provider is set. The game has none.
    expect(await tablesHolding("zebra-audited")).toEqual(["chat_reports", "hidden_messages", "outbox"]);
  });

  it("checks its arguments and changes nothing when refused", async () => {
    const t = await table("args");
    const m = await t.say(ann, "J", "all", "zebra-args");
    const other = await t.say(ben, "B", "all", "other");
    const rep = (await call("POST", `/games/${t.id}/report`, ben.accessToken, { messageId: m.id })).body.id;
    const v = (await view(t.id, ann)).version;
    expect((await run("hide-message", t.id, String(m.id), "--operator", "op")).code).toBe(2); // no reason
    expect((await run("hide-message", t.id, String(m.id), "--reason", "rude words", "--operator", "op")).code).toBe(2); // not a category
    expect((await run("hide-message", t.id, "abc", "--reason", "spam", "--operator", "op")).code).toBe(2);
    expect((await run("hide-message", "not-a-game", String(m.id), "--reason", "spam", "--operator", "op")).code).toBe(2);
    expect((await run("hide-message", "00000000-0000-0000-0000-000000000000", "1", "--reason", "spam", "--operator", "op")).text).toBe("No such game.");
    expect((await run("hide-message", t.id, "9999", "--reason", "spam", "--operator", "op")).code).toBe(1);
    expect((await run("hide-message", t.id, String(other.id), "--reason", "spam", "--report", String(rep), "--operator", "op")).text).toContain("about a different message");
    expect((await run("hide-message", t.id, String(m.id), "--reason", "spam", "--report", "x", "--operator", "op")).code).toBe(2);
    expect((await view(t.id, ann)).version).toBe(v);
    expect((await pool.query("select 1 from moderation_actions where game_id = $1", [t.id])).rowCount).toBe(0);
    expect((await run("help")).text).toContain("hide-message <gameId> <messageId> --reason <category>");
  });
});

describe("a hide racing a player's move", () => {
  const act = (gameId: string, body: object) => call("POST", `/games/${gameId}/action`, ann.accessToken, body);
  const move = (v: any) => (v.state.phase === "research" ? { type: "research", attempts: 0 } : { type: "endPhase" });

  it("refuses a move pinned to the version before the hide; refresh and retry apply it once", async () => {
    const t = await table("race");
    const m = await t.say(ben, "B", "all", "zebra-race");
    const held = await view(t.id, ann); // A's client holds version N
    const N = held.version;
    const r = await hideMessage(t.id, m.id, { reason: "spam", operator: "op-test" });
    expect(r.version).toBe(N + 1);
    // A sends a move against version N
    const stale = await act(t.id, { action: move(held), version: N, requestId: "race-1" });
    expect(stale).toEqual({ status: 409, body: { error: "The game has moved on; refreshing" } });
    expect((await view(t.id, ann)).version).toBe(N + 1); // nothing applied, the request id not used up
    // the client's refresh path: fetch the view (now with the placeholder), re-apply the move against it
    const fresh = await view(t.id, ann);
    expect(fresh.state.chat.map((x: any) => x.text)).toEqual([REMOVED_TEXT]);
    const ok = await act(t.id, { action: move(fresh), version: fresh.version, requestId: "race-1" });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBeGreaterThan(N + 1);
    expect(ok.body.state.phase).not.toBe(held.state.phase);
    // the same request again (a lost answer, retried): applied once, no duplicate
    const again = await act(t.id, { action: move(fresh), version: fresh.version, requestId: "race-1" });
    expect(again.status).toBe(200);
    expect([again.body.version, again.body.state.phase]).toEqual([ok.body.version, ok.body.state.phase]);
    expect((await pool.query("select count(*)::int as n from action_requests where game_id = $1 and request_id = 'race-1'", [t.id])).rows[0].n).toBe(1);
    expect(ok.body.state.chat.map((x: any) => x.text)).toEqual([REMOVED_TEXT]);
  });

  it("never refuses what the shipped clients send: neither pins a version", async () => {
    const t = await table("shapes");
    const m1 = await t.say(ben, "B", "all", "zebra-shape-1");
    const m2 = await t.say(ben, "B", "all", "zebra-shape-2");
    let v = await view(t.id, ann);
    await hideMessage(t.id, m1.id, { reason: "spam", operator: "op-test" });
    // web (remote.ts): { action }
    const web = await act(t.id, { action: move(v) });
    expect(web.status).toBe(200);
    v = web.body;
    await hideMessage(t.id, m2.id, { reason: "spam", operator: "op-test" });
    // iOS (OnlineService.sync): { action, requestId }
    const ios = await act(t.id, { action: move(v), requestId: "ios-tag-1" });
    expect(ios.status).toBe(200);
    expect(ios.body.state.chat.map((x: any) => x.text)).toEqual([REMOVED_TEXT, REMOVED_TEXT]);
  });
});

describe("iOS: a hide while A's queued move is on a slow or broken connection", () => {
  // The real bridge (packages/bridge/src/bridge.ts, what the app runs) and the real server, joined by a model of
  // OnlineService.swift's queue (sync / retry / gameChanged / reload, lines cited below) over a mock transport.
  // The path is not a literal so the server's typecheck doesn't pull the bridge into its program.
  const bridgePath = new URL("../../../packages/bridge/src/bridge.ts", import.meta.url).href;
  let dispatch: (json: string) => string;
  beforeAll(async () => { dispatch = (await import(/* @vite-ignore */ bridgePath)).dispatch; });
  const send = (e: object) => JSON.parse(dispatch(JSON.stringify(e)));

  /** Mock transport: "ok", "down" (fails before the server), or a gate that holds the move until delivered and answered. */
  function transport(log: string[]) {
    let mode: "ok" | "down" = "ok";
    let gate: { toServer: Promise<void>; toClient: Promise<boolean>; served: () => void } | null = null;
    const offline = () => Object.assign(new Error("Can't reach the Iron Tide server. Check your connection."), { status: 0 });
    return {
      set mode(m: "ok" | "down") { mode = m; log.push(`net ${m}`); },
      hold() {
        let deliver!: () => void, answer!: (lose: boolean) => void, served!: () => void;
        const servedP = new Promise<void>((r) => (served = r));
        gate = { toServer: new Promise((r) => (deliver = r)), toClient: new Promise((r) => (answer = r)), served };
        return { deliver: async () => { deliver(); await servedP; }, answer: () => answer(false), drop: () => answer(true) };
      },
      async request(method: "GET" | "POST", url: string, token: string, body?: object) {
        if (mode === "down") { log.push(`${method} ${url} failed: offline`); throw offline(); }
        const g = method === "POST" ? gate : null;
        if (g) { gate = null; await g.toServer; }
        const r = await call(method, url, token, body);
        if (g) { g.served(); if (await g.toClient) { log.push(`${method} answer lost`); throw offline(); } }
        if (r.status !== 200) throw Object.assign(new Error(r.body.error), { status: r.status });
        return r.body;
      },
    };
  }

  /** OnlineService.swift, the parts that send moves and take views. */
  function iosClient(gameId: string, token: string, net: ReturnType<typeof transport>, log: string[]) {
    const c = {
      inFlight: null as number | null, sendFailed: false, toasts: [] as string[], version: -1,
      vm: () => send({ kind: "noop" }).game?.online,
      // show(_:id:ack:reveal:) (OnlineService.swift 377): remember the version, hand the view to the bridge, then sync.
      show(view: any, ack: number) { c.version = view.version; send({ kind: "serverView", view, ack }); log.push(`view v${view.version} ack ${ack}`); void c.sync(); },
      // load / reload (365-375)
      async reload() { try { c.show(await net.request("GET", `/games/${gameId}`, token), 0); } catch (e: any) { c.toasts.push(e.message); } },
      // gameChanged (393-397): ignored while a move is in flight
      gameChanged(v: number) { if (v === c.version) return; if (c.inFlight !== null) { log.push(`live v${v} ignored (in flight)`); return; } void c.reload(); },
      // sync (412-438): one move at a time, in order, with its requestId
      async sync() {
        const o = c.vm();
        const next = o?.outbox?.[0];
        if (c.inFlight !== null || c.sendFailed || !next) return;
        c.inFlight = next.seq;
        try {
          const view = await net.request("POST", `/games/${gameId}/action`, token, { action: JSON.parse(next.action), requestId: next.requestId });
          c.inFlight = null;
          c.show(view, next.seq);
        } catch (e: any) {
          c.inFlight = null;
          if (e.status === 0) { c.sendFailed = true; c.toasts.push(e.message); log.push("send failed: Retry shown"); }
          else { send({ kind: "serverFailed", message: e.message }); c.toasts.push(e.message); void c.reload(); }
        }
      },
      // retry (441-444): the Retry button in the game banner
      retry() { c.sendFailed = false; log.push("Retry tapped"); return c.sync(); },
    };
    return c;
  }

  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5)); };
  async function setup(tag: string) {
    const g = (await call("POST", "/games", ann.accessToken, { name: `iOS ${tag}`, power: "J", toggles: { research: false }, seats: { G: "bot", R: "bot" } })).body;
    await call("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
    await call("POST", "/games/join", cy.accessToken, { code: g.inviteCode, power: "A" });
    await call("POST", `/games/${g.id}/start`, ann.accessToken);
    const m = (await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "zebra-ios" } })).body.state.chat.at(-1);
    const log: string[] = [];
    const net = transport(log);
    send({ kind: "quit" });
    const a = iosClient(g.id, ann.accessToken, net, log);
    await a.reload();
    await settle();
    const seen = () => { const v = send({ kind: "noop" }).game; return { chat: v.chat.messages.map((x: any) => x.text), queued: v.online.outbox.length, sending: v.online.sending }; };
    const reserve = async () => (await pool.query("select jsonb_array_length(state->'reserve'->'J') as n from games where id = $1", [g.id])).rows[0].n as number;
    const applied = async (prefix: string) => (await pool.query("select count(*)::int as n from action_requests where game_id = $1 and request_id like $2", [g.id, `${prefix}%`])).rows[0].n as number;
    return { id: g.id as string, m, log, net, a, seen, reserve, applied };
  }

  it("slow line: the placeholder shows when the queued move is answered", async () => {
    const t = await setup("slow");
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 0, sending: false });
    const line = t.net.hold();
    send({ kind: "buy", unit: "infantry" }); // the app then calls sync with the new view
    void t.a.sync();
    const r = await hideMessage(t.id, t.m.id, { reason: "spam", operator: "op-test" });
    t.a.gameChanged(r.version); // the live event: ignored, the move is in flight
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 1, sending: true }); // what A sees while stalled
    await line.deliver();
    line.answer();
    await settle();
    expect(t.seen()).toEqual({ chat: [REMOVED_TEXT], queued: 0, sending: false });
    expect(await t.reserve()).toBe(1);
    expect(t.a.toasts).toEqual([]);
    expect(t.log.filter((l) => !l.startsWith("net"))).toEqual(["view v" + (r.version - 1) + " ack 0", `live v${r.version} ignored (in flight)`, `view v${r.version + 1} ack 1`]);
  });

  it("slow line, move reaches the server before the hide: the old text stays until the next game event (gap)", async () => {
    const t = await setup("late");
    const line = t.net.hold();
    send({ kind: "buy", unit: "infantry" });
    void t.a.sync();
    await line.deliver(); // the server applies the move ...
    const r = await hideMessage(t.id, t.m.id, { reason: "spam", operator: "op-test" }); // ... then the operator hides
    t.a.gameChanged(r.version); // ignored: in flight (OnlineService.gameChanged, 395)
    line.answer(); // the answer predates the hide
    await settle();
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 0, sending: false }); // nothing more arrives by itself
    // the next game event (any move or message by anyone) brings it
    await call("POST", `/games/${t.id}/action`, cy.accessToken, { action: { type: "chat", from: "A", channel: "all", text: "later" } });
    t.a.gameChanged(r.version + 1);
    await settle();
    expect(t.seen().chat).toEqual([REMOVED_TEXT, "later"]);
    expect(await t.reserve()).toBe(1);
  });

  it("answer lost, then offline: the old text stays until reconnect and Retry; the move is applied once", async () => {
    const t = await setup("drop");
    const line = t.net.hold();
    send({ kind: "buy", unit: "infantry" });
    void t.a.sync();
    await line.deliver(); // the server applies the move ...
    const r = await hideMessage(t.id, t.m.id, { reason: "spam", operator: "op-test" }); // ... then the operator hides
    t.net.mode = "down";
    line.drop(); // the answer is lost and the line goes down
    await settle();
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 1, sending: true });
    expect(t.a.sendFailed).toBe(true);
    expect(t.a.toasts).toEqual(["Can't reach the Iron Tide server. Check your connection."]);
    t.a.gameChanged(r.version); // a live event (or a reconnect's refresh) while still offline
    await settle();
    expect(t.seen().chat).toEqual(["zebra-ios"]);
    t.net.mode = "ok";
    t.a.gameChanged(r.version); // back online: the refresh arrives, but the queue isn't acknowledged, so the bridge keeps the local view
    await settle();
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 1, sending: true });
    await t.a.retry(); // the player taps Retry: the same requestId, which the server already applied
    await settle();
    expect(t.seen()).toEqual({ chat: [REMOVED_TEXT], queued: 0, sending: false });
    expect(await t.reserve()).toBe(1); // at most once
    expect(await t.applied("")).toBe(1);
  });

  it("offline before the move reached the server: Retry sends it once, then the placeholder shows", async () => {
    const t = await setup("down");
    t.net.mode = "down";
    send({ kind: "buy", unit: "infantry" });
    await t.a.sync();
    expect(t.a.sendFailed).toBe(true);
    await hideMessage(t.id, t.m.id, { reason: "spam", operator: "op-test" });
    expect(t.seen()).toEqual({ chat: ["zebra-ios"], queued: 1, sending: true });
    t.net.mode = "ok";
    await t.a.retry();
    await settle();
    expect(t.seen()).toEqual({ chat: [REMOVED_TEXT], queued: 0, sending: false });
    expect(await t.reserve()).toBe(1);
    await t.a.retry(); // a second tap: nothing queued, nothing sent
    expect(await t.reserve()).toBe(1);
  });
});

describe("list-hidden and show-hidden (rollback and appeal)", () => {
  it("are read-only, show the original only in show-hidden, and drive the rollback", async () => {
    const t = await table("rollback");
    const a = await t.say(ann, "J", "all", "zebra-rb-a");
    const b = await t.say(ben, "B", "all", "zebra-rb-b");
    await hideMessage(t.id, a.id, { reason: "spam", operator: "op-test" });
    await hideMessage(t.id, b.id, { reason: "hate", operator: "op-test" });
    const v = (await view(t.id, ann)).version;
    const actions = (await pool.query("select count(*)::int as n from moderation_actions")).rows[0].n;
    const list = await run("list-hidden");
    expect(list.code).toBe(0);
    expect(list.text).toContain(`${t.id} ${a.id}`);
    expect(list.text).toContain(`${t.id} ${b.id}`);
    expect(list.text).toContain("original kept (purge off");
    expect(list.text).not.toContain("zebra-rb");
    const show = await run("show-hidden", t.id, String(a.id));
    expect(show.code).toBe(0);
    expect(show.text).toContain('Original:  "zebra-rb-a"');
    expect(show.text).toContain("hide_message  spam");
    expect(show.text).toContain(`moderation unhide-message ${t.id} ${a.id} --reason <`);
    expect((await run("show-hidden", t.id, "999")).code).toBe(1);
    expect((await run("show-hidden", "x", "1")).code).toBe(2);
    // reading changed nothing
    expect((await view(t.id, ann)).version).toBe(v);
    expect((await pool.query("select count(*)::int as n from moderation_actions")).rows[0].n).toBe(actions);
    // rollback: restore each listed message, then nothing is left hidden in this game
    for (const id of [a.id, b.id]) expect((await run("unhide-message", t.id, String(id), "--reason", "mistake", "--operator", "op-test")).code).toBe(0);
    expect((await run("list-hidden")).text).not.toContain(t.id);
    expect((await chatOf(t.id, cy)).map((x) => x.text)).toEqual(["zebra-rb-a", "zebra-rb-b"]);
  });
});

describe("retention", () => {
  it("is off by default; turned on, it drops originals older than the retention period", async () => {
    const t = await table("purge");
    const old = await t.say(ann, "J", "all", "zebra-old");
    const recent = await t.say(ann, "J", "all", "zebra-recent");
    await hideMessage(t.id, old.id, { reason: "spam", operator: "op-test" });
    await hideMessage(t.id, recent.id, { reason: "spam", operator: "op-test" });
    await pool.query("update hidden_messages set hidden_at = now() - interval '91 days' where game_id = $1 and message_id = $2", [t.id, old.id]);
    expect([purgeEnabled(), retentionDays()]).toEqual([false, 90]);
    expect(await moderationRetentionTick()).toBeNull();
    expect(await tablesHolding("zebra-old")).toEqual(["hidden_messages"]);

    process.env.MODERATION_PURGE = "on";
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await moderationRetentionTick()).toBe(1);
    expect(await tablesHolding("zebra-old")).toEqual([]);
    expect(await tablesHolding("zebra-recent")).toEqual(["hidden_messages"]);
    const row = (await pool.query("select original_text, purged_at, sender_power from hidden_messages where game_id = $1 and message_id = $2", [t.id, old.id])).rows[0];
    expect(row.original_text).toBeNull();
    expect(row.purged_at).toBeTruthy();
    expect(row.sender_power).toBe("J"); // the record stays, without the content
    expect(logs.mock.calls.map((c) => c.join(" "))).toEqual(["moderation: purged 1 hidden message original(s) older than 90 days"]);
    expect(await moderationRetentionTick()).toBe(0);
    // the player view still shows the placeholder; a purged message can't be restored
    expect((await chatOf(t.id, ben)).map((x) => x.text)).toEqual([REMOVED_TEXT, REMOVED_TEXT]);
    expect((await run("unhide-message", t.id, String(old.id), "--operator", "op-test")).text).toContain("purged");
    expect((await run("show-hidden", t.id, String(old.id))).text).toContain("(purged: it can't be restored)");
    expect((await run("list-hidden")).text).not.toContain(`${t.id} ${old.id}`);
    expect((await run("list-hidden", "--all")).text).toContain(`${t.id} ${old.id}`);
    // the period is configurable
    process.env.MODERATION_RETENTION_DAYS = "7";
    await pool.query("update hidden_messages set hidden_at = now() - interval '8 days' where game_id = $1 and message_id = $2", [t.id, recent.id]);
    expect(await moderationRetentionTick()).toBe(1);
    expect(await tablesHolding("zebra-recent")).toEqual([]);
  });
});

describe("chat pushes", () => {
  it("never sends a hidden message, even one hidden while its pushes are going out", async () => {
    const t = await table("push");
    const tokens: Record<string, string> = {};
    for (const [name, p, tk] of [["ben", ben, "b2"], ["cy", cy, "c2"]] as const) {
      tokens[tk.repeat(32)] = name;
      await call("POST", "/me/devices", p.accessToken, { token: tk.repeat(32), env: "sandbox" });
      await call("PATCH", "/me", p.accessToken, { pushGlobalChat: true });
    }
    try {
      // control: both hear an ordinary world message
      sent.length = 0;
      await t.say(ann, "J", "all", "zebra-fine");
      await pushesSettled();
      expect(sent.filter((s) => s.payload.kind === "chat").map((s) => tokens[s.token]).sort()).toEqual(["ben", "cy"]);

      // the moderator hides the next one right after the first player's push went out: the second never gets it
      await pool.query("delete from chat_push_log");
      sent.length = 0;
      let hidden: Promise<unknown> | null = null;
      onSend = async () => { const g = (await pool.query("select state from games where id = $1", [t.id])).rows[0]; hidden = hideMessage(t.id, g.state.chat.at(-1).id, { reason: "spam", operator: "op-test" }); await hidden; };
      await t.say(ann, "J", "all", "zebra-pushed");
      await pushesSettled();
      expect(hidden).not.toBeNull();
      expect(sent.filter((s) => s.payload.kind === "chat")).toHaveLength(1);

      // a push still queued for a message hidden before it ran sends nothing
      await pool.query("delete from chat_push_log");
      sent.length = 0;
      const m = await t.say(cy, "A", "all", "zebra-queued");
      await pushesSettled();
      sent.length = 0;
      await pool.query("delete from chat_push_log");
      await hideMessage(t.id, m.id, { reason: "spam", operator: "op-test" });
      const { rows: [g] } = await pool.query("select * from games where id = $1", [t.id]);
      await notifyChat(g, await loadSeats(pool, t.id), cy.user.id, m);
      expect(sent).toEqual([]);
      expect(JSON.stringify(sent)).not.toContain(REMOVED_TEXT);
    } finally {
      for (const p of [ben, cy]) await call("PATCH", "/me", p.accessToken, { pushGlobalChat: false });
    }
  });
});

describe("migrations", () => {
  it("have unique, ascending ids (a clash with another branch's migration must be renumbered)", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });
});
