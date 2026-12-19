// Sign in with Apple token revocation at account deletion. Apple's endpoints are mocked; no real key is involved.
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, decodeProtectedHeader } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
process.env.APPLE_SERVICE_ID = "com.johntyler.irontide.web";
// A throwaway key made for this test run, standing in for a Sign in with Apple .p8 key.
const signin = generateKeyPairSync("ec", { namedCurve: "P-256" });
const CONFIG = {
  APPLE_SIGNIN_KEY_ID: "TESTKEY123",
  APPLE_SIGNIN_KEY: signin.privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n"),
  APPLE_TEAM_ID: "TEAMID1234",
};
const configure = (on: boolean) => { for (const [k, v] of Object.entries(CONFIG)) if (on) process.env[k] = v; else delete process.env[k]; };

const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet } = await import("./auth");
const { settled } = await import("./background");
const { setAppleFetch, retryAppleRevocations, REVOKE_MAX_ATTEMPTS } = await import("./apple");
const { caller } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;
const REFRESH = "r.apple-refresh-token-SECRET";

interface Hit { url: string; form: Record<string, string> }
let hits: Hit[] = [];
let tokenStatus = 200, revokeStatus = 200;
setAppleFetch(async (url, init) => {
  hits.push({ url, form: Object.fromEntries(new URLSearchParams(init.body)) });
  const status = url.endsWith("/auth/token") ? tokenStatus : revokeStatus;
  const body = status !== 200 ? { error: "invalid_grant" } : url.endsWith("/auth/token") ? { access_token: "a", refresh_token: REFRESH, id_token: "x" } : {};
  return { status, json: async () => body };
});

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, apple_tokens, apple_revocations cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  setKeySet("apple", createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" }] }));
  app = await buildApp();
  await app.ready();
  call = caller(app);
});
afterAll(async () => { setKeySet("apple", null); setAppleFetch(null); configure(false); await app.close(); await pool.end(); });
afterEach(() => { hits = []; tokenStatus = 200; revokeStatus = 200; vi.restoreAllMocks(); });

const idToken = (sub: string, aud = "com.johntyler.irontide") =>
  new SignJWT({ sub }).setProtectedHeader({ alg: "RS256", kid: "test" }).setIssuer("https://appleid.apple.com").setAudience(aud).setIssuedAt().setExpirationTime("10m").sign(key);
async function appleSignIn(sub: string, extra: Record<string, unknown> = { authorizationCode: "c-one-time-code" }, aud?: string) {
  const r = await call("POST", "/auth/apple", undefined, { idToken: await idToken(sub, aud), device: { platform: "ios" }, ...extra });
  expect(r.status).toBe(200);
  await settled();
  return r.body as { accessToken: string; user: { id: string } };
}
const stored = async (userId: string) => (await pool.query("select * from apple_tokens where user_id = $1", [userId])).rows;

