// Names other players see: display names, handles and game names. The server is the gate, using the engine's name
// filter (filterName). New or changed names that fail it are refused with a 400. Names already stored are never
// rewritten; instead each response or notification that shows someone else's name passes it through shown(), which
// stars out the flagged words. The owner sees their own name as stored (and /me says it needs changing).
import crypto from "node:crypto";
import type pg from "pg";
import { NAME_MESSAGE, REPORT_EMAIL, filterName } from "@game/engine";
import { pool } from "./db";
import { notifyUser } from "./realtime";

export type NameField = "name" | "handle" | "gameName";
/**
 * A name the filter refused. The 400 is {error: NAME_MESSAGE, code: "name_not_allowed", field, report}: older apps show
 * `error` as before; newer ones move focus to `field` and offer to email `report` if the player thinks it's a mistake.
 */
// A plain Error, not an AuthError: auth.ts imports this module, so extending its class here would be a load-order cycle.
export class NameNotAllowed extends Error {
  readonly status = 400;
  readonly code = "name_not_allowed";
  constructor(readonly field: NameField) { super(NAME_MESSAGE); }
  body() { return { error: this.message, code: this.code, field: this.field, report: REPORT_EMAIL }; }
}

/** Refuse a name the filter rejects (see NameNotAllowed). Returns the name for chaining. */
export function allowedName(text: string, field: NameField): string {
  if (!filterName(text).clean) throw new NameNotAllowed(field);
  return text;
}

/** The name as `viewerId` may see it: as stored for its owner, filtered for everyone else. */
export function shown<T extends string | null | undefined>(text: T, ownerId: string | null | undefined, viewerId: string | null | undefined): T {
  if (!text || (ownerId && ownerId === viewerId)) return text;
  return filterName(text).masked as T;
}
/** The name as anyone but its owner sees it (notifications to other players, email to strangers). */
export const masked = <T extends string | null | undefined>(text: T): T => shown(text, null, undefined);

/** True when a stored name would now be refused, so its owner can be asked to change it. */
export const needsNewName = (text: string | null | undefined): boolean => !!text && !filterName(text).clean;

/** A neutral name for a new account whose Apple, Google or email name fails the filter, e.g. "Player 4821". */
export function neutralName(): string {
  for (;;) {
    const n = `Player ${crypto.randomInt(1000, 10000)}`;
    if (filterName(n).clean) return n;
  }
}
/** The name a new account starts with: the one Apple, Google or the email gave, unless the filter rejects it. */
export const startingName = (derived: string): string => (filterName(derived).clean ? derived : neutralName());

// ---------- moderator overrides (#192) ----------
// Neutral display overrides for objectionable names (operator commands `override-name` / `clear-override`, see
// moderation.ts). An override never rewrites anything: the player's name and handle (users.name, users.handle) and the
// game's name (games.name) stay exactly as they were, and clearing the override shows them again. While one is in force,
// every view, list, push and email shows the neutral text instead (users.shown_name / shown_handle, games.shown_name:
// a copy of the override in force, written in the same transaction as name_overrides).
//
// Handles stay unique and untouched: an override neither frees the player's handle nor reserves the neutral one. The
// shown handle ("player-1234") has a hyphen, which a real handle can't, so it never collides with or finds anyone.
//
// Every set and clear is recorded in moderation_actions (ids, a reason category and the operator's name). Nothing here
// logs a name, a handle or an email address.
//
// Output masking (fix/filter-user-names, #188/#195): views read coalesce(shown_*, original) in SQL, and #188's masked()
// / shown() star out a stored name at each output site after that. Clearing an override only nulls shown_*, so other
// players then see the original through that masking (its masked form if it still fails the filter), never raw.

/** Why a name was overridden: a category, never free text (so the audit table holds no player's words). */
export const OVERRIDE_REASONS = ["offensive", "hate", "sexual", "harassment", "impersonation", "personal-info", "spam", "other"] as const;
/** Why an override was cleared by an operator ('renamed' is recorded when the player picks a clean new name). */
export const CLEAR_REASONS = ["appeal-upheld", "mistake", "other"] as const;
export type Field = "name" | "handle" | "both";
export type Target = "user" | "game";

