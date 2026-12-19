// The community rules (docs/COMMUNITY.md, served at /community) and the links every client shows with them.
// One version for web, iOS (through the bridge's `rules` call) and the server: bump COMMUNITY_VERSION together with the
// "Version" line in docs/COMMUNITY.md whenever the rules change, and every signed-in player sees the notice again once.

/** The date of the current community rules. Must match the "Version:" line of docs/COMMUNITY.md (a server test checks). */
export const COMMUNITY_VERSION = "2026-12-19";
export const COMMUNITY_URL = "https://irontide1942.com/community";
export const PRIVACY_URL = "https://irontide1942.com/privacy";
/** General contact (About). Chat reports go to REPORT_EMAIL (moderation.ts). */
export const SUPPORT_EMAIL = "support@irontide1942.com";
/** The line under the sign-in buttons (web and iOS); "Community rules" and "Privacy policy" are links. */
export const SIGN_IN_AGREEMENT = "By signing in you agree to the Community rules and Privacy policy.";
