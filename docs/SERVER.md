# Game server (apps/server)

The online service for every platform: accounts, games, lobbies, chat and turn timers. Fastify 5 + Postgres 16.
Plan: "Iron Tide online: move from Game Center to our own server" (2026-12-19).

## Local

    podman run -d --name iron-tide-pg -p 5432:5432 -e POSTGRES_USER=game -e POSTGRES_PASSWORD=game \
      -e POSTGRES_DB=game_dev docker.io/library/postgres:16 && podman exec iron-tide-pg createdb -U game game_test
    pnpm --filter @game/server dev      # http://localhost:3001 (the web dev server proxies /api to it)
    pnpm --filter @game/server test     # uses game_test; TEST_DATABASE_URL=postgres://... points it at another database

## Schema changes

Migrations live in `apps/server/src/migrations.ts`. Append a new entry with the next id; never edit or reorder one
that has shipped. They run on deploy (the Railway pre-deploy command) and on boot, under an advisory lock.

## Hosting: Railway

Project **Iron Tide**, environments `staging` (deploys from `main` automatically) and `production` (also deploys
from `main`, once CI passes). Each has a `server` service and its own Postgres. The image is `apps/server/Dockerfile` (build context is the
repo root; it runs a single esbuild bundle). Service settings live in Railway, not the repo (Railway deprecated
`railway.json`; its replacement `.railway/railway.ts` can adopt them later):

| Setting | Value |
| --- | --- |
| Dockerfile path | `apps/server/Dockerfile` |
| Pre-deploy command | `node server.mjs migrate` |
| Healthcheck | `/health`, 60 s |
| Restart | on failure, 5 retries |
| Watch paths | `apps/server/**`, `packages/engine/**`, `packages/design/**`, `docs/PRIVACY.md`, `pnpm-lock.yaml`, `package.json` |

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | `production` |
| `APP_URL` | public web URL used in emails |
| `CORS_ORIGINS` | comma-separated browser origins allowed to call the API |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` | `http` + Resend key, from `turns@mail.irontide1942.com`; without them mail goes to the `outbox` table only |
| `MODERATOR_EMAIL` | `moderation@irontide1942.com` (also the default, the engine's `REPORT_EMAIL`) |
| `RATE_LIMIT_PER_MIN`, `AUTH_RATE_LIMIT_PER_MIN` | optional, default 300 and 10 |
| `APPLE_BUNDLE_ID` | iOS bundle id, an accepted Apple audience (default `com.johntyler.irontide`) |
| `APPLE_SERVICE_ID` | Apple Services ID for web sign-in; unset hides the Apple button |
| `GOOGLE_WEB_CLIENT_ID` | Google OAuth web client id; unset hides the Google button |
| `GOOGLE_IOS_CLIENT_ID`, `GOOGLE_ANDROID_CLIENT_ID` | optional extra Google audiences |

Secrets are set in Railway only, never committed.

## Domain: irontide1942.com

| | URL | Railway service |
| --- | --- | --- |
| Production (web + API under `/api`) | https://irontide1942.com | `production` / `server` (custom domain) |
| Staging | https://staging.irontide1942.com | `staging` / `server` (custom domain) |
| Privacy policy | https://irontide1942.com/privacy | rendered from `docs/PRIVACY.md` |

Check either with `/health`. The old Railway addresses (https://server-production-86b77396.up.railway.app and
https://server-staging-1a4c516f.up.railway.app) still work, so iOS builds made before the move keep working; keep them
in `CORS_ORIGINS` next to the new origins, e.g. production
`https://irontide1942.com,https://server-production-86b77396.up.railway.app`. `APP_URL` is the new address.

DNS is on Cloudflare:
- `irontide1942.com` (apex) and `staging` are CNAMEs to the targets Railway gives for each custom domain, **DNS only
  (grey cloud)**, so Railway issues and renews the certificates (Cloudflare flattens the apex CNAME).
