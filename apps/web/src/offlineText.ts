// What the offline bar says when orders could not reach the server. Shared word for word by the web (App.tsx offline
// bar) and iOS (the bridge's `online.offline`, shown by OnlineBanner and the toast in OnlineService).
// "May not have reached" because the client can't tell an order that never left from one whose answer was lost; Retry
// sends the same request ids, so either way it is applied once.

/** The first order still waiting: an undo, a chat message, or any other move. */
export type FirstUnsent = "undo" | "chat" | "move" | null;

export const firstUnsent = (o?: { undo?: true; kind?: string; action?: { type: string } | null } | null): FirstUnsent =>
  !o ? null : o.undo || o.kind === "undo" ? "undo" : o.action?.type === "chat" ? "chat" : "move";

export function offlineText(first: FirstUnsent, count: number): { title: string; body: string } {
  const title = "You're offline.";
  if (!first || count <= 0) return { title, body: "Nothing is waiting to be sent. Reconnect, then Retry." };
  const what = first === "undo" ? "Your undo" : first === "chat" ? "Your message" : count > 1 ? `Your last ${count} orders` : "Your move";
  const more = first !== "move" && count > 1 ? ` and ${count - 1} more order${count > 2 ? "s" : ""}` : "";
  const again = count > 1 ? "Retry sends them again; each is applied only once." : first === "undo" ? "Retry sends it again; it is undone only once." : "Retry sends it again; it is applied only once.";
  return { title, body: `${what}${more} may not have reached the server. ${again}` };
}
