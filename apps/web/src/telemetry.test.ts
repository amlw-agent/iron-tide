// Gameplay sharing asks first: nothing is uploaded until this device says Share, and the account's switch must agree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newGame } from "@game/engine";
import { setTokens } from "./api";
import { noteFinished, onSoloSharing, resetForTests, setSharing, setSoloChoice, soloChoice, uploadSolo, warShare, type SoloRecord } from "./telemetry";

class MemoryStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

let store: MemoryStorage;
let calls: { method: string; path: string; body?: any }[];
let accountShares = true;
let failUploads = false;

function record(id: string): SoloRecord {
  const game = { ...newGame(5, {}), winner: "Axis" } as any;
  return { id, seed: 5, toggles: {}, controllers: { J: "human", G: "bot", B: "bot", A: "bot", R: "bot" }, log: [], game };
}
const posts = () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/telemetry/games"));
const signIn = () => setTokens({ accessToken: "a", refreshToken: "r" });

beforeEach(() => {
  store = new MemoryStorage();
  calls = []; accountShares = true; failUploads = false;
  vi.stubGlobal("localStorage", store);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^.*\/api/, "");
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (path === "/me") return new Response(JSON.stringify({ user: { share_analytics: accountShares } }), { status: 200 });
    if (failUploads) throw new TypeError("offline");
    return new Response(JSON.stringify({ ok: true, stored: true }), { status: 200 });
  }));
  resetForTests();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("solo gameplay sharing asks first", () => {
  it("a fresh install uploads nothing before a choice", async () => {
    expect(soloChoice()).toBeNull();
    expect(noteFinished("w1")).toBe("ask");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
    expect(store.getItem("ironTide.installId")).toBeNull();
  });

  it("Share sends the waiting war, with the platform, app version and an install id when signed out", async () => {
    noteFinished("w1");
    setSoloChoice("share");
    expect(warShare("w1")).toBe("pending");
    expect(await uploadSolo(record("w1"))).toBe("sent");
    const [p] = posts();
    expect(p!.body.platform).toBe("web");
    expect(p!.body.appVersion).toBeTruthy();
    expect(p!.body.installId).toMatch(/^[0-9a-f-]{36}$/);
    expect(p!.body.installId).toBe(store.getItem("ironTide.installId"));
    expect(Object.keys(p!.body).sort()).toEqual(["actions", "appVersion", "controllers", "finalDigest", "finished", "id", "installId", "platform", "seed", "toggles"]);
    expect(warShare("w1")).toBe("done");
    expect(await uploadSolo(record("w1"))).toBe("held"); // once only
    expect(posts()).toHaveLength(1);
  });

  it("Don't share sends nothing", async () => {
    setSoloChoice("dont");
    expect(noteFinished("w1")).toBe("never");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
  });

  it("an old install with the old on value or nothing at all counts as not chosen", async () => {
    store.setItem("ironTide.shareGameplay", "1");
    store.setItem("ironTide.installId", "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    expect(soloChoice()).toBeNull();
    expect(store.getItem("ironTide.shareGameplay")).toBeNull();
    expect(noteFinished("w1")).toBe("ask");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
    resetForTests(); store.clear();
    expect(soloChoice()).toBeNull(); // absent
  });

  it("an old explicit off stays off and loses its install id; old upload markers are kept as done", () => {
    store.setItem("ironTide.shareGameplay", "0");
    store.setItem("ironTide.installId", "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    store.setItem("ironTide.uploaded.w0", "1");
    expect(soloChoice()).toBe("dont");
    expect(store.getItem("ironTide.installId")).toBeNull();
    expect(store.getItem("ironTide.uploaded.w0")).toBeNull();
    expect(warShare("w0")).toBe("never");
  });

  it("an old upload marker means that war is never sent again", async () => {
    store.setItem("ironTide.uploaded.w0", "1");
    setSoloChoice("share");
    expect(noteFinished("w0")).toBe("done");
    expect(await uploadSolo(record("w0"))).toBe("held");
    expect(calls).toHaveLength(0);
  });

  it("signed in with the account's sharing off and this device on: no upload", async () => {
    setSoloChoice("share"); signIn(); accountShares = false;
    noteFinished("w1");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(posts()).toHaveLength(0);
    expect(warShare("w1")).toBe("never"); // finished while the account was off: never later either
    accountShares = true;
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(posts()).toHaveLength(0);
  });

  it("signed in with the account on and this device not chosen: no upload", async () => {
    signIn(); accountShares = true;
    noteFinished("w1");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
  });

  it("signed in with both on: uploads under the account, without an install id", async () => {
    setSoloChoice("share"); signIn();
    noteFinished("w1");
    expect(await uploadSolo(record("w1"))).toBe("sent");
    expect(posts()[0]!.body.installId).toBeUndefined();
    expect(store.getItem("ironTide.installId")).toBeNull();
  });

  it("signing in after Don't share still uploads nothing and leaves the choice alone", async () => {
    setSoloChoice("dont");
    signIn(); accountShares = true;
    expect(soloChoice()).toBe("dont");
    noteFinished("w1");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
    setSharing(true); // even turning the account's switch on never turns this device on
    expect(soloChoice()).toBe("dont");
  });

  it("signing out keeps this device's choice", () => {
    setSoloChoice("share"); signIn();
    setTokens(null);
    expect(soloChoice()).toBe("share");
    setSoloChoice("dont"); signIn(); setTokens(null);
    expect(soloChoice()).toBe("dont");
  });

  it("turning the account's sharing off turns this device off too", () => {
    setSoloChoice("share");
    store.setItem("ironTide.installId", "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    setSharing(false);
    expect(soloChoice()).toBe("dont");
    expect(store.getItem("ironTide.installId")).toBeNull();
  });

  it("a war finished while off is not sent after turning sharing on", async () => {
    setSoloChoice("dont");
    noteFinished("w1");
    setSoloChoice("share");
    expect(warShare("w1")).toBe("never");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(calls).toHaveLength(0);
  });

  it("turning off deletes the install id and clears waiting and retrying uploads", async () => {
    setSoloChoice("share");
    noteFinished("w1");
    failUploads = true;
    expect(await uploadSolo(record("w1"))).toBe("failed");
    expect(warShare("w1")).toBe("pending");
    expect(store.getItem("ironTide.installId")).not.toBeNull();
    store.setItem("ironTide.uploaded.w0", "1");
    resetForTests(); // the next launch reads the old marker
    setSoloChoice("dont");
    expect(store.getItem("ironTide.installId")).toBeNull();
    expect(store.getItem("ironTide.uploaded.w0")).toBeNull();
    expect(warShare("w1")).toBe("never");
    failUploads = false;
    setSoloChoice("share");
    expect(await uploadSolo(record("w1"))).toBe("held");
    expect(posts()).toHaveLength(1); // only the failed attempt from before
  });

  it("turning sharing back on makes a new install id", async () => {
    setSoloChoice("share");
    noteFinished("w1");
    await uploadSolo(record("w1"));
    const first = posts()[0]!.body.installId;
    setSoloChoice("dont");
    setSoloChoice("share");
    noteFinished("w2");
    await uploadSolo(record("w2"));
    const second = posts()[1]!.body.installId;
    expect(second).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });

  it("a failed upload is tried again only while Share stays on", async () => {
    setSoloChoice("share");
    noteFinished("w1");
    failUploads = true;
    expect(await uploadSolo(record("w1"))).toBe("failed");
    failUploads = false;
    expect(await uploadSolo(record("w1"))).toBe("sent");

    noteFinished("w2");
    failUploads = true;
    expect(await uploadSolo(record("w2"))).toBe("failed");
    setSoloChoice("dont");
    failUploads = false;
    expect(await uploadSolo(record("w2"))).toBe("held");
    expect(posts().filter((p) => p.body.id === "w2")).toHaveLength(1);
  });

  it("only the latest unanswered war waits; answering tells the screens", () => {
    let n = 0;
    onSoloSharing(() => n++);
    noteFinished("w1");
    noteFinished("w2");
    expect(warShare("w1")).toBeUndefined();
    expect(warShare("w2")).toBe("ask");
    setSoloChoice("share");
    expect(warShare("w2")).toBe("pending");
    expect(n).toBe(3);
  });
});
