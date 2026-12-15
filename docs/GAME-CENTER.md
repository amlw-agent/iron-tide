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
