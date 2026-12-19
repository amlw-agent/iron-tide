# Iron Tide privacy policy

Last updated: 2026-12-19

Iron Tide is a board game. Playing solo or hotseat needs no account. Online play uses a server we run on Railway so that
the same games, friends and record work on iPhone, iPad and the web. This page says what that server keeps, why, how long,
and which outside services handle it.

## If you play online (with an account)

- **Your account.** When you sign in with Apple, Google (on the web) or an emailed code we keep: your email address (with
  Sign in with Apple you can hide it, and we then get a private relay address from Apple), the account id Apple or Google
  gives us for you, your name (at first the name Apple or Google shares, or the part of your email before the @; you can
  change it), a handle such as `@ann_1234`, an avatar, whether you want turn emails, and which chat notifications you want.
  We never see your Apple or Google password. Accounts made before these sign-in options keep a hashed password.
- **Signed-in devices.** For each sign-in we keep the platform (iOS or web), the kind of device ("iPhone", "iPad",
  "Browser" or "Mobile browser"), when it started and when it was last used, and hashed copies of its sign-in tokens. On
  the web your account panel lists these and can sign them out.
- **Push token.** If you allow notifications on iPhone or iPad, we store the push token Apple gives your device, linked to
  your account and that sign-in. It is used only to send your notifications through Apple's push service.
- **Your games.** The games you play online, their moves and their chat are kept on the server so you can carry on from any
  device. Other players in a game see your name, handle and messages. Other powers' research is not sent to your device
  until the rules reveal it.
- **Notifications.** Turn and end-of-war notifications and emails contain the game's name and the power whose turn it is
  or the winner. Invitations contain the game's name and the inviting player's name, and friend requests contain the other
  player's name and handle (as do invitation emails). On iPhone and iPad you can also be notified when someone writes in
  an online game: these notifications contain the sender's power (for example "Germany"), the channel, the game's name and
  the message text (up to 180 characters). You choose them per channel under **Account > Notifications**: team chat (your
  alliance) is on by default, global chat (everyone at the table) is off by default. You are never notified of messages you are not allowed to read or of messages from players you have blocked.
  Whether the text shows on your lock screen follows your phone's notification preview setting (Settings > Notifications >
  Show Previews).
- **Finding players.** Anyone signed in who types your exact handle sees your name and avatar. Friends see whether you are
  online; that is worked out live and not stored. A game you create is invite only unless you switch Public on. If you
  open or join a public game, anyone signed in (except players you have blocked or who have blocked you) sees it under
  Open games: the game's name and settings, and the handles of its host and of the players who have joined. Find a game
  always uses public games: it seats you in one that is waiting or opens one with you as host, so your game and your
  handle appear under Open games in the same way, as the app tells you next to the Find a game button. A game leaves
  Open games when it starts, when every seat is taken, or when its time for joining runs out (24 hours after it was
  opened); after that only players with its invite code or an invitation can join it.
- **Friends and blocks.** Who you are friends with, friend requests, game invitations, and the players you have blocked.
  Blocking someone hides their chat from you on every device, ends any friendship, and stops them finding you by handle,
  sending you friend requests or joining games you host (and you theirs).
- **Reports.** If you report a chat message, we store the message, who sent it, the game, your reason and the time, and
  email the report (your handle, the sender's handle and power, the game's name, the message and your reason) to
  moderation@irontide1942.com. You can also block the player.
