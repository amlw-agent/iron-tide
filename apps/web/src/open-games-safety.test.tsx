// Report and Block host in Open games: the buttons and their accessible names, the dialogs' modal markup, and the
// dialog focus behaviour (in on open, trapped on Tab, Escape closes, back to the opener on close).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BlockHostDialog, COPY, ReportDialog, SafetyButtons, blockLabel, reportLabel } from "./OpenGameSafety";
import { FOCUSABLE, dialogFocus, wrapTarget, type Focusable } from "./dialogFocus";

const lobby = { id: "g1", name: "Open war (4 players)", hostHandle: "ann_1" };

describe("Open games safety buttons", () => {
  it("are real buttons named for the game and the host", () => {
    expect(reportLabel(lobby)).toBe("Report game Open war (4 players)");
    expect(blockLabel(lobby)).toBe("Block host @ann_1");
    expect(blockLabel({ ...lobby, hostHandle: null })).toBe("Block the host of Open war (4 players)");
    const html = renderToStaticMarkup(<SafetyButtons target={lobby} onBlocked={() => {}} />);
    expect(html).toContain('<button type="button" class="linkish" aria-label="Report game Open war (4 players)" aria-haspopup="dialog">Report</button>');
    expect(html).toContain('<button type="button" class="linkish" aria-label="Block host @ann_1" aria-haspopup="dialog">Block host</button>');
    expect(html).not.toContain("tabindex=\"-1\"><"); // no dialog until asked
  });

  it("the report dialog is a labelled modal with a radio group, and Send waits for a reason", () => {
    const html = renderToStaticMarkup(<ReportDialog target={lobby} onClose={() => {}} />);
    const id = /aria-labelledby="([^"]+)"/.exec(html)![1];
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-labelledby="[^"]+"/);
    expect(html).toContain(`<h2 id="${id}" class="rtitle">Report &quot;Open war (4 players)&quot;</h2>`);
    expect(html).toContain("<legend");
    for (const l of ["The host&#x27;s name is offensive", "The game name is offensive", "Something else"]) expect(html).toContain(l);
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toMatch(/<button type="button" class="primary" disabled="">Send report<\/button>/);
    expect(html).toContain("the host isn&#x27;t told who reported it");
    expect(COPY.reported).toBe("Reported. Our moderator will review it."); // the same words as #194's chat reports
  });

  it("the block dialog says what blocking does", () => {
    const html = renderToStaticMarkup(<BlockHostDialog target={lobby} onClose={() => {}} onBlocked={() => {}} />);
    expect(html).toMatch(/role="dialog" aria-modal="true"/);
    expect(html).toContain("Block @ann_1?");
    expect(html).toContain("You can unblock them in Account.");
    expect(html.match(/<li>/g)).toHaveLength(COPY.blockPoints.length);
  });
});

/** A fake element that records focus on a fake document. */
function setup(n: number) {
  const doc = { activeElement: null as unknown };
  const el = (name: string): Focusable & { name: string } => ({ name, focus() { doc.activeElement = this; } });
  const opener = el("opener");
  const items = Array.from({ length: n }, (_, i) => el(`item${i}`));
  const root = { ...el("dialog"), querySelectorAll: (sel: string) => { expect(sel).toBe(FOCUSABLE); return items; } };
  let closed = 0;
  opener.focus();
  const f = dialogFocus(root, doc, () => { closed++; });
  const key = (k: string, shiftKey = false) => { let prevented = false; f.key({ key: k, shiftKey, preventDefault: () => { prevented = true; } }); return prevented; };
  return { doc, opener, items, root, f, key, closed: () => closed };
}

describe("dialog focus", () => {
  it("moves focus into the dialog, traps Tab both ways, closes on Escape and returns focus", () => {
    const t = setup(3);
    t.f.open();
    expect(t.doc.activeElement).toBe(t.items[0]);
    expect(t.key("Tab")).toBe(false); // the browser moves to item1 by itself
    t.items[2]!.focus();
    expect(t.key("Tab")).toBe(true);
    expect(t.doc.activeElement).toBe(t.items[0]);
    expect(t.key("Tab", true)).toBe(true);
    expect(t.doc.activeElement).toBe(t.items[2]);
    expect(t.key("Escape")).toBe(true);
    expect(t.closed()).toBe(1);
    t.f.close();
    expect(t.doc.activeElement).toBe(t.opener);
  });

  it("focuses the dialog itself when it has no controls, and pulls stray focus back in", () => {
    const t = setup(0);
    t.f.open();
    expect(t.doc.activeElement).toBe(t.root);
    expect(t.key("Tab")).toBe(false);
    const items = [{ focus() {} }, { focus() {} }];
    expect(wrapTarget(items, { focus() {} }, false)).toBe(items[0]);
    expect(wrapTarget(items, { focus() {} }, true)).toBe(items[1]);
    expect(wrapTarget(items, items[0], false)).toBe(null);
    expect(wrapTarget([], null, false)).toBe(null);
  });

  it("ignores other keys", () => {
    const t = setup(2);
    t.f.open();
    expect(t.key("a")).toBe(false);
    expect(t.closed()).toBe(0);
  });
});
