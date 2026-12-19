// Operator commands for moderation: `node server.mjs moderation <command>`. There are deliberately no HTTP routes for
// this: the commands run only where someone already has access to the server's environment (`railway run` or
// `railway ssh`), so moderation creates no new way in. Output carries what a moderator needs (handles, report text,
// reasons, dates), never email addresses, IPs or identity subjects.
import { pool } from "./db";
import { BAN_ACTIVE, banHash, normalizeHandle } from "./auth";
import { deleteAccount, handOverSeats } from "./accounts";
import { appleSigninConfig, openToken, revokeAppleTokens, sealToken } from "./apple";
import { notifyUser } from "./realtime";
import { HttpError } from "./games";
import { HIDE_REASONS, ModerationError, UNHIDE_REASONS, hideMessage, operatorName, purgeEnabled, retentionDays, unhideMessage } from "./chat-moderation";
import { OVERRIDE_USAGE, clearCmd, listOverrides, overrideCmd } from "./names";

type Out = (line: string) => void;

const USAGE = `Usage: node server.mjs moderation <command>
  list-reports [--all]                         open reports (--all: every report), newest first
  show-report <id>                             one report in full, with the sender's history
  resolve-report <id> [--dismiss] [--note ""]  close a report as actioned (or dismissed)
  ban <handle|userId> --category <harassment|hate|spam|cheating|other> [--note "..."] [--days N] [--report <id>]
                                               suspend a player: signs them out everywhere, the CPU takes their
                                               seats, and their Apple, Google and email sign-ins are refused
  unban <handle|userId>                        lift a player's ban
  list-bans [--all]                            bans in force (--all: lifted and expired ones too)
  delete-account <handle|userId> (--confirm-email <address> | --no-email-check)
                                               delete an account on the player's emailed request (for banned
                                               players, who can't sign in to do it); any ban stays in force
  purge-ended-bans [--days N] [--apply]        dry run by default: bans that ended (lifted or expired) more than N
                                               days ago (default BAN_RETENTION_DAYS or 90); --apply deletes them
  reencrypt-apple-tokens [--apply]             dry run by default: stored Sign in with Apple tokens still encrypted
                                               under APPLE_SIGNIN_KEY_PREVIOUS; --apply re-encrypts them
  hide-message <gameId> <messageId> --reason <category> [--report <id>] [--operator <name>]
                                               remove one chat message from every player's view (it shows as
                                               "[message removed by a moderator]"); the original is kept for appeal
                                               only in hidden_messages, until the retention period ends
                                               categories: ${HIDE_REASONS.join(", ")}
  unhide-message <gameId> <messageId> [--reason <category>] [--report <id>] [--operator <name>]
                                               put a hidden message back (until its original is purged)
                                               categories: ${UNHIDE_REASONS.join(", ")} (default other)
  list-hidden [--all]                          hidden messages whose original is still kept (--all: purged ones too),
                                               ids, dates and categories only (read-only)
  show-hidden <gameId> <messageId>             one hidden message with its original text and its moderation actions,
                                               for an appeal or before a rollback (read-only)
  --operator: who is running the command, kept in moderation_actions (defaults to the OS user, except root/node)
${OVERRIDE_USAGE}`;


export const BAN_CATEGORIES = ["harassment", "hate", "spam", "cheating", "other"] as const;
export type BanCategory = (typeof BAN_CATEGORIES)[number];

/** Parses `--name value` and `--flag` options after the positional arguments. */
function parse(args: string[]) {
  const pos: string[] = [], opt: Record<string, string | true> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) { opt[a.slice(2)] = next; i++; } else opt[a.slice(2)] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "-");
const at = (h: string | null) => (h ? `@${h}` : "(deleted or CPU)");

async function findUser(ref: string | undefined): Promise<{ id: string; handle: string } | null> {
  if (!ref) return null;
  if (/^[0-9a-f-]{36}$/i.test(ref)) return (await pool.query("select id, handle from users where id = $1", [ref.toLowerCase()])).rows[0] ?? null;
  const h = normalizeHandle(ref.replace(/^@/, ""));
  return h ? (await pool.query("select id, handle from users where handle = $1", [h])).rows[0] ?? null : null;
}

