# Game server (apps/server)

The online service for every platform: accounts, games, lobbies, chat and turn timers. Fastify 5 + Postgres 16.
Plan: "Iron Tide online: move from Game Center to our own server" (2026-12-19).

## Local

    podman run -d --name iron-tide-pg -p 5432:5432 -e POSTGRES_USER=game -e POSTGRES_PASSWORD=game \
      -e POSTGRES_DB=game_dev docker.io/library/postgres:16 && podman exec iron-tide-pg createdb -U game game_test
    pnpm --filter @game/server dev      # http://localhost:3001 (the web dev server proxies /api to it)
    pnpm --filter @game/server test     # uses game_test; TEST_DATABASE_URL=postgres://... points it at another database

Every server test file reads `TEST_DATABASE_URL` and falls back to the shared local `game_test` (`src/test-db.test.ts`
fails if a file hard-codes a database). The suite migrates the database and truncates its tables, so give each checkout or agent run its
own database (`createdb -U game game_<name>` in the container, then `TEST_DATABASE_URL=postgres://game:game@localhost:5432/game_<name>`)
and drop it afterwards. CI uses its own throwaway `game_test` service.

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
| `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_KEY`, `APPLE_TEAM_ID` | optional; turn on Sign in with Apple token revocation (see below) |
| `MODERATION_PURGE` | `on` turns on the purge of hidden chat messages' originals (see [Removing a message](#removing-a-message)); off when unset |
| `MODERATION_RETENTION_DAYS` | optional, default 90: how long a hidden message's original is kept before that purge drops it |
| `BAN_RETENTION_PURGE` | `1` turns on deleting bans 90 days (`BAN_RETENTION_DAYS`) after they end; set on staging and production |
| `REVIEW_LOGIN`, `REVIEW_LOGIN_UNTIL` | App Review demo accounts only, off unless both are set (see [App Review accounts](#app-review-accounts)) |
| `FCM_SERVICE_ACCOUNT_JSON` | optional Firebase service account JSON (or `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`) for Android push via FCM HTTP v1 |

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

- Logs carry method, path (no query string) and status only: no IPs, user agents or auth headers. Path segments that are
  secrets or personal identifiers are logged as the parameter name (`src/logpath.ts`): `/me/devices/:token`,
  `/friends/:id`, `/blocks/:id`. Game, invite, session and report ids are kept.
- Without a mail provider, mail is recorded in the `outbox` table and the log says only `[mail:outbox] recorded #<id>
  (<category>)`: never the address, subject (it can hold a sign-in code) or body.
- The client IP is used in memory for rate limiting and never stored by our code. It is Railway's `X-Real-IP` header,
  which Railway documents as the client's remote IP (`clientAddress` in `clientaddr.ts`); `req.ip` (the right-most
  X-Forwarded-For entry, `trustRailwayEdge` in `index.ts`) is only the fallback when that header is missing or isn't one
  address. On staging (19 Dec 2026) the right-most X-Forwarded-For entry was a rotating Railway-internal address, so
  keying on it put every player into a few shared buckets. Check after any Railway networking change: one client's
  `x-ratelimit-remaining` must count down 9, 8, 7 on `/auth/login`, and a client-sent `X-Real-IP` or `X-Forwarded-For`
  must not reset it.
- Sign-in (`/auth/email/start`, `/auth/email/verify`, `/auth/login`) also has a per-email limit, in memory only
  (`AUTH_EMAIL_RATE_LIMIT_PER_MIN`, default 10), so one account can't be tried from many addresses.
- Railway's edge, outside our code, records every request in the project's HTTP logs (`railway logs --http`): client
  IP, user agent, host, method, path, status, timings, byte counts, edge region and request id. Treat its `path` as if
  it includes the query string. So no route may put a token, an email address or another secret in the path or query:
  send them in the body. (`DELETE /me/devices/:token` is the one exception, kept only for app builds made before
  `DELETE /me/devices {token}`; those builds put the push token in Railway's logs at sign-out until they update.)
  Retention is Railway's, by plan; app traffic does not go through Cloudflare (DNS and Email Routing only).
- Session tokens are stored as sha256 hashes.
- Sign in with Apple refresh tokens are stored encrypted and are never returned or logged. Delivery and revocation
  errors are recorded and logged as a status or error kind only.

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
  next timer tick), finished games keep the result without the link, another player becomes host. Sign in with Apple tokens are revoked first when that is configured (below).
- Profile: `GET /me/profile` (wars + `summarize` from `packages/warbook`). Devices upload their local record once
  (`POST /me/profile/wars`, no report documents); online games are added when they finish.
- Names (`src/names.ts`): display names, handles and game names go through the engine's name filter (`filterName`,
  stricter than chat: run-together words and the longer listed terms inside a word are caught too). A new or changed
  name that fails is refused with a 400, `{error: "That name can't be used. Try a different spelling or another name.",
  code: "name_not_allowed", field: "name" | "handle" | "gameName", report: <moderation email>}` (`PATCH /me`, `POST /games`,
  `POST /lobbies`); older apps just show `error`, newer ones put focus back in the field and offer "Think this is a
  mistake? Report it" (an email the player sends to `report`). A new account whose Apple, Google or email name fails starts as "Player 1234"; generated handles
  are checked too. Stored names are never rewritten: every response, push and email that shows another player's name,
  handle or game name stars out the flagged words, and its owner sees it as stored, with `nameNeedsChange: true` on
  `/me` so the apps ask them to pick another. Chat reports emailed to the moderator keep the real handles.