export class NameError extends Error { constructor(public code: number, m: string) { super(m); } }

// ---------- output: what other players see ----------

/** SQL for a user's name and handle as shown, for a `users` row aliased `u` (or another alias). */
export const shownNameSql = (a = "u") => `coalesce(${a}.shown_name, ${a}.name)`;
export const shownHandleSql = (a = "u") => `coalesce(${a}.shown_handle, ${a}.handle)`;
/** SQL for a game's name as shown, for a `games` row aliased `g`. */
export const shownGameSql = (a = "g") => `coalesce(${a}.shown_name, ${a}.name)`;

/** A user's name and handle as other players see them. */
export const shownName = (u: { name: string; shown_name?: string | null }) => u.shown_name ?? u.name;
export const shownHandle = (u: { handle: string; shown_handle?: string | null }) => u.shown_handle ?? u.handle;
/** A game's name as players see it (in views, lists, pushes and emails). */
export const shownGame = (g: { name: string; shown_name?: string | null }) => g.shown_name ?? g.name;

/**
 * Whether a name passes the language filter. Uses the engine's chat filter today; fix/filter-user-names adds a stricter
 * `filterName` for names, and this is the one place to switch to it.
 */
export const nameIsClean = (text: string) => filterName(text).clean;

// ---------- setting and clearing (operators) ----------

const digits = () => String(crypto.randomInt(1000, 10000));
/** The neutral text for a target when the operator gives none: "Player 4821" (and handle "player-4821"), or "Open war". */
export function defaultOverride(target: Target): { name: string; handle: string } {
  const n = digits();
  return target === "user" ? { name: `Player ${n}`, handle: `player-${n}` } : { name: "Open war", handle: "" };
}

