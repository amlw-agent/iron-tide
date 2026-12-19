// How one player refers to another without learning their account id (candidate 2, P3). Every response that names
// another player (game views' seats and host, friends, handle search, the blocked list) carries a reference made for
// that viewer: the same player always gets the same reference for the same viewer (so "is this the same person",
// "is this my friend", "is this the host" keep working in the apps), a different one for every other viewer, and it
// can't be turned back into the account id. The viewer's own id is sent as it is (their own seats, /me).
//
// The field names stay (`userId`, `hostId`, `id`), so the web app and the current iOS app need no change: they only
// ever compare these values with each other, or with their own account id. The 0.2.0 TestFlight build (Game Center)
// never talks to this server, so it reads none of them.
//
// The routes that take another player (accept, remove, invite, unblock) resolve the reference among the viewer's own
// rows only (their requests, friends, blocks), and still accept an account id the caller already has there.
import crypto from "node:crypto";

const PREFIX = "p_";
/** `userId` as `viewerId` sees it: their own id unchanged, anyone else as a reference. */
export function viewerRef(viewerId: string, userId: string): string;
export function viewerRef(viewerId: string, userId: string | null | undefined): string | null;
export function viewerRef(viewerId: string, userId: string | null | undefined): string | null {
  if (!userId) return null;
  if (userId === viewerId) return userId;
  return PREFIX + crypto.createHash("sha256").update(`irontide-player:${viewerId}:${userId}`).digest("hex").slice(0, 24);
}
/** A reference (or an account id) the client sent, as long as it has the right shape. */
export const REF_OR_ID = /^(p_[0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** Which of `candidates` (account ids the viewer already has a row with) `ref` means, or null. */
export function resolveRef(viewerId: string, ref: string, candidates: string[]): string | null {
  if (!REF_OR_ID.test(ref)) return null;
  return candidates.find((c) => c === ref || viewerRef(viewerId, c) === ref) ?? null;
}