- Before iOS ships this, `docs/PRIVACY.md` and the App Store privacy label must be rewritten: the server stores the
  account email, handle and the record of wars.

## Moderation: name appeals

A player whose real name (or an ordinary word) is refused by the name filter can choose "Think this is a mistake? Report
it" on the Account screen (web and iOS).

- **What the player sends.** It is an email from their own email account to `moderation@irontide1942.com`, with the
  refused name filled in. Before sending, the app says the email shows their address, includes the name, is read by a
  person, and that there is no promised reply time. With no email app set up, the link does nothing, or opens an empty
  setup screen (web), or doesn't open (iOS). The app therefore also shows the address and the text with Copy buttons.
- **Where it lands.** Cloudflare Email Routing forwards `moderation@` to John's inbox. Nothing reaches or is stored by
  the game server.
- **Granting a name.** First check that it really is a name or an ordinary word, not a disguised slur. There is no
  per-account override: a stored name the filter flags is starred out for other players and refused by `PATCH /me`.
  The only grant is a filter change in a release:
  - Add the narrowest form to `packages/engine/src/data/wordfilter.json`:
    - the full name as a phrase in `phrases` (comma-separated, ROT13, like "Royal Troon"), or
    - an ordinary word that contains a listed term in `allow`.
  - Add a test in `packages/engine/src/moderation.test.ts` (examples ROT13).
  - Run `pnpm ios:assets` and regenerate `apps/server/src/name-corpus/results.json` (see its README).
  - Merge. The server deploy applies it, because names are checked and masked on the server only, so no app update is
    needed for it to take effect.
- **Telling the player.** Reply to their email: yes (it will work after the next server release; then they save the
  name again in Account) or no (suggest a different spelling). Delete the thread once handled.
