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
- [x] Network use is the Iron Tide server only (online play, gameplay sharing). Permission prompt: notifications, asked after signing in (see "Online play" below)
- [ ] Bump `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` (build number must increase on every upload). `MARKETING_VERSION` is 0.3.0 on the release candidate (`apps/ios/project.yml`); the build number is set at the archive step.
- [ ] Release archive builds clean with Xcode 27 (check current SDK floor on Apple's news page before upload)
- [x] Privacy manifest (`apps/ios/IronTide/Resources/PrivacyInfo.xcprivacy`): required-reason API UserDefaults (CA92.1), and the collected data types in the App Privacy label below (checked against the code 2026-12-19)
- [ ] Parity list clear (`pnpm parity`, docs/PARITY.md)

## 3. App Store Connect record (J, C guides)
- [ ] Apps > + > New App: iOS, name "Iron Tide" (must be unique; have 2 backups), primary language English (U.S.), bundle id `com.johntyler.irontide` (register it first at developer.apple.com > Identifiers if it is not in the list), SKU `irontide-ios`
- [ ] App Information: category Games > Board; age rating questionnaire (answers below)
- [ ] App Privacy: the label below (data is collected; none of it is used for tracking)
- [ ] Privacy policy URL: https://irontide1942.com/privacy (served by the game server from `docs/PRIVACY.md`)
- [ ] Support URL: https://irontide1942.com
- [ ] Community rules live before any build that links them: production serves https://irontide1942.com/community (from `docs/COMMUNITY.md`; `curl -sI` returns 200) BEFORE an iOS build with the sign-in line, About link or notice is uploaded to TestFlight. The web is served by the same server, so one deploy covers it.

## 4. TestFlight test information (needed for external testing)
- [ ] Beta app description, What to Test, feedback email, privacy policy URL, review contact (name, phone, email), review notes (drafts below)
- [ ] Beta license agreement: Apple default is fine
- [ ] EU DSA trader status: answer "not a trader" for the free beta (J, decided 2026-12-15; revisit before commercialising, then declare as trader)
- [ ] Export compliance: answered by the Info.plist key; answer "No" if asked

### Beta App Description (draft)

> Iron Tide is an original World War II grand-strategy board game for iPhone, iPad and the web. Command one or more of the great powers on a world map: build armies, fleets and air forces, research breakthroughs, and fight for the territories that decide the war.
>
> Play solo against the CPU with no account, pass-and-play on one device, or play online. Online play runs on the Iron Tide server: sign in with Apple or with a code we email you (Google sign-in is also offered on the web). Add friends by handle, create a game and invite them, or tap Find a game to join an open game. Games are turn-based with a turn timer, so a war can run over days. Chat covers your alliance and the whole table, and notifications tell you when it's your turn, when you're invited and (if you choose) when someone writes in chat. Online games work across devices: start a turn on your iPhone and finish it in a browser.
>
> This is an early beta. Please report confusing rules, crashes, balance problems and anything odd in online play.

### What to Test (draft)

> - Sign in with Apple (Home > Sign in to play online). Try hiding your email.
> - Find a game, or New online game > Create game, then Start now so the CPU plays the empty sides.
> - Open games: create a game with Public game on and check another account sees it under Open games and can join a side; check Find a game says your handle will be listed before you press it.
> - Add a friend by @handle, invite them to a game, and check it starts when every side has a player.
> - Make moves; if you can, sign in at https://irontide1942.com with the same account and check your turn shows up there within a few seconds.
> - Chat: team chat and global chat. Long-press a message to Report or Block. Check the chat notification switches under Account > Notifications.
> - Notifications: allow them when asked, then check that "Your turn", invitation and chat notifications arrive.
> - Solo play against the CPU, and resuming a solo game after quitting the app.
> - Account: change name, handle and avatar; sign out and back in; Delete account.
> - Anything confusing in the rules, balance, layout on your device (landscape only), or crashes.

### Beta App Review notes (draft)

> **Sign-in.** Solo play against the CPU needs no account: Home > New solo or hotseat game. Online play uses **Sign in with Apple** on the sign-in screen. It works with any Apple ID and creates an account on first use, so there is no demo account. (Players can also sign in with a 6-digit code sent to their email.)
>
> **Start a game quickly.** On Home, tap **New online game > Create game**, then in the lobby tap **Start now, CPU plays the empty side**. The game starts at once against the CPU. **Find a game** also works: if no one is waiting, it opens a public game where you are host and can tap Start now the same way. The app is landscape only on iPhone and iPad.
>
> **Chat safety (guideline 1.2).** A word filter on the server rejects messages with offensive language, and display names, handles and game names that contain it; names stored before the filter are shown starred out to other players. In a game's chat, long-press any message for **Report message** (with an optional reason) or **Block**. The **Safety** (shield) menu in chat blocks anyone at the table and lists blocked players. A blocked player's chat is hidden on every device, any friendship ends, they can't find you by handle or send you friend requests or invitations, and neither of you can join a game the other hosts, including through Find a game. A report is stored on our server and emailed, with the message and its context, to moderation@irontide1942.com.
>
> **Account deletion.** Online > **Account** (person icon, top left) > **Delete account**. Type your handle to confirm. Deletion is immediate.
>
> **Contact.** support@irontide1942.com

## 5. Archive and upload (C does the build; J may need to sign in)
- [ ] iOS gate on the release commit: `scripts/ci-ios.sh` passes on the Mac (iPhone and iPad simulator build, tests and
  screenshots). GitHub's iOS workflow is manual-only and is not a substitute.
- [ ] `pnpm ios:assets`, then archive Release for "Any iOS Device" and upload to App Store Connect (Xcode Organizer or `xcodebuild -exportArchive`)
- [ ] Wait for processing (10 to 30 min); the build appears in TestFlight

## 6. Testing
- [ ] Internal testing first (up to 100 App Store Connect users, no review): add John and any team members. External submission and the public link wait until internal testing passes.
- [ ] External group (after internal testing passes): create group, add build, submit for Beta App Review (usually under 24h, but some 2026 reports of multi-day waits and a "Beta Contract missing" error that Apple Support has to clear)
- [ ] Enable a public link (after internal testing passes), set tester limit, share it

## 7. Screenshots (only needed for App Store / unlisted, not TestFlight)
- [ ] Per Apple's screenshot specification page: 6.9" iPhone (1320x2868 portrait, so landscape 2868x1320) and 13" iPad (2064x2752, landscape 2752x2064). C captures from simulators.

## 8. Later: unlisted App Store release
- [ ] Complete the App Store version page, submit for App Review (guideline 4.x/5.x risks: war theme is fine for a game; make sure no copied branding)
- [ ] J (account owner) submits the Unlisted App Distribution request form at developer.apple.com/support/unlisted-app-distribution, after the app is submitted
- [ ] Distribute the resulting direct link

## Deploy rule
After any merge to main: republish the preview artifact, pull main in ~/AA1942, reinstall on John's devices.

## Online play (our server): setup and checks
Online play runs on the Iron Tide server (docs/SERVER.md): Debug builds use staging, Release builds production.
- [ ] (C) After `xcodegen`, confirm Sign in with Apple and Push Notifications are on the app id (automatic signing with `-allowProvisioningUpdates` adds them) and that `IronTide.entitlements` has `com.apple.developer.applesignin` and `aps-environment`.
- [x] (J) Push: APNs key set on the Railway production service (`APNS_KEY_ID`, `APNS_TEAM_ID` K2D5T4JT6T, `APNS_KEY`).
- [x] (J) Email: Resend settings and `MODERATOR_EMAIL` set on Railway production (see SERVER.md), so email sign-in codes, turn emails and report emails go out.
- [ ] (Mac thread) On TestFlight builds, check: Sign in with Apple, a friend request between two accounts, an invitation into a lobby, the game starting when both sides join, a move on the phone appearing in a browser signed in as the other player within a few seconds, chat both ways, Report and Block, finishing a turn on the web that was started on the phone.
- [ ] Enter the App Privacy label below in App Store Connect; keep it, `docs/PRIVACY.md` and `PrivacyInfo.xcprivacy` in step.

## App Privacy label (checked against the code, 2026-12-19)

Data is collected: **Yes**. Used for tracking: **No** (no ad SDKs, no tracking domains, `NSPrivacyTracking` false). Every type below is linked to the user and none is used for tracking. The manifest declares the same types.

| Category > type | Collected | Linked | Tracking | Purposes | What it is (code) |
| --- | --- | --- | --- | --- | --- |
| Contact Info > Email Address | Yes | Yes | No | App Functionality | `users.email`, `identities.email`: sign-in, turn and invitation emails (`auth.ts`, `games.ts`, `lobby.ts`); the address with the hashed latest sign-in code in `email_codes`, and `outbox.to_email` when no mail provider is set (`auth.ts`, `mailer.ts`); a SHA-256 of the verified address in `ban_identities` while an account is suspended (`moderation.ts`) |
| Contact Info > Name | Yes | Yes | No | App Functionality | `users.name`, shown to other players (`auth.ts`, `accounts.ts`) |
| Identifiers > User ID | Yes | Yes | No | App Functionality, Analytics | account id (also shown to other players in a game's seats), handle (starred out for others when the name filter flags it, `names.ts`), Apple/Google `sub` (`identities`, where an emailed-code sign-in's subject is the address; a SHA-256 of it in `ban_identities` when suspended), the encrypted Sign in with Apple refresh token once revocation is configured (`apple_tokens`, `apple.ts`), and `users.analytics_id`, the gameplay id the server can map to the account (`migrations.ts` 3, `analytics.ts`) |
| Identifiers > Device ID | Yes | Yes | No | App Functionality, Analytics | APNs push token in `devices`, linked to the account (`push.ts`); random install id sent with signed-out local-game uploads, `analytics_games.install_id`, not linked (`analytics.ts`, `SoloSharing.swift`, `telemetry.ts`) |
| User Content > Gameplay Content | Yes | Yes | No | App Functionality, Analytics | online games, profile record, gameplay analytics with platform and app version (`games.ts`, `profile_wars`, `analytics.ts`) |
| User Content > Other User Content | Yes | Yes | No | App Functionality | chat, game names (listed with the host's and players' handles under Open games for public games, `lobby.ts`), chat reports with their email delivery state and moderator status (`engine.ts` applyChat, `safety.ts`, `moderation.ts`) |
| Usage Data > Product Interaction | Yes | Yes | No | Analytics | time into the turn of each online move and undo marks (`analytics_actions.ms_into_turn`, `undone`) |

Not collected: Phone Number, Physical Address, Other Contact Info, Health and Fitness, Financial Info, Location, Sensitive Info, Contacts, Emails or Text Messages, Photos or Videos, Audio, Customer Support (support mail arrives by email, outside the app), Browsing History, Search History, Advertising Data, Other Usage Data, Crash Data, Performance Data, Other Diagnostic Data, Purchases, Other Data.

Moderation and Sign in with Apple revocation (PR #175) add no category and no purpose. Suspensions keep hashes of the
sign-in ids and the verified email already declared above (User ID, Email Address), linked to the account while it
exists, for App Functionality, which in Apple's definitions covers preventing fraud and implementing security measures.
The Apple refresh token is an Apple-issued account identifier/credential, kept only to revoke the sign-in at deletion, so
it sits under User ID for App Functionality. Report delivery state describes the report (Other User Content), and holds
no new data about the person. `PrivacyInfo.xcprivacy` therefore needs no change.

The rest of 0.3.0 adds no category or purpose either (checked against the candidate's code, 2026-12-19): asking before
sharing local games (#179) changes when the declared Gameplay Content and Device ID are sent, not what; public games
and Open games (#181, #189) show the already-declared handle, game name and settings to other signed-in players; the
name filter (#188) only refuses or stars out names. The manifest's seven types match the table above. Evidence per
statement: the 0.3.0 candidate's privacy audit (statement, code reference, verdict).

Judgement calls for John (the code doesn't settle them): the platform and app version stored with solo gameplay uploads are counted under Gameplay Content rather than Other Diagnostic Data, and the sign-in's device kind ("iPhone", "iPad", "Browser") is counted as part of sign-in rather than Other Data. Declaring either separately is the more cautious choice. Also open: Railway's edge keeps every request's IP address, user agent and path in the project's HTTP logs (outside our code); how, or whether, that belongs in the label is not decided here.

## Age rating answers (from the features)

| Question | Answer | Why |
| --- | --- | --- |
| Messaging and chat | Yes | Players chat in online games, including with strangers met through Find a game and public lobbies |
| User-generated content | Yes | Chat, display names, handles and game names are visible to other players |
| Unrestricted web access | No | The only web view shows the war report made on the device |
| Advertising | No | No ads |
| Gambling, simulated gambling, contests, loot boxes | No | Dice are a rule mechanic; nothing is wagered or won; no purchases |
| Parental controls | No | None in the app |
| Age assurance | No | The app does not check ages |
| Sexual content or nudity, alcohol/tobacco/drugs, horror or fear, medical | None | No such content |

Safety features to name where asked: a word filter on chat, Report message, and Block. Reports are stored and emailed to moderation@irontide1942.com.

John's call (depends on policy, not code): the violence level and frequency (a WWII war game played with pieces on a map and a 2D battle sequence; 3D battles are off in the beta), whether the war setting counts as mature or suggestive themes, the profanity answer for the app's own text, and whether Find a game stays open to strangers (see "Before general availability").

## Chat safety (App Store guideline 1.2)
Word filter (`packages/engine/src/data/wordfilter.json`, shared by web, iOS and the server; the server also applies it to display names, handles and game names, `apps/server/src/names.ts`). Report: long-press a message > Report message; it goes to the server, is stored and emailed to the moderator (MODERATOR_EMAIL, moderation@irontide1942.com). Block: Chat > Safety > Block, or long-press a message; blocks are kept on the server, so the blocked player's chat is hidden on every device and they can't friend or invite the blocker, or join or be matched into a game the blocker hosts (blocks are checked against a game's host only, `lobby.ts`).
- [ ] (J) App Store Connect > App Information / TestFlight: feedback email support@irontide1942.com, contact name John Tyler. Beta App Review contact info also asks for a phone number (seen only by Apple reviewers, never shown to testers).
- [ ] Review notes: use the draft above (where Report and Block are, what happens to a report, solo play needs no account, Sign in with Apple with any Apple ID, no demo account).

## Before general availability (multiplayer)
- [x] Push notifications set up in production (APNs key above).
- [ ] Spectators are not built.
- [x] Find a game pairs strangers: John chose to keep it open and listed under Open games, with a disclosure next to the button naming the handle that will be shown (#189). Public lobbies from New online game are opt-in (#181).
- [ ] Moderator tools are operator-only commands on the server (`node server.mjs moderation ...`, docs/SERVER.md "Moderation"): list and resolve reports, ban and unban (sessions revoked, seats handed over, sign-in refused for the same Apple, Google or email identity), and delete a suspended player's account on an emailed request. Still missing: removing a single chat message (not in 0.3.0) and any in-app moderator role.
