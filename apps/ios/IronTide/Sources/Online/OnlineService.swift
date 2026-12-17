// Online play through Apple Game Center turn-based matches. No server of our own: Game Center holds the saved game,
// passes the turn and sends the "your turn" notification. The rules, who plays which power and when a turn must pass
// are decided by the shared engine (packages/engine/src/match.ts) through the bridge; this file only talks to GameKit.
// Design notes and test results: docs/GAME-CENTER.md.
//
// KNOWN-ISSUE(GA): beta only, friends only. Every player's device receives the whole match, so chat, hidden research and the
// dice seed are readable by anyone who inspects the data. Deadlines are SOFT: a late player is never skipped and nobody else
// can end their turn. Before general availability this needs a server (hard timers, secrecy, a bot for skipped turns) and
// Game Center exchanges or a server for private team chat. See docs/RELEASE.md, "Before general availability".
import Compression
import GameKit
import Observation
import SwiftUI
import UserNotifications

/// What the lobby chose, kept until Game Center has made the match.
struct PendingMatch: Codable, Sendable {
    var seed: Int
    var toggles: [String: Bool]
    var players: Int
    var hostGroup: Int
    var turnHours: Double
    /// Found through automatch: an open seat is not played by a bot; the turn is passed to it so Game Center can pair the match.
    var auto: Bool = false
    /// Friend-invite games open as a lobby: invited players have this long to join, and the host decides when to start.
    /// nil for automatch (no lobby: Apple only pairs those once the creator has passed a turn).
    var lobbyHours: Double?
}

@MainActor @Observable
final class OnlineService: NSObject {
    struct Row: Identifiable, Equatable {
        let id: String
        let title: String
        var status: String
        let yourTurn: Bool
        /// The match is still a pre-game lobby: not a move to play, so it never shows as "Your move".
        var lobby = false
        let finished: Bool
        let updated: Date
        var rank: Int { yourTurn ? 0 : finished ? 2 : 1 }
    }

    /// Players blocked on this phone (see Safety.swift).
    let blocks = BlockList()

    /// Game Center id of whoever holds `seat` in the match that is open now.
    func playerID(seat: Int) -> String? {
        guard let m = current, m.participants.indices.contains(seat) else { return nil }
        return m.participants[seat].player?.gamePlayerID
    }

    private func includesBlocked(_ m: GKTurnBasedMatch) -> Bool {
        m.participants.contains { p in p.player.map { $0.gamePlayerID != Self.meID && blocks.isBlocked($0.gamePlayerID) } ?? false }
    }

    /// How many games are waiting for this player.
    var yourMoveCount: Int { rows.filter(\.yourTurn).count }

    private(set) var signedIn = false
    private(set) var signInNote: String?
    private(set) var rows: [Row] = []
    private(set) var loading = false
    /// Setting this shows Apple's matchmaker (friend invitations) for the pending match.
    var matchmaker: GKMatchRequest?
    /// The turn is ready but Game Center did not take it yet: show a Retry button.
    private(set) var sendFailed = false
    private(set) var sending = false
    /// The launch wait is over: signed in and the first list loaded, sign-in failed or needs the player, or a few seconds passed.
    private(set) var launchChecked = false

    @ObservationIgnored weak var store: GameStore?
    @ObservationIgnored private var matches: [String: GKTurnBasedMatch] = [:]
    @ObservationIgnored private var current: GKTurnBasedMatch?
    @ObservationIgnored private var sendingKey: String?
    @ObservationIgnored private var failedKey: String?
    @ObservationIgnored private var listener: Listener?
    @ObservationIgnored private var started = false
    /// What the player asked for before Game Center finished signing in; it runs as soon as sign-in completes.
    @ObservationIgnored private var afterSignIn: (() -> Void)?
    @ObservationIgnored private var liveSeq = -1
    @ObservationIgnored private var liveBusy = false
    @ObservationIgnored private var liveLatest: (matchID: String, blob: Data)?