- `mail.irontide1942.com`: the records Resend asks for (SPF, DKIM, MX for bounces), so mail goes out from
  `turns@mail.irontide1942.com`.
- Cloudflare Email Routing forwards `support@` (feedback, App Store support) and `moderation@` (chat reports) to John.

The privacy page (`GET /privacy`) is rendered by the server at boot from `docs/PRIVACY.md`, which the Dockerfile copies
into the image. Edit only that file; the page follows on the next deploy (`docs/PRIVACY.md` and `packages/design/**` are in the watch
paths above; add them in Railway if they are not there yet).

Manual deploy of the working tree:
`railway up --service server --environment staging --ci` (`.railwayignore` keeps iOS and art out of the upload).

## Privacy rules for server code

- Logs carry method, path (no query string) and status only: no IPs, user agents or auth headers.
- The client IP is used in memory for rate limiting and never stored. It is the right-most X-Forwarded-For entry,
  the one Railway's edge appends (`trustRailwayEdge` in `index.ts`: only the connected peer is trusted). The edge keeps
  whatever the client sent before its own entry, so trusting every hop would let a client choose its address and dodge
  every per-address limit, sign-in included. Railway publishes no address range for the edge, so the trust is by
  position. If Railway ever adds a second proxy that appends to X-Forwarded-For, every request would appear to come
  from that proxy and share one bucket: check the limits after any Railway networking change.
- Session tokens are stored as sha256 hashes.

## Accounts (`src/accounts.ts`, `src/auth.ts`)

- Sign-in: Apple or Google ID tokens (verified against their published keys: issuer, audience, expiry, optional nonce)
  or a 6-digit emailed code (10 minutes, 5 tries, stored hashed). A new sign-in whose *verified* email matches an
  account joins that account. Password sign-in remains only for accounts made before this; there is no registration.
- Sessions: a 1-hour access token and a 60-day refresh token that rotates on every use, one row per device, both
  stored as sha256 hashes. `GET/DELETE /me/sessions` lists and signs out devices.
- Account: display name, unique handle (3-20 of a-z, 0-9, _), preset avatar, email notifications, chat push settings.
  `PATCH /me` takes `name`, `handle`, `avatar`, `notify`, `shareAnalytics`, `pushTeamChat` and `pushGlobalChat`; `/me`
  returns them as `notify`, `share_analytics`, `push_team_chat` (default true) and `push_global_chat` (default false). `DELETE /me` removes
  the person: lobbies they host are cancelled, the CPU takes their seats in running games (their turn passes at the
  next timer tick), finished games keep the result without the link, another player becomes host.
- Profile: `GET /me/profile` (wars + `summarize` from `packages/warbook`). Devices upload their local record once
  (`POST /me/profile/wars`, no report documents); online games are added when they finish.
- Before iOS ships this, `docs/PRIVACY.md` and the App Store privacy label must be rewritten: the server stores the
  account email, handle and the record of wars.

## Live updates (`src/realtime.ts`)

- Database triggers raise an `it_events` notification (delivered at commit) on every change to a game or its seats;
  `notifyUser()` raises account events (invites, friends). Every server instance LISTENs and forwards to its sockets,
  so any number of instances works.
- `/ws`: the client sends `{type:"auth", token}` first, then `{type:"subscribe", game}` for games it holds a seat in.
  Messages say only *what* changed (`{type:"game", id, version}`, `{type:"user", what}`); clients fetch the view over
  REST, so the per-viewer filtering stays in one place. Web: `apps/web/src/live.ts` (polls every 15 s while the socket
  is down).
- Chat stays in the game state on the server: anyone holding a seat can write at any time, alliance messages are only
  sent to that alliance, and the engine's language filter runs on the server. It reaches the other players live.
- Game views never include the dice state, other powers' unrevealed breakthroughs or another power's research result.

## Chat safety (`src/safety.ts`)