/** Override text an operator typed: 2 to 40 plain characters that pass the filter. */
export function checkText(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length < 2 || t.length > 40) throw new NameError(2, "--text must be 2 to 40 characters.");
  if (!/^[\p{L}\p{N} .,'()&-]+$/u.test(t)) throw new NameError(2, "--text may use letters, numbers, spaces and . , ' ( ) & - only.");
  if (!nameIsClean(t)) throw new NameError(2, "--text doesn't pass the language filter.");
  return t;
}

export interface OverrideRow {
  id: number; target_type: Target; target_id: string; field: Field; shown_name: string | null; shown_handle: string | null;
  reason: string; operator: string; report_id: number | null; created_at: Date; cleared_at: Date | null; cleared_by: string | null; clear_reason: string | null;
}

/** The override in force on a target, if any. */
export async function activeOverride(target: Target, id: string, db: pg.Pool | pg.PoolClient = pool): Promise<OverrideRow | null> {
  const { rows: [o] } = await db.query("select * from name_overrides where target_type = $1 and target_id = $2 and cleared_at is null", [target, id]);
  return (o as OverrideRow) ?? null;
}

/** Copies the override in force (or none) to the columns every view reads. Caller holds the transaction. */
async function applyShown(db: pg.PoolClient, target: Target, id: string, o: { shown_name: string | null; shown_handle: string | null } | null) {
  if (target === "user") await db.query("update users set shown_name = $2, shown_handle = $3 where id = $1", [id, o?.shown_name ?? null, o?.shown_handle ?? null]);
  else await db.query("update games set shown_name = $2 where id = $1", [id, o?.shown_name ?? null]);
}

/** Games whose views carry this target's name: bumped so every open screen fetches the new view (as a hide does). */
async function touchGames(db: pg.PoolClient, target: Target, id: string): Promise<string[]> {
  const sql = target === "game"
    ? "update games set version = version + 1 where id = $1 returning id"
    : "update games set version = version + 1 where status <> 'finished' and id in (select game_id from seats where user_id = $1) returning id";
  return (await db.query(sql, [id])).rows.map((r) => r.id as string);
}
async function playersOf(games: string[]): Promise<string[]> {
  if (!games.length) return [];
  const { rows } = await pool.query("select distinct user_id from seats where game_id = any($1) and user_id is not null", [games]);
  return rows.map((r) => r.user_id as string);
}

async function audit(db: pg.PoolClient, action: "override_name" | "clear_override", o: { operator: string; reason: string; target: Target; id: string; overrideId: number; reportId?: number | null }) {
  const { rows: [a] } = await db.query(
    `insert into moderation_actions (action, operator, game_id, reason, report_id, target_type, target_id, override_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [action, o.operator, o.target === "game" ? o.id : null, o.reason, o.reportId ?? null, o.target, o.id, o.overrideId]);
  return a.id as number;
}

async function tx<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try { await db.query("begin"); const out = await fn(db); await db.query("commit"); return out; }
  catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
}

/**
 * Put a neutral name in place of a player's name and/or handle, or a game's name. The original is not touched.
 * Returns the override and audit ids and what is shown now.
 */
export async function setOverride(target: Target, id: string, o: { reason: string; operator: string; text?: string; field?: Field; reportId?: number }) {
  const field: Field = target === "game" ? "name" : o.field ?? "both";
  const auto = defaultOverride(target);
  const name = field === "handle" ? null : o.text !== undefined ? checkText(o.text) : auto.name;
  const handle = target === "user" && field !== "name" ? auto.handle : null;
  const out = await tx(async (db) => {
    const exists = target === "user"
      ? (await db.query("select 1 from users where id = $1 for update", [id])).rowCount
      : (await db.query("select 1 from games where id = $1 for update", [id])).rowCount;
    if (!exists) throw new NameError(1, target === "user" ? "No such player." : "No such game.");
    if (await activeOverride(target, id, db)) throw new NameError(1, "That already has an override in force. Clear it first (clear-override).");
    if (o.reportId !== undefined && !(await db.query("select 1 from chat_reports where id = $1", [o.reportId])).rowCount) throw new NameError(1, `No report #${o.reportId}.`);
    const { rows: [r] } = await db.query(
      `insert into name_overrides (target_type, target_id, field, shown_name, shown_handle, reason, operator, report_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [target, id, field, name, handle, o.reason, o.operator, o.reportId ?? null]);
    await applyShown(db, target, id, { shown_name: name, shown_handle: handle });
    const actionId = await audit(db, "override_name", { operator: o.operator, reason: o.reason, target, id, overrideId: r.id, reportId: o.reportId });
    if (o.reportId !== undefined)
      await db.query("update chat_reports set status = 'actioned', resolved_at = now(), resolution = coalesce(resolution, $2) where id = $1", [o.reportId, `name override #${r.id}`]);
    const games = await touchGames(db, target, id);
    return { overrideId: r.id as number, actionId, shownName: name, shownHandle: handle, games };
  });
  await tellEveryone(target, id, out.games);
  return out;
}

/** Lift the override in force: the original name shows again. `by` is the operator, or 'player' for a clean rename. */
export async function clearOverride(target: Target, id: string, o: { operator: string; reason: string }, dbIn?: pg.PoolClient) {
  const run = async (db: pg.PoolClient) => {
    const cur = await activeOverride(target, id, db);
    if (!cur) throw new NameError(1, "There is no override in force on that.");
    await db.query("update name_overrides set cleared_at = now(), cleared_by = $2, clear_reason = $3 where id = $1", [cur.id, o.operator, o.reason]);
    await applyShown(db, target, id, null);
    const actionId = await audit(db, "clear_override", { operator: o.operator, reason: o.reason, target, id, overrideId: cur.id });
    const games = await touchGames(db, target, id);
    return { overrideId: cur.id, actionId, games };
  };
  if (dbIn) return run(dbIn);
  const out = await tx(run);
  await tellEveryone(target, id, out.games);
  return out;
}

/** Live events: the player (their account note) and everyone sharing a game with the target refresh. */
export async function tellEveryone(target: Target, id: string, games: string[]) {
  const users = new Set(await playersOf(games));
  if (target === "user") users.add(id);
  for (const u of users) await notifyUser(u, target === "user" && u === id ? "account" : "games").catch(() => {});
}

// ---------- the player picks a new name ----------

/**
 * Called from PATCH /me inside its update: a user override is cleared when the player has replaced everything it covers
 * with a new value that passes the filter (a new name for 'name', a new handle for 'handle', both for 'both'). A new
 * value that fails the filter leaves the override in force (fix/filter-user-names refuses such names outright).
 * Returns the games whose views changed, for live events after the commit, or null when nothing was cleared.
 */
export async function clearOnRename(db: pg.PoolClient, userId: string, before: { name: string; handle: string }, after: { name: string; handle: string }): Promise<string[] | null> {
  const cur = await activeOverride("user", userId, db);
  if (!cur) return null;
  const nameOk = after.name !== before.name && nameIsClean(after.name);
  const handleOk = after.handle !== before.handle && nameIsClean(after.handle);
  const done = cur.field === "name" ? nameOk : cur.field === "handle" ? handleOk : nameOk && handleOk;
  if (!done) return null;
  return (await clearOverride("user", userId, { operator: "player", reason: "renamed" }, db)).games;
}

/** What /me tells the player about an override on their name (never who set it). */
export async function overrideNote(userId: string) {
  const o = await activeOverride("user", userId);
  if (!o) return null;
  return { field: o.field, shownName: o.shown_name, shownHandle: o.shown_handle, since: o.created_at };
}

// ---------- operator commands (dispatched by moderation.ts) ----------

type Out = (line: string) => void;
type Opts = Record<string, string | true>;
const UUID = /^[0-9a-f-]{36}$/i;
const when = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "-");