/** What a report is about (chat_reports.target_type): a chat message, or a name or game from Open games and the lobby. */
const KIND: Record<string, string> = { message: "message", player_name: "player name", game_name: "game name", game_other: "game (other)" };
const kindOf = (t: string | undefined) => KIND[t ?? "message"] ?? t ?? "message";

const NOTIFY_LABEL: Record<string, string> = {
  pending: "email pending", retrying: "email retrying", sent: "emailed", no_provider: "not emailed (no mail provider)", failed: "EMAIL FAILED", unknown: "-",
};

async function listReports(all: boolean, out: Out) {
  const { rows } = await pool.query(
    `select c.id, c.created_at, c.status, c.text, c.reason, c.target_type, c.notify_state, c.notify_attempts, g.name as game,
            (select handle from users where id = c.reporter_id) as reporter, (select handle from users where id = c.reported_id) as sender
       from chat_reports c left join games g on g.id = c.game_id
      ${all ? "" : "where c.status = 'open'"} order by c.id desc limit 200`);
  if (!rows.length) { out(all ? "No reports." : "No open reports."); return; }
  for (const r of rows) {
    out(`#${r.id}  ${day(r.created_at)}  ${r.status}  ${NOTIFY_LABEL[r.notify_state] ?? r.notify_state}${r.notify_state === "retrying" ? ` (${r.notify_attempts} tries)` : ""}`);
    out(`    ${at(r.sender)} reported by ${at(r.reporter)} in "${r.game ?? "(deleted game)"}"`);
    out(`    ${kindOf(r.target_type)}: ${JSON.stringify(r.text)}${r.reason ? `   reason: ${JSON.stringify(r.reason)}` : ""}`);
  }
}

async function showReport(id: string | undefined, out: Out): Promise<number> {
  if (!id || !/^\d+$/.test(id)) { out("Give a report number, e.g. show-report 12"); return 2; }
  const { rows: [r] } = await pool.query(
    `select c.*, g.name as game, (select handle from users where id = c.reporter_id) as reporter,
            (select handle from users where id = c.reported_id) as sender
       from chat_reports c left join games g on g.id = c.game_id where c.id = $1`, [id]);
  if (!r) { out(`No report #${id}.`); return 1; }
  out(`Report #${r.id}, ${day(r.created_at)}, ${r.status}${r.resolved_at ? ` on ${day(r.resolved_at)}` : ""}${r.resolution ? ` (${r.resolution})` : ""}`);
  out(`Game:      "${r.game ?? "(deleted game)"}" ${r.game_id ?? ""}`);
  out(`Sender:    ${at(r.sender)}${r.reported_id ? `  (user ${r.reported_id})` : ""}`);
  out(`Reporter:  ${at(r.reporter)}`);
  out(`${r.target_type && r.target_type !== "message" ? `Reported:  ${kindOf(r.target_type)}, ` : "Message:   "}${JSON.stringify(r.text)}`);
  out(`Reason:    ${r.reason ? JSON.stringify(r.reason) : "(none given)"}`);
  out(`Moderator email: ${NOTIFY_LABEL[r.notify_state] ?? r.notify_state}${r.notified_at ? ` ${day(r.notified_at)}` : ""}${r.last_error ? ` (last error: ${r.last_error}, ${r.notify_attempts} tries)` : ""}`);
  if (r.reported_id) {
    const { rows: [h] } = await pool.query(
      `select (select count(*) from chat_reports where reported_id = $1)::int as reports,
              (select count(*) from bans b where b.user_id = $1)::int as bans,
              (select count(*) from bans b where b.user_id = $1 and ${BAN_ACTIVE})::int as active`, [r.reported_id]);
    out(`Sender's history: ${h.reports} report(s), ${h.bans} ban(s)${h.active ? ", banned now" : ""}`);
    if (!h.active) out(`To ban:    node server.mjs moderation ban ${r.sender ?? r.reported_id} --category <harassment|hate|spam|cheating|other> --report ${r.id}`);
  }
  if (r.game_id && r.message_id !== null) {
    const { rows: [h] } = await pool.query("select purged_at from hidden_messages where game_id = $1 and message_id = $2", [r.game_id, r.message_id]);
    out(h ? `Message:   hidden from players${h.purged_at ? ", original purged" : ""}`
      : `To hide:   node server.mjs moderation hide-message ${r.game_id} ${r.message_id} --reason <${HIDE_REASONS.join("|")}> --report ${r.id} --operator <you>`);
  }
  if (r.target_type === "player_name" && r.reported_id) out(`To override: node server.mjs moderation override-name user ${r.reported_id} --reason <category> --operator <you> --report ${r.id}`);
  if ((r.target_type === "game_name" || r.target_type === "game_other") && r.game_id) out(`To override: node server.mjs moderation override-name game ${r.game_id} --reason <category> --operator <you> --report ${r.id}`);
  if (r.status === "open") out(`To close:  node server.mjs moderation resolve-report ${r.id} [--dismiss]`);
  return 0;
}

