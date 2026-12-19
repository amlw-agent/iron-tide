// Names other players see: display names, handles and game names. The server is the gate, using the engine's name
// filter (filterName). New or changed names that fail it are refused with a 400. Names already stored are never
// rewritten; instead each response or notification that shows someone else's name passes it through shown(), which
// stars out the flagged words. The owner sees their own name as stored (and /me says it needs changing).
import crypto from "node:crypto";
import { NAME_MESSAGE, REPORT_EMAIL, filterName } from "@game/engine";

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
