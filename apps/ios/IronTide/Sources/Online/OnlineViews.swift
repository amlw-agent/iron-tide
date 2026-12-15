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
                    Text("Friends you invite get the other sides. A side nobody has joined yet is played by a bot until its player arrives.")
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

    private var deadline: String? {
        online.deadline.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.dateTime.weekday(.abbreviated).hour().minute()) }
    }

    private var text: String {
        if let w = online.waitingFor { return "Waiting for \(w.player ?? "an opponent") (\(w.power))" + (deadline.map { ". Soft limit \($0)." } ?? ".") }
        if online.holdsTurn { return "Your turn" + (deadline.map { ". Please play by \($0)." } ?? ".") }
        return "Online game finished."
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "person.2.wave.2").font(.caption)
            Text(text).font(.caption).lineLimit(2).minimumScaleFactor(0.85)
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
