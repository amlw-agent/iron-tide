// Online play through the Iron Tide server (apps/server), the same one the web app uses: one account, the same friends
// and the same games on iPhone, iPad and in a browser. A turn started on one device can be finished on another.
// The server is authoritative (rules, dice, timers, hidden research). The bridge plays moves here at once and queues them;
// this file sends them, in order, and hands the server's answers back to the bridge. See docs/SERVER.md.
import Foundation
import Observation
import SwiftUI
import UIKit
import UserNotifications

/// A game as the server describes it (enough for the lobby screen; the bridge reads the whole thing).
struct ServerGame: Decodable, Sendable, Equatable {
    struct Seat: Decodable, Sendable, Equatable {
        let power, kind: String; let userName, handle, userId: String?; let cpuFill: Bool?
        /// A player this account has blocked (only its own blocks; absent from older servers). P1.
        var blockedByYou: Bool? = nil
    }
    struct Config: Decodable, Sendable, Equatable { let turnHours: Double; let groups: [[String]]?; let players: Int?; let `public`: Bool? }
    let id, name, status: String
    let version: Int
    let inviteCode: String?
    let hostId: String?
    let mine: [String]
    let seats: [Seat]
    let config: Config
    /// Public lobbies only: "expired" once its time for joining ran out (no longer offered in Open games or Find a game).
    let publicListing: String?
}

struct Friend: Decodable, Sendable, Identifiable, Equatable { let id, handle, name, avatar: String; let online: Bool? }
struct FriendLists: Decodable, Sendable { let friends, incoming, outgoing: [Friend] }
struct Invite: Decodable, Sendable, Identifiable, Equatable {
    struct From: Decodable, Sendable, Equatable { let handle: String?; let name: String? }
    let id: Int
    let gameId, name, status, groupLabel: String
    let group: Int
    let from: From
}
/// A public lobby with a free side, as Open games lists it (`GET /lobbies/open`).
struct OpenLobby: Decodable, Sendable, Identifiable, Equatable {
    struct Host: Decodable, Sendable, Equatable { let handle: String? }
    struct Side: Decodable, Sendable, Equatable { let index: Int; let label: String; let powers: [String]; let open: Bool; let player: String? }
    let id, name: String
    let players: Int
    let turnHours: Double
    let host: Host
    let groups: [Side]
}
struct BlockedPlayer: Decodable, Sendable, Identifiable, Equatable { let id, handle, name: String }

/// Open games after the server answers 429: nothing more is sent (pull and Refresh included) until Retry-After has
/// passed, a minute when it sent none; then the list loads once by itself. Web: apps/web/src/openPoll.ts.
struct OpenGamesThrottle: Equatable {
    static let defaultWait: TimeInterval = 60
    /// Posted once to VoiceOver when updating pauses (web: PAUSED_ANNOUNCEMENT in OpenGamesStatus.tsx).
    static let pausedAnnouncement = "Too many requests. Updating is paused and will retry by itself."
    static func retryingIn(_ seconds: Int) -> String { "Updating paused — retrying in \(seconds) s" }
    private(set) var until: Date?
    func blocks(at now: Date) -> Bool { until.map { now < $0 } ?? false }
    /// Whole seconds left, rounded up (0 when not throttled).
    func secondsLeft(at now: Date) -> Int { until.map { max(0, Int($0.timeIntervalSince(now).rounded(.up))) } ?? 0 }
    /// Records a 429 and returns how long to wait before trying again.
    mutating func throttled(retryAfter: TimeInterval?, at now: Date) -> TimeInterval {
        let wait = max(retryAfter ?? Self.defaultWait, 1)
        until = now.addingTimeInterval(wait)
        return wait
    }
    mutating func cleared() { until = nil }
}

private struct MeResponse: Decodable { let user: Account }
private struct IdResponse: Decodable { let id: String }
private struct StatusResponse: Decodable { let status: String }
private struct GamesResponse: Decodable {
    struct G: Decodable { let id, name, status: String; let active, round, updated_at, winner: String?; let mine: [String]? }
    let games: [G]
}
private struct InvitesResponse: Decodable { let invites: [Invite] }
private struct OpenLobbiesResponse: Decodable { let lobbies: [OpenLobby] }
private struct BlocksResponse: Decodable { let blocks: [BlockedPlayer] }