- **Not covered.** Operator display overrides (#192) hide a bad name; they don't grant one. Instant grants would need a
  per-account approved-name override that `shown()` honours (option (e) in the name filter comparison).

## Live updates (`src/realtime.ts`)

- Database triggers raise an `it_events` notification (delivered at commit) on every change to a game or its seats;
  `notifyUser()` raises account events (invites, friends). Every server instance LISTENs and forwards to its sockets,
  so any number of instances works.
- `/ws`: the client sends `{type:"auth", token}` first, then `{type:"subscribe", game}` for games it holds a seat in.
  Messages say only *what* changed (`{type:"game", id, version}`, `{type:"user", what}`); clients fetch the view over
  REST, so the per-viewer filtering stays in one place. Web: `apps/web/src/live.ts` (polls every 15 s while the socket
  is down).
- A `{type:"game", id}` with no version means "fetch this game again": it goes only to one player's devices when what
  they may see changed without the game changing (a block or unblock, `refreshUserGames`).
- Chat stays in the game state on the server: anyone holding a seat can write at any time, alliance messages are only
  sent to that alliance, and the engine's language filter runs on the server. It reaches the other players live.
- Game views never include the dice state, other powers' unrevealed breakthroughs or another power's research result.

## Chat safety (`src/safety.ts`)

`POST /games/:id/report {messageId, reason}` stores a report (`chat_reports`) and answers once it is stored, then emails
`MODERATOR_EMAIL` (default the engine's `REPORT_EMAIL`) in the background; see [Moderation](#moderation) for delivery and
what to do next. `POST /blocks` (by user id, handle, or the game and power a player holds),
`GET /blocks`, `DELETE /blocks/:id`: a blocked player's messages are left out of every game view sent to you.
`POST /blocks {game}` (no power) blocks that game's host: "Block host" in Open games and the lobby, for a public lobby
or a game you are in. A block either way with the host or ANY seated human keeps the game out of your Open games and
Find a game, and refuses joining it by id or code, taking over a CPU side and the per-power `POST /games/join`, with the
exact answer a full game gives (409 "No seat is free" / "There's no CPU seat to take over" / "No seat is available"), so
it never says who blocked whom (`safety.ts` `NO_BLOCK_IN_GAME`, `blockedWithAny`; candidate 2).

A block made while both players are already in a lobby that hasn't started removes no one. The blocker's view marks the
seat (`seats[].blockedByYou`, only the viewer's own blocks) and the apps offer Leave (no penalty). The host who blocked a
seated player can remove that seat: `POST /games/:id/remove-seat {power}` (host only, lobby only, only a player the host
has blocked; 404 otherwise, 409 once started). The seat opens; the removed player gets the user event `removed` and a
push, both saying only "You were removed from the lobby." A game that has started carries on (chat hidden for the
blocker, as before).

A player reports a message once (a second report of the same message from them gets 409). A block or unblock sends the
blocker's devices the user event `blocks` and reloads the games they have open, so their chat follows on every device
at once; if the block ended a friendship, the other player gets the usual `friends` event (nothing says it was a block).

**Reports about names and games** (`POST /games/:id/report-name {reason, note?}`, Report in Open games and the lobby):
`reason` is `player_name` (the host's name or handle), `game_name` or `game_other`; `note` is up to 300 characters. The
report goes into `chat_reports` with `target_type` and is emailed (`Iron Tide name report #<id>`) through the same
delivery and retries as chat reports. Safeguards:

- one report per reporter per target (the reported player for a name, the game otherwise; a unique index on
  `reported_id`/`game_id`, so deleting the account or game clears it); a repeat is
  409 "You've already reported this game" (or "this player's name") and stores nothing, as for a repeated chat report;
- at most 10 such reports per player per hour (429 after that), and the usual per-client request limit;
- never about your own game (400), and only for a game you can see (a public lobby, or a game you are in);
- a report hides, renames or penalises nothing by itself: a moderator reads it and decides (an override, a ban, or
  `resolve-report --dismiss`);
- the moderator sees who reported it (in the email and `show-report`); the reported player is never shown it.

## Moderation (`src/safety.ts`, `src/moderation.ts`)

There are no moderation HTTP routes and no admin accounts. Moderation is a set of operator commands in the server bundle,
run where someone already has access to the Railway project, so it adds no new way in:

    railway ssh --service server --environment production
    node server.mjs moderation <command>          # inside the container (/app/server.mjs)
    # from a checkout instead: railway run --service server --environment production -- \
    #   pnpm --filter @game/server exec tsx src/index.ts moderation <command>   (needs a DATABASE_URL reachable from your Mac)
    # against the local dev database: pnpm --filter @game/server exec tsx src/index.ts moderation <command>

| Command | Does |
| --- | --- |
| `list-reports [--all]` | open reports (or all), newest first: number, date, email state, sender and reporter handles, game, message text, reason |
| `show-report <id>` | one report in full, the sender's earlier reports and bans, and the exact `ban` and `resolve-report` commands to copy |
| `resolve-report <id> [--dismiss] [--note "..."]` | close it as actioned (or dismissed), with an optional note |
| `ban <handle\|userId> --category <harassment\|hate\|spam\|cheating\|other> [--note "..."] [--days N] [--report <id>]` | suspend a player (below); `--report` also marks that report actioned |
| `unban <handle\|userId>` | lift the ban; they can sign in to the same account again |
| `list-bans [--all]` | bans in force (or all, with lifted and expired ones) |
| `delete-account <handle\|userId> (--confirm-email <address> \| --no-email-check)` | delete an account on the player's emailed request (below); any ban stays |
| `purge-ended-bans [--days N] [--apply]` | dry run by default: bans that ended more than N days ago (default `BAN_RETENTION_DAYS`, 90); `--apply` deletes them (proposal, below) |
| `reencrypt-apple-tokens [--apply]` | dry run by default: re-encrypts Apple tokens still under `APPLE_SIGNIN_KEY_PREVIOUS` under the current key, so the previous key can be removed |
| `hide-message <gameId> <messageId> --reason <category> [--report <id>] [--operator <name>]` | remove one chat message from every player's view, from their next refresh (below); `--report` also marks that report actioned |
| `unhide-message <gameId> <messageId> [--reason <category>] [--report <id>] [--operator <name>]` | put a hidden message back, while its original is still kept |
| `list-hidden [--all]` | hidden messages, ids and dates only (read-only) |
| `show-hidden <gameId> <messageId>` | one hidden message with its original, for an appeal or a rollback (read-only) |
| `override-name user <handle\|userId> --reason <category> --operator <name> [--field name\|handle\|both] [--text "..."] [--report <id>]` | show a neutral name in place of a player's (below) |
| `override-name game <gameId> --reason <category> --operator <name> [--text "..."] [--report <id>]` | show a neutral name in place of a game's |
| `clear-override user\|game <ref> --operator <name> [--reason appeal-upheld\|mistake\|other]` | show the original again |
| `list-overrides [--all]` | overrides in force (or all, with cleared ones) |

Output carries handles, report text, reasons and dates only: never email addresses, IPs or Apple/Google subjects.

**How a report arrives.** A player reports a message in a game. The row in `chat_reports` is committed first and the
player is told it was sent. The server then emails the moderator (`Iron Tide chat report #<id>`, with the handles, the
message, the reason and the `show-report` command). Delivery is tracked per report (`notify_state`, `notify_attempts`,
`notified_at`, `last_error`):

- `sent`: the mail provider accepted it.
- `retrying`: the provider failed. The timer loop (every 15 s, under the same advisory lock as turn timers, so one
  instance does it) tries again after 1, 2, 4 ... 64 minutes. `last_error` holds only `provider status 503`, `timed out`
  or a network error code.
- `failed`: 8 attempts failed. The server logs `moderation: chat report #<id> could not be emailed to the moderator
  after 8 attempts (...)` (in Railway's logs; no message text, emails or IPs). Look at it with `list-reports`.
- `no_provider`: no real mail provider is configured (`EMAIL_PROVIDER`/`EMAIL_API_KEY` unset), so the mail only went to
  the `outbox` table and nobody was told. These are sent for real by the timer once a provider is set.
- `unknown`: reports filed before delivery was tracked; never re-sent.

**How to look at it.** `list-reports` shows every open report; `show-report <id>` shows one with the sender's history.
Check `list-reports` now and then even with email working, and always after a `could not be emailed` log line.

**How to ban.** `ban <handle> --category <...> [--note "..."] --report <id>`. In one transaction it records the ban, blocks every sign-in
identity the account has (its Apple and Google subjects, its emailed-code addresses and its verified email; each kept
only as `sha256("iron-tide-ban:<provider>:<subject>")`, see below), hands their
seats over exactly as account deletion does (lobbies they host are cancelled, other lobby seats open, the CPU takes their
powers in running games and their turn passes at the next timer tick, another player becomes host), and deletes their
sessions (so their push devices go too). Finished games keep their record. After that:

- signing in as that account, or with any blocked identity (including a new account made with the same Apple ID,
  Google account or verified address), is refused with 403 "This account has been suspended for breaking the Iron Tide
  community rules. To ask about it or have the account deleted, email support@irontide1942.com.";
- any session that somehow survived is rejected where sessions are checked (`sessionFromToken`, `refreshSession`).

A ban with `--days` runs out by itself. `unban` lifts it; their old seats stay with the CPU.

**Deleting a banned player's account.** A banned player can't sign in, so they can't use `DELETE /me`. They ask by email
(support@irontide1942.com, named in the suspension message), and the operator runs `delete-account <handle> --confirm-email <the address the request came from>`.
The command checks that address against the account's email and its sign-in identities' emails without printing them,
and refuses if it doesn't match. If the account only has an Apple relay address or none, verify the request another way
(for example, reply to the relay address and wait for the answer) and use `--no-email-check`. It is the same deletion as
`DELETE /me` (Apple tokens revoked first when configured; see account deletion above). The ban stays in force: its
`user_id` and `handle` are cleared, and what is left is the reason, the dates, the linked report number and the hashed
identities, so the same Apple ID, Google account or verified address is still refused. Chat reports keep their text, as
for any deleted account, without the link to the person.

Why hashes: a ban has to outlive the account it was made for, or deleting the account would undo it. Keeping only a
sha256 of each identity means `ban_identities` holds no readable Apple or Google id or address. The hash is unkeyed (no
extra secret to manage), so someone with database access who already knows an address can check whether it is banned;
Apple and Google subjects are opaque ids that can't be guessed. A ban keeps a reason **category** (harassment, hate,
spam, cheating, other); details go in the optional note, which is cleared with the handle when the account is deleted.
Write notes without personal data.

**Proposals in draft (not live until John approves):**

- *Deleting from the sign-in screen.* `POST /auth/delete-suspended {provider: apple|google|email, idToken+nonce | email+code}`.
  A suspended player proves the suspended identity the same way as signing in and the account is deleted at once
  (`DELETE /me`'s deletion, Apple tokens revoked first). It issues no session or token, works only for accounts with a
  ban in force (409 otherwise), never creates or links an account (404 for an unknown identity), requires the nonce for
  Apple/Google, is rate-limited like sign-in, and logs only `moderation: a suspended account was deleted at the player's
  request (sign-in: apple)`. Refused sign-ins carry `suspended: true` next to `error`, so the apps can offer the button.
  Each Apple or Google ID token works once here (`used_id_tokens`, a sha256 until the token expires); one deletion runs
  per account at a time (advisory lock), and the deletion is one transaction. Screens: web `Suspended.tsx`, iOS
  `SuspendedViews.swift`, with the same copy.
- *Retention of ended bans.* With `BAN_RETENTION_PURGE=1` (set on staging and production since 19 Dec 2026, when John approved the 90 days) the timer deletes bans that were lifted or
  expired more than `BAN_RETENTION_DAYS` (default 90) days ago: the row, its hashed identities, handle, category and
  note. Bans in force are never deleted. Without the flag only the operator can run it (`purge-ended-bans --apply`).

Options considered for this, and why the operator command was chosen: letting a banned identity sign in to a restricted
"delete my account" session would mean a second kind of session that every route must refuse, so one missed check gives
a banned player access again; it would also confirm to anyone holding the identity that the account exists and is banned.
An emailed request alone needs someone to act on it anyway. The command keeps the ban check in sign-in absolute, adds no
route, and runs only where Railway access already exists.

### Removing a message

`show-report <id>` prints the exact `hide-message` command for the reported message (game id and message number).
`hide-message` takes the game's lock like a move, replaces the message's text with `[message removed by a moderator]`
and adds `removed: true`, in the game state and in every undo snapshot, and bumps the game's version, so every open
game refreshes over `/ws`. The message keeps its slot (id, sender, channel, round, time), so the thread still reads in
order. The game doesn't move: no turn, deadline, undo depth or game log change. Blocked-sender and alliance filtering
apply to the placeholder as to any message. A chat push for it that has not gone out yet is not sent. A removed
message can't be reported again.

- `--reason` is a category: `harassment`, `hate`, `sexual`, `violence`, `threat`, `personal-info`, `spam`, `cheating`,
  `other` (for `unhide-message`: `appeal-upheld`, `mistake`, `other`, default `other`). No free text, so no personal
  data lands in the audit.
- `--operator` says who ran it. Without it the OS user is used, except a container's `root` or `node`, where the
  command refuses: inside `railway ssh` always pass `--operator`. It is an **asserted label, not an authenticated
  identity**: anyone with shell access to the Railway project can type any name. The audit is only as trustworthy as
  Railway's access control (who is a member of the project), and is not proof of who acted. To cross-check an entry,
  compare its time with who had access then, and with Railway's own record of the session, if it keeps one: whether
  Railway records `railway ssh` / `railway run` sessions in an audit log for our plan is **not verified**.
- Every hide and unhide is a row in `moderation_actions` (action, operator, time, game and message ids, category,
  report). The command's output and the server logs carry ids only, never the message, handles or the operator.
- The original text is kept only in `hidden_messages`, for an appeal. `unhide-message` puts it back in the game and
  deletes that copy. (The report, if there was one, keeps its own copy in `chat_reports`, as before, and so does the
  report email.)
- `list-hidden [--all]` lists hidden messages (game id, message number, date, sender power, channel, action, category,
  report, and what retention will do), without text. `show-hidden <gameId> <messageId>` shows one with its original and
  every action on it. Both only read.
- Retention: the original is kept until it is purged. The purge is off unless `MODERATION_PURGE=on`, which is set on staging and production (approved 19 Dec 2026, 90 days); with it, the
  timer drops originals hidden more than `MODERATION_RETENTION_DAYS` (default 90) days ago, leaving the row (ids,
  sender power, channel, dates) with no text; it logs only a count. A purged message can no longer be restored. While
  the purge is off, originals stay until it is turned on.
- **When it leaves each screen.** The server stops serving the text at once. Each device drops it on its next refresh
  of the game, which normally follows the live event straight away. What was measured (synthetic tests with a mock
  transport, `chat-moderation.test.ts` and `apps/web/src/moderation-remote.test.ts`):
  - A device with nothing in flight: on the live event (or, with the socket down, the next 15 s poll on the web).
  - A device whose move is in flight: when that move is answered, if the answer already includes the hide. If the
    move reached the server before the hide, neither app re-checks yet (both drop a live event that arrives while a
    move is in flight), so the text stays until the next game event (or, on the web with the socket down, the next
    15 s poll), or until the game is reopened.
  - A device whose move is **stalled or offline**: the original text **stays on that device** until it reconnects and
    its queue is acknowledged (iOS: after the player taps Retry; web: the next poll or live event after it is back
    online). It is never sent again from the server, and other connected devices show the placeholder on their next
    refresh. Pushes already delivered to a phone can't be recalled.
- Moves are not refused because of a hide. Neither app pins a move to a game version (web sends `{action}`, iOS
  `{action, requestId}`), so the version bump can't make the server refuse one. A caller that does send `version` and
  gets "The game has moved on; refreshing" fetches the game and sends the move again; a retry with the same
  `requestId` is applied once (the request id is checked before the version).

**Appeal.** A player whose message was removed asks by email (support@irontide1942.com or moderation@irontide1942.com),
naming the game and roughly when. The operator:

1. finds it with `list-hidden` (or `show-report <id>` if it was reported), then `show-hidden <gameId> <messageId>` to
   read the original and the earlier actions;
2. decides against the community rules, ideally someone other than whoever hid it;
3. to restore: `unhide-message <gameId> <messageId> --reason appeal-upheld --operator <name>`. To keep it hidden: do
   nothing to the game, and reply to the player.

Each unhide adds a `moderation_actions` row (`unhide_message`, the operator label, time, ids, category). Keeping it
hidden adds no row: note the decision in the reply. Time limit: an appeal can restore the message only while its
original is kept, which is until the purge drops it (`MODERATION_RETENTION_DAYS` after the hide, once
`MODERATION_PURGE=on`; indefinitely while it is off). After that the decision can still be reviewed from the action
rows and any report, but the text is gone.

**Rollback (before reverting this feature).** Reverting the code does not bring hidden messages back: their placeholders
are written into the game states and undo snapshots. So, before reverting:

1. `list-hidden` to list every hidden message whose original is still kept;
2. decide each one (a removal that was right can stay a placeholder: the old code shows it as ordinary text);
3. `unhide-message <gameId> <messageId> --reason other --operator <name>` for each to restore, then `list-hidden` again;
4. revert. Migration 12 is additive (two new tables) and can stay; the old code never reads them.

Messages whose original was already purged (`list-hidden --all` shows them as "original purged") can't be restored by
anyone: they stay as placeholders after the revert. If the tables are later dropped by hand, export `list-hidden --all`
first, as that is the only record of which slots were moderated.
**Neutral names instead of objectionable ones** (`src/name-overrides.ts`). For an offensive player name, handle or game name the
first step is `override-name`, not a ban, a cancelled lobby or a deletion: it changes only what is shown and is fully
reversible. `override-name user @handle --reason offensive --operator john` shows "Player 4821" and the handle
"@player-4821" (`--field name` or `handle` covers only one; `--text` picks the words); `override-name game <id> ...`
shows "Open war". Reason categories: offensive, hate, sexual, harassment, impersonation, personal-info, spam, other.

- Nothing is renamed. `users.name`, `users.handle` and `games.name` keep the original; the override in force is in
  `name_overrides` (with who, when, why and the report) and copied to `users.shown_name`/`shown_handle` and
  `games.shown_name`, which every output reads: game views and seats, Your games, Open games, invitations, friends,
  handle search, the blocked list, and push and email text (turns, the end of a war, invitations, friend requests).
- Handles stay unique: the player keeps their handle (nobody else can take it, and search by it still finds them, shown
  neutrally); the shown handle has a hyphen, which a real handle can't, so it is never taken, reserved or found.
- The player is told: `/me` returns `nameOverride` (what is covered and shown, since when; never the operator) and
  both apps say so in Account, asking for a new name. Saving a new name (and handle, if both are covered) that passes the
  language filter clears the override (`cleared_by 'player'`); one the filter catches leaves it in force.
- `clear-override` shows the original again (through the name filter's output masking once #188 lands, so a stored
  name that still fails it shows starred out to others, and its owner is asked for a new one). Every set and clear is a
  `moderation_actions` row: the target's uuid, a category, the operator's name and the time.
- What these rows hold: `name_overrides` and `moderation_actions` keep the target's user or game uuid (no foreign key)
  and the operator's name. While the account or game exists, the uuid identifies that account (a game uuid leads to its
  players through `seats`); the rows stay after deletion, when the uuid no longer matches a row. Neither is purged yet.
  Only people with Railway access read them, through these commands; no HTTP route returns them.
- One override per target at a time; clear before setting another. Output shows the neutral text and ids, never the
  original name. Open screens refresh (the games' versions bump and the players get a live event).

## Friends, lobbies and Find a game (`src/lobby.ts`)

**Other players are per-viewer references, not account ids** (`src/refs.ts`, candidate 2). Game views (`seats[].userId`,
`hostId`), friends, handle search and `GET /blocks` carry `viewerRef(viewer, player)`: `p_` and 24 hex characters of a
sha256 over both ids, the same for that viewer every time, different for every other viewer. The viewer's own id comes
back as it is (their seats, `hostId` when they host), so the apps' checks ("is this me", "am I the host", "is this the
same person", "is this my friend") are unchanged. `POST /friends/:id/accept`, `DELETE /friends/:id`,
`POST /games/:id/invites {userId}`, `POST /lobbies {invite: [...]}` and `DELETE /blocks/:id` resolve the reference
among the viewer's own rows only (and still take an account id the caller already has there).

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
- `POST /games/:id/undo` takes an optional `{requestId}` too (kept in `action_requests` as `undo:<id>`): a retry with the
  same id undoes once and gets the current view, even if the turn has passed or nothing is left to undo since. Two undos
  with different ids undo twice. A refused undo does not use up its id. Without a body (older clients) undo works as before.
- A phase advance (`endPhase`, and `research`, which leaves the research phase) may carry `expect: {phase, round, active}`,
  where the game was when the player pressed it. If the game has already left that phase (a double click, a second tap
  under a new request id) the advance is a no-op and the answer is the current view, not an error; only the fields sent
  are compared, and only for a player who holds a seat. Without `expect` (older clients) it is applied as before. Buys and
  every other action ignore `expect`, so pressing + three times still buys three. `staleAdvance` in `games.ts`; web
  `remote.ts` and the iOS bridge send it.

## Push notifications (`src/push.ts`)

Native apps register their push token with `POST /me/devices {token, env, platform}` after sign-in and forget it with
`DELETE /me/devices {token}` at sign-out (the older `DELETE /me/devices/:token` still works for installed iOS builds; its
token is redacted in the log). `platform` is `ios` (the default: an APNs token, `env` `sandbox` for Xcode builds and
`production` for TestFlight and the App Store) or `android` (an FCM registration token, kept as sent). Tokens belong to a session, so signing out, a ban and account deletion forget the device. A push goes only to devices whose session can still be refreshed: a device whose sign-in has expired gets nothing, and its token is kept (not deleted) until it registers again after a new sign-in (candidate 2). The server
pushes "your turn", "the war is over", game invitations and friend requests, with a title and one line only.

Chat pushes (`kind: "chat"`, `games.ts` `notifyChat`) carry the sender's power and the message text: title
"Germany · Team chat · <game>" (the game name is left out if the title would pass 60 characters), body the text after
the engine's language filter, cut to 180 characters. `thread-id` (iOS) / `tag` (Android) and `game` carry the game id, so
notifications group cleanly and a tap opens the game; both apps drop a foreground chat push about the game already on screen. A message is pushed only to players who
may read it (alliance messages to that alliance, the same rule as the game view), who turned that channel on
(`push_team_chat`, on by default; `push_global_chat`, off by default), and who have not blocked the sender. Never to the
sender's own seats, CPU seats or empty seats. A player gets at most one chat push per game and channel every 30 seconds
(`chat_push_log`, claimed in one statement); the rest of a burst is skipped. Pushes are sent after the move commits and
never hold up the response. Players with the game open on a socket still get the push (presence is per server instance;
the app hides it instead).
APNs is off until these Railway variables are set: `APNS_KEY_ID`, `APNS_TEAM_ID` (K2D5T4JT6T), `APNS_KEY` (the .p8 key text;
`\n` escapes are accepted). FCM HTTP v1 is off until `FCM_SERVICE_ACCOUNT_JSON` (or `FCM_PROJECT_ID` + `FCM_CLIENT_EMAIL` +
`FCM_PRIVATE_KEY`) is set. Dead tokens confirmed by Apple (410/400) or Google (`UNREGISTERED` / `SENDER_ID_MISMATCH` / invalid
registration token) are deleted automatically.

## Sign in with Apple token revocation (`src/apple.ts`)

Apple expects an app with Sign in with Apple to revoke the person's tokens when they delete their account. At sign-in
both apps send Apple's one-time `authorizationCode` with the identity token (iOS from `ASAuthorizationAppleIDCredential`,
the web from the Apple JS `authorization.code`, plus its redirect URI). When configured, the server exchanges the code at
`https://appleid.apple.com/auth/token` (in the background; sign-in never waits on or fails because of it) and keeps the
refresh token in `apple_tokens`, encrypted with AES-256-GCM under a key derived from `APPLE_SIGNIN_KEY`, with the
audience it came from (`client_id`: the bundle id for iOS sign-ins, `APPLE_SERVICE_ID` for web ones). It is never
returned by an API or logged. `DELETE /me` calls `https://appleid.apple.com/auth/revoke` before deleting. If Apple fails,
the account is deleted anyway and the token moves to `apple_revocations` (no link to the person), which the timer retries
with backoff; after 8 attempts the token is dropped and `apple: gave up revoking ...` is logged.

Off until these Railway variables are set; without them nothing is exchanged, stored or revoked and deletion is as before:

| Variable | Value |
| --- | --- |
| `APPLE_SIGNIN_KEY_ID` | the Key ID of a **Sign in with Apple** key (a separate key from the APNs one) |
| `APPLE_SIGNIN_KEY` | that key's .p8 text (`\n` escapes are accepted) |
| `APPLE_TEAM_ID` | the team id (K2D5T4JT6T); falls back to `APNS_TEAM_ID` |
| `APPLE_SIGNIN_KEY_ID_PREVIOUS`, `APPLE_SIGNIN_KEY_PREVIOUS` | optional, only during a key rotation (below) |
| `APPLE_BUNDLE_ID`, `APPLE_SERVICE_ID` | already set for sign-in; they are the two `client_id`s |

To turn it on, John creates the key in Apple Developer: Certificates, Identifiers & Profiles, Keys, +, name it, tick
**Sign in with Apple**, Configure, choose the primary App ID `com.johntyler.irontide` (the Services ID is grouped under
it), Save, Register, download the .p8 once, and note the Key ID. Then set the variables above.

**Accounts from before it was configured.** A token is stored only when a sign-in's code is exchanged, which happens only
while the variables are set (Apple's codes are single-use and expire after five minutes, so codes sent earlier can't be
exchanged later). An account that last signed in with Apple before configuration has no stored token: deleting it makes
no Apple call and nothing is revoked. It becomes revocable the next time that player signs in with Apple. The same goes
for a sign-in whose exchange failed (logged as `apple: sign-in code exchange failed (...)`).

**Rotating the key.** Each stored token is tagged with the Key ID it was encrypted under (`key_id`). The encryption key
is derived (HKDF-SHA256) from the .p8 text, so if `APPLE_SIGNIN_KEY` is simply replaced, tokens stored under the old key
can't be decrypted: at deletion they are dropped without revoking, with the log line `apple: a stored token could not
be decrypted ...`, and the account is still deleted. To rotate without losing them:

1. Create the new Sign in with Apple key in Apple Developer (keep the old one active for now).
2. Set `APPLE_SIGNIN_KEY_ID_PREVIOUS` and `APPLE_SIGNIN_KEY_PREVIOUS` to the old Key ID and .p8 text, and
   `APPLE_SIGNIN_KEY_ID` / `APPLE_SIGNIN_KEY` to the new pair. The old pair is then only used to decrypt; every Apple call
   (code exchange, revocation) is signed with the new key, so revoking the old key at Apple doesn't stop this.
3. Each player's token is re-encrypted under the new key the next time they sign in with Apple. Keep the previous pair set
   for as long as old tokens matter (tokens of players who never sign in again stay under the old key). Removing it
   drops the old tokens as above.

Only one previous key is supported. Rotating again moves the middle key into `..._PREVIOUS`, and tokens still under the
oldest key (players who haven't signed in since the first rotation) become unreadable, as above.

## iOS client

`apps/ios/IronTide/Sources/Online`: `ServerClient.swift` (HTTPS, Keychain tokens with refresh, the WebSocket),
`OnlineService.swift` (account, lists, lobbies, sending moves), `AccountViews.swift` (Sign in with Apple, email code, account),
`OnlineViews.swift` (new game, lobby, list, banner). The bridge (`packages/bridge/src/bridge.ts`, `serverView`) plays moves without
dice at once and queues them; the app sends them in order with a `requestId`, so a retry after a dropped connection is safe.
Debug builds use staging and Release builds production (`IRONTIDE_SERVER` in `project.yml`; `-server <url>` overrides it).

## App Review accounts

Beta App Review and App Review need to reach online play, but email codes go to the player's inbox. Two variables give
reviewers demo accounts (`reviewlogin.ts`); without both, nothing changes:

| Variable | Value |
| --- | --- |
| `REVIEW_LOGIN` | a secret, set by John: `review1@irontide1942.com=<6 digits>;review2@irontide1942.com=<6 digits>` |
| `REVIEW_LOGIN_UNTIL` | an ISO date, e.g. `2027-01-31`; after it the accounts stop working |

- Only `@irontide1942.com` addresses and 6-digit codes are accepted (both apps' code fields take exactly 6 digits).
- Such an address gets no email: `/auth/email/start` answers as usual without sending, and `/auth/email/verify`
  takes the fixed code. Five wrong codes in an hour lock that account for the rest of the hour, in memory.
- The logs say only `auth: review account sign-in requested` / `signed in`, never the address or the code.
- Give the addresses and codes to Apple in App Store Connect (Test Information, Sign-in information), and remove both
  variables once review is done. The accounts can then be deleted from the app like any other.
