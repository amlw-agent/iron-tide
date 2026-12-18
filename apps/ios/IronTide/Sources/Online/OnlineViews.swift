// Screens for online play: the lobby (ruleset + friends), the list of matches, the banner shown over a match, and
// Apple's matchmaker. See OnlineService.swift and docs/GAME-CENTER.md.
// KNOWN-ISSUE(GA): soft deadlines, chat that only moves when a turn ends (the notice is on the chat screen, see ChatView) and
// game data that is not private are beta limits and must be revisited before general availability (docs/RELEASE.md).
import GameKit
import SwiftUI


struct OnlineLobbyView: View {
    let store: GameStore
    let done: () -> Void
    @State private var players = 2
    @State private var side = 0
    @State private var hours = 24.0
    @State private var limitInfo = false
    @State private var toggles = ["research": true, "power_abilities": true, "loot": true, "neutral_penalty": true,
                                  "panama_canal": true, "suez_canal": true, "impassable_borders": true, "arctic_winter": true]

    private var sides: [[String]] { store.rules.onlineSplits["\(players)"] ?? [] }
    private var pending: PendingMatch {
        PendingMatch(seed: .random(in: 1..<1_000_000_000), toggles: toggles, players: players, hostGroup: side, turnHours: hours)
    }
    private func label(_ g: [String]) -> String { g.map(store.powerName).joined(separator: " and ") }

    var body: some View {
        NavigationStack {
            Form {
                Section("Players") {
                    Stepper("\(players) players", value: $players, in: 2...5)
                    Picker("You play", selection: $side) {
                        ForEach(sides.indices, id: \.self) { Text(label(sides[$0])).tag($0) }
                    }
                    Text("Friends you invite get the other sides. The game waits in a lobby while they join, and you decide when it starts (it starts by itself once everyone has joined). If you start early, empty sides are played by the CPU.")
                        .font(.caption).foregroundStyle(Theme.dim)
                }
                Section("Turn time limit") {
                    HStack {
                        Picker("Time per turn", selection: $hours) {
                            ForEach([12.0, 24, 48, 72, 168], id: \.self) { Text($0 == 168 ? "7 days" : "\(Int($0)) hours").tag($0) }
                        }
                        Button { limitInfo.toggle() } label: { Image(systemName: "info.circle") }
                            .buttonStyle(.plain).foregroundStyle(Theme.brass).accessibilityLabel("About time limits")
                    }
                    if limitInfo {
                        Text("Time limits are soft. You get reminders 12, 6 and 1 hour before the limit, but nobody is skipped if they run late.")
                            .font(.footnote).foregroundStyle(Theme.dim)
                    }
                }
                Section("Rules") {
                    ForEach(store.rules.options) { o in
                        Toggle(o.label, isOn: Binding(get: { toggles[o.key] ?? true }, set: { toggles[o.key] = $0 })).tint(Theme.brass)
                    }
                }
                Section {
                    Button("Choose friends and start") {
                        store.online.start()
                        store.online.create(pending)
                        done()
                    }.buttonStyle(.brassProminent)
                    Button("Find a game with these settings") {
                        store.online.start()
                        store.online.find(pending)
                        done()
                    }.buttonStyle(.brass)
                    Button("Add a friend", systemImage: "person.badge.plus") { store.online.addFriend() }
                } footer: {
                    Text("Find a game pairs you with another Iron Tide player through Game Center. Your game opens now and starts once someone joins: your first turn is passed to the open seat.")
                }
            }
            .onChange(of: players) { side = 0 }
            .navigationTitle("New online game")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Cancel", action: done) }
        }
        .preferredColorScheme(.dark)
    }
}

/// The pre-game lobby of a friend-invite match: who has joined, the join window, and the host's Start now / Cancel.
/// Invited players see the same list and wait. Nothing is played, and no CPU moves, until the game starts.
struct LobbyView: View {
    let store: GameStore
    let online: OnlineVM
    let lobby: OnlineVM.Lobby
    @State private var confirmStart = false
    @State private var confirmCancel = false

