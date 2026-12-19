// A polite live region for short spoken confirmations ("3 infantry picked", "Moved to Manchuria").
// Mount <LiveRegion /> once in the game screen; call announce() from anywhere. iOS: AccessibilityNotification.Announcement.
import { useSyncExternalStore } from "react";

let msg = { text: "", n: 0 };
const subs = new Set<() => void>();
/** Say `text` to screen readers. Repeating the same text is still spoken (a zero-width tail makes it a change). */
export function announce(text: string) {
  if (!text) return;
  msg = { text: msg.text === text ? text + "​" : text, n: msg.n + 1 };
  for (const f of subs) f();
}
export const lastAnnouncement = () => msg.text.replace(/​/g, "");
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function LiveRegion() {
  const m = useSyncExternalStore(subscribe, () => msg, () => msg);
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">{m.text}</div>;
}