describe("with the Sign in with Apple key configured", () => {
  beforeAll(() => configure(true));

  it("exchanges the sign-in code with a signed client secret and keeps the refresh token encrypted", async () => {
    const s = await appleSignIn("apple-rv-1");
    expect(hits).toHaveLength(1);
    const { url, form } = hits[0]!;
    expect(url).toBe("https://appleid.apple.com/auth/token");
    expect(form).toMatchObject({ client_id: "com.johntyler.irontide", code: "c-one-time-code", grant_type: "authorization_code" });
    expect(form.redirect_uri).toBeUndefined();
    expect(decodeProtectedHeader(form.client_secret!)).toMatchObject({ alg: "ES256", kid: "TESTKEY123" });
    const { payload } = await jwtVerify(form.client_secret!, signin.publicKey, { issuer: "TEAMID1234", audience: "https://appleid.apple.com", subject: "com.johntyler.irontide" });
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(15_777_000); // Apple's six-month limit
    const rows = await stored(s.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_id: "com.johntyler.irontide", key_id: "TESTKEY123" });
    expect(rows[0].token_enc).not.toContain(REFRESH);
    expect(rows[0].token_enc).not.toContain("SECRET");
    // never handed back by the API
    expect(JSON.stringify((await call("GET", "/me", s.accessToken)).body)).not.toContain(REFRESH);
  });
  it("records a web sign-in under the Services ID, with its redirect URI", async () => {
    const s = await appleSignIn("apple-rv-web", { authorizationCode: "c-web", redirectUri: "https://irontide.example/" }, "com.johntyler.irontide.web");
    expect(hits[0]!.form).toMatchObject({ client_id: "com.johntyler.irontide.web", redirect_uri: "https://irontide.example/" });
    expect((await stored(s.user.id))[0].client_id).toBe("com.johntyler.irontide.web");
  });
  it("still signs in when the code exchange fails, logging only the status", async () => {
    tokenStatus = 400;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await appleSignIn("apple-rv-bad");
    expect(await stored(s.user.id)).toHaveLength(0);
    expect(errors.mock.calls.map((c) => c.join(" "))).toEqual(["apple: sign-in code exchange failed (provider status 400 invalid_grant)"]);
  });
  it("revokes the token on account deletion, before deleting", async () => {
    const s = await appleSignIn("apple-rv-del");
    hits = [];
    expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.url).toBe("https://appleid.apple.com/auth/revoke");
    expect(hits[0]!.form).toMatchObject({ client_id: "com.johntyler.irontide", token: REFRESH, token_type_hint: "refresh_token" });
    await jwtVerify(hits[0]!.form.client_secret!, signin.publicKey, { issuer: "TEAMID1234", subject: "com.johntyler.irontide" });
    expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
    expect((await pool.query("select count(*)::int as n from apple_revocations")).rows[0].n).toBe(0);
  });
  it("deletes the account anyway when Apple fails, and retries the revocation later", async () => {
    const s = await appleSignIn("apple-rv-fail");
    revokeStatus = 503;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
    expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
    expect((await pool.query("select 1 from apple_tokens where user_id = $1", [s.user.id])).rowCount).toBe(0);
    const queued = (await pool.query("select * from apple_revocations")).rows;
    expect(queued).toHaveLength(1);
    expect(queued[0].token_enc).not.toContain(REFRESH);
    expect(Object.keys(queued[0])).not.toContain("user_id"); // no link back to the person
    // retry: still failing, backs off
    await pool.query("update apple_revocations set next_at = now()");
    expect(await retryAppleRevocations()).toBe(1);
    expect((await pool.query("select attempts, last_error from apple_revocations")).rows[0]).toEqual({ attempts: 2, last_error: "provider status 503 invalid_grant" });
    expect(await retryAppleRevocations()).toBe(0); // not due
    // Apple is back: the retry revokes and forgets the token
    revokeStatus = 200; hits = [];
    await pool.query("update apple_revocations set next_at = now()");
    expect(await retryAppleRevocations()).toBe(1);
    expect(hits[0]!.form.token).toBe(REFRESH);
    expect((await pool.query("select count(*)::int as n from apple_revocations")).rows[0].n).toBe(0);
    for (const c of errors.mock.calls) expect(c.join(" ")).not.toContain(REFRESH);
  });
  it("gives up after the cap, dropping the token and logging it", async () => {
    const s = await appleSignIn("apple-rv-cap");
    revokeStatus = 500;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await call("DELETE", "/me", s.accessToken);
    for (let i = 0; i < REVOKE_MAX_ATTEMPTS; i++) { await pool.query("update apple_revocations set next_at = now()"); await retryAppleRevocations(); }
    expect((await pool.query("select count(*)::int as n from apple_revocations")).rows[0].n).toBe(0);
    const lines = errors.mock.calls.map((c) => c.join(" "));
    expect(lines.at(-1)).toBe(`apple: gave up revoking a deleted account's Sign in with Apple token after ${REVOKE_MAX_ATTEMPTS} attempts (provider status 500 invalid_grant)`);
    for (const l of lines) expect(l).not.toContain(REFRESH);
  });
  it("still revokes a token stored under the previous key after a rotation", async () => {
    const s = await appleSignIn("apple-rv-rotate"); // stored under TESTKEY123 (key A)
    expect((await stored(s.user.id))[0].key_id).toBe("TESTKEY123");
    const b = generateKeyPairSync("ec", { namedCurve: "P-256" });
    try {
      process.env.APPLE_SIGNIN_KEY_ID_PREVIOUS = CONFIG.APPLE_SIGNIN_KEY_ID;
      process.env.APPLE_SIGNIN_KEY_PREVIOUS = CONFIG.APPLE_SIGNIN_KEY;
      process.env.APPLE_SIGNIN_KEY_ID = "TESTKEYBBB";
      process.env.APPLE_SIGNIN_KEY = b.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      hits = [];
      expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.form).toMatchObject({ token: REFRESH, token_type_hint: "refresh_token" });
      // signed with the new key B; key A only decrypted the token
      expect(decodeProtectedHeader(hits[0]!.form.client_secret!).kid).toBe("TESTKEYBBB");
      await jwtVerify(hits[0]!.form.client_secret!, b.publicKey, { issuer: "TEAMID1234" });
      expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
    } finally {
      delete process.env.APPLE_SIGNIN_KEY_ID_PREVIOUS; delete process.env.APPLE_SIGNIN_KEY_PREVIOUS;
      configure(true);
    }
  });
  it("re-encrypts under the new key when the player signs in again", async () => {
    const first = await appleSignIn("apple-rv-reseal");
    const b = generateKeyPairSync("ec", { namedCurve: "P-256" });
    try {
      process.env.APPLE_SIGNIN_KEY_ID = "TESTKEYBBB";
      process.env.APPLE_SIGNIN_KEY = b.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      await appleSignIn("apple-rv-reseal");
      expect((await stored(first.user.id))[0].key_id).toBe("TESTKEYBBB");
    } finally { configure(true); }
  });
  it("without the previous key, a rotated-out token is logged and dropped, and the account still deletes", async () => {
    const s = await appleSignIn("apple-rv-lost");
    const b = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      process.env.APPLE_SIGNIN_KEY_ID = "TESTKEYBBB";
      process.env.APPLE_SIGNIN_KEY = b.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      hits = [];
      expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
      expect(hits).toHaveLength(0);
      expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
      expect((await pool.query("select count(*)::int as n from apple_revocations")).rows[0].n).toBe(0);
      expect(errors.mock.calls.map((c) => c.join(" "))).toEqual([expect.stringContaining("apple: a stored token could not be decrypted")]);
    } finally { configure(true); }
  });
  it("deletes an account that signed in before revocation was configured, with no Apple call", async () => {
    configure(false);
    const s = await appleSignIn("apple-rv-before"); // sent a code, but nothing was configured to exchange it
    configure(true);
    expect(await stored(s.user.id)).toHaveLength(0);
    hits = [];
    expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
    expect(hits).toHaveLength(0);
    expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
  });
  it("needs nothing from a sign-in that sent no code", async () => {
    const s = await appleSignIn("apple-rv-nocode", {});
    expect(hits).toHaveLength(0);
    expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
    expect(hits).toHaveLength(0);
  });
});

describe("without the configuration", () => {
  beforeAll(() => configure(false));

  it("makes no calls to Apple at sign-in or deletion, and deletes as before", async () => {
    const s = await appleSignIn("apple-rv-off");
    expect(await stored(s.user.id)).toHaveLength(0);
    expect((await call("DELETE", "/me", s.accessToken)).status).toBe(200);
    expect((await pool.query("select 1 from users where id = $1", [s.user.id])).rowCount).toBe(0);
    await pool.query("insert into apple_revocations (client_id, token_enc, key_id) values ('x', 'v1.a.b.c', 'k')");
    expect(await retryAppleRevocations()).toBe(0);
    expect(hits).toHaveLength(0);
    await pool.query("delete from apple_revocations");
  });
});
