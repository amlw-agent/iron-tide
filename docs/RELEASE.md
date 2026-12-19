# Releasing Iron Tide on iOS (TestFlight first)

Owner: John (Apple ID, agreements, clicks in App Store Connect). Claude does the code, build and docs.
Status key: [x] done, [ ] to do. **Who** is C (Claude), J (John).

Plan: **TestFlight external beta first** (lighter Beta App Review, up to 10,000 testers via a public link, builds last 90 days). Unlisted App Store distribution is a later step: it needs full App Review plus a request form that the account owner submits to Apple, and has been slow in 2026.

## Candidate 2 for 0.3.0 (local only, not approved to ship)

Branch `release/0.3.0-rc2` (local; nothing pushed, no PR, nothing merged into main). It is candidate 1 (dfb3400) plus
#185, #190, #186, #192, #194, #184, #195 (and the (a+) stretched-letters change), #197, #198 and #199, the iOS
catch-up after an in-flight move (R4), and these fixes: blocks against everyone in a game (Open games, Find a game,
every join), the host's Remove for a player they blocked in a lobby (P1), other players' account ids replaced by
per-viewer references (P3), no push to a device whose sign-in has expired (R1), and a reinstall on iOS no longer
signed in from the Keychain (R3). P1 to P4, R1 and R3 were decided by the orchestrator under John's goal and are
reversible. The candidate report (scratchpad agent-rc2/report.md) lists the commits, tests and gates.

**Still John's decision (none of these is approved, and the candidate doesn't depend on any of them):**
- [x] B2: suspensions are deleted 90 days after they end (John approved 19 Dec 2026; BAN_RETENTION_PURGE=1 on staging
  and production).
- [x] Removed messages' originals are deleted 90 days after the removal (John approved 19 Dec 2026; MODERATION_PURGE=on
  on staging and production).
- [ ] Deleting push tokens of expired sign-ins (R1 stops sending; deleting would be a retention change). Not approved.
- [ ] Chat after account deletion: messages stay in their games (unchanged from candidate 1).
- [ ] Community rules wording: "There is zero tolerance for objectionable content and abusive players." in
  `docs/COMMUNITY.md` is the draft's wording, kept as it is, and is **not approved policy**.
- [x] App Privacy label: the four rows below (Emails or Text Messages, Contacts, Other Diagnostic Data, Customer Support)
  are declared (orchestrator decision under John's goal, 19 Dec 2026, following Apple's definitions) and in the manifest.
- [x] Chat hiding on a block stays one-way: the blocker stops seeing the blocked player's chat; the blocked player still
  sees the blocker's (orchestrator decision, reversible; pinned by blocks-everywhere.test.ts). Policy, rules and app
  text say so.
- [x] The iOS top bar behind the battle board and the game's dialogs (orchestrator decision, reversible: option 1).
  While anything covers the game (the battle board or a battle scene, the research result, a move-on confirmation such
  as "Buy nothing this turn?", the community-rules notice) the top bar's controls, the unfolded Duo's rail and the folded
  cover's status menu (war records, chat, settings) are not drawn; a same-size, accessibility-hidden placeholder keeps
  the layout still. Visible difference: behind the dim backdrop of those dialogs the bar shows no icons. The ci-ios.sh
  screenshots (solo and battle) open on Japan's research step with nothing over the game, so they don't show it and
  are unchanged. BattleBoardModalUITests checks the bar is unreachable behind the battle board, the purchase
  confirmation and the research result, and back afterwards. The folded Duo isn't on a simulator in the gate.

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
- [ ] Version and build: `MARKETING_VERSION` is 0.3.0 on the release candidate (`apps/ios/project.yml`). App Store Connect
  needs only the version and build **pair** to be unique: it has 0.2.0 (7) and (8) in Testing and no 0.3.0, so 0.3.0 (8)
  is not by itself a collision, and `CURRENT_PROJECT_VERSION` is not bumped for that reason. Before uploading to
  TestFlight, check the final archive's version and build against App Store Connect, including any uploads made after
  this note.
