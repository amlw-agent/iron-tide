# Releasing Iron Tide on iOS (TestFlight first)

Owner: John (Apple ID, agreements, clicks in App Store Connect). Claude does the code, build and docs.
Status key: [x] done, [ ] to do. **Who** is C (Claude), J (John).

Plan: **TestFlight external beta first** (lighter Beta App Review, up to 10,000 testers via a public link, builds last 90 days). Unlisted App Store distribution is a later step: it needs full App Review plus a request form that the account owner submits to Apple, and has been slow in 2026.

## 0. Blockers to decide first
- [x] **Licensed soldier model:** decided (J): the beta has no 3D battle scene at all (`ENABLE_3D_BATTLES = false` in bridge.ts and web view.ts), and the build is made without `pnpm assets:fetch`. Re-enable only after the licence is sorted.
- [x] DEVELOPMENT_TEAM K2D5T4JT6T confirmed as the paid team (J).

## 1. Apple accounts (J)
- [ ] Accept all agreements: App Store Connect > Business > Agreements (Free Apps agreement is enough for a free beta; tax/banking only needed for paid apps or IAP).
- [ ] Two-factor auth on the Apple ID; Xcode signed in under Settings > Accounts.

## 2. Code readiness (C)
- [x] Bundle id `com.johntyler.irontide`, landscape only, iPhone + iPad, iOS 18 minimum
- [x] 1024x1024 app icon, no transparency
- [x] `ITSAppUsesNonExemptEncryption = false` (no custom crypto), category Board Games
- [x] No network code, no permission-prompt APIs, so no usage-description strings needed
- [ ] Bump `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` (build number must increase on every upload)
- [ ] Release archive builds clean with Xcode 27 (check current SDK floor on Apple's news page before upload)
- [ ] Add a privacy manifest (`PrivacyInfo.xcprivacy`) if any required-reason API is used (C to audit)
- [ ] Parity list clear (`pnpm parity`, docs/PARITY.md)

## 3. App Store Connect record (J, C guides)
- [ ] Apps > + > New App: iOS, name "Iron Tide" (must be unique; have 2 backups), primary language English (U.S.), bundle id `com.johntyler.irontide` (register it first at developer.apple.com > Identifiers if it is not in the list), SKU `irontide-ios`
- [ ] App Information: category Games > Board; age rating questionnaire (cartoon/fantasy war violence: answer honestly, expect 9+ to 12+)
- [ ] App Privacy: **Data Not Collected** (app has no network and no SDKs)
- [ ] Privacy policy URL: https://github.com/johntylernyc/iron-tide/blob/main/docs/PRIVACY.md (a hosted page can replace it later)

## 4. TestFlight test information (needed for external testing)
- [ ] Beta app description, feedback email, privacy policy URL, review contact (name, phone, email), review notes (no login needed; landscape only; how to start a game)
- [ ] Beta license agreement: Apple default is fine
- [ ] EU DSA trader status: answer "not a trader" for the free beta (J, decided 2026-12-15; revisit before commercialising, then declare as trader)
- [ ] Export compliance: answered by the Info.plist key; answer "No" if asked

Draft beta description: "Iron Tide is an original WWII grand-strategy board game. Plan, deploy and fight over a world map against bot opponents. This is an early beta: please report confusing rules, crashes and balance problems."

## 5. Archive and upload (C does the build; J may need to sign in)
- [ ] `pnpm ios:assets`, then archive Release for "Any iOS Device" and upload to App Store Connect (Xcode Organizer or `xcodebuild -exportArchive`)
- [ ] Wait for processing (10 to 30 min); the build appears in TestFlight

## 6. Testing
- [ ] Internal testing first (up to 100 App Store Connect users, no review): add John and any team members
- [ ] External group: create group, add build, submit for Beta App Review (usually under 24h, but some 2026 reports of multi-day waits and a "Beta Contract missing" error that Apple Support has to clear)
- [ ] Enable a public link, set tester limit, share it

## 7. Screenshots (only needed for App Store / unlisted, not TestFlight)
- [ ] Per Apple's screenshot specification page: 6.9" iPhone (1320x2868 portrait, so landscape 2868x1320) and 13" iPad (2064x2752, landscape 2752x2064). C captures from simulators.

## 8. Later: unlisted App Store release
- [ ] Complete the App Store version page, submit for App Review (guideline 4.x/5.x risks: war theme is fine for a game; make sure no copied branding)
- [ ] J (account owner) submits the Unlisted App Distribution request form at developer.apple.com/support/unlisted-app-distribution, after the app is submitted
- [ ] Distribute the resulting direct link

## Deploy rule
After any merge to main: republish the preview artifact, pull main in ~/AA1942, reinstall on John's devices.

## Before general availability (multiplayer)

Tracked in [GAME-CENTER.md](GAME-CENTER.md): chat privacy (KNOWN-ISSUE(GA)), research secrecy, dice fairness, spectators, and turn timers (Game Center stores no turn timeout, so hard limits and reminders need a server).