@MainActor @Observable
final class OnlineService: NSObject {
    struct Row: Identifiable, Equatable {
        let id: String
        let title: String
        var status: String
        let yourTurn: Bool
        /// The game is still a pre-game lobby: not a move to play, so it never shows as "Your move".
        var lobby = false
        let finished: Bool
        let updated: Date
        var rank: Int { yourTurn ? 0 : finished ? 2 : 1 }
    }

    private(set) var account: Account?
    var signedIn: Bool { account != nil }
    private(set) var signInNote: String?
    private(set) var rows: [Row] = []
    private(set) var loading = false
    /// The game list has come back from the server at least once since signing in, so an empty list really is empty.
    private(set) var listLoaded = false
    private(set) var friends: [Friend] = []
    private(set) var incoming: [Friend] = []
    private(set) var outgoing: [Friend] = []
    private(set) var invites: [Invite] = []
    private(set) var blocked: [BlockedPlayer] = []
    /// Public lobbies other players opened, for Open games (nil until loaded).
    private(set) var openLobbies: [OpenLobby]?
    /// Shown over Open games while the server is asking us to slow down (the last list stays up).
    private(set) var openLobbiesNotice: String?
    /// When the throttle on Open games ends (nil when not throttled), and when the list last loaded.
    private(set) var openThrottledUntil: Date?
    private(set) var openLobbiesUpdated: Date?
    /// Tells VoiceOver (a test replaces it).
    @ObservationIgnored var announce: @MainActor (String) -> Void = { UIAccessibility.post(notification: .announcement, argument: $0) }
    @ObservationIgnored private var openThrottle = OpenGamesThrottle()
    @ObservationIgnored private var openRetry: Task<Void, Never>?
    @ObservationIgnored private var openLoading = false
    /// The open game while it is still a lobby (the map opens when it starts).
    private(set) var lobby: ServerGame?
    /// The launch wait is over: the list loaded, nobody is signed in, or a few seconds passed.
    private(set) var launchChecked = false
    /// A move could not be sent: show a Retry button.
    private(set) var sendFailed = false
    private(set) var sending = false
    /// Setting this shows the sign-in sheet; `afterSignIn` runs once it succeeds.
    var askSignIn = false
    /// This account has not been shown the current community rules on this device: show the one-time notice.
    private(set) var communityNoticeDue = false

    @ObservationIgnored weak var store: GameStore?
    @ObservationIgnored private let api = ServerClient.shared
    @ObservationIgnored private let live = LiveSocket()
    @ObservationIgnored private var current: String?
    @ObservationIgnored private var currentVersion = -1
    @ObservationIgnored private var inFlight: Int?
    /// The newest game version the server announced while a move was in flight (Int.max: a note without a version, such
    /// as a block made on another device). Those notes aren't acted on then; the game is reloaded once the queue is idle.
    @ObservationIgnored private(set) var heardInFlight: Int?
    @ObservationIgnored private var afterSignIn: (() -> Void)?
    @ObservationIgnored private var poller: Task<Void, Never>?
    @ObservationIgnored private var deviceToken: String?
    /// Solo gameplay sharing: asked first, per device, and only with the account's sharing on (SoloSharing.swift).
    @ObservationIgnored let sharing = SoloSharing()

    /// How many games are waiting for this player.
    var yourMoveCount: Int { rows.filter(\.yourTurn).count }
    /// The player has signed in on this device before (shows the right hint on the home screen).
    var hasUsed: Bool { UserDefaults.standard.bool(forKey: "onlineUsed") }

    override init() {
        super.init()
        api.onSignedOut = { [weak self] in self?.signedOut(note: "You were signed out. Sign in again to play online.") }
        live.onGame = { [weak self] id, v in self?.gameChanged(id, version: v) }
        live.onUser = { [weak self] what in self?.userEvent(what) }
        sharing.send = { [api] body in
            do { _ = try await api.post("/telemetry/games", body); return true }
            // the server turned this war down for good (it didn't replay, say): stop trying
            catch let e as ServerError where (400..<500).contains(e.status) && e.status != 401 && e.status != 429 { return true }
            catch { return false }
        }
        sharing.account = { [weak self, api] in
            if let a = self?.account { return a.share_analytics == false ? .off : .on }
            return api.hasSession ? .loading : .signedOut
        }
    }

    // MARK: - Signing in

