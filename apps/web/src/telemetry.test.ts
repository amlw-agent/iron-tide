// Gameplay sharing asks first: nothing is uploaded until this browser says Share, and the account's switch must agree.
// Waiting wars sit in a small queue apart from the save, retried with backoff a bounded number of times, sent once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newGame } from "@game/engine";
import { setTokens } from "./api";
import { answerWar, backoffMs, describeWar, flushSolo, MAX_TRIES, noteFinished, onSoloSharing, queuedWars, QUEUE_MAX, resetForTests, setSharing, setSoloChoice, soloChoice, warShare, type SoloRecord } from "./telemetry";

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
let clock = 1_800_000_000_000;

function record(id: string): SoloRecord {
  const game = { ...newGame(5, {}), winner: "Axis" } as any;
  return { id, seed: 5, toggles: {}, controllers: { J: "human", G: "bot", B: "bot", A: "bot", R: "bot" }, log: [], game };
}
const posts = () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/telemetry/games"));
const signIn = () => setTokens({ accessToken: "a", refreshToken: "r" });
const finish = (id: string) => noteFinished(record(id), clock);
const flush = () => flushSolo(clock);
const INSTALL = "ironTide.installId";
/** What the first question does for the war it names: answers for that war and sets the device choice. */
const promptAnswer = (id: string, c: "share" | "dont") => { answerWar(id, c); setSoloChoice(c); };

