// One modal behaviour for every web dialog (About, confirmations, research result, battle, war report, settings...).
// While a modal is open: focus moves into it, Tab and Shift-Tab cycle inside it, the rest of the page is `inert`,
// Escape closes it (unless the dialog opts out), and closing hands focus back to the control that opened it.
// iOS twin: GameDialog / .modalOverlay in Dialog.swift (accessibilityAddTraits(.isModal) and accessibilityAction(.escape)).
import { useLayoutEffect, useRef, type RefObject } from "react";

// `summary` is a native tab stop (a <details> toggle); without it a Tab from one would jump back to the first stop.
export const FOCUSABLE = 'a[href], button:not([disabled]), summary, input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Where Tab (or Shift-Tab) goes from `at` inside a dialog whose tab stops are `stops` (in document order).
 * Returns null when the browser's own move stays inside (no wrap needed). Pure: unit tested in modal.test.ts. */
export function wrapTarget<T>(stops: readonly T[], at: T | null, back: boolean): T | null {
  if (!stops.length) return null;
  const i = at === null ? -1 : stops.indexOf(at);
  if (i < 0) return back ? stops[stops.length - 1]! : stops[0]!; // focus is on the dialog itself or somewhere outside
  if (back && i === 0) return stops[stops.length - 1]!;
  if (!back && i === stops.length - 1) return stops[0]!;
  return null;
}

const visible = (el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== "hidden";
export function tabStops(box: HTMLElement): HTMLElement[] {
  return Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest("[inert]") && visible(el));
}

interface Entry { box: HTMLElement; escape?: () => void }
const stack: Entry[] = [];
/** How many open modals made each element inert (an element is released when its count drops to zero). */
const held = new Map<Element, number>();

function hold(box: HTMLElement): Element[] {
  const mine: Element[] = [];
  for (let el: HTMLElement | null = box; el && el !== document.body; el = el.parentElement) {
    const parent: HTMLElement | null = el.parentElement; if (!parent) break;
    for (const sib of Array.from(parent.children) as Element[]) {
      if (sib === el || sib.tagName === "SCRIPT" || sib.contains(box)) continue;
      const n = held.get(sib);
      if (n === undefined) { if ((sib as HTMLElement).inert) continue; (sib as HTMLElement).inert = true; held.set(sib, 1); }
      else held.set(sib, n + 1);
      mine.push(sib);
    }
  }
  return mine;
}
function release(els: Element[]) {
  for (const el of els) {
    const n = held.get(el) ?? 0;
    if (n <= 1) { held.delete(el); (el as HTMLElement).inert = false; } else held.set(el, n - 1);
  }
}

function onKey(e: KeyboardEvent) {
  const top = stack[stack.length - 1]; if (!top) return;
  if (e.key === "Escape" && top.escape) {
    e.preventDefault(); e.stopImmediatePropagation(); top.escape(); return;
  }
  if (e.key !== "Tab") return;
  const stops = tabStops(top.box);
  const at = document.activeElement as HTMLElement | null;
  const inside = !!at && top.box.contains(at) && at !== top.box;
  const to = stops.length ? wrapTarget(stops, inside ? at : null, e.shiftKey) : null;
  if (to) { e.preventDefault(); to.focus(); }
  else if (!stops.length) { e.preventDefault(); top.box.focus(); }
}
function onFocusIn(e: FocusEvent) {
  // focus that somehow lands outside the top modal (a script, an iframe closing) is pulled back in
  const top = stack[stack.length - 1]; if (!top) return;
  const t = e.target as Node | null;
  if (t && !top.box.contains(t)) (tabStops(top.box)[0] ?? top.box).focus();
}

export interface ModalOptions {
  /** Escape (and the iOS-style escape gesture) calls this. Leave it out only for a decision that must be answered; say why at the call site. */
  onEscape?: () => void;
  /** Element (or a selector inside the dialog) to focus first. Default: a descendant marked `data-autofocus`, else the first tab stop, else the dialog itself. */
  initial?: RefObject<HTMLElement | null> | string;
  /** Where focus goes on close when the opener has gone (e.g. a button that was unmounted). */
  fallback?: () => HTMLElement | null | undefined;
}

/** Makes `ref` (the element with role="dialog") a modal while the component is mounted. Give the element tabIndex={-1}. */
export function useModal(ref: RefObject<HTMLElement | null>, opts: ModalOptions = {}) {
  const o = useRef(opts); o.current = opts;
  useLayoutEffect(() => {
    const box = ref.current; if (!box) return;
    const opener = document.activeElement as HTMLElement | null;
    const entry: Entry = { box, escape: o.current.onEscape ? () => o.current.onEscape?.() : undefined };
    stack.push(entry);
    if (stack.length === 1) { document.addEventListener("keydown", onKey, true); document.addEventListener("focusin", onFocusIn); }
    const mine = hold(box);
    const init = o.current.initial;
    const first = (typeof init === "string" ? box.querySelector<HTMLElement>(init) : init?.current) ?? box.querySelector<HTMLElement>("[data-autofocus]") ?? tabStops(box)[0] ?? box;
    first.focus({ preventScroll: first !== box });
    return () => {
      const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1);
      release(mine);
      if (!stack.length) { document.removeEventListener("keydown", onKey, true); document.removeEventListener("focusin", onFocusIn); }
      const back = opener && opener.isConnected && opener !== document.body && !opener.closest("[inert]") ? opener : o.current.fallback?.();
      const top = stack[stack.length - 1];
      if (top && (!back || !top.box.contains(back))) (tabStops(top.box)[0] ?? top.box).focus();
      else back?.focus?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** True while any modal is open (other keyboard shortcuts stay quiet then). */
export const modalOpen = () => stack.length > 0;