    /// Every launch: if this device is signed in, load the account and the games waiting for the player.
    func startOnLaunch() {
        start()
        Task { @MainActor in try? await Task.sleep(for: .seconds(5)); self.launchChecked = true } // never leave anyone on the wait screen
    }

    func start() {
        guard api.hasSession else { launchChecked = true; return }
        Task {
            do {
                let me: MeResponse = try await api.call("GET", "/me")
                didSignIn(me.user)
            } catch let e as ServerError where e.status == 401 {
                signedOut(note: nil)
            } catch {
                signInNote = (error as? ServerError)?.message ?? error.localizedDescription
                launchChecked = true
            }
        }
    }

    /// Runs `action` now if signed in, otherwise after the player signs in.
    func whenSignedIn(_ action: @escaping () -> Void) {
        if signedIn { action(); return }
        afterSignIn = action
        askSignIn = true
    }

    func completeSignIn(_ r: SignInResult) {
        api.setTokens(access: r.accessToken, refresh: r.refreshToken)
        askSignIn = false
        // a new account saw the agreement line on the sign-in screen, so it doesn't get the existing-player notice
        if r.created == true { markCommunitySeen(r.user.id) }
        didSignIn(r.user)
        uploadProfileOnce()
        let next = afterSignIn; afterSignIn = nil
        next?()
    }

    private func didSignIn(_ user: Account) {
        account = user
        signInNote = nil
        communityNoticeDue = UserDefaults.standard.string(forKey: Self.communityKey(user.id)) != communityVersion
        UserDefaults.standard.set(true, forKey: "onlineUsed")
        live.start()
        refresh()
        registerForPush()
        startPolling()
        sharing.flush() // the account has loaded: a waiting solo war may go now (never changes this device's choice)
    }

    func signOut() {
        Task {
            // The token goes in the body, never the URL (signing out drops the device on the server anyway).
            if let t = deviceToken { _ = try? await api.send("DELETE", "/me/devices", body: try? JSONSerialization.data(withJSONObject: ["token": t])) }
            _ = try? await api.post("/auth/logout")
            signedOut(note: nil)
        }
    }

    func deleteAccount() {
        Task {
            do { _ = try await api.send("DELETE", "/me", body: nil); signedOut(note: "Your account and its online data were deleted.") }
            catch { store?.show(error.localizedDescription) }
        }
    }

    private func signedOut(note: String?) {
        api.setTokens(access: nil, refresh: nil)
        live.stop()
        poller?.cancel()
        account = nil
        communityNoticeDue = false
        rows = []; friends = []; incoming = []; outgoing = []; invites = []; blocked = []
        listLoaded = false
        lobby = nil
        signInNote = note
        launchChecked = true
        if store?.game?.online != nil { store?.send(["kind": "quit"]); store?.goHome() }
        sharing.flush()
    }

    // MARK: - Community rules notice (local only: it records that the notice was shown, not an acceptance)

    /// UserDefaults key for the rules version this account has been shown on this device. Web: `communityKey` in Community.tsx.
    static func communityKey(_ userId: String) -> String { "ironTide.communitySeen.\(userId)" }
    private var communityVersion: String? { store?.rules.community.version }
    private func markCommunitySeen(_ userId: String) {
        guard let v = communityVersion else { return }
        UserDefaults.standard.set(v, forKey: Self.communityKey(userId))
    }
    func dismissCommunityNotice() {
        if let id = account?.id { markCommunitySeen(id) }
        communityNoticeDue = false
    }

    func updateAccount(_ fields: [String: Any]) async throws {
        let me: MeResponse = try await api.call("PATCH", "/me", fields)
        account = me.user
        // the account's switch: off also turns this device's solo sharing off, on never turns it on
        if let share = fields["shareAnalytics"] as? Bool { sharing.accountChanged(on: share) }
    }

    /// The wars finished on this device before the first sign-in go to the account once, so the profile follows the player.
    private func uploadProfileOnce() {
        let key = "profileUploaded"
        guard !UserDefaults.standard.bool(forKey: key), let wars = store?.profile.uploadable(), !wars.isEmpty else { return }
        Task {
            if (try? await api.post("/me/profile/wars", ["wars": wars])) != nil { UserDefaults.standard.set(true, forKey: key) }
        }
    }

    // MARK: - The lists