`POST /games/:id/report {messageId, reason}` stores a report (`chat_reports`) and emails `MODERATOR_EMAIL`
(default the engine's `REPORT_EMAIL`). `POST /blocks` (by user id, handle, or the game and power a player holds),
`GET /blocks`, `DELETE /blocks/:id`: a blocked player's messages are left out of every game view sent to you.

## Friends, lobbies and Find a game (`src/lobby.ts`)

- Friends: `GET /users/search?handle=` (exact handle), `POST /friends {handle}` (asking someone who already asked you
  accepts), `POST /friends/:id/accept`, `DELETE /friends/:id`, `GET /friends` (friends with online presence, incoming,
  outgoing). Blocked pairs can't find or friend each other.
- Lobbies: `POST /lobbies {name, players 2-5, hostGroup, turnHours, joinHours, toggles, public, invite: [friend ids]}`. The
  engine's `buildGroups` splits the powers into one group per player, the host's first; each group's powers are seats.
  `POST /lobbies/join {code | gameId, group?}` takes a whole group. When every group has a player the game starts by
  itself. `POST /games/:id/start-now` (host) gives empty groups to the CPU (`seats.cpu_fill`); a later player joining
  by link or invite takes such a group over.
- Invites: `POST /games/:id/invites {userId | handle, group?}` (friends only; live event + email), `GET /invites`,
  `POST /invites/:id/accept | decline`.
- Leaving: `POST /games/:id/leave`. In a lobby a guest's seat opens and the host leaving cancels it; in a running game
  the CPU takes over and the leaver's turn passes at the next timer tick.
- Open games: `GET /lobbies/open?players=` lists public lobbies (`public: true`) with a free group, newest first, never
  your own or across a block, each with its groups (label, powers, open, the player's handle). Both apps show it as
  Open games and join a side with `POST /lobbies/join {gameId, group}`. Private lobbies are only joined by code or invite.
  At most 50 lobbies, newest first (no paging). It has its own rate limits in place of the global one: 60 requests a
  minute per signed-in player (`OPEN_LOBBIES_RATE_LIMIT_PER_MIN`; the key is the account behind a valid access token,
  found with a read-only lookup, else the address), plus a looser 300 a minute per address
  (`OPEN_LOBBIES_RATE_LIMIT_PER_IP_PER_MIN`), so many players behind one address (school wifi, CGNAT) don't throttle
  each other. A 429 carries Retry-After and "Too many requests. Try again in a moment.". The apps stay well under it:
  web polls every 20 s per visible tab (none while hidden; Refresh at most every 2 s), iOS loads only when the screen
  opens or on pull/Refresh. One account on three tabs and two iPhones is about 15 a minute, 45 with Refresh clicked
  nonstop. After a 429 both apps keep the last list marked "Not up to date", announce the pause once (web: a polite
  live region; iOS: a VoiceOver announcement), show "Updating paused — retrying in N s" and a Retry button, send
  nothing until Retry-After has passed, then load once by themselves (web `openPoll.ts` and `OpenGamesStatus.tsx`,
  checked in a browser by `scripts/a11y-open-games.mjs`; iOS `OpenGamesThrottle`). Cost: about 20 ms per call on a test database with 20,000 public lobbies (18,000 expired),
  through the `games_public_lobby_idx` partial index plus primary-key lookups on seats and blocks.
- Find a game: `POST /matchmaking {players}` joins the oldest public lobby of that size with a free seat (never your
  own, never across a block), or opens a new public lobby with a random side for you.
- Join window (`src/listing.ts`): a public lobby is offered to strangers (Open games, Find a game, joining by `gameId`)
  only while `now < games.created_at + config.joinHours` hours. `joinHours` is set at creation (1 to 168, default 24;
  neither app sends it, so every lobby so far has 24); a row without it counts as 24. At exactly `joinHours` it has
  expired. The check is read-only, at query time: an expired lobby is never closed, cancelled, deleted or rewritten, and
  no migration touches existing rows. Its host still sees it, can invite and Start now, and anyone with its invite code
  or an invitation can still join. `GET /games/:id` carries `publicListing: "listed" | "expired"` for public lobbies so
  the host's lobby screen can say it is no longer listed. A "host last seen" rule was considered and left out: the only
  signal, `sessions.last_used_at`, is not touched while a host waits on the live socket, and sessions are deleted on
  sign-out, so it would hide lobbies whose hosts are still there.
- Email sign-in is only offered (`/auth/config`) and accepted when a real mail provider is set in production.

## Gameplay analytics (`src/analytics.ts`)

What is stored: a random `analytics_id` per player (never the account id), platform, app version, seed, toggles, which
powers were human or CPU, every move with its round, phase, power and time into the turn, undo marks, and the result.
Signed-out solo uploads carry a random install id made by the app (`install_id`). Never stored: IPs, hardware or
advertising identifiers, names, emails or chat. A player who turns "Share gameplay data" off
(`PATCH /me {shareAnalytics:false}`, and the toggle in the apps) is not logged. Deleting an account removes the
analytics id's link to the account (`users.analytics_id`) and the seats' link in online games; analytics rows stay.

- Online games: logged in the same transaction as each move (`analytics_games` id `online:<game>`); the CPU's turns
  are one `botTurn` entry each.
- Solo games: the apps upload a finished war to `POST /telemetry/games` (seed, toggles, starting controllers, the move
  list with `$controllers` markers when a seat changes hands, and the final digest without chat). The server replays it
  with the engine (including the CPU's defensive dives) and rejects anything that does not end at the reported digest.
  Signed-out uploads carry only a random install id.
- `POST /games/:id/action` takes an optional `requestId`; a retry with the same id is applied once.

## Push notifications (`src/push.ts`)

The iOS app registers its APNs token with `POST /me/devices {token, env}` after sign-in (`env` is `sandbox` for Xcode builds,
`production` for TestFlight and the App Store). Tokens belong to a session, so signing out forgets the device. The server
pushes "your turn", "the war is over", game invitations and friend requests, with a title and one line only.

Chat pushes (`kind: "chat"`, `games.ts` `notifyChat`) carry the sender's power and the message text: title
"Germany · Team chat · <game>" (the game name is left out if the title would pass 60 characters), body the text after
the engine's language filter, cut to 180 characters. `thread-id` and `game` are the game id, so iOS groups them by game and
a tap opens the game; the app drops a chat push about the game already on screen. A message is pushed only to players who
may read it (alliance messages to that alliance, the same rule as the game view), who turned that channel on
(`push_team_chat`, on by default; `push_global_chat`, off by default), and who have not blocked the sender. Never to the
sender's own seats, CPU seats or empty seats. A player gets at most one chat push per game and channel every 30 seconds
(`chat_push_log`, claimed in one statement); the rest of a burst is skipped. Pushes are sent after the move commits and
never hold up the response. Players with the game open on a socket still get the push (presence is per server instance;
the app hides it instead).
Off until these Railway variables are set: `APNS_KEY_ID`, `APNS_TEAM_ID` (K2D5T4JT6T), `APNS_KEY` (the .p8 key text;
`\n` escapes are accepted). A token Apple reports as dead (410 or 400) is deleted.

## iOS client

`apps/ios/IronTide/Sources/Online`: `ServerClient.swift` (HTTPS, Keychain tokens with refresh, the WebSocket),
`OnlineService.swift` (account, lists, lobbies, sending moves), `AccountViews.swift` (Sign in with Apple, email code, account),
`OnlineViews.swift` (new game, lobby, list, banner). The bridge (`apps/ios/bridge/bridge.ts`, `serverView`) plays moves without
dice at once and queues them; the app sends them in order with a `requestId`, so a retry after a dropped connection is safe.
Debug builds use staging and Release builds production (`IRONTIDE_SERVER` in `project.yml`; `-server <url>` overrides it).