beforeEach(() => {
  store = new MemoryStorage();
  calls = []; accountShares = true; failUploads = false; clock = 1_800_000_000_000;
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

describe("local gameplay sharing asks first", () => {
  it("a fresh install uploads nothing before a choice", async () => {
    expect(soloChoice()).toBeNull();
    expect(finish("w1")).toBe("ask");
    expect((await flush()).w1).toBeUndefined();
    expect(calls).toHaveLength(0);
    expect(store.getItem(INSTALL)).toBeNull();
  });

  it("Share sends the waiting war, with the platform, app version and an install id when signed out", async () => {
    finish("w1");
    promptAnswer("w1", "share");
    expect(warShare("w1")).toBe("pending");
    expect((await flush()).w1).toBe("sent");
    const [p] = posts();
    expect(p!.body.platform).toBe("web");
    expect(p!.body.appVersion).toBeTruthy();
    expect(p!.body.installId).toMatch(/^[0-9a-f-]{36}$/);
    expect(p!.body.installId).toBe(store.getItem(INSTALL));
    expect(Object.keys(p!.body).sort()).toEqual(["actions", "appVersion", "controllers", "finalDigest", "finished", "id", "installId", "platform", "seed", "toggles"]);
    expect(warShare("w1")).toBe("done");
    expect(store.getItem("ironTide.uploaded.w1")).toBe("1");
    expect(queuedWars()).toEqual([]);
    await flush(); finish("w1"); await flush(); // once only
    expect(posts()).toHaveLength(1);
  });

  it("Don't share sends nothing", async () => {
    setSoloChoice("dont");
    expect(finish("w1")).toBe("never");
    await flush();
    expect(calls).toHaveLength(0);
    expect(queuedWars()).toEqual([]);
  });

  it("an old install with the old on value or nothing at all counts as not chosen", async () => {
    store.setItem("ironTide.shareGameplay", "1");
    store.setItem(INSTALL, "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    expect(soloChoice()).toBeNull();
    expect(store.getItem("ironTide.shareGameplay")).toBeNull();
    expect(finish("w1")).toBe("ask");
    await flush();
    expect(calls).toHaveLength(0);
    resetForTests(); store.clear();
    expect(soloChoice()).toBeNull(); // absent
  });

  it("an old explicit off stays off and loses its install id", () => {
    store.setItem("ironTide.shareGameplay", "0");
    store.setItem(INSTALL, "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    expect(soloChoice()).toBe("dont");
    expect(store.getItem(INSTALL)).toBeNull();
  });

  it("an old upload marker means that war is never sent again", async () => {
    store.setItem("ironTide.uploaded.w0", "1");
    setSoloChoice("share");
    expect(finish("w0")).toBe("done");
    await flush();
    expect(calls).toHaveLength(0);
  });

  it("signed in with the account's sharing off and this device on: no upload", async () => {
    setSoloChoice("share"); signIn(); accountShares = false;
    finish("w1");
    await flush();
    expect(posts()).toHaveLength(0);
    expect(warShare("w1")).toBe("never"); // ended while the account was off: never later either
    accountShares = true;
    await flush();
    expect(posts()).toHaveLength(0);
  });

  it("signed in with the account on and this device not chosen: no upload", async () => {
    signIn(); accountShares = true;
    finish("w1");
    await flush();
    expect(calls).toHaveLength(0);
  });

  it("signed in with both on: uploads under the account, without an install id", async () => {
    setSoloChoice("share"); signIn();
    finish("w1");
    expect((await flush()).w1).toBe("sent");
    expect(posts()[0]!.body.installId).toBeUndefined();
    expect(store.getItem(INSTALL)).toBeNull();
  });

  it("signing in after Don't share still uploads nothing and leaves the choice alone", async () => {
    setSoloChoice("dont");
    signIn(); accountShares = true;
    expect(soloChoice()).toBe("dont");
    finish("w1");
    await flush();
    expect(calls).toHaveLength(0);
  });

  it("signing out keeps this device's choice", () => {
    setSoloChoice("share"); signIn();
    setTokens(null);
    expect(soloChoice()).toBe("share");
    setSoloChoice("dont"); signIn(); setTokens(null);
    expect(soloChoice()).toBe("dont");
  });

  it("the account's switch off stops sharing from this device; on never turns it back on", () => {
    setSoloChoice("share");
    store.setItem(INSTALL, "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11");
    setSharing(false);
    expect(soloChoice()).toBe("dont");
    expect(store.getItem(INSTALL)).toBeNull();
    setSharing(true);
    expect(soloChoice()).toBe("dont");
    store.clear(); resetForTests();
    setSharing(true); // not chosen stays not chosen
    expect(soloChoice()).toBeNull();
  });

  it("a war finished while off is not sent after turning sharing on", async () => {
    setSoloChoice("dont");
    finish("w1");
    setSoloChoice("share");
    expect(warShare("w1")).toBe("never");
    await flush();
    expect(calls).toHaveLength(0);
  });

  it("turning off deletes the install id and empties the queue, for good", async () => {
    setSoloChoice("share");
    failUploads = true;
    finish("w1"); finish("w2");
    await flush();
    expect(queuedWars().sort()).toEqual(["w1", "w2"]);
    expect(store.getItem(INSTALL)).not.toBeNull();
    setSoloChoice("dont");
    expect(store.getItem(INSTALL)).toBeNull();
    expect(queuedWars()).toEqual([]);
    expect(store.getItem("ironTide.soloShareQueue")).toBeNull();
    expect(warShare("w1")).toBe("never");
    failUploads = false;
    setSoloChoice("share");
    clock += 3600_000;
    await flush();
    expect(posts()).toHaveLength(2); // only the two failed attempts from before
  });

  it("turning sharing back on makes a new install id", async () => {
    setSoloChoice("share");
    finish("w1");
    await flush();
    const first = posts()[0]!.body.installId;
    setSoloChoice("dont");
    setSoloChoice("share");
    finish("w2");
    await flush();
    const second = posts()[1]!.body.installId;
    expect(second).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });

  it("a failed upload waits (backoff), is tried again only while Share stays on, and is sent once", async () => {
    setSoloChoice("share");
    finish("w1");
    failUploads = true;
    expect((await flush()).w1).toBe("failed");
    failUploads = false;
    expect((await flush()).w1).toBe("later"); // too soon
    clock += backoffMs(1);
    const [a, b] = await Promise.all([flush(), flush()]); // two triggers at once
    expect([a.w1, b.w1].filter((x) => x === "sent")).toHaveLength(1);
    expect(posts().filter((p) => p.body.id === "w1")).toHaveLength(2); // the failed try, then one success

    finish("w2");
    failUploads = true;
    await flush();
    setSoloChoice("dont");
    failUploads = false;
    clock += 3600_000;
    await flush();
    expect(posts().filter((p) => p.body.id === "w2")).toHaveLength(1);
  });

  it("a war that keeps failing is given up after the last try", async () => {
    setSoloChoice("share");
    finish("w1");
    failUploads = true;
    for (let i = 0; i < MAX_TRIES; i++) { await flush(); clock += 7 * 3600_000; }
    expect(warShare("w1")).toBe("never");
    expect(queuedWars()).toEqual([]);
    failUploads = false;
    await flush();
    expect(posts()).toHaveLength(MAX_TRIES);
  });

  it("a war still uploads after another game has started (the queue is apart from the save)", async () => {
    setSoloChoice("share");
    failUploads = true;
    finish("A");
    await flush();
    failUploads = false;
    store.setItem("ironTide.save.v1", JSON.stringify({ id: "B", game: newGame(9, {}) })); // game B replaces the save
    clock += backoffMs(1);
    expect((await flush()).A).toBe("sent");
  });

  it("the queue keeps at most a few wars, dropping the oldest", () => {
    setSoloChoice("share");
    for (let i = 1; i <= QUEUE_MAX + 2; i++) { clock += 1; finish(`w${i}`); }
    expect(queuedWars().sort()).toEqual(["w3", "w4", "w5", "w6", "w7"]);
    expect(warShare("w1")).not.toBe("pending"); // dropped (and forgotten): never sent
  });

  it("only the latest unanswered war waits; answering tells the screens", () => {
    let n = 0;
    onSoloSharing(() => n++);
    finish("w1");
    finish("w2");
    expect(warShare("w1")).toBeUndefined();
    expect(warShare("w2")).toBe("ask");
    expect(queuedWars()).toEqual(["w2"]);
    setSoloChoice("share"); // generic: the unanswered war stays unanswered
    expect(warShare("w2")).toBe("ask");
    answerWar("w2", "share");
    expect(warShare("w2")).toBe("pending");
    expect(n).toBe(4);
  });
});

describe("the war that asked the question", () => {
  it("names the war: power, result, round and day", () => {
    const r = record("w1");
    expect(describeWar(r, Date.UTC(2026, 11, 19, 12))).toMatch(/^Japan, Axis won in round \d+, .*2026$/);
  });
  it("Share from the question sends it when signed out", async () => {
    finish("w1"); promptAnswer("w1", "share");
    expect((await flush()).w1).toBe("sent");
  });
  it("Share from the question sends it signed in with the account on, without an install id", async () => {
    signIn(); finish("w1"); promptAnswer("w1", "share");
    expect((await flush()).w1).toBe("sent");
    expect(posts()[0]!.body.installId).toBeUndefined();
  });
  it("Share from the question signed in with the account off sends nothing", async () => {
    signIn(); accountShares = false;
    finish("w1"); promptAnswer("w1", "share");
    await flush();
    expect(posts()).toHaveLength(0);
    expect(warShare("w1")).toBe("never");
  });
  it("putting the question off (Escape) sends nothing", async () => {
    finish("w1");
    // Escape only closes the question: nothing is chosen
    await flush();
    expect(calls).toHaveLength(0);
    expect(warShare("w1")).toBe("ask");
  });
  it("Escape, then sharing turned on generically: the put-off war is NOT sent, a war that ends after IS sent", async () => {
    finish("w1");
    setSoloChoice("share"); // the switch in Settings, setup or Account
    await flush();
    expect(posts()).toHaveLength(0);
    expect(warShare("w1")).toBe("ask");
    clock += 1; finish("w2");
    expect((await flush()).w2).toBe("sent");
    expect(posts().map((p) => p.body.id)).toEqual(["w2"]);
  });
  it("Escape, then Share on that war's own question: sent once", async () => {
    finish("w1");
    setSoloChoice("share");
    answerWar("w1", "share"); // "Choose for this war" → "Share this war"
    expect((await flush()).w1).toBe("sent");
    await flush(); answerWar("w1", "share"); await flush();
    expect(posts()).toHaveLength(1);
  });
  it("Don't share for war A, then Share for war B: only B is sent", async () => {
    finish("A"); promptAnswer("A", "dont");
    clock += 1; finish("B"); // ends while off: never by itself
    setSoloChoice("share");
    clock += 1; finish("C"); // ends while on
    answerWar("B", "share"); // B ended while off, so it has no question: this does nothing
    await flush();
    expect(posts().map((p) => p.body.id)).toEqual(["C"]);
  });
  it("Don't share on war A's question, Share on war B's: only B is sent", async () => {
    finish("A"); promptAnswer("A", "dont");
    setSoloChoice("share"); setSoloChoice("dont"); // back to not wanting it
    resetForTests(); store.removeItem("ironTide.soloSharing"); // a device where the choice is unmade again
    clock += 1; finish("B"); promptAnswer("B", "share");
    await flush();
    expect(posts().map((p) => p.body.id)).toEqual(["B"]);
  });
  it("answering another war's question never sends a put-off war", async () => {
    finish("w1"); // put off
    setSoloChoice("share");
    clock += 1; finish("w2"); // ends while on: pending
    answerWar("w2", "share");
    await flush();
    expect(posts().map((p) => p.body.id)).toEqual(["w2"]);
    expect(warShare("w1")).toBe("ask");
  });
  it("a war that ended while Share was on: a failed upload retries and is sent once", async () => {
    setSoloChoice("share");
    finish("w1");
    failUploads = true; await flush(); failUploads = false;
    clock += backoffMs(1);
    await Promise.all([flush(), flush()]);
    clock += 3600_000; await flush();
    expect(posts().filter((p) => p.body.id === "w1")).toHaveLength(2); // the failure and one success
    expect(warShare("w1")).toBe("done");
  });
  it("opt-out clears every record, answered or not", async () => {
    finish("w1"); // unanswered
    setSoloChoice("share");
    clock += 1; finish("w2"); // eligible
    failUploads = true; await flush(); failUploads = false;
    setSoloChoice("dont");
    expect(queuedWars()).toEqual([]);
    expect(warShare("w1")).toBe("never");
    expect(warShare("w2")).toBe("never");
    setSoloChoice("share"); answerWar("w1", "share");
    clock += 3600_000; await flush();
    expect(posts().filter((p) => p.body.id === "w1")).toHaveLength(0);
  });
  it("signing in or out and a restart don't change a war's own answer", async () => {
    finish("w1"); // put off
    setSoloChoice("share");
    signIn(); resetForTests(); await flush();
    expect(warShare("w1")).toBe("ask");
    setTokens(null); resetForTests(); await flush();
    expect(warShare("w1")).toBe("ask");
    expect(posts()).toHaveLength(0);
    answerWar("w1", "share"); resetForTests();
    expect(warShare("w1")).toBe("pending");
    expect((await flush()).w1).toBe("sent");
  });
  it("Don't share never sends it, even if Share is chosen later", async () => {
    finish("w1"); promptAnswer("w1", "dont"); setSoloChoice("share"); answerWar("w1", "share");
    await flush();
    expect(calls).toHaveLength(0);
  });
});