export const OVERRIDE_USAGE = `  override-name user <handle|userId> --reason <category> --operator <name> [--field name|handle|both] [--text "..."] [--report <id>]
  override-name game <gameId> --reason <category> --operator <name> [--text "..."] [--report <id>]
                                               show a neutral name ("Player 4821", handle @player-4821; a game
                                               "Open war") in place of an objectionable one, everywhere names
                                               appear. Nothing is renamed: clear-override shows the original again
                                               categories: ${OVERRIDE_REASONS.join(", ")}
  clear-override user <handle|userId> --operator <name> [--reason <category>]
  clear-override game <gameId> --operator <name> [--reason <category>]
                                               lift an override (categories: ${CLEAR_REASONS.join(", ")}; default other)
  list-overrides [--all]                       overrides in force (--all: cleared ones too)`;

/** A player by handle or id, or a game by id. Prints what to type when the reference is wrong. */
async function resolveTarget(kind: string | undefined, ref: string | undefined, out: Out): Promise<{ target: Target; id: string; label: string } | null> {
  if (kind === "user") {
    const h = (ref ?? "").replace(/^@/, "").toLowerCase();
    const { rows: [u] } = UUID.test(h) ? await pool.query("select id, handle from users where id = $1", [h])
      : /^[a-z0-9_]{3,20}$/.test(h) ? await pool.query("select id, handle from users where handle = $1", [h]) : { rows: [] as any[] };
    if (!u) { out(`No player ${ref ?? ""}. Use their handle (e.g. @ann_1234) or user id.`); return null; }
    return { target: "user", id: u.id, label: `@${u.handle}` };
  }
  if (kind === "game") {
    const { rows: [g] } = ref && UUID.test(ref) ? await pool.query("select id from games where id = $1", [ref.toLowerCase()]) : { rows: [] as any[] };
    if (!g) { out(`No game ${ref ?? ""}. Use the game id (show-report prints it).`); return null; }
    return { target: "game", id: g.id, label: `game ${g.id}` };
  }
  out('Say what to override: "user <handle|userId>" or "game <gameId>".');
  return null;
}
const operatorOf = (opt: Opts) => (typeof opt.operator === "string" && opt.operator.trim() ? opt.operator.trim().slice(0, 64) : null);

