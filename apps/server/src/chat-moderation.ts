// Removing one chat message (operator commands `hide-message` / `unhide-message`, see moderation.ts). Chat lives in each
// game's state, so a hidden message keeps its slot (same id, sender, channel, round and time) with its text replaced by
// REMOVED_TEXT and `removed: true` added. Older apps ignore the extra field and simply show the placeholder text.
//
// The original text is kept only in `hidden_messages` (for an appeal or an audit), and is dropped from there by the
// purge job once the retention period has passed. The purge job is off unless MODERATION_PURGE=on.
// Every hide and unhide is recorded in `moderation_actions` (who, when, what, which ids, the reason category, the report).
// Nothing here logs message text, handles or emails: ids and counts only.
import os from "node:os";
import type { ChatMessage, GameState } from "@game/engine";
import { pool } from "./db";
import { withGame, type GameRow } from "./games";

/** What players see in place of a hidden message, from their next refresh of the game. */
export const REMOVED_TEXT = "[message removed by a moderator]";
/** A chat message as stored by the server: `removed` is only ever set by a moderator. */
export type StoredMessage = ChatMessage & { removed?: true };

/** Why a message was hidden: a category, never free text (so no personal data lands in the audit table). */
export const HIDE_REASONS = ["harassment", "hate", "sexual", "violence", "threat", "personal-info", "spam", "cheating", "other"] as const;
/** Why a hidden message was put back. */
export const UNHIDE_REASONS = ["appeal-upheld", "mistake", "other"] as const;

/** Days the original of a hidden message is kept after it was hidden (the hide resolves the matter). Default 90. */
export function retentionDays(): number {
  const n = Number(process.env.MODERATION_RETENTION_DAYS ?? 90);
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : 90;
}
/** The purge job runs only when MODERATION_PURGE=on. Off by default. */
export const purgeEnabled = () => process.env.MODERATION_PURGE === "on";

export class ModerationError extends Error { constructor(public code: number, m: string) { super(m); } }

/** Who ran a command: `--operator`, or the OS user when that names a person (not a container's root/node user). */
export function operatorName(flag: string | true | undefined): string | null {
  if (typeof flag === "string" && flag.trim()) return flag.trim().slice(0, 64);
  let user = "";
  try { user = os.userInfo().username; } catch { /* no user in this environment */ }
  return user && !["root", "node", "nobody", "app"].includes(user) ? user.slice(0, 64) : null;
}

type Chat = StoredMessage[] | undefined;
const mapChat = (s: GameState | null, f: (m: StoredMessage) => StoredMessage): GameState | null =>
  s && s.chat ? { ...s, chat: (s.chat as Chat)!.map(f) } : s;
const placeholder = (id: number) => (m: StoredMessage): StoredMessage => (m.id === id ? { ...m, text: REMOVED_TEXT, removed: true } : m);

/** Save a moderated state: the same lock as moves, a version bump (connected clients refresh), nothing else changes. */
async function saveModerated(db: import("pg").PoolClient, g: GameRow, state: GameState | null, history: GameState[]): Promise<number> {
  // Not save()/advance(): no turn, deadline, warning, undo-depth or game_events change, and updated_at stays (the game
  // doesn't jump up anyone's list). The update alone fires the it_events trigger, so every socket hears the new version.
  const { rows: [r] } = await db.query("update games set state = $2, history = $3, version = version + 1 where id = $1 returning version",
    [g.id, JSON.stringify(state), JSON.stringify(history)]);
  return r.version;
}

async function checkReport(db: import("pg").PoolClient, reportId: number | undefined, gameId: string, messageId: number) {
  if (reportId === undefined) return;
  const { rows: [r] } = await db.query("select game_id, message_id from chat_reports where id = $1", [reportId]);
  if (!r) throw new ModerationError(1, `No report #${reportId}.`);
  if (r.game_id !== gameId || r.message_id !== messageId) throw new ModerationError(1, `Report #${reportId} is about a different message.`);
}

/**
 * Hide one message from every view of the game. The game itself does not move: only the message's text changes (in the
 * state and in every undo snapshot, so neither undo nor a later read can bring it back). Returns the action id and the
 * game's new version.
 */
