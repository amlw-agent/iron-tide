# Game Center multiplayer: spike findings (15 Dec 2026)

Run on two iPhones (iPhone Duo, iPhone 14 Pro Max) against Apple's sandbox, with a throwaway test app (`spikes/game-center/`, never shipped). Plan: "Multiplayer on Game Center: revised plan".

## Results

| Question | Result |
| --- | --- |
| Turn timeout (`turnTimeout` on `endTurn`) | **Not stored.** 1h, 12h, 24h and 7d were all accepted, but the match read back from the server had no `timeoutDate` every time. What happens at expiry is unconfirmed (a 1h expiry was not waited out). |
| Spectator (non-active participant) | A participant not on turn receives each update live (1 to 2 s, with data and message) while the app is open. A true never-given-a-turn participant is **untested** (needs a third account). |
| Match data size | `matchDataMaximumSize` = 524,288 bytes. Compressed saves of 4, 30, 148 and 505 KB round-tripped byte for byte. |
| Custom turn message | The next player's app received our `message` text with each turn. |
| Push banner on a locked phone | Not seen in a development build (permission granted). **Untested**, verify on TestFlight. |
| Open seat | The creator can keep playing solo by passing the turn to themselves. A second player using automatch did **not** fill the seat. Friend invite is **untested** (Game Center would not look up another test player by ID, and the friend request sheet stayed blank for test accounts). |
| Who can end a turn | Only the current participant. Others get "does not have the required turn state". |

## Consequences for the plan

- Game Center never skips a late player and nobody else can end their turn, so a stalled player stalls the match.
- A hard time limit, the 12h grace and "skipped turn played by a bot" need a **server-side timer plus push**. Without a server, timers are **soft deadlines**: shown in the turn message and checked on players' phones.
- Reminders (12h/6h/1h) are local notifications that exist only after the player has opened the app and seen the turn. Reliable reminders for players who ignore the first banner also need a server push.

## Gotchas

- Needs the Game Center capability, and `CFBundleVersion` plus `CFBundleShortVersionString`, or Game Center fails with a missing-version error.
- A newly enabled app takes about 30 minutes for Apple to recognise ("application is not recognized by Game Center", GKErrorDomain 15).
- Sandbox test players must be signed in under Settings > Game Center (Settings > Developer > Sandbox Account is for purchases only).
- A turn-based automatch seat only opens to a second player after the creator ends a turn and passes it to the open seat.

## KNOWN-ISSUE(GA)

Chat travels inside the match data during the beta and works as an end-of-turn messaging system. Every device receives the whole match, so chat, research and the dice seed are readable by inspection. Revisit before general availability: see the plan, section "Secrecy and chat".

## What is built (beta, soft deadlines; John, 2026-12-15)

Online multiplayer on Game Center turn-based matches, iOS only (web keeps single-player; accepted exception in PARITY.md). No server.

- **Rules (shared engine):** `packages/engine/src/match.ts`. Two to five players, each playing a group of powers (2: Allies vs Axis; 3: UK, US+Russia, Germany+Japan; 4: UK, US+Russia, Germany, Japan; 5: one each). The host's side is picked in the lobby. The match data is the engine's JSON (setup, game state, when the turn started, a counter), zlib-compressed by the Swift side (a whole game is far under the 512 KB cap).
- **Who plays what:** group `i` is Game Center participant `i`; the creator is participant 0. A seat nobody has joined is played by a bot, but only on the phone that holds the turn. When a power owned by another joined player is next, the bridge stages a hand-off and Swift calls `endTurn`. If every turn ends and nobody else has joined, the creator simply keeps playing.
- **Bridge:** `apps/ios/bridge/bridge.ts` (`onlineNew`, `onlineLoad`, `onlineSent`). Other players' powers are "remote": this phone only watches. Online matches never write the solo save file. Tested in `apps/web/src/online-bridge.test.ts`.
- **iOS:** `Sources/Online/OnlineService.swift` (GameKit, hand-offs, reminders) and `OnlineViews.swift` (lobby, list, banner, matchmaker). Entry points are on the setup screen ("Play online with friends (beta)").
- **Soft deadline:** the limit is chosen in the lobby (12h to 7 days), shown in the banner and in the turn message the next player sees, and nobody is skipped. Local reminders 12, 6 and 1 hour before (only those shorter than the limit). No grace period, because nothing is enforced.
- **Chat:** uses the existing in-game chat inside the match data. The chat screen says it is an end-of-turn messaging system during the beta (it can only be written on your own turn).
- **Not built:** spectators and the "since you were away" replay (the War Diary and log show what happened), rematch, resign, hard timers, grace, bot takeover.