/** override-name. Prints ids and the neutral text only: never the original name. */
export async function overrideCmd(pos: string[], opt: Opts, out: Out): Promise<number> {
  const t = await resolveTarget(pos[0], pos[1], out);
  if (!t) return pos[0] === "user" || pos[0] === "game" ? 1 : 2;
  const reason = typeof opt.reason === "string" ? opt.reason.trim().toLowerCase() : "";
  if (!(OVERRIDE_REASONS as readonly string[]).includes(reason)) { out(`--reason must be one of: ${OVERRIDE_REASONS.join(", ")}.`); return 2; }
  const operator = operatorOf(opt);
  if (!operator) { out("Say who is running this: --operator <your name> (it is kept in the moderation audit)."); return 2; }
  const field = opt.field === undefined ? undefined : String(opt.field);
  if (field !== undefined && (t.target === "game" || !["name", "handle", "both"].includes(field))) { out(t.target === "game" ? "--field is for players only." : "--field must be name, handle or both."); return 2; }
  if (opt.text !== undefined && typeof opt.text !== "string") { out('--text needs a value, e.g. --text "Player 4821".'); return 2; }
  const reportId = typeof opt.report === "string" && /^\d+$/.test(opt.report) ? Number(opt.report) : undefined;
  if (opt.report !== undefined && reportId === undefined) { out("--report must be a report number."); return 2; }
  try {
    const r = await setOverride(t.target, t.id, { reason, operator, text: opt.text as string | undefined, field: field as Field | undefined, reportId });
    const shown = [r.shownName && `"${r.shownName}"`, r.shownHandle && `@${r.shownHandle}`].filter(Boolean).join(" ");
    out(`Override #${r.overrideId} on ${t.label} (moderation action #${r.actionId}, ${reason}): everyone now sees ${shown}. The original is kept; clear-override ${t.target} ${t.target === "user" ? t.label : t.id} shows it again.`);
    if (reportId !== undefined) out(`Report #${reportId} marked actioned.`);
    return 0;
  } catch (e) { if (e instanceof NameError) { out(e.message); return e.code; } throw e; }
}

/** clear-override. */
export async function clearCmd(pos: string[], opt: Opts, out: Out): Promise<number> {
  const t = await resolveTarget(pos[0], pos[1], out);
  if (!t) return pos[0] === "user" || pos[0] === "game" ? 1 : 2;
  const reason = typeof opt.reason === "string" ? opt.reason.trim().toLowerCase() : "other";
  if (!(CLEAR_REASONS as readonly string[]).includes(reason)) { out(`--reason must be one of: ${CLEAR_REASONS.join(", ")}.`); return 2; }
  const operator = operatorOf(opt);
  if (!operator) { out("Say who is running this: --operator <your name> (it is kept in the moderation audit)."); return 2; }
  try {
    const r = await clearOverride(t.target, t.id, { operator, reason });
    out(`Cleared override #${r.overrideId} on ${t.label} (moderation action #${r.actionId}, ${reason}). The original name shows again.`);
    return 0;
  } catch (e) { if (e instanceof NameError) { out(e.message); return e.code; } throw e; }
}

/** list-overrides. */
export async function listOverrides(all: boolean, out: Out) {
  const { rows } = await pool.query(
    `select o.*, case when o.target_type = 'user' then (select handle from users where id = o.target_id) end as handle
       from name_overrides o ${all ? "" : "where o.cleared_at is null"} order by o.id desc limit 200`);
  if (!rows.length) { out(all ? "No overrides." : "No overrides in force."); return; }
  for (const o of rows) {
    const who = o.target_type === "user" ? (o.handle ? `@${o.handle}` : "(deleted account)") : `game ${o.target_id}`;
    const shown = [o.shown_name && `"${o.shown_name}"`, o.shown_handle && `@${o.shown_handle}`].filter(Boolean).join(" ");
    out(`override #${o.id}  ${who}  ${o.field}  shown as ${shown}  ${o.reason}  by ${o.operator}  ${when(o.created_at)}` +
      (o.cleared_at ? `  cleared ${when(o.cleared_at)} by ${o.cleared_by} (${o.clear_reason})` : "") + (o.report_id ? `  report #${o.report_id}` : ""));
  }
}