    private var open: Int { lobby.seats.filter { $0.state != "joined" }.count }
    private func powers(_ s: OnlineVM.Lobby.Seat) -> String { s.powers.joined(separator: ", ") }
    private func status(_ s: OnlineVM.Lobby.Seat) -> (String, Color) {
        switch s.state {
        case "joined": return (s.you ? "You (host)" : "Joined", Theme.brass)
        case "invited": return ("Invited, hasn't joined yet", Theme.dim)
        case "declined": return ("Declined", .red)
        default: return ("Open seat", Theme.dim)
        }
    }
    private var windowText: String {
        let end = Date(timeIntervalSince1970: lobby.deadline / 1000)
        let when = end.formatted(.dateTime.weekday(.abbreviated).hour().minute())
        return end > .now ? "Join window open until \(when)." : "The join window ended \(when). Nothing starts by itself: the host decides."
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(lobby.seats) { s in
                        let st = status(s)
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.name ?? "Waiting for a player").font(.headline)
                                Text(powers(s)).font(.caption).foregroundStyle(Theme.dim)
                            }
                            Spacer()
                            Text(st.0).font(.caption.weight(.semibold)).foregroundStyle(st.1)
                        }
                    }
                } header: { Text("Players") } footer: {
                    Text(windowText + (lobby.canStart
                        ? " The game starts by itself when every seat has joined. Start now fills empty seats with the CPU."
                        : " The host starts the game. You'll be in it as soon as it begins."))
                }
                if lobby.canStart {
                    Section {
                        Button(lobby.full ? "Start the game" : "Start now, CPU fills \(open == 1 ? "the empty seat" : "\(open) empty seats")") {
                            if lobby.full { store.online.startLobby() } else { confirmStart = true }
                        }.buttonStyle(.brassProminent)
                        Button("Cancel the game", role: .destructive) { confirmCancel = true }
                    }
                } else {
                    Section { Button("Leave game", role: .destructive) { confirmCancel = true } }
                }
            }
            .refreshable { store.online.refreshLobby() }
            .task {
                // a join does not always arrive as an event, so look again every few seconds while the lobby is open
                while !Task.isCancelled { try? await Task.sleep(for: .seconds(8)); store.online.refreshLobby() }
            }
            .navigationTitle("Game lobby")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Main menu", systemImage: "house") { store.goHome() } }
        }
        .overlay {
            if confirmStart {
                ConfirmDialog(title: "Start without everyone?", message: "Empty seats are played by the CPU. A player who joins later takes over their seat.", confirm: "Start now",
                              onConfirm: { confirmStart = false; store.online.startLobby() }, onCancel: { confirmStart = false })
            } else if confirmCancel {
                ConfirmDialog(title: lobby.canStart ? "Cancel this game?" : "Leave this game?",
                              message: lobby.canStart ? "The game ends before it starts and comes off your list. Invited players are told." : "You drop out of the lobby and it comes off your list.",
                              confirm: lobby.canStart ? "Cancel game" : "Leave game",
                              onConfirm: { confirmCancel = false; store.goHome(); if lobby.canStart { store.online.cancelLobby(online.matchId) } else { store.online.leave(online.matchId) } }, onCancel: { confirmCancel = false })
            }
        }
        .preferredColorScheme(.dark)
    }
}

/// Who controls each power, for the war report.
struct RosterCard: View {
    let store: GameStore
    let roster: [OnlineVM.Roster]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Players").font(.subheadline.weight(.bold))
            ForEach(roster) { r in
                HStack(spacing: 8) {
                    Circle().fill(store.color(r.power)).frame(width: 10, height: 10)
                    Text(r.name).font(.callout)
                    Spacer()
                    Text(r.you ? "\(r.player) (you)" : r.player).font(.callout.weight(.semibold))
                        .foregroundStyle(r.cpu ? Theme.dim : Theme.text)
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink3, in: .rect(cornerRadius: 10))
    }
}

struct OnlineListView: View {
    let store: GameStore
    let done: () -> Void
    @State private var leaving: OnlineService.Row?