    func refresh() {
        guard signedIn else { return }
        loading = true
        Task {
            defer { loading = false; launchChecked = true }
            async let g: GamesResponse = api.call("GET", "/games")
            async let f: FriendLists = api.call("GET", "/friends")
            async let i: InvitesResponse = api.call("GET", "/invites")
            async let b: BlocksResponse = api.call("GET", "/blocks")
            defer { listLoaded = true }
            if let list = try? await g {
                rows = list.games.map { x in
                    let mine = x.mine ?? []
                    let yours = x.status == "active" && x.active.map(mine.contains) == true
                    let waiting = x.active.map { store?.powerName($0) ?? $0 } ?? "another player"
                    let status = x.status == "finished" ? "Finished" + (x.winner.map { ": \($0) won" } ?? "")
                        : x.status == "lobby" ? "Lobby: waiting for players"
                        : yours ? "Your turn" + (x.round.map { ", round \($0)" } ?? "") : "Waiting for \(waiting)"
                    return Row(id: x.id, title: x.name, status: status, yourTurn: yours, lobby: x.status == "lobby", finished: x.status == "finished",
                               updated: x.updated_at.flatMap(Self.date) ?? .distantPast)
                }.sorted { ($0.rank, $1.updated) < ($1.rank, $0.updated) }
                UNUserNotificationCenter.current().setBadgeCount(yourMoveCount) { _ in }
            }
            if let lists = try? await f { friends = lists.friends; incoming = lists.incoming; outgoing = lists.outgoing }
            if let inv = try? await i { invites = inv.invites }
            if let bl = try? await b { blocked = bl.blocks }
        }
    }