- [ ] Release archive builds clean with Xcode 27 (check current SDK floor on Apple's news page before upload)
- [x] Privacy manifest (`apps/ios/IronTide/Resources/PrivacyInfo.xcprivacy`): required-reason API UserDefaults (CA92.1), and the collected data types in the App Privacy label below (checked against the code 2026-12-19)
- [ ] Parity list clear (`pnpm parity`, docs/PARITY.md)

## 3. App Store Connect record (J, C guides)
- [ ] Apps > + > New App: iOS, name "Iron Tide" (must be unique; have 2 backups), primary language English (U.S.), bundle id `com.johntyler.irontide` (register it first at developer.apple.com > Identifiers if it is not in the list), SKU `irontide-ios`
- [ ] App Information: category Games > Board; age rating questionnaire (answers below)
- [ ] App Privacy: the label below (data is collected; none of it is used for tracking)
- [ ] Privacy policy URL: https://irontide1942.com/privacy (served by the game server from `docs/PRIVACY.md`)
- [ ] Support URL: https://irontide1942.com
- [ ] Community rules live before any build that links them: production serves https://irontide1942.com/community (from `docs/COMMUNITY.md`; `curl -sI` returns 200) BEFORE an iOS build with the sign-in line, About link or notice is uploaded to TestFlight. The web is served by the same server, so one deploy covers it. The rules' "zero tolerance" sentence is pending John's decision (above).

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
> - Open games and the lobby: Report (the host's name, the game's name or something else) and Block host. Account > Blocked players lists who you blocked; Unblock there.
> - Notifications: allow them when asked, then check that "Your turn", invitation and chat notifications arrive.
> - Solo play against the CPU, and resuming a solo game after quitting the app.
> - Account: change name, handle and avatar; sign out and back in; Delete account.
> - Anything confusing in the rules, balance, layout on your device (landscape only), or crashes.

### Beta App Review notes (draft)

> **Sign-in.** Solo play against the CPU needs no account: Home > New solo or hotseat game. Online play uses **Sign in with Apple** on the sign-in screen. It works with any Apple ID and creates an account on first use, so there is no demo account. (Players can also sign in with a 6-digit code sent to their email.)
>
> **Start a game quickly.** On Home, tap **New online game > Create game**, then in the lobby tap **Start now, CPU plays the empty side**. The game starts at once against the CPU. **Find a game** also works: if no one is waiting, it opens a public game where you are host and can tap Start now the same way. The app is landscape only on iPhone and iPad.
>
> **Chat safety (guideline 1.2).** A word filter on the server rejects messages with offensive language, and display names, handles and game names that contain it; names stored before the filter are shown starred out to other players. In a game's chat, long-press any message for **Report message** (with an optional reason) or **Block**. The **Safety** (shield) menu in chat blocks anyone at the table and lists blocked players, as does **Account > Blocked players**. In Open games and a game's lobby, **Report** and **Block host** sit on each game. A blocked player's chat is hidden on every device, any friendship ends, they can't find you by handle or send you friend requests or invitations, and neither of you can join a game the other is in, including through Find a game. A moderator can remove a single message or show a neutral name in place of an offensive one. A report is stored on our server and emailed, with the message and its context, to moderation@irontide1942.com.
>
> **Account deletion.** Online > **Account** (person icon, top left) > **Delete account**. Type your handle to confirm. Deletion is immediate. A suspended player, who can't sign in, gets **Delete my account** on the sign-in screen instead.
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

## App Privacy label (checked against candidate 2's code, 2026-12-19)

Data is collected: **Yes**. Used for tracking: **No** (no ad SDKs, no tracking domains, `NSPrivacyTracking` false). Every type below is linked to the user and none is used for tracking. The manifest (`apps/ios/IronTide/Resources/PrivacyInfo.xcprivacy`) declares the same eleven types.

| Category > type | Collected | Linked | Tracking | Purposes | What it is (code) |
| --- | --- | --- | --- | --- | --- |
| Contact Info > Email Address | Yes | Yes | No | App Functionality | `users.email`, `identities.email`: sign-in, turn and invitation emails (`auth.ts`, `games.ts`, `lobby.ts`); the address with the hashed latest sign-in code in `email_codes`, and `outbox.to_email` when no mail provider is set (`auth.ts`, `mailer.ts`); a SHA-256 of the verified address in `ban_identities` while an account is suspended (`moderation.ts`) |
| Contact Info > Name | Yes | Yes | No | App Functionality | `users.name`, shown to other players (filtered, `names.ts`); a moderator's neutral name in `users.shown_name` / `name_overrides` (`names.ts`) |
| Identifiers > User ID | Yes | Yes | No | App Functionality, Analytics | account id (no longer sent to other players: each gets a per-viewer reference, `refs.ts`), handle (starred out for others when the name filter flags it; a moderator's neutral handle in `users.shown_handle`), Apple/Google `sub` (`identities`; a SHA-256 of it in `ban_identities` when suspended), a SHA-256 of each Apple/Google ID token used to delete a suspended account until it expires (`used_id_tokens`), the encrypted Sign in with Apple refresh token once revocation is configured (`apple_tokens`, `apple.ts`), and `users.analytics_id`, the gameplay id the server can map to the account (`migrations.ts` 3, `analytics.ts`) |
| Identifiers > Device ID | Yes | Yes | No | App Functionality, Analytics | APNs push token in `devices`, linked to the account and sign-in (`push.ts`; nothing is sent once that sign-in has expired); random install id sent with signed-out local-game uploads, `analytics_games.install_id`, **linked** (a persistent per-device identifier; the manifest already declares Device ID as linked) (`analytics.ts`, `SoloSharing.swift`, `telemetry.ts`) |
| User Content > Gameplay Content | Yes | Yes | No | App Functionality, Analytics | online games, profile record, gameplay analytics with platform and app version (`games.ts`, `profile_wars`, `analytics.ts`) |
| User Content > Other User Content | Yes | Yes | No | App Functionality | game names (listed with the host's and players' handles under Open games for public games, `lobby.ts`), chat reports and reports about names and games with their email delivery state and moderator status (`engine.ts` applyChat, `safety.ts`, `moderation.ts`), the originals of chat messages a moderator removed (`hidden_messages`, `chat-moderation.ts`) |
| Usage Data > Product Interaction | Yes | Yes | No | Analytics | time into the turn of each online move and undo marks (`analytics_actions.ms_into_turn`, `undone`) |
| User Content > Emails or Text Messages | Yes | Yes | No | App Functionality | in-game chat (team and world channels), stored in `games.state.chat`, sent through APNs as chat notifications, kept after account deletion (`games.ts`). Apple: in-app messaging between users "Declare emails or text messages". In the manifest.; chat would then leave Other User Content |
| Contacts > Contacts | Yes | Yes | No | App Functionality | the in-app social graph: `friendships`, friend requests, `game_invites`, `blocks` (`lobby.ts`, `safety.ts`); not the device address book. In the manifest. |
| Diagnostics > Other Diagnostic Data | Yes | Yes | No | App Functionality | Railway's edge request logs (IP address, user agent with app build and OS, path, status, timing, size; outside our code), our request log (method, redacted path, status, request id), the sign-in's device kind and platform, the app version on uploads. In the manifest. |
| User Content > Customer Support | Yes | Yes | No | App Functionality | support and moderation email (the app only opens `mailto:`), matched to accounts for deletion requests and name appeals (`AboutView.swift`, `moderation.ts` delete-account, `appeal.ts`). In the manifest. |

Not collected: Phone Number, Physical Address, Other Contact Info, Health and Fitness, Financial Info, Location, Sensitive Info, Photos or Videos, Audio, Browsing History, Search History, Advertising Data, Other Usage Data, Crash Data, Performance Data, Purchases, Other Data. (Contacts, Emails or Text Messages, Other Diagnostic Data and Customer Support are proposed above, pending John's decision.)

Candidate 2 adds no declared category or purpose: moderator name overrides (Name, User ID), removed messages' originals and the moderation audit (Other User Content; the audit holds ids, categories and the moderator's label), reports about names and games (Other User Content), one-use ID-token hashes (User ID), ban categories and notes (with the suspension, App Functionality), per-viewer references instead of other players' account ids (less data shared, not more), the community-rules notice and the web's unsent moves (kept on the device only, not collected). The 90-day purges of ended suspensions and of removed messages' originals are not active and not approved; the label doesn't depend on them.

Judgement calls for John (the code doesn't settle them): the platform and app version stored with solo gameplay uploads (Gameplay Content, or Other Diagnostic Data if that row is adopted); the sign-in's device kind ("iPhone", "iPad", "Browser") (part of sign-in, or Other Diagnostic Data). Evidence per statement: candidate 2's privacy audit (`scratchpad/agent-rc2/privacy-audit.md`).

## Age rating answers (John chose 16+, 19 Dec 2026)

Evidence: scratchpad age-rating study (Apple's definitions quoted; battles on about 75% of turns in a recorded bot war;
the 2D battle board shows soldier, tank, aircraft and ship sprites firing, with explosions and no blood; battle scenes
are on by default and can be skipped or turned off; 3D battles are switched off in code).

| Question | Answer | Why |
| --- | --- | --- |
| Cartoon or Fantasy Violence | None | Historical-looking units, not cartoon or fantasy |
| Realistic Violence | **Infrequent** | John's call: the pieces are miniature game tokens and scenes can be turned off. The frequency evidence points to Frequent (18+); a reviewer may ask |
| Prolonged Graphic or Sadistic Realistic Violence | None | No blood or gore; destroyed units dim, aircraft spin out, ships sink |
| Guns or Other Weapons | Frequent | Rifles, tank and naval guns, artillery, bombs and torpedoes fire in every battle |
| Mature or Suggestive Themes | Frequent | The whole game is set in WWII with real nations ("war or political strife") |
| Profanity or Crude Humor | Infrequent | The app's own text is clean; strangers can chat (filtered, Report and Block) |
| Horror/Fear, Alcohol/Tobacco/Drugs, Sexual Content or Nudity (both), Medical, Health or Wellness | None | No such content |
| Simulated Gambling, Gambling, Loot Boxes | None / No | Dice are a rule; nothing is wagered; no purchases |
| Contests | Frequent | Head-to-head skill matches between players with a kept win/loss record (no leaderboards) |
| Unrestricted Web Access | No | The only web view shows the war report made on the device |
| User-Generated Content | Yes | Chat, display names, handles and game names are visible to other players |
| Messaging and Chat | Yes | In-game chat, including with strangers from Find a game and public lobbies |
| Social Media, Advertising, Shared Location, Parental Controls, Age Assurance | No | None in the app |

Resulting rating: **16+** (Frequent mature themes; Infrequent realistic violence). Revisit if battles become more vivid
or 3D battles are switched back on (the licensed soldier model shows soldiers thrown by explosions).

Safety features to name where asked: a word filter on chat, names and game names; Report and Block on web and iOS;
reports are stored and emailed to moderation@irontide1942.com.

## Chat safety (App Store guideline 1.2)
Word filter (`packages/engine/src/data/wordfilter.json`, shared by web, iOS and the server; the server also applies it to display names, handles and game names, `apps/server/src/names.ts`). Report: long-press a message > Report message; it goes to the server, is stored and emailed to the moderator (MODERATOR_EMAIL, moderation@irontide1942.com). Block: Chat > Safety > Block, or long-press a message (iOS); the actions button on a message (web); Block host in Open games and the lobby (both). Blocks are kept on the server, so the blocked player's chat is hidden from the blocker on every device and neither can friend or invite the other, or join or be matched into a game the other is in: a block with anyone seated counts, not only the host (`safety.ts` NO_BLOCK_IN_GAME, `lobby.ts` seatPlayer, `games.ts` per-power join). Report about a game or its host: Open games and the lobby (#192). Blocked players: Account (web and iOS) and the chat's Safety menu (iOS).
- [ ] (J) App Store Connect > App Information / TestFlight: feedback email support@irontide1942.com, contact name John Tyler. Beta App Review contact info also asks for a phone number (seen only by Apple reviewers, never shown to testers).
- [ ] Review notes: use the draft above (where Report and Block are, what happens to a report, solo play needs no account; online play with the two review accounts in Sign-in information (docs/SERVER.md "App Review accounts"), or Sign in with Apple with any Apple ID).

## Before general availability (multiplayer)
- [x] Push notifications set up in production (APNs key above).
- [ ] Spectators are not built.
- [x] Find a game pairs strangers: John chose to keep it open and listed under Open games, with a disclosure next to the button naming the handle that will be shown (#189). Public lobbies from New online game are opt-in (#181).
- [ ] Moderator tools are operator-only commands on the server (`node server.mjs moderation ...`, docs/SERVER.md "Moderation"): list and resolve reports, ban and unban (sessions revoked, seats handed over, sign-in refused for the same Apple, Google or email identity), and delete a suspended player's account on an emailed request. Candidate 2 adds removing a single chat message (`hide-message`, #186) and neutral names (`override-name`, #192). Still missing: any in-app moderator role.

---

## Releasing Iron Tide on Android (Google Play Internal Testing first)

See [apps/android/README.md](../apps/android/README.md) for the exact `keytool`, GCP, and Firebase steps.

- [ ] **GitHub `release` environment (J):** Create a GitHub Environment named `release` (restrict to `main` + required reviewers) with `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and (once Firebase is linked) `ANDROID_GOOGLE_SERVICES_JSON`.
- [ ] **Google Play Console (J):** Create app `com.johntyler.irontide`, enable **Play App Signing**, complete the **Data Safety** form (mirrors the App Privacy table above, with FCM push token under Device or other IDs), point Privacy Policy to `https://irontide1942.com/privacy`, and note in-app account deletion (**Online → Account → Delete**).
- [ ] **Sign in with Google (J):** In GCP project `220934040701` (same project as `GOOGLE_WEB_CLIENT_ID`), create an **Android OAuth 2.0 Client ID** for `com.johntyler.irontide` with the **Play App Signing SHA-1** (plus optionally the Upload Key SHA-1 for direct CI APK testing).
- [ ] **FCM HTTP v1 push notifications (J):** Link GCP project `220934040701` in Firebase Console, add Android app `com.johntyler.irontide`, store `google-services.json` in `ANDROID_GOOGLE_SERVICES_JSON`, create a service account with `roles/firebasecloudmessaging.admin`, and set `FCM_SERVICE_ACCOUNT_JSON` in Railway (`staging` and `production`).
- [ ] **Build & upload:** Run `.github/workflows/android-release.yml` with an incremented `version_code`, download the signed `app-release.aab`, and upload to Google Play **Internal Testing** (up to 100 testers, no review wait).
