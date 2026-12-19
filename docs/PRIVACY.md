# Iron Tide privacy policy

Last updated: 2026-12-19

Iron Tide is a board game. Playing solo or hotseat needs no account. Online play uses a server we run on Railway so that
the same games, friends and record work on iPhone, iPad, Android and the web. This page says what that server keeps, why, how long,
and which outside services handle it.

## If you play online (with an account)

- **Your account.** When you sign in with Apple, Google (on Android or the web) or an emailed code we keep: your email address (with
  Sign in with Apple you can hide it, and we then get a private relay address from Apple), the account id Apple or Google
  gives us for you, your name (at first the name Apple or Google shares, or the part of your email before the @; you can
  change it), a handle such as `@ann_1234`, an avatar, whether you want turn emails, and which chat notifications you want.
  We never see your Apple or Google password. Accounts made before these sign-in options keep a hashed password.
- **Names.** Display names, handles and game names go through the same word filter as chat. A new or changed name it
  flags is refused. If the name Apple, Google or your email gives a new account is flagged, the account starts as
  "Player" and four digits instead. A name stored before the filter flagged it is not changed: you still see it as you
  stored it, with a request to choose another, and everyone else (in games, lists, Open games, notifications and emails
  to other players) sees the flagged words starred out. If the filter refuses a name you think is fine, "Think this is a
  mistake? Report it" opens an email for you to send to moderation@irontide1942.com, with the refused name in it; the
  app sends nothing itself.
- **Neutral names from a moderator.** If a name, handle or game name is offensive, a moderator can show a neutral one
  instead (such as "Player 4821" and "@player-4821", or "Open war"). Your own name and handle are not changed or freed:
  we keep them, show the neutral text to everyone, tell you in Account, and lift it when you pick a new name that passes
  the filter (or when we clear it). We keep a record of each override and its clearing: the account's or game's id, the
  neutral text, a reason category, the moderator's name and the dates. These records have no link that is removed when
  the account or game is deleted, so they stay after it (holding an id that then matches nothing), and have no deletion
  step.
- **Signed-in devices.** For each sign-in we keep the platform (iOS, Android or web), the kind of device ("iPhone", "iPad",
  the Android phone or tablet's maker and model, "Browser" or "Mobile browser"), when it started and when it was last used, and hashed copies of its sign-in tokens. On
  the web your account panel lists these and can sign them out.
- **Push token.** If you allow notifications on iPhone, iPad or Android, we store the push token Apple (APNs) or Google
  (Firebase Cloud Messaging) gives your device, linked to your account and that sign-in. It is used only to send your
  notifications through Apple's or Google's push service.
- **Your games.** The games you play online, their moves and their chat are kept on the server so you can carry on from any
  device. Other players in a game see your name and handle (filtered, see "Names") and your messages. They don't see your
  account's id: each player gets a different reference for you instead, which the server makes from your id and theirs
  and which can't be turned back into it (the same goes for friends lists, handle search and the blocked list). Chat keeps the newest 400 messages of each game. Other powers' research is not sent to your device until the
  rules reveal it.
- **Removed messages.** A moderator can remove a single chat message. Everyone then sees "[message removed by a
  moderator]" in its place, on their next refresh of the game, and a chat notification for it that has not gone out yet
  is not sent. We keep the original text, the sender's power, the channel and the time, apart from the game, so the
  removal can be appealed and undone. We also record each removal and restore: the game and message number, a reason
  category, the report it followed, the time and the moderator's name (never the message text). The original is deleted
  90 days after the removal (after that the removal can no longer be undone), or earlier if the message is restored or
  the game is deleted. A device that is offline when a message is
  removed keeps showing the old text until it reconnects and its unsent moves are answered.
- **Notifications.** Turn and end-of-war notifications and emails contain the game's name, the round, the power whose turn
  it is or the winner (and how the war ended), and a link; turn emails also give the deadline, a reminder before it and a
  note if your turn was passed. Other players' names and game names in notifications are filtered as described under
  "Names". Invitations contain the game's name and the inviting player's name, and friend requests contain the other
  player's name and handle (as do invitation emails). On iPhone, iPad and Android you can also be notified when someone writes in
  an online game: these notifications contain the sender's power (for example "Germany"), the channel, the game's name
  (left out when the title would be too long) and the message text with offensive words starred out (up to 180
  characters). You choose them per channel under **Account > Notifications**: team chat (your
  alliance) is on by default, global chat (everyone at the table) is off by default. You are never notified of messages you are not allowed to read or of messages from players you have blocked.
  Whether the text shows on your lock screen follows your phone's notification preview setting (Settings > Notifications >
  Show Previews).
