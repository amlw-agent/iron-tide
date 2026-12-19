// Focus handling for a modal dialog: focus moves in when it opens, Tab and Shift+Tab stay inside, Escape closes it, and
// focus goes back to whatever opened it. The logic works on small interfaces so it can be tested without a browser;
// `useDialogFocus` wires it to a real element.
import { useEffect, useRef, type RefObject } from "react";

export const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface Focusable { focus(): void }
export interface DialogRoot extends Focusable { querySelectorAll(selector: string): ArrayLike<Focusable> }
export interface KeyLike { key: string; shiftKey: boolean; preventDefault(): void }

/** Where Tab (or Shift+Tab) must go to stay in the dialog, or null to let the browser move focus normally. */
export function wrapTarget(items: Focusable[], active: unknown, back: boolean): Focusable | null {
  if (!items.length) return null;
  const i = items.indexOf(active as Focusable);
  if (i === -1) return back ? items[items.length - 1]! : items[0]!; // focus had left the dialog: bring it back
  if (back && i === 0) return items[items.length - 1]!;
  if (!back && i === items.length - 1) return items[0]!;
  return null;
}

/**
 * The dialog's focus behaviour. `open` remembers the opener and focuses the first control (or the dialog itself);
 * `key` traps Tab and closes on Escape; `close` returns focus to the opener.
 */
export function dialogFocus(root: DialogRoot, doc: { activeElement: unknown }, onClose: () => void) {
  let opener: Focusable | null = null;
  const items = () => Array.from(root.querySelectorAll(FOCUSABLE));
  return {
    open() {
      opener = (doc.activeElement as Focusable | null) ?? null;
      (items()[0] ?? root).focus();
    },
    key(e: KeyLike) {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab") return;
      const to = wrapTarget(items(), doc.activeElement, e.shiftKey);
      if (to) { e.preventDefault(); to.focus(); }
    },
    close() { if (opener && typeof opener.focus === "function") opener.focus(); },
  };
}

/** Gives the element `ref` points at modal focus behaviour while it is mounted. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = dialogFocus(el, document, () => closeRef.current());
    f.open();
    const onKey = (e: KeyboardEvent) => f.key(e);
    el.addEventListener("keydown", onKey);
    return () => { el.removeEventListener("keydown", onKey); f.close(); };
  }, [ref]);
}