    var body: some View {
        let service = store.online
        NavigationStack {
            List {
                Section("Friends") {
                    Button("Show my friends", systemImage: "person.2") { service.showFriends() }
                    Button("Add a friend", systemImage: "person.badge.plus") { service.addFriend() }
                    Text("Game Center keeps your friends list. To remove a friend, use Apple's friends list or Settings > Game Center; apps cannot remove friends.")
                        .font(.caption).foregroundStyle(Theme.dim)
                }
                if !service.signedIn {
                    Section {
                        Text(service.signInNote ?? "Signing in to Game Center…").font(.footnote).foregroundStyle(Theme.dim)
                        Button("Try again") { service.start() }
                    }
                } else if service.rows.isEmpty {
                    Section { Text(service.loading ? "Loading…" : "No online games yet. Start one from the setup screen.").font(.footnote).foregroundStyle(Theme.dim) }
                }
                let mine = service.rows.filter(\.yourTurn)
                let waiting = service.rows.filter { !$0.yourTurn && !$0.finished }
                let finished = service.rows.filter(\.finished)
                if !mine.isEmpty {
                    Section {
                        ForEach(mine) { gameRow($0, service: service) }
                    } header: {
                        Label("Your move (\(mine.count))", systemImage: "bell.badge.fill").font(.subheadline.weight(.bold)).foregroundStyle(Theme.brass)
                    }
                }
                if !waiting.isEmpty { Section("Waiting for others") { ForEach(waiting) { gameRow($0, service: service) } } }
                if !finished.isEmpty { Section("Finished") { ForEach(finished) { gameRow($0, service: service) } } }
            }
            .refreshable { service.refresh() }
            .onAppear { service.start() }
            .navigationTitle("My online games")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
        .overlay {
            if let row = leaving {
                ConfirmDialog(title: "Leave this game?", message: "You drop out of the match and it comes off your list. Other players are told you have left.", confirm: "Leave game",
                              onConfirm: { leaving = nil; service.leave(row.id) }, onCancel: { leaving = nil })
            }
        }
        .preferredColorScheme(.dark)
    }
}

extension OnlineListView {
    /// A game it is your move in gets a brass badge, a brass edge and a tinted background so it can't be missed.
    @ViewBuilder fileprivate func gameRow(_ row: OnlineService.Row, service: OnlineService) -> some View {
        Button { service.open(row.id); done() } label: {
            HStack(spacing: 10) {
                if row.yourTurn { Capsule().fill(Theme.brass).frame(width: 4) }
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.title).font(row.yourTurn ? .headline : .subheadline.weight(.semibold))
                    Text(row.status).font(.caption).foregroundStyle(Theme.dim)
                }
                Spacer()
                if row.yourTurn {
                    Text("YOUR MOVE").font(.caption.weight(.heavy)).foregroundStyle(Theme.ink)
                        .padding(.horizontal, 10).padding(.vertical, 5).background(Theme.brass, in: .capsule)
                }
            }
            .padding(.vertical, row.yourTurn ? 6 : 0)
        }
        .listRowBackground(row.yourTurn ? Theme.brass.opacity(0.18) : nil)
        .swipeActions(allowsFullSwipe: false) { Button("Leave", role: .destructive) { leaving = row } }
        .accessibilityLabel(row.yourTurn ? "Your move. \(row.title)" : "\(row.title). \(row.status)")
    }
}

/// A line over the game: whose turn it is online, the soft deadline, and a Retry if Game Center did not take the turn.
struct OnlineBanner: View {
    let store: GameStore
    let online: OnlineVM
    /// One line for the folded phone's cover screen: who, and the soft limit.
    var compact = false

    private var deadline: String? {
        online.deadline.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.dateTime.weekday(.abbreviated).hour().minute()) }
    }

    private var text: String {
        if compact {
            if let w = online.waitingFor { return "Waiting for \(w.player ?? "an opponent")" + (deadline.map { " · limit \($0)" } ?? "") }
            if online.holdsTurn { return "Your turn" + (deadline.map { " · play by \($0)" } ?? "") }
            return "Online game finished"
        }
        if let w = online.waitingFor { return "Waiting for \(w.player ?? "an opponent") (\(w.power))" + (deadline.map { ". Soft limit \($0)." } ?? ".") }
        if online.holdsTurn { return "Your turn" + (deadline.map { ". Please play by \($0)." } ?? ".") }
        return "Online game finished."
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "person.2.wave.2").font(.caption)
            Text(text).font(.caption).lineLimit(compact ? 1 : 2).minimumScaleFactor(0.85)
            Spacer(minLength: 4)
            if store.online.sendFailed {
                Button("Retry") { store.online.retry() }.font(.caption.weight(.bold)).buttonStyle(.brass)
            } else if store.online.sending {
                ProgressView().controlSize(.small)
            }
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(Theme.ink3, in: .rect(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line.opacity(0.6)))
    }
}

/// Apple's own screen for picking friends (and Game Center's automatch) for a new turn-based match.
struct MatchmakerSheet: UIViewControllerRepresentable {
    let service: OnlineService

    func makeUIViewController(context: Context) -> GKTurnBasedMatchmakerViewController {
        let vc = GKTurnBasedMatchmakerViewController(matchRequest: service.matchmaker ?? GKMatchRequest())
        vc.showExistingMatches = false
        vc.turnBasedMatchmakerDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: GKTurnBasedMatchmakerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(service) }

    final class Coordinator: NSObject, GKTurnBasedMatchmakerViewControllerDelegate {
        let service: OnlineService
        init(_ service: OnlineService) { self.service = service }
        func turnBasedMatchmakerViewControllerWasCancelled(_ viewController: GKTurnBasedMatchmakerViewController) {
            Task { @MainActor in self.service.matchmakerClosed(cancelled: true) }
        }
        func turnBasedMatchmakerViewController(_ viewController: GKTurnBasedMatchmakerViewController, didFailWithError error: Error) {
            Task { @MainActor in
                self.service.matchmakerClosed(cancelled: true)
                self.service.store?.show(error.localizedDescription)
            }
        }
    }
}