- **Finding players.** Anyone signed in who types your exact handle sees your name and avatar. Friends, and players with
  a friend request to or from you, see whether you are online; that is worked out live and not stored. A game you create
  is invite only unless you switch Public on. If you open or join a public game, anyone signed in sees it under Open
  games: the game's name and settings, and the handles of its host and of the players who have joined (filtered, see
  "Names"). A game with anyone in it on either side of a block with you (its host, or any player who has joined, whoever
  blocked whom) is not shown to you, is not offered to you by Find a game, and can't be joined by you, by its id or its
  invite code; the answer is the same as for a game that is full, so it doesn't say who blocked whom. Find a game
  always uses public games: it seats you in one that is waiting or opens one with you as host, so your game and your
  handle appear under Open games in the same way, as the app tells you next to the Find a game button. A game leaves
  Open games when it starts, when every seat is taken, or when its time for joining runs out (24 hours after it was
  opened); after that only players with its invite code or an invitation can join it. A public game that was started with
  sides held by the CPU can also be joined, taking over a CPU side, by anyone who already has its game id (a random id
  that is never listed), except across a block as above.
- **Friends and blocks.** Who you are friends with, friend requests, game invitations, and the players you have blocked.
  Blocking someone (from a chat message, or as the host of a game in Open games or a lobby, on iPhone, iPad or the web)
  hides their chat from you on every device, ends any friendship, stops either of you finding the other by handle or
  sending friend requests or invitations, and keeps either of you from joining a game the other is in, or taking over a
  CPU side in one (see "Finding players"), including games set up the older way with one seat per power. It doesn't hide your chat from them,
  and a game you are both already playing carries on. If you block someone who is already in a lobby with you, nobody is
  told: you can leave it at no cost, and if you are the host you can remove them, in which case they are told only that
  they were removed from the lobby. Your blocked players are listed under Blocked players in Account, where you can
  unblock them.