    private static let pendingKey = "onlinePendingMatch"
    private var pending: PendingMatch? {
        get { UserDefaults.standard.data(forKey: Self.pendingKey).flatMap { try? JSONDecoder().decode(PendingMatch.self, from: $0) } }
        set { UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.pendingKey) }
    }

    // MARK: - Signing in

    /// Called when the player first opens an online screen, so people who only play solo never see Game Center.
    private static let usedKey = "onlineUsed"
    /// The player has opened an online screen before (shows the right hint on the home screen when nothing is waiting).
    var hasUsed: Bool { UserDefaults.standard.bool(forKey: Self.usedKey) }
    /// Every launch signs in, so games waiting for the player are on the home screen without opening anything.
    /// Beta: this also asks for notification permission at first launch (turn reminders). When online play is released
    /// widely, reconsider asking only after the first online screen.
    func startOnLaunch() {
        start()
        Task { @MainActor in try? await Task.sleep(for: .seconds(5)); self.launchChecked = true } // never leave anyone on the wait screen
    }

    func start() {
        UserDefaults.standard.set(true, forKey: Self.usedKey)
        if GKLocalPlayer.local.isAuthenticated { signedIn = true; register(); refresh(); return }
        guard !started else { return }
        started = true
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        GKLocalPlayer.local.authenticateHandler = { [weak self] vc, error in
            Task { @MainActor in
                guard let self else { return }
                if let vc { Self.present(vc) }
                if GKLocalPlayer.local.isAuthenticated {
                    self.signedIn = true; self.signInNote = nil
                    self.register(); self.refresh()
                    let next = self.afterSignIn; self.afterSignIn = nil
                    next?()
                } else {
                    self.signedIn = false
                    self.launchChecked = true
                    if error != nil { self.signInNote = "Sign in to Game Center in Settings to play online and see games waiting for you." }
                    else if vc == nil { self.signInNote = "Sign in to Game Center in Settings to play online." }
                    if vc == nil, self.afterSignIn != nil {
                        self.afterSignIn = nil
                        self.store?.show("Couldn't sign in to Game Center. Sign in under Settings, then try again.")
                    }
                }
            }
        }
    }

    private func register() {
        guard listener == nil else { return }
        let l = Listener(); l.service = self; listener = l
        GKLocalPlayer.local.register(l)
    }

    private static func present(_ vc: UIViewController) { presentOnTop(vc) }

    private static func topController() -> UIViewController? {
        var top = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first
        while let next = top?.presentedViewController { top = next }
        return top
    }

    private static func presentOnTop(_ vc: UIViewController) { topController()?.present(vc, animated: true) }

    // MARK: - The list

    func refresh() {
        guard GKLocalPlayer.local.isAuthenticated else { return }
        loading = true
        GKTurnBasedMatch.loadMatches { [weak self] found, _ in
            Task { @MainActor in
                guard let self else { return }
                self.loading = false
                self.launchChecked = true
                var list = found ?? []
                // Invitations from a blocked player are declined. (Game Center cannot keep them out of an automatch.)
                list.removeAll { m in
                    let invited = m.participants.contains { $0.player?.gamePlayerID == Self.meID && $0.status == .invited }
                    if invited && self.includesBlocked(m) { m.declineInvite { _ in }; return true }
                    return false
                }
                for m in list { self.matches[m.matchID] = m }
                // games waiting for this player first, then the others, finished last; newest first within each
                self.rows = list.map { m -> Row in
                    var r = Self.row(m, lobby: self.lobbyIDs.contains(m.matchID))
                    if self.includesBlocked(m) { r.status += " · includes a player you blocked" }
                    return r
                }.sorted { ($0.rank, $1.updated) < ($1.rank, $0.updated) }
            }
        }
    }

    #if DEBUG
    /// `-demo home`: sample games so the home screen can be screenshotted in a simulator without Game Center.
    func loadDemoRows() {
        let now = Date()
        rows = [Row(id: "d1", title: "Alex", status: "Your turn", yourTurn: true, finished: false, updated: now.addingTimeInterval(-5400)),
                Row(id: "d2", title: "Sam, Jo", status: "Your turn", yourTurn: true, finished: false, updated: now.addingTimeInterval(-20000)),
                Row(id: "d3", title: "Priya", status: "Waiting for Priya", yourTurn: false, finished: false, updated: now.addingTimeInterval(-3000)),
                Row(id: "d4", title: "Chris", status: "Finished", yourTurn: false, finished: true, updated: now.addingTimeInterval(-90000))]
    }
    #endif

    private static var meID: String { GKLocalPlayer.local.gamePlayerID }
    /// How long invited players have to join before the host is prompted to start or cancel. Soft: nothing starts by itself on a timer.
    /// Provisional default; John to confirm the length.
    static let joinWindowHours = 24.0
    /// What Game Center says about each seat, for the lobby: joined, invited (not answered), declined, or open.
    private static func state(_ p: GKTurnBasedParticipant) -> String {
        if isJoined(p) { return "joined" }
        if p.status == .declined { return "declined" }
        return p.player != nil && p.status == .invited ? "invited" : "open"
    }
    private static func isJoined(_ p: GKTurnBasedParticipant) -> Bool { p.player != nil && (p.status == .active || p.status == .done) }
    private static func holdsTurn(_ m: GKTurnBasedMatch) -> Bool { m.status == .open && m.currentParticipant?.player?.gamePlayerID == meID }

    /// Matches this phone has seen in the lobby stage (kept until the game starts). The match list alone can't tell a lobby from a turn.
    private static let lobbyKey = "onlineLobbyIDs"
    private var lobbyIDs: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: Self.lobbyKey) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: Self.lobbyKey) }
    }

    /// Keeps the list of lobby matches current from every view of an open match.
    private func trackLobby(_ vm: OnlineVM?) {
        guard let vm else { return }
        var ids = lobbyIDs
        let was = ids.contains(vm.matchId)
        if vm.lobby != nil { ids.insert(vm.matchId) } else { ids.remove(vm.matchId) }
        guard (vm.lobby != nil) != was else { return }
        lobbyIDs = ids
        refresh()
    }

    private static func row(_ m: GKTurnBasedMatch, lobby: Bool = false) -> Row {
        let others = m.participants.compactMap { $0.player }.filter { $0.gamePlayerID != meID }.map(\.displayName)
        let who = others.isEmpty ? "Waiting for friends to join" : others.joined(separator: ", ")
        let over = m.status == .ended
        let mine = holdsTurn(m)
        let waiting = m.currentParticipant?.player?.displayName ?? "a friend"
        let inLobby = lobby && !over
        let status = over ? "Finished" : inLobby ? (mine ? "Lobby: waiting for players to join" : "Lobby: waiting for the host to start")
            : mine ? "Your turn" : "Waiting for \(waiting)"
        return Row(id: m.matchID, title: who, status: status,
                   yourTurn: mine && !inLobby, lobby: inLobby, finished: over,
                   updated: m.participants.compactMap(\.lastTurnDate).max() ?? m.creationDate)
    }

    // MARK: - Making and opening matches

    func create(_ setup: PendingMatch) {
        guard GKLocalPlayer.local.isAuthenticated else { whenSignedIn { [weak self] in self?.create(setup) }; return }
        var setup = setup
        setup.lobbyHours = Self.joinWindowHours // friend games open as a lobby until the host starts them
        pending = setup
        let r = GKMatchRequest()
        r.minPlayers = setup.players
        r.maxPlayers = setup.players
        matchmaker = r
    }

    /// "Find a game": Game Center's automatch pairs this with another Iron Tide player looking for the same number of players.
    /// Apple only pairs a match after its creator has ended a turn, so the game opens for the creator at once and the first
    /// turn is passed to the open seat. KNOWN-ISSUE(GA): until someone is found the creator waits; there is no queue screen.
    func find(_ setup: PendingMatch) {
        guard GKLocalPlayer.local.isAuthenticated else { whenSignedIn { [weak self] in self?.find(setup) }; return }
        var setup = setup
        setup.auto = true
        setup.lobbyHours = nil
        pending = setup
        let r = GKMatchRequest()
        r.minPlayers = setup.players
        r.maxPlayers = setup.players
        r.playerGroup = 194_200 + setup.players
        GKTurnBasedMatch.find(for: r) { [weak self] m, error in
            Task { @MainActor in
                guard let self else { return }
                if let error { self.pending = nil; self.store?.show("Couldn't find a game: \(error.localizedDescription)"); return }
                if let m { self.open(m) }
            }
        }
    }

    /// Game Center may still be signing in (it takes a few seconds after launch). Wait for it instead of giving up.
    private func whenSignedIn(_ action: @escaping () -> Void) {
        afterSignIn = action
        store?.show("Signing in to Game Center…")
        start()
    }

    // MARK: - Friends (Apple owns the friend list)

    /// Apple's own friends list. Apps cannot read, add or remove friends themselves.
    func showFriends() {
        guard GKLocalPlayer.local.isAuthenticated else { whenSignedIn { [weak self] in self?.showFriends() }; return }
        let vc = GKGameCenterViewController(state: .localPlayerFriendsList)
        vc.gameCenterDelegate = self
        Self.presentOnTop(vc)
    }

    /// Apple's "add friend" sheet.
    func addFriend() {
        guard GKLocalPlayer.local.isAuthenticated else { whenSignedIn { [weak self] in self?.addFriend() }; return }
        guard let top = Self.topController() else { return }
        do { try GKLocalPlayer.local.presentFriendRequestCreator(from: top) } catch { store?.show("Couldn't open the friend request: \(error.localizedDescription)") }
    }

    func matchmakerClosed(cancelled: Bool) {
        matchmaker = nil
        if cancelled { pending = nil }
        refresh()
    }

    func open(_ id: String) {
        guard let m = matches[id] else { return }
        open(m)
    }

    /// Leaves a match and takes it off the list: quits it (or ends it when nobody else has joined) and removes it.
    func leave(_ id: String) {
        guard let m = matches[id] else { return }
        let done: @Sendable (Error?) -> Void = { [weak self] error in Task { @MainActor in self?.left(m, error) } }
        let data = m.matchData ?? Data()
        if m.status == .ended {
            left(m, nil)
        } else if Self.holdsTurn(m) {
            let rest = m.participants.filter { $0.player != nil && $0.player?.gamePlayerID != Self.meID && $0.status == .active }
            if rest.isEmpty {
                for p in m.participants { p.matchOutcome = .tied }
                m.endMatchInTurn(withMatch: data, completionHandler: done)
            } else {
                m.participantQuitInTurn(with: .quit, nextParticipants: rest, turnTimeout: GKTurnTimeoutNone, match: data, completionHandler: done)
            }
        } else {
            m.participantQuitOutOfTurn(with: .quit, withCompletionHandler: done)
        }
    }

    /// The host cancels a lobby: the match ends for everyone before it started (nobody won or lost).
    func cancelLobby(_ id: String) {
        guard let m = matches[id], Self.holdsTurn(m) else { leave(id); return }
        for p in m.participants { p.matchOutcome = .tied }
        m.message = "The host cancelled the game before it started."
        m.endMatchInTurn(withMatch: m.matchData ?? Data()) { [weak self] error in Task { @MainActor in self?.left(m, error) } }
    }

    private func left(_ m: GKTurnBasedMatch, _ error: Error?) {
        if let error { store?.show("Couldn't leave the game: \(error.localizedDescription)"); return }
        let id = m.matchID
        m.remove { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.matches[id] = nil
                if self.current?.matchID == id { self.current = nil }
                self.cancelReminders(matchID: id)
                self.store?.show("You left the game.")
                self.refresh()
            }
        }
    }

    /// `reveal`: leave the home screen for the match. A refresh of a match that is already open must not pull the player out of home.
    private func open(_ m: GKTurnBasedMatch, reveal: Bool = true) {
        current = m; matches[m.matchID] = m
        m.loadMatchData { [weak self] data, error in
            Task { @MainActor in self?.opened(m, data: data, error: error, reveal: reveal) }
        }
    }

    private func opened(_ m: GKTurnBasedMatch, data: Data?, error: Error?, reveal: Bool) {
        guard let me = m.participants.firstIndex(where: { $0.player?.gamePlayerID == Self.meID }) else { store?.show("You are not in this match."); return }
        let joined = m.participants.map(Self.isJoined)
        let names = m.participants.map { $0.player?.displayName ?? "" }
        let states = m.participants.map(Self.state)
        let holds = Self.holdsTurn(m)
        if includesBlocked(m) { store?.show("This game includes a player you blocked. Their chat is hidden. You can leave the game from the home screen.") }
        if let error { store?.show("Couldn't load the match: \(error.localizedDescription)"); return }
        if let data, !data.isEmpty { pending = nil } // joined someone else's match: nothing of ours to start
        guard let data, !data.isEmpty else {
            // a match nobody has played in yet: only its creator can start it, from the lobby choices
            guard me == 0 else { store?.show("This match hasn't been started. Ask the host to open it first, or leave it from the home screen."); return }
            // no lobby choices remembered (an older match, or the app was closed): start it with the default rules
            let setup = pending ?? PendingMatch(seed: .random(in: 1..<1_000_000_000), toggles: HomeView.defaultToggles,
                                                players: min(5, max(2, m.participants.count)), hostGroup: 0, turnHours: 24, lobbyHours: Self.joinWindowHours)
            pending = nil
            if reveal { store?.atHome = false }
            store?.send(["kind": "onlineNew", "matchId": m.matchID, "seed": setup.seed, "toggles": setup.toggles, "players": setup.players,
                         "hostGroup": setup.hostGroup, "turnHours": setup.turnHours, "auto": setup.auto, "joined": joined, "names": names,
                         "states": states, "lobbyHours": setup.lobbyHours ?? 0])
            return
        }
        guard let json = Self.inflate(data) else { store?.show("This match's saved data can't be read (an old test game?). Leave it from the home screen."); return }
        if reveal { store?.atHome = false }
        store?.send(["kind": "onlineLoad", "matchId": m.matchID, "data": json, "me": me, "joined": joined, "holdsTurn": holds, "names": names, "states": states])
        if holds { scheduleReminders(matchID: m.matchID, json: json) } else { cancelReminders(matchID: m.matchID) }
    }

    fileprivate func turnEvent(_ m: GKTurnBasedMatch, becameActive: Bool) {
        matches[m.matchID] = m
        refresh()
        // our own mid-turn uploads come back as events: this phone is ahead of Game Center, so never reload from them
        if store?.game?.online?.matchId == m.matchID, store?.game?.online?.holdsTurn == true { return }
        let fresh = (m.matchData ?? Data()).isEmpty
        if fresh, pending != nil {
            matchmaker = nil
            open(m)
        } else if current?.matchID == m.matchID, store?.game?.online?.matchId == m.matchID {
            open(m, reveal: false) // the match on screen changed: show it
        } else if becameActive {
            m.loadMatchData { [weak self] data, _ in
                Task { @MainActor in
                    guard let self, let data, let json = Self.inflate(data) else { return }
                    self.scheduleReminders(matchID: m.matchID, json: json)
                }
            }
        }
    }

    /// Lobby: ask Game Center for the match again, so the host sees who has joined (a join does not always arrive as an event).
    func refreshLobby() {
        guard let id = store?.game?.online?.matchId, store?.game?.online?.lobby != nil, !liveBusy else { return }
        GKTurnBasedMatch.load(withID: id) { [weak self] m, _ in
            Task { @MainActor in
                guard let self, let m, self.store?.game?.online?.lobby != nil, !self.liveBusy else { return }
                self.matches[m.matchID] = m
                self.open(m, reveal: false)
            }
        }
    }

    /// The host pressed Start now (or every seat joined): the bridge ends the lobby and uploads the started game.
    func startLobby() { store?.send(["kind": "lobbyStart"]) }

    /// The player left the match screen. Game Center keeps the match.
    func closed() { current = nil }

    // MARK: - Passing the turn

    /// Called with every new view while a turn is waiting to be sent.
    func sync(_ vm: OnlineVM?) {
        trackLobby(vm)
        if let vm, let live = vm.live, let seq = vm.liveSeq, seq != liveSeq, vm.handoff == nil { liveSeq = seq; uploadLive(live, vm: vm) }
        guard let vm, let h = vm.handoff else { sending = false; return }
        if liveBusy { return } // the turn is sent as soon as the mid-turn upload finishes
        let key = "\(vm.matchId)|\(h.data.count)|\(h.to)|\(h.data.hashValue)"
        guard key != sendingKey, key != failedKey else { return }
        send(h, vm: vm, key: key)
    }

    /// Live spectating: after each committed action the state so far is saved to the match (the turn stays ours) and the
    /// waiting players' phones refresh within a second or two. Uploads are coalesced: only the newest waits behind the one in flight.
    /// Chat is not included (the bridge leaves it out), so messages still move only at end of turn.
    private func uploadLive(_ json: String, vm: OnlineVM) {
        guard let m = current ?? matches[vm.matchId], m.status == .open, let blob = Self.deflate(json), blob.count <= m.matchDataMaximumSize else { return }
        liveLatest = (vm.matchId, blob)
        pumpLive()
    }

    private func pumpLive() {
        guard !liveBusy, let next = liveLatest, let m = current ?? matches[next.matchID] else { return }
        liveLatest = nil; liveBusy = true
        m.saveCurrentTurn(withMatch: next.blob) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.liveBusy = false
                if self.liveLatest != nil, self.store?.game?.online?.handoff == nil { self.pumpLive() }
                else if let vm = self.store?.game?.online, vm.handoff != nil { self.liveLatest = nil; self.sync(vm) }
            }
        }
    }

    func retry() {
        failedKey = nil
        sendFailed = false
        if let vm = store?.game?.online { sync(vm) }
    }

    private func send(_ h: OnlineVM.Handoff, vm: OnlineVM, key: String) {
        guard let m = current ?? matches[vm.matchId], let blob = Self.deflate(h.data) else { fail(key, "Couldn't prepare your turn."); return }
        guard blob.count <= m.matchDataMaximumSize else { fail(key, "The game is too big to save. Please report this."); return }
        sendingKey = key; sending = true; sendFailed = false
        let done: @Sendable (Error?) -> Void = { [weak self] error in
            Task { @MainActor in self?.sent(key: key, matchID: vm.matchId, error: error) }
        }
        if h.over {
            for (i, p) in m.participants.enumerated() {
                p.matchOutcome = i < h.outcomes.count ? (h.outcomes[i] == "won" ? .won : h.outcomes[i] == "lost" ? .lost : .tied) : .tied
            }
            m.message = h.message
            m.endMatchInTurn(withMatch: blob, completionHandler: done)
        } else {
            guard h.to >= 0, h.to < m.participants.count else { fail(key, "Couldn't find the next player."); return }
            let by = Date(timeIntervalSinceNow: vm.turnHours * 3600).formatted(.dateTime.weekday(.abbreviated).hour().minute())
            m.message = "\(h.message) Please play by \(by)."
            m.endTurn(withNextParticipants: [m.participants[h.to]], turnTimeout: GKTurnTimeoutNone, match: blob, completionHandler: done)
        }
    }

    private func fail(_ key: String, _ message: String) {
        sendingKey = nil; sending = false; failedKey = key; sendFailed = true
        store?.show(message)
    }

    private func sent(key: String, matchID: String, error: Error?) {
        if let error { fail(key, "Couldn't send your turn: \(error.localizedDescription)"); return }
        sendingKey = nil; sending = false; failedKey = nil; sendFailed = false
        cancelReminders(matchID: matchID)
        store?.send(["kind": "onlineSent"])
        refresh()
    }

    // MARK: - Soft deadline reminders (local notifications)

    /// KNOWN-ISSUE(GA): these exist only after this phone has seen the turn (the app was opened, or running when it arrived).
    /// A player who never opens the app gets only Game Center's own "your turn" banner. Hard deadlines and reliable
    /// reminders need a server. The times mirror `reminderTimes` in packages/engine/src/match.ts.
    nonisolated static func reminderDates(startedAtMs: Double, turnHours: Double, now: Date = .now) -> [(hoursLeft: Int, date: Date)] {
        let end = startedAtMs / 1000 + turnHours * 3600
        return [12, 6, 1].filter { Double($0) < turnHours }
            .map { (hoursLeft: $0, date: Date(timeIntervalSince1970: end - Double($0) * 3600)) }
            .filter { $0.date > now }
    }

    private func scheduleReminders(matchID: String, json: String) {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              obj["lobby"] == nil, // no turn clock before the game starts
              let started = obj["turnStartedAt"] as? Double,
              let setup = obj["setup"] as? [String: Any], let hours = setup["turnHours"] as? Double else { return }
        cancelReminders(matchID: matchID)
        let center = UNUserNotificationCenter.current()
        for r in Self.reminderDates(startedAtMs: started, turnHours: hours) {
            let content = UNMutableNotificationContent()
            content.title = "Iron Tide"
            content.body = r.hoursLeft == 1 ? "Your turn's time limit is up in 1 hour." : "Your turn's time limit is up in \(r.hoursLeft) hours."
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, r.date.timeIntervalSinceNow), repeats: false)
            center.add(UNNotificationRequest(identifier: "irontide.\(matchID).\(r.hoursLeft)", content: content, trigger: trigger))
        }
    }

    private func cancelReminders(matchID: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [12, 6, 1].map { "irontide.\(matchID).\($0)" })
    }

    // MARK: - Compression (the engine's JSON, zlib, well under Game Center's 512 KB)

    nonisolated static func deflate(_ json: String) -> Data? { try? (Data(json.utf8) as NSData).compressed(using: .zlib) as Data }
    nonisolated static func inflate(_ data: Data) -> String? {
        guard let raw = try? (data as NSData).decompressed(using: .zlib) as Data else { return nil }
        return String(data: raw, encoding: .utf8)
    }

    // MARK: - Game Center events

    private final class Listener: NSObject, GKLocalPlayerListener {
        weak var service: OnlineService?
        func player(_ player: GKPlayer, receivedTurnEventFor match: GKTurnBasedMatch, didBecomeActive: Bool) {
            Task { @MainActor in self.service?.turnEvent(match, becameActive: didBecomeActive) }
        }
        func player(_ player: GKPlayer, matchEnded match: GKTurnBasedMatch) {
            Task { @MainActor in self.service?.refresh() }
        }
    }
}

extension OnlineService: GKGameCenterControllerDelegate {
    nonisolated func gameCenterViewControllerDidFinish(_ gameCenterViewController: GKGameCenterViewController) {
        Task { @MainActor in gameCenterViewController.dismiss(animated: true) }
    }
}