async function resolveReport(id: string | undefined, opt: Record<string, string | true>, out: Out): Promise<number> {
  if (!id || !/^\d+$/.test(id)) { out("Give a report number, e.g. resolve-report 12"); return 2; }
  const status = opt.dismiss ? "dismissed" : "actioned";
  const note = typeof opt.note === "string" ? opt.note.slice(0, 500) : null;
  const { rowCount } = await pool.query("update chat_reports set status = $2, resolved_at = now(), resolution = $3 where id = $1", [id, status, note]);
  if (!rowCount) { out(`No report #${id}.`); return 1; }
  out(`Report #${id} ${status}.`);
  return 0;
}

/** Ban a player. Returns the ban id. Exported for tests and for any future operator tooling. */
export async function banUser(userId: string, category: BanCategory, opts: { note?: string; days?: number; reportId?: number } = {}): Promise<number> {
  if (!(BAN_CATEGORIES as readonly string[]).includes(category)) throw new Error("unknown ban category");
  const db = await pool.connect();
  let banId: number, others: string[];
  try {
    await db.query("begin");
    const { rows: [u] } = await db.query("select id, handle, email from users where id = $1 for update", [userId]);
    if (!u) throw new Error("no such user");
    const { rows: [b] } = await db.query(
      `insert into bans (user_id, handle, reason_category, note, expires_at, report_id)
       values ($1, $2, $3, $4, case when $5::float is null then null else now() + make_interval(days => $5::int) end, $6) returning id`,
      [u.id, u.handle, category, opts.note ?? null, opts.days ?? null, opts.reportId ?? null]);
    banId = b.id;
    // Every way they sign in: Apple and Google subjects, emailed-code addresses, and the account's verified email.
    // Kept only as hashes (banHash), so they can outlive the account without readable personal data.
    const ids = (await db.query("select provider, subject from identities where user_id = $1", [u.id])).rows as { provider: string; subject: string }[];
    if (u.email) ids.push({ provider: "email", subject: u.email });
    for (const i of ids)
      await db.query("insert into ban_identities (ban_id, provider, subject_hash) values ($1, $2, $3) on conflict do nothing", [banId, i.provider, banHash(i.provider, i.subject)]);
    // Players who share a game with them hear about the seat change.
    others = (await db.query(
      `select distinct s2.user_id from seats s join seats s2 on s2.game_id = s.game_id join games g on g.id = s.game_id
        where s.user_id = $1 and s2.user_id is not null and s2.user_id <> $1 and g.status <> 'finished'`, [u.id])).rows.map((r) => r.user_id);
    await handOverSeats(db, u.id);
    await db.query("delete from sessions where user_id = $1", [u.id]); // signed out everywhere (their push devices go too)
    if (opts.reportId) await db.query("update chat_reports set status = 'actioned', resolved_at = now(), resolution = coalesce(resolution, $2) where id = $1", [opts.reportId, `ban #${banId}`]);
    await db.query("commit");
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
  for (const o of others) await notifyUser(o, "games").catch(() => {});
  return banId;
}

/** Lift every ban in force on a player. Returns how many were lifted. */
export async function unbanUser(userId: string): Promise<number> {
  const { rowCount } = await pool.query(`update bans b set lifted_at = now() where b.user_id = $1 and ${BAN_ACTIVE}`, [userId]);
  return rowCount ?? 0;
}

async function ban(ref: string | undefined, opt: Record<string, string | true>, out: Out): Promise<number> {
  const u = await findUser(ref);
  if (!u) { out(`No player ${ref ?? ""}. Use their handle (e.g. @ann_1234) or user id.`); return 1; }
  const category = opt.category;
  if (typeof category !== "string" || !(BAN_CATEGORIES as readonly string[]).includes(category)) {
    out(`A ban needs --category ${BAN_CATEGORIES.join("|")}. Add --note "..." for details (cleared when the account is deleted; the player is not shown it).`);
    return 2;
  }
  const note = typeof opt.note === "string" && opt.note.trim() ? opt.note.trim().slice(0, 500) : undefined;
  const days = opt.days === undefined ? undefined : Number(opt.days);
  if (days !== undefined && !(Number.isInteger(days) && days > 0 && days <= 3650)) { out("--days must be a whole number of days, 1 to 3650."); return 2; }
  const reportId = typeof opt.report === "string" && /^\d+$/.test(opt.report) ? Number(opt.report) : undefined;
  if (opt.report !== undefined && reportId === undefined) { out("--report must be a report number."); return 2; }
  const { rowCount } = await pool.query(`select 1 from bans b where b.user_id = $1 and ${BAN_ACTIVE}`, [u.id]);
  if (rowCount) { out(`@${u.handle} is already banned.`); return 1; }
  const id = await banUser(u.id, category as BanCategory, { note, days, reportId });
  const { rows: [n] } = await pool.query("select count(*)::int as n from ban_identities where ban_id = $1", [id]);
  out(`Banned @${u.handle} (ban #${id}${days ? `, ${days} days` : ", until lifted"}). Signed out everywhere; the CPU has their seats; ${n.n} sign-in identit${n.n === 1 ? "y" : "ies"} blocked.`);
  if (reportId) out(`Report #${reportId} marked actioned.`);
  return 0;
}

async function unban(ref: string | undefined, out: Out): Promise<number> {
  const u = await findUser(ref);
  if (!u) { out(`No player ${ref ?? ""}.`); return 1; }
  const n = await unbanUser(u.id);
  out(n ? `Lifted the ban on @${u.handle}. They can sign in again (their old seats stay with the CPU).` : `@${u.handle} is not banned.`);
  return n ? 0 : 1;
}

async function listBans(all: boolean, out: Out) {
  const { rows } = await pool.query(
    `select b.id, b.handle, b.reason_category, coalesce(b.note, b.reason) as note, b.created_at, b.expires_at, b.lifted_at, b.report_id, b.user_id is null as deleted,
            (${BAN_ACTIVE}) as active, (select count(*)::int from ban_identities i where i.ban_id = b.id) as identities
       from bans b ${all ? "" : `where ${BAN_ACTIVE}`} order by b.id desc limit 200`);
  if (!rows.length) { out(all ? "No bans." : "No bans in force."); return; }
  for (const b of rows) {
    const state = b.active ? (b.expires_at ? `until ${day(b.expires_at)}` : "until lifted") : b.lifted_at ? `lifted ${day(b.lifted_at)}` : "expired";
    out(`ban #${b.id}  ${b.handle ? `@${b.handle}` : "-"}${b.deleted ? " (account deleted)" : ""}  ${day(b.created_at)}  ${state}  ${b.identities} identities${b.report_id ? `  report #${b.report_id}` : ""}`);
    out(`    category: ${b.reason_category}${b.note ? `   note: ${JSON.stringify(b.note)}` : ""}`);
  }
}

/**
 * Delete an account for a player who asked by email (a banned player can't sign in to use DELETE /me). The request
 * must come from an address on the account: `--confirm-email` is checked against the account's email and its sign-in
 * identities' emails without printing them. `--no-email-check` is for when the operator has verified the request some
 * other way (e.g. a reply through Apple's relay address). The same deletion as DELETE /me (Apple tokens revoked first,
 * when configured); bans and their hashed identities stay, so the person still can't come back.
 */
async function deleteCmd(ref: string | undefined, opt: Record<string, string | true>, out: Out): Promise<number> {
  const u = await findUser(ref);
  if (!u) { out(`No player ${ref ?? ""}.`); return 1; }
  if (typeof opt["confirm-email"] === "string") {
    const want = opt["confirm-email"].trim().toLowerCase();
    const { rowCount } = await pool.query(
      "select 1 from users where id = $1 and lower(email) = $2 union select 1 from identities where user_id = $1 and lower(email) = $2", [u.id, want]);
    if (!rowCount) { out(`That address is not on @${u.handle}'s account. Nothing was deleted.`); return 1; }
  } else if (opt["no-email-check"] !== true) {
    out("Say how the request was checked: --confirm-email <the address it came from>, or --no-email-check. Nothing was deleted.");
    return 2;
  }
  const { rows: [b] } = await pool.query(`select count(*)::int as n from bans b where b.user_id = $1 and ${BAN_ACTIVE}`, [u.id]);
  await revokeAppleTokens(u.id);
  await deleteAccount(u.id);
  out(`Deleted @${u.handle}.${b.n ? " Their ban stays in force: the blocked sign-in identities are kept as hashes only." : ""}`);
  return 0;
}

// ---------- retention of ended bans (B2, approved 19 Dec 2026: on in production and staging with BAN_RETENTION_PURGE=1) ----------

export const banRetentionDays = () => {
  const n = Number(process.env.BAN_RETENTION_DAYS ?? 90);
  return Number.isInteger(n) && n > 0 ? n : 90;
};
/** SQL: ban `b` stopped applying (lifted, or expired) more than $1 days ago. Bans in force never match. */
const ENDED_BEFORE = `least(coalesce(b.lifted_at, 'infinity'::timestamptz), coalesce(b.expires_at, 'infinity'::timestamptz)) < now() - make_interval(days => $1)`;

/**
 * Delete bans that ended more than `days` ago: the row, its hashed identities, handle, category and note. Bans in force
 * are never touched. Returns how many were (or, with dryRun, would be) deleted.
 */
export async function purgeEndedBans(days: number, dryRun: boolean): Promise<number> {
  if (dryRun) return (await pool.query(`select count(*)::int as n from bans b where ${ENDED_BEFORE}`, [days])).rows[0].n;
  const { rowCount } = await pool.query(`delete from bans b where ${ENDED_BEFORE}`, [days]); // ban_identities cascade
  return rowCount ?? 0;
}
/** Timer job: does nothing unless BAN_RETENTION_PURGE=1 is set (it is, on Railway; see docs/SERVER.md). */
export async function scheduledBanPurge(): Promise<number> {
  if (process.env.BAN_RETENTION_PURGE !== "1") return 0;
  const n = await purgeEndedBans(banRetentionDays(), false);
  if (n) console.log(`moderation: deleted ${n} ban(s) that ended more than ${banRetentionDays()} days ago`);
  return n;
}
async function purgeCmd(opt: Record<string, string | true>, out: Out): Promise<number> {
  const days = opt.days === undefined ? banRetentionDays() : Number(opt.days);
  if (!(Number.isInteger(days) && days > 0)) { out("--days must be a whole number of days."); return 2; }
  const apply = opt.apply === true;
  const n = await purgeEndedBans(days, !apply);
  out(apply ? `Deleted ${n} ban(s) that ended more than ${days} days ago.` : `Dry run: ${n} ban(s) ended more than ${days} days ago. Add --apply to delete them.`);
  return 0;
}

// ---------- re-encrypting Sign in with Apple tokens after a key rotation (proposal C2) ----------

/**
 * Re-encrypt every stored token (apple_tokens and the apple_revocations queue) that is under the previous key, so the
 * previous key can be removed. Counts only; never prints a token. Returns the counts.
 */
export async function reencryptAppleTokens(dryRun: boolean): Promise<{ current: number; previous: number; unreadable: number; reencrypted: number }> {
  const cfg = appleSigninConfig();
  const out = { current: 0, previous: 0, unreadable: 0, reencrypted: 0 };
  if (!cfg) return out;
  for (const table of ["apple_tokens", "apple_revocations"] as const) {
    const key = table === "apple_tokens" ? "user_id, client_id" : "id";
    const { rows } = await pool.query(`select ${key}, token_enc, key_id from ${table}`);
    for (const r of rows) {
      if (r.key_id === cfg.keyId) { out.current++; continue; }
      const token = openToken(cfg, r.key_id, r.token_enc);
      if (!token) { out.unreadable++; continue; }
      out.previous++;
      if (dryRun) continue;
      const where = table === "apple_tokens" ? "user_id = $3 and client_id = $4" : "id = $3";
      const args = table === "apple_tokens" ? [r.user_id, r.client_id] : [r.id];
      // only if it hasn't changed since it was read (a sign-in may have replaced it)
      const { rowCount } = await pool.query(`update ${table} set token_enc = $1, key_id = $2 where ${where} and token_enc = $${args.length + 3}`,
        [sealToken(cfg, token), cfg.keyId, ...args, r.token_enc]);
      out.reencrypted += rowCount ?? 0;
    }
  }
  return out;
}
async function reencryptCmd(opt: Record<string, string | true>, out: Out): Promise<number> {
  const cfg = appleSigninConfig();
  if (!cfg) { out("Sign in with Apple revocation isn't configured (APPLE_SIGNIN_KEY_ID, APPLE_SIGNIN_KEY, APPLE_TEAM_ID). Nothing to do."); return 1; }
  if (!cfg.previous) out("APPLE_SIGNIN_KEY_PREVIOUS isn't set: tokens under an older key can't be read, only counted.");
  const apply = opt.apply === true;
  const r = await reencryptAppleTokens(!apply);
  out(`${r.current} under the current key, ${r.previous} under the previous key, ${r.unreadable} unreadable (under a key that is no longer set).`);
  out(apply ? `Re-encrypted ${r.reencrypted} under the current key.` : "Dry run: add --apply to re-encrypt the previous-key tokens under the current key.");
  if (apply && !r.unreadable && r.previous === r.reencrypted) out("APPLE_SIGNIN_KEY_PREVIOUS is no longer needed.");
  return 0;
}

/** hide-message / unhide-message. Prints ids only: never the message, the sender or the operator. */
async function messageCmd(hide: boolean, pos: string[], opt: Record<string, string | true>, out: Out): Promise<number> {
  const [gameId, msg] = pos;
  if (!gameId || !msg || !/^\d+$/.test(msg)) { out(`Give the game id and message number, e.g. ${hide ? "hide" : "unhide"}-message <gameId> 12 (show-report prints both).`); return 2; }
  const reasons: readonly string[] = hide ? HIDE_REASONS : UNHIDE_REASONS;
  const reason = typeof opt.reason === "string" ? opt.reason.trim().toLowerCase() : hide ? "" : "other";
  if (!reasons.includes(reason)) { out(`--reason must be one of: ${reasons.join(", ")}.`); return 2; }
  const reportId = typeof opt.report === "string" && /^\d+$/.test(opt.report) ? Number(opt.report) : undefined;
  if (opt.report !== undefined && reportId === undefined) { out("--report must be a report number."); return 2; }
  const operator = operatorName(opt.operator);
  if (!operator) { out("Say who is running this: --operator <your name> (it is kept in the moderation audit)."); return 2; }
  try {
    const r = await (hide ? hideMessage : unhideMessage)(gameId, Number(msg), { reason, operator, reportId });
    out(hide
      ? `Hid message ${msg} in game ${gameId.toLowerCase()} (moderation action #${r.actionId}, ${reason}). Players see "[message removed by a moderator]" when their game next refreshes (open games are told now; a device with moves stuck offline keeps the old text until it reconnects and its moves are answered); game version ${r.version}.`
      : `Restored message ${msg} in game ${gameId.toLowerCase()} (moderation action #${r.actionId}, ${reason}); game version ${r.version}.`);
    if (hide && reportId !== undefined) out(`Report #${reportId} marked actioned.`);
    return 0;
  } catch (e) {
    if (e instanceof ModerationError) { out(e.message); return e.code; }
    if (e instanceof HttpError && e.status === 404) { out("No such game."); return 1; }
    throw e;
  }
}

/** What the purge will do to a hidden message's original, in words. */
function keptUntil(hiddenAt: Date, purgedAt: Date | null): string {
  if (purgedAt) return `original purged ${day(purgedAt)}`;
  const due = new Date(hiddenAt.getTime() + retentionDays() * 86_400_000);
  return purgeEnabled() ? `original kept until about ${day(due)} (purge on)` : `original kept (purge off; would be due ${day(due)})`;
}

/** Read-only: every hidden message, newest first. Ids, dates and categories only, never the text. */
async function listHidden(all: boolean, out: Out) {
  const { rows } = await pool.query(
    `select h.game_id, h.message_id, h.sender_power, h.channel, h.hidden_at, h.purged_at, a.id as action_id, a.reason, a.report_id
       from hidden_messages h join moderation_actions a on a.id = h.action_id
      ${all ? "" : "where h.original_text is not null"} order by h.hidden_at desc limit 500`);
  if (!rows.length) { out(all ? "No hidden messages." : "No hidden messages with a kept original."); return; }
  for (const r of rows)
    out(`${r.game_id} ${r.message_id}  ${day(r.hidden_at)}  ${r.sender_power} ${r.channel}  action #${r.action_id} ${r.reason}${r.report_id ? `  report #${r.report_id}` : ""}  ${keptUntil(r.hidden_at, r.purged_at)}`);
}

/** Read-only: one hidden message with its original (for an appeal) and every moderation action on it. */
async function showHidden(pos: string[], out: Out): Promise<number> {
  const [gameId, msg] = pos;
  if (!gameId || !/^[0-9a-f-]{36}$/i.test(gameId) || !msg || !/^\d+$/.test(msg)) { out("Give the game id and message number, e.g. show-hidden <gameId> 12 (list-hidden prints both)."); return 2; }
  const g = gameId.toLowerCase();
  const { rows: [h] } = await pool.query("select * from hidden_messages where game_id = $1 and message_id = $2", [g, msg]);
  if (!h) { out(`Message ${msg} in game ${g} is not hidden.`); return 1; }
  out(`Message ${msg} in game ${g}: from ${h.sender_power}, ${h.channel} channel, hidden ${day(h.hidden_at)}, ${keptUntil(h.hidden_at, h.purged_at)}`);
  out(`Original:  ${h.original_text === null ? "(purged: it can't be restored)" : JSON.stringify(h.original_text)}`);
  const { rows: acts } = await pool.query("select id, action, reason, report_id, created_at from moderation_actions where game_id = $1 and message_id = $2 order by id", [g, msg]);
  for (const a of acts) out(`  action #${a.id}  ${day(a.created_at)}  ${a.action}  ${a.reason}${a.report_id ? `  report #${a.report_id}` : ""}`);
  if (h.original_text !== null) out(`To restore: node server.mjs moderation unhide-message ${g} ${msg} --reason <${UNHIDE_REASONS.join("|")}> --operator <you>`);
  return 0;
}

/** Runs one moderation command. Returns the process exit code. */
export async function runModeration(args: string[], out: Out = console.log): Promise<number> {
  const [cmd, ...rest] = args;
  const { pos, opt } = parse(rest);
  switch (cmd) {
    case "list-reports": await listReports(!!opt.all, out); return 0;
    case "show-report": return showReport(pos[0], out);
    case "resolve-report": return resolveReport(pos[0], opt, out);
    case "ban": return ban(pos[0], opt, out);
    case "unban": return unban(pos[0], out);
    case "list-bans": await listBans(!!opt.all, out); return 0;
    case "delete-account": return deleteCmd(pos[0], opt, out);
    case "purge-ended-bans": return purgeCmd(opt, out);
    case "reencrypt-apple-tokens": return reencryptCmd(opt, out);
    case "hide-message": return messageCmd(true, pos, opt, out);
    case "unhide-message": return messageCmd(false, pos, opt, out);
    case "list-hidden": await listHidden(!!opt.all, out); return 0;
    case "show-hidden": return showHidden(pos, out);
    case "override-name": return overrideCmd(pos, opt, out);
    case "clear-override": return clearCmd(pos, opt, out);
    case "list-overrides": await listOverrides(!!opt.all, out); return 0;
    default: out(USAGE); return cmd && cmd !== "help" ? 2 : 0;
  }
}