- **Reports.** You can report a chat message once. If you do, we store the message, who sent it, the game, your reason
  and the time, and email the report (its number, your handle, the sender's handle, the game's name and id, the message and your reason) to
  moderation@irontide1942.com. We also record whether we acted on or dismissed it, with an optional note. You can also block the player. With each report we also keep whether that email was sent:
  when it was sent, how many times sending was tried, and the last failure as a status only (such as "provider status
  503"), never the message or an address. If sending fails, the server tries again a few times over about two hours and
  then stops and flags it for us to look at. If email delivery isn't set up, the report email is kept in the server's email table, the report is
  marked as not emailed, and it is sent once delivery is set up. In Open games and a lobby you can also report a game:
  its host's name, its name, or something else about it, with an optional note. We store and email that report the same
  way (your handle, the host's name and handle or the game's name as they were reported, the game's name and id, the
  kind of report and your note). You can report each game, or each host's name, once, and send up to 10 such reports an
  hour. A report hides or changes nothing by itself; a moderator decides, and the reported player is never told who
  reported them.
- **Suspensions.** If a player breaks the community rules we may suspend their account. A suspension stores the account id,
  the handle at the time, a reason category (harassment, hate, spam, cheating or other), an optional note from us, when it
  was made, when it ends (if it has an end date) or was lifted, and the report it followed, if any. So that a suspended player can't sign straight back in with a new account, it also stores a one-way
  hash (SHA-256) of each way that account signs in: the Apple or Google account id and the verified email address. The
  hashes can be matched against a new sign-in but can't be read back as the id or address; someone who already knows an
  address could check whether it is suspended. While suspended, signing in is refused, every device is signed out, and
  lobbies they host are cancelled and in games being played the CPU takes over their side. Suspensions are made and
  lifted by us directly on the server; there is no in-app moderator role. A suspended player can delete their account
  from the sign-in screen (see "Deleting your data"). To stop the same Apple or Google confirmation being used twice for
  that, the server keeps a one-way hash (SHA-256) of each one used, never the confirmation itself, until the confirmation
  expires, and then deletes it.
- **Sign in with Apple token.** Apple asks apps that offer Sign in with Apple to cancel ("revoke") that sign-in when you
  delete your account. When you sign in with Apple, the app also passes the server a one-time code from Apple. **This is
  not switched on yet:** until we set up a Sign in with Apple key on the server, the code is ignored and nothing is
  stored. Once it is on, the server exchanges the code with Apple for a token, stores that token encrypted, linked to your
  account and to whether you signed in on iPhone/iPad or the web, and uses it only to revoke the sign-in when you delete
  your account. It is never shown to you, sent to your devices, or written to our logs. Accounts that signed in with
  Apple before it was switched on have no stored token, so nothing is revoked for them when they are deleted unless they
  sign in with Apple again after it is switched on.
- **Inviting someone by email.** The host of a game can ask the server to email an invitation to any address. The
  email contains the host's name, the game's name and a link to join. The address is used only to send that invitation:
  it goes to our email provider (Resend) and the server does not store it (except when email delivery isn't set up; see "How long we keep things").
- **Your record.** Finished online wars are added to your profile. When you first sign in, the wars already on your device
  (results only, not the report documents) are copied to your account once.
- **IP addresses and request logs.** The server uses your IP address in memory to limit how many requests one address can
  make (the Open games list is limited per signed-in account instead, with a looser per-address limit as a backstop). Sign-in is
  also limited per email address, counted in memory only and forgotten after a minute.
  Our server code does not write your IP address to the database or to its own logs, which record only the request method, path,
  result, a request number and how long it took (paths that would contain a push token or another player's account id are logged without it). Separately,
  our hosting provider, Railway, records every request that reaches the server in our project's request logs: your IP
  address, your browser's or app's user agent, the address requested (path), the result, timing and size. Railway keeps
  these logs under its own retention policy for our plan (see Railway below). We treat those logs as if they also include
  the part of the address after "?", which carries only things like a game id, an invitation code or a handle you
  searched for, never an email address or a token. iPhone and iPad builds before version 0.3.0 put the device's push token
  in the address when you sign out, so for those builds it appears in Railway's request logs; newer builds send it in the
  request body instead.

## Gameplay data

To balance the game and improve the CPU, we record games: the game's seed and settings, each move with its round, phase
and power, which powers were human or CPU, and the result. Chat is never included.

**Online games** are recorded on the server as they are played, including how far into the turn each move was made and
which moves were undone. Signed-in players can turn this off under **Account > Share gameplay data** (on iPhone and iPad,
Online > Account; on the web, your account panel). Your moves in online games are then no longer recorded, though the game
itself (its settings, the CPU's moves, other sharing players' moves and the result) still is.

**Local games (solo and hotseat)**, played on your device against the CPU or with others at the same screen, are uploaded
only if you say so. Nothing is uploaded until you choose. The first time a war ends that could be shared, the app asks
whether to share finished local games (solo and hotseat), with two equal choices, Share and Don't share, and names that
war (the power you played, the result, the round and the day). Your answer applies to that war and to wars that end later.
You can change your answer at any time with **Share finished local games** in the game's settings, on the new-game screen,
or under Account. The choice is kept on the device (or in the browser) where you make it and applies only there.

Consent is per war. A war is uploaded only if it ended while sharing was already on, or if you chose Share on that war's
own question. If you close the question without answering, nothing is sent and that war is not sent later just because
you turn sharing on with the switch or answer another war's question: it is sent only if you choose **Share this war** on
its own question (from **Choose for this war** on its finished-war panel, which names it). Only the latest unanswered war
waits: if another war ends first, the earlier one is never sent. Don't share for a war drops it for good.

A local war you share is uploaded once, after it ends, with the platform (iOS or web) and the app version. Until it has gone,
its record waits on your device in a small queue of at most five wars, kept apart from your saved game; if an upload fails,
the app tries again later, waiting longer each time, up to eight tries, and only while sharing stays on. Signed out, the
upload carries a random install id that the app makes and keeps on your device; it is not connected to an account.
Signed in, it is stored under your account's gameplay id instead (no install id is sent), and only if your account's
**Share gameplay data** is on as well: both have to be on. Signing in or out never changes the device's choice. Turning
the account's switch off also stops sharing from the device you do it on; turning it on never turns sharing on for any
device. The account screen shows when the two settings disagree.

Turning **Share finished local games** off deletes the install id from that device and empties its queue: any finished
war still waiting is dropped and never sent, even if you turn sharing on again. An upload that is already on its way at
that moment may still finish. Turning sharing back on makes a new install id, and from then on only wars that end while it
is on are shared (the new install id is made the next time a war is uploaded while you are signed out). Turning it off
does not delete games that were already uploaded.

Local games are stored under your account's random gameplay id or the device's random install id, never your name, email
or account id. Online games are stored under the game's id. While your account exists, the server can still connect this
data to you (through the gameplay id, and for online games through the game and its seats). Gameplay
data has no expiry date, and it is not removed when you delete your account.

## How long we keep things

- Your account and the data tied to it: until you delete your account (some things stay after that; see below).
- Sign-ins: removed when you sign out of that device, sign it out from your account panel, when the account is suspended,
  or when you delete your account. A sign-in stops working after 60 days without use, but its record is kept until one of
  those happens.
- Push tokens: removed when you sign out on that device (or that sign-in is removed), when Apple or Google says the token no longer
  works, or when you delete your account. Nothing is sent to a device whose sign-in has expired; its token is kept until
  one of those happens, and notifications start again if you sign in on that device.
- Emailed sign-in codes: a code works for 10 minutes and 5 tries. We keep the address and a hashed copy of the latest code
  until you use it, until a new code replaces it, or until the account whose email is that address is deleted; codes for
  addresses with no account have no deletion step.
- Chat reports: kept, with their email delivery record, including after either player deletes their account (see
  below).
- Suspensions: kept after they end or are lifted, as a record of past moderation. If the suspended account is deleted,
  the suspension stays without the account id, handle or note, keeping the category, the dates, the report number and
  the hashed sign-in ids, so the suspension still applies to those ids until it ends or is lifted. A suspension is
  deleted, with its hashed sign-in ids, 90 days after it ends or is lifted.
- Removed chat messages: the original is deleted 90 days after the removal, or earlier if the message is restored or the
  game is deleted; the records of removals and restores, and of neutral names from a moderator, have no deletion step
  (see "Removed messages" and "Neutral names from a moderator").
- Sign in with Apple token (once switched on): until you delete your account, when it is revoked and deleted. If Apple
  can't be reached at that moment, your account is still deleted and the encrypted token is kept, without any link to
  you, only so the server can retry the revocation. It is deleted once Apple confirms, or after about two hours of
  failed retries. Signing in with Apple again replaces the stored token.
- Emails: when email delivery is set up, the server sends each email through Resend and keeps no copy. When email
  delivery isn't set up, emails are recorded in a server table (recipient, subject and text) instead of being sent. Those
  records are deleted when the account with that address is deleted; records for addresses with no account (such as an
  emailed invitation, or a chat report emailed to the moderator) have no deletion step. Resend keeps sent email and its logs for 30 days under its published policy.
- Request logs at our host: Railway keeps the request logs described under "IP addresses and request logs" under its own
  retention policy for our plan.
- Database backups: our host keeps daily backups for 6 days, weekly backups for 27 days and monthly backups for 89 days, so
  deleted data can remain in a backup for up to 89 days until that backup expires.

## Deleting your data

**Account > Delete account** deletes your account at once: your email, name, handle, avatar and settings, your sign-ins and
push tokens, friends and friend requests, game invitations, blocks (yours and other players' blocks of you), and your
record of wars, and any recorded emails and sign-in codes for your account's email address. Lobbies you host are cancelled, and your seat in other lobbies opens up again.

If you signed in with Apple and the Sign in with Apple token is switched on (see above), the server asks Apple to revoke
that sign-in before deleting the account, and the token is deleted. A failure at Apple never stops the deletion.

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
- If your account was suspended, the suspension and the hashed sign-in ids stay (see "How long we keep things"); the
  moderator's note on it is deleted.
- Records of neutral names a moderator gave your account, and of removed messages you sent (the original text is kept
  with the game), stay as described above.
- Backups keep the deleted data until they expire, for up to 89 days.

A suspended player can't sign in, so instead of Account > Delete account the sign-in screen shows the suspension with
**Delete my account**. It explains what is deleted and what we keep, asks you to type DELETE, and asks you to confirm
it's you again (with Apple or Google, or with a new code sent to your email). The account is then deleted straight away,
the same way, and the screen confirms it. Deleting the account doesn't lift the suspension. If you can't confirm it's you
that way (for example you no longer have that mailbox), you can email support@irontide1942.com.

Deleting the app removes the games, settings and profile it stored on your device. On iPhone and iPad your sign-in is
kept in the Keychain, which iOS can keep after the app is deleted; the first time the app is opened after it is
installed again, it deletes that sign-in, so you sign in afresh. (Updating the app keeps your sign-in.)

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
- **Apple:** Sign in with Apple, and push notifications (Apple's push service receives each notification's text). Once
  token revocation is switched on, the server also sends Apple the one-time sign-in code (to get the token) and, when you
  delete your account, the token (to revoke it).
- **Google:** Sign in with Google, on Android and the web, and Android push notifications through Firebase Cloud
  Messaging (Google's push service receives each notification's text).

The iOS app includes no third-party SDKs. The Android app includes no ad or analytics SDKs (only AndroidX libraries and
Google's Sign in with Google and Firebase Cloud Messaging SDKs). On the web, the sign-in screen loads Google's sign-in
script from Google when Google sign-in is offered, and Apple's sign-in script from Apple when you choose Sign in with Apple.

## On your device

Solo games, settings and your profile (your finished wars and the war reports of your last five) are stored on your device.
A war report leaves your device only if you choose Share and pick where it goes. Your sign-in is kept in the iPhone or iPad
Keychain, in the app's private storage on Android (left out of Android backups), or in your browser's storage on the web. The app also notes on the device, under your account id, which version
of the community rules it has shown you, so the one-time notice about them isn't shown again; nothing is sent to us when
you close it. On the web, moves in an online game that haven't reached the server yet are kept in that browser tab
(the moves and their request numbers, never your sign-in) so they can be sent after a reload; they are forgotten once the
server has them, when you sign out or another account signs in, when the game ends or you leave it, after 24 hours, or
past 60 moves.

## TestFlight and Google Play Testing

If you join the beta through TestFlight (Apple) or Google Play Testing (Google), Apple or Google handles your store account,
installation and any feedback or crash reports you choose to send. See Apple's privacy policy (https://www.apple.com/legal/privacy/)
and Google's privacy policy (https://policies.google.com/privacy).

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
- 2026-12-19 (version 0.3.0): Local games (solo and hotseat) are no longer shared by default: the app asks first, consent
  is per war, and the switch, queue and install id are described. Adds the word filter for names, handles and game
  names; public games, Open games and Find a game, including who sees them and how blocks apply; the email delivery
  record and moderator status kept with each chat report; suspensions and what they keep (including hashed sign-in ids
  that outlast a deleted account); deletion on request for suspended players; and the Sign in with Apple token used to
  revoke sign-in on account deletion (not switched on yet). Says that push tokens and other players' account ids are left
  out of our own logs, that earlier iOS builds put the push token in the sign-out address that Railway logs, that the
  Open games list is rate limited per account, that other players see your account's id number, and what stays in the
  Keychain. Corrects what notifications and report emails contain (the report email no longer includes the sender's
  power) and when sign-in codes, sign-ins and push tokens are removed. Suspensions keep a reason category and an optional note instead of free text,
  and suspended players can delete their account from the sign-in screen.
- 2026-12-19 (0.3.0 candidate 2): Blocks now apply to everyone in a game, not only its host, in Open games, Find a game
  and every way of joining (including games set up with one seat per power), with no hint of who blocked whom; a host
  can remove a player they blocked from a lobby. Other players no longer receive your account's id (each gets its own
  reference for you). No notifications go to a device whose sign-in has expired. On iPhone and iPad a reinstall no
  longer keeps you signed in from the Keychain. Adds: removing a single chat message and what we keep for an appeal;
  neutral names from a moderator and the records kept; reports about a game or its host, one per target and 10 an hour;
  one report per chat message; Report and Block on the web and the Blocked players list in Account; suspensions keep a
  category and an optional note (deleted with the account); deletion from the sign-in screen for suspended players and
  the hashed one-use confirmations; the name appeal email; the community-rules notice and unsent web moves kept on the
  device. Says that the proposed 90-day purges of ended suspensions and of removed messages' originals are not active
  and not approved.
- 2026-12-19 (0.3.0 external beta): The 90-day deletions are now switched on: a suspension is deleted 90 days after it
  ends or is lifted, and a removed message's original 90 days after the removal.