export async function hideMessage(gameId: string, messageId: number, o: { reason: string; operator: string; reportId?: number }) {
  if (!/^[0-9a-f-]{36}$/i.test(gameId)) throw new ModerationError(2, "Give the game id (a uuid), e.g. from show-report.");
  return withGame(gameId.toLowerCase(), async (db, g) => {
    const m = ((g.state?.chat ?? []) as StoredMessage[]).find((x) => x.id === messageId);
    if (!m) throw new ModerationError(1, `No message ${messageId} in that game (chat keeps the last 400 messages).`);
    if (m.removed) throw new ModerationError(1, `Message ${messageId} is already hidden.`);
    await checkReport(db, o.reportId, g.id, messageId);
    const { rows: [a] } = await db.query(
      "insert into moderation_actions (action, operator, game_id, message_id, reason, report_id) values ('hide_message', $1, $2, $3, $4, $5) returning id",
      [o.operator, g.id, messageId, o.reason, o.reportId ?? null]);
    await db.query(
      "insert into hidden_messages (game_id, message_id, original_text, sender_power, channel, action_id) values ($1, $2, $3, $4, $5, $6)",
      [g.id, messageId, m.text, m.from, m.channel, a.id]);
    const hide = placeholder(messageId);
    const version = await saveModerated(db, g, mapChat(g.state, hide), g.history.map((h) => mapChat(h, hide)!));
    if (o.reportId !== undefined)
      await db.query("update chat_reports set status = 'actioned', resolved_at = coalesce(resolved_at, now()), resolution = coalesce(resolution, $2) where id = $1",
        [o.reportId, `message hidden (action #${a.id})`]);
    return { actionId: Number(a.id), version };
  });
}

/** Put a hidden message back, from the copy kept for appeal. Refused once that copy has been purged. */
export async function unhideMessage(gameId: string, messageId: number, o: { reason: string; operator: string; reportId?: number }) {
  if (!/^[0-9a-f-]{36}$/i.test(gameId)) throw new ModerationError(2, "Give the game id (a uuid).");
  return withGame(gameId.toLowerCase(), async (db, g) => {
    const { rows: [h] } = await db.query("select original_text, purged_at from hidden_messages where game_id = $1 and message_id = $2 for update", [g.id, messageId]);
    if (!h) throw new ModerationError(1, `Message ${messageId} in that game is not hidden.`);
    if (h.original_text === null) throw new ModerationError(1, `Message ${messageId} can't be restored: its original was purged after the retention period.`);
    const m = ((g.state?.chat ?? []) as StoredMessage[]).find((x) => x.id === messageId);
    if (!m) throw new ModerationError(1, `Message ${messageId} is no longer in the game (chat keeps the last 400 messages).`);
    await checkReport(db, o.reportId, g.id, messageId);
    const { rows: [a] } = await db.query(
      "insert into moderation_actions (action, operator, game_id, message_id, reason, report_id) values ('unhide_message', $1, $2, $3, $4, $5) returning id",
      [o.operator, g.id, messageId, o.reason, o.reportId ?? null]);
    const restore = (x: StoredMessage): StoredMessage => { if (x.id !== messageId) return x; const { removed: _r, ...rest } = x; return { ...rest, text: h.original_text }; };
    // Undo snapshots keep the placeholder: undo always takes the chat from the current state (games.ts), so they never show.
    const version = await saveModerated(db, g, mapChat(g.state, restore), g.history);
    // The text is back in the game, so the moderation copy goes.
    await db.query("delete from hidden_messages where game_id = $1 and message_id = $2", [g.id, messageId]);
    return { actionId: Number(a.id), version };
  });
}

/**
 * Drop the originals of messages hidden longer ago than the retention period. The hidden_messages row stays (ids,
 * sender power, channel, dates) with original_text null, so the audit trail survives without the content.
 */
export async function purgeHiddenOriginals(days = retentionDays()): Promise<number> {
  const { rowCount } = await pool.query(
    "update hidden_messages set original_text = null, purged_at = now() where original_text is not null and hidden_at < now() - make_interval(days => $1)", [days]);
  if (rowCount) console.log(`moderation: purged ${rowCount} hidden message original(s) older than ${days} days`);
  return rowCount ?? 0;
}

/** Timer job (index.ts): does nothing unless MODERATION_PURGE=on. */
export async function moderationRetentionTick(): Promise<number | null> {
  return purgeEnabled() ? purgeHiddenOriginals() : null;
}