    nonisolated static func date(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    /// While the live connection is down, look again every 30 seconds.
    private func startPolling() {
        poller?.cancel()
        poller = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                guard let self, !self.live.connected else { continue }
                self.refresh()
                if let id = self.current { self.reload(id) }
            }
        }
    }

    #if DEBUG
    /// `-demo home`: sample games so the home screen can be screenshotted in a simulator without a server.
    func loadDemoRows() {
        let now = Date()
        rows = [Row(id: "d1", title: "Pacific war", status: "Your turn, round 3", yourTurn: true, finished: false, updated: now.addingTimeInterval(-5400)),
                Row(id: "d2", title: "Friday night", status: "Your turn, round 7", yourTurn: true, finished: false, updated: now.addingTimeInterval(-20000)),
                Row(id: "d3", title: "Priya's game", status: "Waiting for Germany", yourTurn: false, finished: false, updated: now.addingTimeInterval(-3000)),
                Row(id: "d4", title: "Rematch", status: "Finished: Allies won", yourTurn: false, finished: true, updated: now.addingTimeInterval(-90000))]
        launchChecked = true
    }
    #endif

    // MARK: - Making, finding and joining games

    struct NewGame { var name: String; var players: Int; var hostGroup: Int; var turnHours: Double; var toggles: [String: Bool]; var isPublic = false; var invite: [String] }

    func create(_ g: NewGame) {
        whenSignedIn { [weak self] in
            guard let self else { return }
            Task {
                do {
                    let r: IdResponse = try await self.api.call("POST", "/lobbies", ["name": g.name, "players": g.players, "hostGroup": g.hostGroup,
                                                                              "turnHours": g.turnHours, "toggles": g.toggles, "public": g.isPublic, "invite": g.invite])
                    self.open(r.id)
                } catch {
                    self.store?.show(error.localizedDescription)
                    // The form has closed by now, so the short message over the map is also read out.
                    if (error as? ServerError)?.nameNotAllowed == true { AccessibilityNotification.Announcement(error.localizedDescription).post() }
                }
            }
        }
    }

    /// "Find a game": joins the oldest public lobby of this size, or opens one that others can find.
    func find(players: Int) {
        whenSignedIn { [weak self] in
            guard let self else { return }
            Task {
                do { let r: IdResponse = try await self.api.call("POST", "/matchmaking", ["players": players]); self.open(r.id) }
                catch { self.store?.show(error.localizedDescription) }
            }
        }
    }

    /// Loads Open games: public lobbies with a free side (quietly, when signed in). Called when the screen opens and on
    /// pull or Refresh; there is no timer. One request at a time, and none while throttled (OpenGamesThrottle).
    func loadOpenLobbies() {
        guard signedIn else { openLobbies = nil; return }
        guard !openLoading, !openThrottle.blocks(at: .now) else { return }
        openLoading = true
        Task {
            defer { openLoading = false }
            do {
                let r: OpenLobbiesResponse = try await api.call("GET", "/lobbies/open")
                openLobbies = r.lobbies
                openLobbiesUpdated = .now
                openThrottle.cleared()
                openThrottledUntil = nil
                openLobbiesNotice = nil
            } catch let e as ServerError where e.status == 429 {
                openLobbiesThrottled(retryAfter: e.retryAfter)
            } catch { openLobbies = openLobbies ?? [] }
        }
    }

    /// The server asked us to slow down: keep the list, say so once to VoiceOver (no focus change), and load again by
    /// itself once Retry-After has passed.
    func openLobbiesThrottled(retryAfter: TimeInterval?, now: Date = .now) {
        let already = openThrottledUntil != nil
        let wait = openThrottle.throttled(retryAfter: retryAfter, at: now)
        openThrottledUntil = openThrottle.until
        openLobbiesNotice = ServerError.tooMany
        if !already { announce(OpenGamesThrottle.pausedAnnouncement) }
        openRetry?.cancel()
        openRetry = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            if !Task.isCancelled { self?.loadOpenLobbies() }
        }
    }

    /// Joins a public lobby from Open games, playing the side picked.
    func join(lobby: String, side: Int) {
        whenSignedIn { [weak self] in
            guard let self else { return }
            Task {
                do { let r: IdResponse = try await self.api.call("POST", "/lobbies/join", ["gameId": lobby, "group": side]); self.open(r.id) }
                catch { self.store?.show(error.localizedDescription); self.loadOpenLobbies() }
            }
        }
    }

    func join(code: String) {
        whenSignedIn { [weak self] in
            guard let self else { return }
            Task {
                do { let r: IdResponse = try await self.api.call("POST", "/lobbies/join", ["code": code.trimmingCharacters(in: .whitespaces)]); self.open(r.id) }
                catch { self.store?.show(error.localizedDescription) }
            }
        }
    }

    func accept(_ invite: Invite) {
        Task {
            do { let r: IdResponse = try await api.call("POST", "/invites/\(invite.id)/accept"); open(r.id) }
            catch { store?.show(error.localizedDescription); refresh() }
        }
    }
    func decline(_ invite: Invite) { Task { _ = try? await api.post("/invites/\(invite.id)/decline"); refresh() } }

    func invite(_ friend: Friend, to gameId: String) {
        Task {
            do { _ = try await api.post("/games/\(gameId)/invites", ["userId": friend.id]); store?.show("Invited \(friend.name).") }
            catch { store?.show(error.localizedDescription) }
        }
    }

    /// The host starts before every side has a player: the CPU plays the empty sides until someone takes them.
    func startNow(_ gameId: String) {
        Task {
            do { _ = try await api.post("/games/\(gameId)/start-now"); reload(gameId) }
            catch { store?.show(error.localizedDescription) }
        }
    }

    /// A user event from the live connection. "removed": the host took this player out of a lobby (P1); they are told
    /// only that, never why (web: REMOVED_FROM_LOBBY in Online.tsx).
    static let removedFromLobby = "You were removed from the lobby."
    private func userEvent(_ what: String) {
        if what == "removed", lobby != nil { closed(); store?.goHome(); store?.show(Self.removedFromLobby) }
        refresh()
    }

    /// P1: the host removes a player they have blocked from a lobby that hasn't started (the seat opens again).
    func removeSeat(_ gameId: String, power: String) {
        Task {
            do { let data = try await api.post("/games/\(gameId)/remove-seat", ["power": power]); show(data, id: gameId, ack: 0, reveal: false) }
            catch { store?.show(error.localizedDescription) }
        }
    }

    /// Leaves a game (in a lobby the seat opens again; the host leaving cancels it; in a running game the CPU takes over).
    func leave(_ id: String) {
        Task {
            do {
                _ = try await api.post("/games/\(id)/leave")
                if current == id { closed(); store?.send(["kind": "quit"]); store?.goHome() }
                store?.show("You left the game.")
                refresh()
            } catch { store?.show(error.localizedDescription) }
        }
    }

    // MARK: - Friends

    func addFriend(handle: String) async -> String {
        let h = handle.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "@", with: "")
        do {
            let r: StatusResponse = try await api.call("POST", "/friends", ["handle": h])
            refresh()
            return r.status == "accepted" ? "You and @\(h) are now friends." : "Request sent to @\(h)."
        } catch { return error.localizedDescription }
    }
    func acceptFriend(_ f: Friend) { Task { _ = try? await api.post("/friends/\(f.id)/accept"); refresh() } }
    func removeFriend(_ f: Friend) { Task { _ = try? await api.send("DELETE", "/friends/\(f.id)", body: nil); refresh() } }

    // MARK: - Safety (App Store guideline 1.2): report and block, kept on the server for every device

    /// Blocks whoever plays `power` in the open game. Their chat is hidden on every device, and they can't invite or friend you.
    func block(power: String) {
        guard let id = current else { return }
        Task {
            do { _ = try await api.post("/blocks", ["game": id, "power": power]); store?.show("Blocked."); refresh(); reload(id) }
            catch { store?.show(error.localizedDescription) }
        }
    }
    func unblock(_ p: BlockedPlayer) { Task { _ = try? await api.send("DELETE", "/blocks/\(p.id)", body: nil); refresh(); if let id = current { reload(id) } } }

    /// Sends a chat message to the moderator, with the reason the player gave.
    func report(messageId: Int, reason: String) async -> String {
        guard let id = current else { return "Open the game first." }
        do { _ = try await api.post("/games/\(id)/report", ["messageId": messageId, "reason": reason]); return "Thanks. The report was sent to the moderator." }
        catch { return error.localizedDescription }
    }

    /// Reports a game from Open games or the lobby: its host's name, its name, or something else. Returns the line to show.
    func reportGame(_ gameId: String, reason: ReportReason, note: String) async -> String {
        do {
            _ = try await api.post("/games/\(gameId)/report-name", Self.reportBody(reason: reason, note: note))
            return SafetyText.reported
        } catch let e as ServerError where e.status == 409 {
            return SafetyText.already(e.message)
        } catch { return error.localizedDescription }
    }
    nonisolated static func reportBody(reason: ReportReason, note: String) -> [String: Any] {
        let n = String(note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(SafetyText.noteLimit))
        return n.isEmpty ? ["reason": reason.rawValue] : ["reason": reason.rawValue, "note": n]
    }
    /// Blocks the host of a game (Open games or the lobby): their games leave Open games and Find a game, as with any block.
    func blockHost(of gameId: String) {
        Task {
            do { _ = try await api.post("/blocks", ["game": gameId]); store?.show("Blocked."); refresh(); loadOpenLobbies() }
            catch { store?.show(error.localizedDescription) }
        }
    }

    // MARK: - Opening a game

    func open(_ id: String) {
        whenSignedIn { [weak self] in self?.load(id, reveal: true) }
    }

    func reload(_ id: String) { load(id, reveal: false) }

    /// `reveal`: leave the home screen for the game. A refresh of a game that is already open must not pull the player out of home.
    private func load(_ id: String, reveal: Bool) {
        Task {
            do {
                let data = try await api.send("GET", "/games/\(id)", body: nil)
                show(data, id: id, ack: 0, reveal: reveal)
            } catch { store?.show(error.localizedDescription) }
        }
    }

    private func show(_ data: Data, id: String, ack: Int, reveal: Bool) {
        guard let g = try? JSONDecoder().decode(ServerGame.self, from: data), let json = String(data: data, encoding: .utf8) else { store?.show("Couldn't read this game."); return }
        if current != id { if let old = current { live.unwatch(game: old) }; live.watch(game: id) }
        current = id
        currentVersion = g.version
        if g.status == "lobby" {
            lobby = g
            if store?.game?.online != nil { store?.send(["kind": "quit"]) }
        } else {
            lobby = nil
            store?.send(["kind": "serverView", "view": json, "ack": ack])
        }
        if reveal { store?.atHome = false }
    }

    /// The live connection says a game changed. While a move is in flight the note is remembered, not acted on (the
    /// move's answer would race the reload); `sync` reloads once the queue is idle (web: remote.ts `heard`, #193).
    private func gameChanged(_ id: String, version: Int) {
        refresh()
        guard id == current, version != currentVersion else { return }
        if inFlight != nil { heardInFlight = Self.heard(heardInFlight, version: version); return }
        reload(id)
    }

    /// What to remember of a note heard in flight: the newest version, or Int.max for a note without one (-1).
    nonisolated static func heard(_ before: Int?, version: Int) -> Int { max(before ?? -1, version < 0 ? Int.max : version) }
    /// Reload now? Only when something was heard in flight that the current view may not have, nothing is in flight or
    /// stalled (a failed send waits for Retry), and no more moves are queued (their own answers bring the game).
    nonisolated static func shouldCatchUp(heard: Int?, version: Int, inFlight: Bool, failed: Bool, queued: Int) -> Bool {
        guard let heard, !inFlight, !failed, queued == 0 else { return false }
        return heard > version
    }

    /// The online game on screen, if any.
    var openGame: String? { current }

    /// The player left the game screen. The game carries on on the server.
    func closed() {
        if let id = current { live.unwatch(game: id) }
        current = nil
        heardInFlight = nil
        lobby = nil
    }

    // MARK: - Sending moves

    /// Called with every new view: sends the next queued move, one at a time, in order.
    func sync(_ vm: OnlineVM?) {
        guard let vm, vm.gameId == current else { sending = false; return }
        sending = !vm.outbox.isEmpty
        // R4: the queue is idle again (drained, or answered after Retry): load what was announced while it was busy.
        if Self.shouldCatchUp(heard: heardInFlight, version: currentVersion, inFlight: inFlight != nil, failed: sendFailed, queued: vm.outbox.count) {
            heardInFlight = nil
            reload(vm.gameId)
            return
        }
        guard inFlight == nil, !sendFailed, let next = vm.outbox.first else { return }
        inFlight = next.seq
        Task {
            do {
                let r = try Self.request(for: next, game: vm.gameId)
                let data = try await api.post(r.path, r.body)
                inFlight = nil
                show(data, id: vm.gameId, ack: next.seq, reveal: false)
            } catch let e as ServerError where e.status <= 0 { // 0: no answer; -1: never sent
                // no connection: keep the move and offer Retry (the request id makes a repeat safe)
                inFlight = nil
                sendFailed = true
                store?.send(["kind": "serverOffline"]) // the advance buttons work again; the move stays queued for Retry
                store?.show(Self.offlineNote(vm.offline)) // same words as the web offline bar
            } catch {
                inFlight = nil
                store?.send(["kind": "serverFailed", "message": error.localizedDescription])
                reload(vm.gameId)
            }
        }
    }

    /// The request that sends a queued move. Every move carries its request id, undo too, so a retry after a lost answer
    /// is applied once; a phase advance also says where the game was (`expect`), so a second one changes nothing.
    nonisolated static func request(for next: OnlineVM.Outgoing, game: String) throws -> (path: String, body: [String: Any]) {
        if next.kind == "undo" { return ("/games/\(game)/undo", ["requestId": next.requestId]) }
        guard let a = next.action, let action = try JSONSerialization.jsonObject(with: Data(a.utf8)) as? [String: Any] else { throw ServerError(status: 0, message: "Couldn't read that move.") }
        var body: [String: Any] = ["action": action, "requestId": next.requestId]
        if let e = next.expect, let expect = try? JSONSerialization.jsonObject(with: Data(e.utf8)) { body["expect"] = expect }
        return ("/games/\(game)/action", body)
    }

    /// The offline toast: the bridge's words for what is waiting (undo, message or moves), or a plain line from an older bundle.
    nonisolated static func offlineNote(_ o: OnlineVM.Offline?) -> String {
        guard let o else { return "You're offline. Reconnect, then tap Retry." }
        return "\(o.title) \(o.body)"
    }

    func retry() {
        sendFailed = false
        if let vm = store?.game?.online { sync(vm) }
    }

    // MARK: - Gameplay sharing (solo wars; see apps/server/src/analytics.ts)

    /// A finished solo war's record from the bridge (seed, settings, moves, never chat). Nothing is sent until the player
    /// has chosen Share on this device and, when signed in, the account shares too; SoloSharing decides and retries.
    func uploadSolo(_ record: String, label: String) { sharing.finished(record, label: label) }

    // MARK: - Push notifications ("your turn", invitations)

    private func registerForPush() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else { return }
            Task { @MainActor in UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    func registerDevice(_ token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        deviceToken = hex
        guard signedIn else { return }
        #if DEBUG
        let env = "sandbox"
        #else
        let env = "production"
        #endif
        Task { _ = try? await api.post("/me/devices", ["token": hex, "env": env, "platform": "ios"]) }
    }
}
