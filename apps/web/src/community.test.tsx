// Community rules on the web: the sign-in line, the About links, the once-per-version notice and its dialog markup.
// Focus behaviour (moves in, Tab trapped, Escape, focus returns) is checked in a real browser: see the PR's Playwright run.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { COMMUNITY_URL, COMMUNITY_VERSION, PRIVACY_URL, SIGN_IN_AGREEMENT } from "@game/engine";
import { CommunityNotice, SignInAgreement, communityKey, communityNoticeDue, markCommunitySeen } from "./Community";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe("sign-in agreement line", () => {
  it("says the shared sentence with both names as links", () => {
    const html = renderToStaticMarkup(<SignInAgreement />);
    expect(SIGN_IN_AGREEMENT).toBe("By signing in you agree to the Community rules and Privacy policy.");
    expect(text(html)).toBe(SIGN_IN_AGREEMENT);
    expect(html).toContain(`<a href="${COMMUNITY_URL}" target="_blank" rel="noopener noreferrer">Community rules</a>`);
    expect(html).toContain(`<a href="${PRIVACY_URL}" target="_blank" rel="noopener noreferrer">Privacy policy</a>`);
  });
  it("is on the sign-in screen and the About panel links the rules", async () => {
    const fs = await import("node:fs");
    const account = fs.readFileSync(new URL("./Account.tsx", import.meta.url), "utf8");
    const signIn = account.slice(account.indexOf("export function SignIn"), account.indexOf("interface SessionRow"));
    expect(signIn).toContain("<SignInAgreement />");
    const app = fs.readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    const about = app.slice(app.indexOf("function AboutPanel"), app.indexOf("function Setup"));
    expect(about).toContain("<CommunityLink />");
    expect(about).toContain("<PrivacyLink />");
  });
});

describe("existing-player notice", () => {
  it("shows once per account and again after a version bump", () => {
    const s = memory();
    expect(communityNoticeDue("u1", s)).toBe(true);
    markCommunitySeen("u1", s);
    expect(s.m.get(communityKey("u1"))).toBe(COMMUNITY_VERSION);
    expect(communityNoticeDue("u1", s)).toBe(false);
    expect(communityNoticeDue("u2", s)).toBe(true); // another account on the same browser
    expect(communityNoticeDue("u1", s, "2027-06-01")).toBe(true); // the rules changed
    markCommunitySeen("u1", s, "2027-06-01");
    expect(communityNoticeDue("u1", s, "2027-06-01")).toBe(false);
  });
  it("treats unreadable storage as not shown, and never throws", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(communityNoticeDue("u1", broken)).toBe(true);
    expect(() => markCommunitySeen("u1", broken)).not.toThrow();
    expect(communityNoticeDue("u1", null)).toBe(true);
  });
  it("is a labelled modal dialog with a link and an OK button", () => {
    const html = renderToStaticMarkup(<CommunityNotice onClose={() => {}} />);
    expect(html).toMatch(/role="dialog"/);
    expect(html).toMatch(/aria-modal="true"/);
    expect(html).toMatch(/aria-labelledby="commnotice-title"/);
    expect(html).toContain('<h3 id="commnotice-title">We&#x27;ve added Community rules</h3>');
    expect(html).toContain(`href="${COMMUNITY_URL}"`);
    expect(html).toMatch(/<button class="primary" data-autofocus="true">OK<\/button>/);
  });
});