- **Inviting someone by email.** The host of a game can ask the server to email an invitation to any address. The
  email contains the host's name, the game's name and a link to join. The address is used only to send that invitation:
  it goes to our email provider (Resend) and the server does not store it (except when email delivery isn't set up; see "How long we keep things").
- **Your record.** Finished online wars are added to your profile. When you first sign in, the wars already on your device
  (results only, not the report documents) are copied to your account once.
- **IP addresses and request logs.** The server uses your IP address in memory to limit how many requests one address can
  make. Our server code does not write it to the database or to its own logs, which record only the request method, path
  and result. Separately, our hosting provider, Railway, records every request that reaches the server in our project's
  request logs: your IP address, your browser's or app's user agent, the address requested (path), the result, timing
  and size. Railway keeps these logs under its own retention policy for our plan (see Railway below).

## Gameplay data (on by default)

To balance the game and improve the CPU, we record the games played: the game's seed and settings, each move with its round,
phase and power, which powers were human or CPU, and the result. Online games are recorded on the server as they are
played, including how far into the turn each move was made and which moves were undone. A finished solo game is uploaded
once when it ends, with the platform (iOS or web) and the app version. Chat is never included.

Moves are stored under a random gameplay id, not your name, email or account id. While your account exists, the server can
still connect this data to your account (through the gameplay id, and for online games through the game itself). If you
are signed out, a solo game is uploaded with a random install id that the app makes and keeps on your device; it is not
connected to an account.

Signed-in players can turn this off under **Account > Share gameplay data** (on iPhone and iPad, Online > Account; on the
web, your account panel). Your moves in online games are then no longer recorded, though the game itself (its settings,
the CPU's moves, other sharing players' moves and the result) still is. The device you turn it off on also stops
uploading solo games while you are signed out. There is no switch for players who have never signed in. Gameplay data has
no expiry date, and it is not removed when you delete your account.

## How long we keep things

- Your account and the data tied to it: until you delete your account (some things stay after that; see below).
- Sign-ins: removed when you sign out of that device or delete your account. A sign-in stops working after 60 days without
  use, but its record is kept until one of those happens.
- Push tokens: removed when you sign out on that device, when Apple says the token no longer works, or when you delete your
  account.
- Emailed sign-in codes: a code works for 10 minutes and 5 tries. We keep a hashed copy of the latest code for your address
  until you use it, until you delete an account with that address, or until a new code replaces it.
- Chat reports: kept, including after either player deletes their account (see below).
- Emails: when email delivery is set up, the server sends each email through Resend and keeps no copy. When email
  delivery isn't set up, emails are recorded in a server table (recipient, subject and text) instead of being sent. Those
  records are deleted when the account with that address is deleted; records for addresses with no account (such as an
  emailed invitation) have no deletion step. Resend keeps sent email and its logs for 30 days under its published policy.
- Database backups: our host keeps daily backups for 6 days, weekly backups for 27 days and monthly backups for 89 days, so
  deleted data can remain in a backup for up to 89 days until that backup expires.

## Deleting your data

**Account > Delete account** deletes your account at once: your email, name, handle, avatar and settings, your sign-ins and
push tokens, friends and friend requests, game invitations, blocks (yours and other players' blocks of you), and your
record of wars, and any recorded emails to your address. Lobbies you host are cancelled, and your seat in other lobbies opens up again.

Some things stay:

- In games still being played, the CPU takes over your side. Those games, and finished games, keep their positions and
  results, without the link to you.
- Chat messages you sent stay in those games, shown under your power, and other players there can still read them. Your
  name and handle are no longer shown with them.
- The names of games you created that have started stay, and another player in the game, if there is one, becomes host.
- Chat reports you made, or that were made about your messages, keep the message text and reason, without the link to your
  account.
- Emails already sent (turn emails, invitations, and report emails to the moderator) stay in the recipients' mailboxes.
- Gameplay data stays under its random id, with no account left to connect it to.
- Backups keep the deleted data until they expire, for up to 89 days.

Deleting the app removes the games, settings and profile it stored on your device.

## Services we use

No ads, no advertising identifiers, no trackers, no third-party analytics, and no selling of data. We share data only with
these services, which handle it for us:

- **Railway:** hosts the server and its database, so everything the server keeps is stored there. Its network edge also
  records each request's IP address, user agent and path in our project's request logs, kept under Railway's own
  retention policy.
- **Resend:** sends our emails (sign-in codes, turn and invitation emails, and chat reports to the moderator) from
  mail.irontide1942.com. Resend's published policy is to keep sent email and its logs for 30 days
  (https://resend.com/security).
- **Cloudflare:** runs the domain's DNS (it does not carry the game's web or app traffic) and forwards email sent to support@irontide1942.com and moderation@irontide1942.com,
  including chat reports, to our inbox.
- **Apple:** Sign in with Apple, and push notifications (Apple's push service receives each notification's text).
- **Google:** Sign in with Google, on the web only.

The iOS app includes no third-party SDKs. On the web, the sign-in screen loads Google's sign-in script from Google when Google
sign-in is offered, and Apple's sign-in script from Apple when you choose Sign in with Apple.

## On your device

Solo games, settings and your profile (your finished wars and the war reports of your last five) are stored on your device.
A war report leaves your device only if you choose Share and pick where it goes. Your sign-in is kept in the iPhone or iPad
Keychain, or in your browser's storage on the web.

## TestFlight

If you join the beta through TestFlight, Apple handles your Apple ID, installation and any feedback or crash reports you
choose to send. See Apple's privacy policy: https://www.apple.com/legal/privacy/

## Children

The app is not directed at children under 13, and we do not knowingly create accounts for them. The app does not check ages.

Questions or requests: email support@irontide1942.com. You can also open an issue at
https://github.com/johntylernyc/iron-tide/issues, but issues are public, so use email for anything personal.
This policy is published at https://irontide1942.com/privacy.

## Changes

- 2026-12-19: Says plainly that push tokens and the random install id are stored, and that platform and app version are
  kept with gameplay data. Says who can turn gameplay sharing off. Lists what deletion removes and what stays, how long
  things are kept (including backups), and the services we use. Describes what happens to a chat report, replacing an
  earlier statement about review times and removing players. Describes email invitations to any address and when
  emails are recorded on the server.
- 2026-12-19 (later): Says that our hosting provider's request logs record each request's IP address, user agent and
  path, that Cloudflare does not carry the game's traffic, and gives Resend's published 30-day email and log retention.
