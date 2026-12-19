// The suspended-account screen: its flow, its copy and the confirmation dialog's keyboard and ARIA behaviour.
// Rendered to static markup (no browser needed); the focus rules are tested through dialogKey, which the dialog uses.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConfirmDialog, Explain, SuspendedScreen } from "./Suspended";
import { COPY, attemptDelete, checkStatus, confirmed, dialogKey, failure, next } from "./suspendedFlow";
import { api, ApiError } from "./api";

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
    expect(failure(-1)).toMatchObject({ retry: true, message: expect.stringContaining("nothing was sent") }); // offline before sending
    expect(failure(404)).toMatchObject({ retry: false, message: expect.stringContaining("no account") });
    expect(failure(409, "in_progress")).toMatchObject({ retry: true });
    expect(failure(409, "not_suspended")).toMatchObject({ retry: false, message: expect.stringContaining("Account > Delete account") });
    expect(failure(429)).toMatchObject({ retry: true, message: expect.stringContaining("Too many attempts") });
    expect(failure(401, "replayed")).toMatchObject({ retry: true });
    // a lost answer or a 5xx may come after the commit: never "nothing was deleted"
    expect(failure(500)).toMatchObject({ retry: false, message: COPY.unknownTitle });
    expect(failure(0).message).not.toMatch(/nothing was deleted/);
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

/**
 * A controllable transport standing in for the server: it applies and "commits" a deletion, then can drop the answer
 * (a network error) or replace it with a 5xx. It also refuses a reused ID token, like the server.
 */
function server(lose: "network" | "502" | null) {
  const st = { exists: true, deletedWhileBanned: false, used: new Set<string>(), calls: [] as string[] };
  const post = async (path: string, body: Record<string, string>) => {
    st.calls.push(path);
    if (body.idToken) { if (st.used.has(body.idToken)) throw new ApiError(401, "used", undefined, { code: "replayed" }); st.used.add(body.idToken); }
    if (path === "/auth/delete-suspended/status") return { status: st.exists ? "exists" : st.deletedWhileBanned ? "deleted" : "none" };
    if (!st.exists) throw new ApiError(404, "gone", undefined, { code: st.deletedWhileBanned ? "already_deleted" : "not_found" });
    st.exists = false; st.deletedWhileBanned = true; // committed
    if (lose === "network") throw new ApiError(0, "Can't reach the Iron Tide server.");
    if (lose === "502") throw new ApiError(502, "Bad gateway");
    return { ok: true, deleted: true };
  };
  return { st, post };
}
const proof = (n: number) => ({ provider: "apple", idToken: `synthetic-${n}`, nonce: `n${n}` });

describe("an answer lost after the deletion committed", () => {
  for (const lose of ["network", "502"] as const) {
    it(`(${lose}) says the outcome is unknown, and Check status with a fresh proof finds it deleted`, async () => {
      const { st, post } = server(lose);
      const first = await attemptDelete(post, proof(1));
      expect(first).toEqual({ kind: "unknown" }); // not "nothing was deleted"
      expect(st.exists).toBe(false);
      expect(next("working", "unknown")).toBe("unknown");
      expect(next("unknown", "check")).toBe("status");
      expect(next("unknown", "retry")).toBe("unknown"); // no blind retry
      // reusing the old proof is refused, and that leaves the outcome unknown (never "not deleted")
      expect(await checkStatus(post, proof(1))).toEqual({ kind: "unknown" });
      expect(await checkStatus(post, proof(2))).toEqual({ kind: "deleted" });
      // a deletion retried with a fresh proof also ends on "deleted" (already_deleted), not on an error
      expect(await attemptDelete(post, proof(3))).toEqual({ kind: "deleted" });
    });
  }
  it("Check status says not deleted when the account is still there, with a retry", async () => {
    const { st, post } = server(null);
    expect(await checkStatus(post, proof(1))).toEqual({ kind: "failed", failure: { message: COPY.notDeleted, retry: true } });
    expect(st.calls).toEqual(["/auth/delete-suspended/status"]); // checking never deletes
  });
  it("Check status finding no record says so truthfully, never 'not deleted' and never the deletion's 404 copy", async () => {
    // deleted and its ban since purged (B2), or never existed: the server answers "none" for both
    for (const scenario of ["deleted then purged", "never existed"]) {
      const { st, post } = server(null);
      if (scenario === "deleted then purged") await attemptDelete(post, proof(1));
      st.exists = false; st.deletedWhileBanned = false; // the purge removed the ban record
      const o = await checkStatus(post, proof(2));
      expect(o).toEqual({ kind: "failed", failure: { message: COPY.noRecord, retry: false } });
      if (o.kind === "failed") {
        expect(o.failure.message).not.toBe(COPY.notDeleted);
        expect(o.failure.message).not.toBe(failure(404).message);
        expect(o.failure.message).not.toMatch(/not deleted|nothing to delete/);
      }
    }
  });
  it("only failures before sending, or refusals before the transaction, say nothing was deleted", async () => {
    expect(await attemptDelete(async () => { throw new Error("never called"); }, proof(1), false))
      .toEqual({ kind: "failed", failure: expect.objectContaining({ message: expect.stringContaining("nothing was sent") }) });
    for (const [status, code] of [[401, "replayed"], [409, "in_progress"], [429, undefined]] as const) {
      const o = await attemptDelete(async () => { throw new ApiError(status, "x", undefined, { code }); }, proof(1));
      expect(o.kind).toBe("failed");
    }
    expect(await attemptDelete(async () => { throw new ApiError(503, "x"); }, proof(1))).toEqual({ kind: "unknown" });
  });
  it("the unknown screen offers Check status and never claims nothing was deleted", () => {
    const html = text(renderToStaticMarkup(<SuspendedScreen method={{ kind: "apple" }} provers={provers} onBack={() => {}} initial="unknown" />));
    expect(html).toContain(COPY.unknownTitle);
    expect(html).toContain("Check status");
    expect(html).not.toMatch(/nothing was deleted/);
    const dialog = text(renderToStaticMarkup(<ConfirmDialog method={{ kind: "apple" }} provers={provers} purpose="status" busy={false} onCancel={() => {}} onProof={() => {}} />));
    expect(dialog).toContain(COPY.statusTitle);
    expect(dialog).not.toContain("Type DELETE"); // checking needs the proof, not the confirmation word
  });
});

describe("through the real api client", () => {
  afterEach(() => vi.unstubAllGlobals());
  const viaApi = (path: string, body: Record<string, string>) => api("POST", path, body);
  it("a dropped connection after sending becomes 'unknown'", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await attemptDelete(viaApi, proof(1))).toEqual({ kind: "unknown" });
  });
  it("a 5xx becomes 'unknown'; a 404 already_deleted becomes 'deleted'", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Server error" }), { status: 500 })));
    expect(await attemptDelete(viaApi, proof(1))).toEqual({ kind: "unknown" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "gone", code: "already_deleted" }), { status: 404 })));
    expect(await attemptDelete(viaApi, proof(2))).toEqual({ kind: "deleted" });
  });
});
