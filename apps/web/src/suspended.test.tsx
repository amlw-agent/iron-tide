// The suspended-account screen: its flow, its copy and the confirmation dialog's keyboard and ARIA behaviour.
// Rendered to static markup (no browser needed); the focus rules are tested through dialogKey, which the dialog uses.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConfirmDialog, Explain, SuspendedScreen } from "./Suspended";
import { COPY, confirmed, dialogKey, failure, next } from "./suspendedFlow";

const provers = {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the flow", () => {
  it("goes notice → explain → confirm → working → deleted, and back out on cancel", () => {
    expect(next("notice", "delete")).toBe("explain");
    expect(next("explain", "continue")).toBe("confirm");
    expect(next("confirm", "submit")).toBe("working");
    expect(next("working", "succeeded")).toBe("deleted");
    expect(next("explain", "cancel")).toBe("notice");
    expect(next("confirm", "cancel")).toBe("explain");
    expect(next("working", "failed")).toBe("failed");
    expect(next("failed", "retry")).toBe("confirm"); // a retry proves the identity again
    expect(next("failed", "cancel")).toBe("notice");
    expect(next("notice", "submit")).toBe("notice"); // can't skip the explanation
    expect(next("deleted", "retry")).toBe("deleted");
  });
  it("needs DELETE typed exactly", () => {
    expect(confirmed("DELETE")).toBe(true);
    expect(confirmed(" DELETE ")).toBe(true);
    expect(confirmed("delete")).toBe(false);
    expect(confirmed("DELET")).toBe(false);
  });
  it("has clear copy and a safe retry for each failure", () => {
    expect(failure(0)).toMatchObject({ retry: true, message: expect.stringContaining("Can't reach") });
    expect(failure(404)).toMatchObject({ retry: false, message: expect.stringContaining("no account") });
    expect(failure(409, "in_progress")).toMatchObject({ retry: true });
    expect(failure(409, "not_suspended")).toMatchObject({ retry: false, message: expect.stringContaining("Account > Delete account") });
    expect(failure(429)).toMatchObject({ retry: true, message: expect.stringContaining("Too many attempts") });
    expect(failure(401, "replayed")).toMatchObject({ retry: true });
    expect(failure(500)).toMatchObject({ retry: true, message: expect.stringContaining("nothing was deleted") });
    expect(failure(503).message).toBe(failure(500).message);
  });
});

describe("the screens", () => {
  it("the notice names support and offers deletion", () => {
    const html = renderToStaticMarkup(<SuspendedScreen method={{ kind: "apple" }} provers={provers} onBack={() => {}} />);
    expect(text(html)).toContain("Account suspended");
    expect(html).toContain('href="mailto:support@irontide1942.com"');
    expect(text(html).replace(/ \./g, ".")).toContain(COPY.body);
    expect(text(html)).toContain("Delete my account");
    expect(text(html)).not.toContain("What we keep"); // explained only after tapping
  });
  it("explains what is deleted, what is kept, that it's final and doesn't lift the suspension, before confirming", () => {
    const t = text(renderToStaticMarkup(<Explain />));
    for (const line of [...COPY.deleted, ...COPY.kept, COPY.finality, COPY.notLifted]) expect(t).toContain(line);
    for (const word of ["account", "name", "handle", "avatar", "email", "sign-ins", "push tokens", "friends", "invitations", "blocks", "record"]) expect(t).toContain(word);
    for (const word of ["category", "dates", "hashes", "chat messages", "Game results", "Chat reports", "random id", "89 days"]) expect(t).toContain(word);
    expect(t).toContain("to enforce the suspension");
    expect(t).not.toMatch(/required by law|legally required/i);
    const explain = text(renderToStaticMarkup(<SuspendedScreen method={{ kind: "apple" }} provers={provers} onBack={() => {}} initial="explain" />));
    expect(explain).toContain("Continue");
    expect(explain).toContain("Cancel");
  });
  it("the confirmation is an accessible alert dialog with a typed confirmation", () => {
    for (const method of [{ kind: "apple" as const }, { kind: "email" as const, email: "synthetic@example.test" }, { kind: "google" as const }]) {
      const html = renderToStaticMarkup(<ConfirmDialog method={method} provers={provers} busy={false} onCancel={() => {}} onProof={() => {}} />);
      expect(html).toContain('role="alertdialog"');
      expect(html).toContain('aria-modal="true"');
      expect(html).toContain('aria-labelledby="del-confirm-title"');
      expect(html).toContain('aria-describedby="del-confirm-body"');
      expect(text(html)).toContain("Delete permanently?");
      expect(text(html)).toContain("Type DELETE to confirm");
      expect(text(html)).toContain(COPY.notLifted);
      expect(text(html)).toContain("Cancel");
    }
    const apple = renderToStaticMarkup(<ConfirmDialog method={{ kind: "apple" }} provers={provers} busy={false} onCancel={() => {}} onProof={() => {}} />);
    expect(apple).toMatch(/<button[^>]*disabled=""[^>]*>Delete permanently<\/button>/); // disabled until DELETE is typed
    const email = text(renderToStaticMarkup(<ConfirmDialog method={{ kind: "email", email: "synthetic@example.test" }} provers={provers} busy={false} onCancel={() => {}} onProof={() => {}} />));
    expect(email).toContain("Email me a code"); // a fresh code, never the one from the refused sign-in
  });
  it("the deleted screen confirms it", () => {
    const t = text(renderToStaticMarkup(<SuspendedScreen method={{ kind: "apple" }} provers={provers} onBack={() => {}} initial="deleted" />));
    expect(t).toContain("Your account was deleted");
    expect(t).toContain("The suspension still applies.");
  });
});

describe("focus inside the dialog", () => {
  it("Escape cancels", () => expect(dialogKey("Escape", false, 1, 3)).toEqual({ cancel: true }));
  it("Tab from the last control goes to the first", () => expect(dialogKey("Tab", false, 2, 3)).toEqual({ focus: 0 }));
  it("Shift+Tab from the first control goes to the last", () => expect(dialogKey("Tab", true, 0, 3)).toEqual({ focus: 2 }));
  it("Tab in the middle moves normally", () => expect(dialogKey("Tab", false, 0, 3)).toEqual({}));
  it("focus outside the dialog is pulled back in", () => expect(dialogKey("Tab", false, -1, 3)).toEqual({ focus: 0 }));
  it("other keys do nothing", () => expect(dialogKey("Enter", false, 0, 3)).toEqual({}));
});