### To verify on devices (TestFlight)
Friend invitation through the matchmaker, the matchmaker creating a match we can open (the match arrives as a turn event), automatch behaviour, the turn notification on a locked phone, reminders, finishing a match (outcomes), and the Retry button after a failed send.

### Find a game and friends (John, 2026-12-15)
- **Find a game** uses Game Center automatch (`GKTurnBasedMatch.find`), pooled by number of players. Apple only pairs a match after its creator has ended a turn, so these games set `auto`: an open seat is *not* played by a bot, the creator's first turn is passed to the open seat, and the creator waits for an opponent. The joiner gets the creator's rules. Friend-invite games keep the bot-until-joined behaviour.
- **Friends:** Game Center owns the friend list. The app can show Apple's friends list (`GKGameCenterViewController`, friends state) and Apple's add-friend sheet. **Apple gives apps no way to read, add silently, or remove friends**, so removing one is done in Apple's friends list or Settings > Game Center (to verify on a phone which of these offers it).

## Live spectating and the home screen (2026-12-15)

- After every committed action in your turn the bridge hands the app the state so far (`online.live`, without new chat), and `OnlineService.uploadLive` saves it with `saveCurrentTurn` (one upload in flight, only the newest waits). Waiting players get `receivedTurnEvent` within 1-2 s and the open match refreshes read-only. Chat still moves only when a turn ends. KNOWN-ISSUE(GA): the state in the match data still includes research and the seed on every device.
- Your own uploads come back to you as events; the phone ignores them while it holds the turn.
- Create, Find a game and the friends buttons wait for Game Center sign-in and then carry on, instead of failing.
- Home screen: every launch opens `HomeView`. The app signs in to Game Center at every launch (`startOnLaunch`) so games waiting for the player show first without opening anything. Beta: this also asks for notification permission at first launch.

## Leaving and unreadable matches (2026-12-15)

- Every match card on home (and a swipe in All online games) has Leave: it quits the match (or ends it when nobody else joined) and removes it from the list (`OnlineService.leave`).
- A match with no data that this player created now starts with the default rules instead of failing. A match whose data is not Iron Tide's format (old spike or test games) says so and can be left.

## Pre-game lobby and roster (2026-12-17)

Bug fixed: a friend-invite game used to start the moment the invites went out, and the CPU played the invited seats.

- **How it fits Game Center:** the host's phone saves a match that carries `lobby: { openedAt, joinHours }` (`packages/engine/src/match.ts`) and **keeps the turn**; it never ends it. Invited players open the match, see the lobby (read only) and wait. Nothing is played and no bot moves while `lobby` is set (`roles(..., inLobby)`).
- **Joining:** Game Center marks a seat `invited` until the friend accepts, then `active`. The lobby shows each seat as joined, invited, declined or open. The host's phone looks again every 8 seconds (and on pull to refresh) because a join does not reliably arrive as an event.
- **Starting:** when every seat has joined, the host's phone starts the game by itself (`lobbyAutoStart` in the bridge). The host can also press **Start now**: empty seats are played by the CPU, and a player who joins later takes over their seat. Starting clears `lobby`, resets the turn clock, bumps `turnNo` and uploads the state; the first hand-off then goes out as usual. If the host's app is closed when the last player joins, the game starts the next time the host opens it.
- **Join window:** `OnlineService.joinWindowHours` (24, provisional). It is soft: when it ends the lobby says so and the host decides (start with CPU, keep waiting, or cancel). Nothing starts or cancels by itself, because Game Center stores no timeouts.
- **Cancel:** the host ends the match for everyone (`cancelLobby`); a guest can leave.
- **Automatch ("Find a game")** has no lobby: Apple only pairs those once the creator has passed a turn.
- **Roster:** `online.roster` (bridge) lists each power with the Game Center name of its player, or CPU. Shown as a card at the top of the war report and next to the power name on each chat message.
- **To verify on TestFlight with real accounts:** that an invited friend can accept and open the lobby before the host has ended any turn (the spike found creators must end a turn before others can join; if invited friends cannot join until then, Start now is the only way in and the lobby needs a different hand-off), that the host sees joins within 8 s, auto-start, Start now with CPU, Cancel, and the guest's phone leaving the lobby when the game starts.
