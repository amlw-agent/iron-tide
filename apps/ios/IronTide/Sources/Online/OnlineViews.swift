// Screens for online play: the lobby (ruleset + friends), the list of matches, the banner shown over a match, and
// Apple's matchmaker. See OnlineService.swift and docs/GAME-CENTER.md.
// KNOWN-ISSUE(GA): the notices on these screens (soft deadlines, chat that only moves when a turn ends, game data that is
// not private) are part of the beta and must be revisited before general availability.
import GameKit
import SwiftUI

enum OnlineSheet: String, Identifiable { case new, list; var id: String { rawValue } }

/// Shown wherever players might expect chat to be live. Mirrors CHAT_NOTE in bridge.ts, which also sets it on ChatVM.
let onlineBetaNotes: [String] = [
    "Beta: friends only. Everyone's phone receives the whole game, so don't treat chat or research as private.",
    "Chat is an end-of-turn messaging system during the beta: your messages are sent when you end your turn. It will be developed further in future releases.",
    "Time limits are soft. You get reminders 12, 6 and 1 hour before the limit, but nobody is skipped if they run late.",
]

struct OnlineLobbyView: View {
    let store: GameStore
    let done: () -> Void
    @State private var players = 2
    @State private var side = 0
    @State private var hours = 24.0
    @State private var toggles = ["research": true, "power_abilities": true, "loot": true, "neutral_penalty": true,
                                  "panama_canal": true, "suez_canal": true, "impassable_borders": true, "arctic_winter": true]

    private var sides: [[String]] { store.rules.onlineSplits["\(players)"] ?? [] }
    private func label(_ g: [String]) -> String { g.map(store.powerName).joined(separator: " and ") }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(onlineBetaNotes, id: \.self) { Text($0).font(.footnote).foregroundStyle(Theme.dim) }
                }
                Section("Players") {
                    Stepper("\(players) players", value: $players, in: 2...5)
                    Picker("You play", selection: $side) {
                        ForEach(sides.indices, id: \.self) { Text(label(sides[$0])).tag($0) }
                    }
                    Text("Friends you invite get the other sides. A side nobody has joined yet is played by a bot until its player arrives.")
                        .font(.caption).foregroundStyle(Theme.dim)
                }
                Section("Turn time limit (soft)") {
                    Picker("Time per turn", selection: $hours) {
                        ForEach([12.0, 24, 48, 72, 168], id: \.self) { Text($0 == 168 ? "7 days" : "\(Int($0)) hours").tag($0) }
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
                        store.online.create(PendingMatch(seed: .random(in: 1..<1_000_000_000), toggles: toggles, players: players, hostGroup: side, turnHours: hours))
                        done()
                    }.buttonStyle(.brassProminent)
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

    var body: some View {
        let service = store.online
        NavigationStack {
            List {
                if !service.signedIn {
                    Section {
                        Text(service.signInNote ?? "Signing in to Game Center…").font(.footnote).foregroundStyle(Theme.dim)
                        Button("Try again") { service.start() }
                    }
                } else if service.rows.isEmpty {
                    Section { Text(service.loading ? "Loading…" : "No online games yet. Start one from the setup screen.").font(.footnote).foregroundStyle(Theme.dim) }
                }
                ForEach(service.rows) { row in
                    Button { service.open(row.id); done() } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title).font(.subheadline.weight(.semibold))
                                Text(row.status).font(.caption).foregroundStyle(row.yourTurn ? Theme.brass : Theme.dim)
                            }
                            Spacer()
                            if row.yourTurn { Image(systemName: "bell.badge").foregroundStyle(Theme.brass) }
                        }
                    }
                }
            }
            .refreshable { service.refresh() }
            .onAppear { service.start() }
            .navigationTitle("My online games")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done", action: done) }
        }
        .preferredColorScheme(.dark)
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
        if let w = online.waitingFor { return "Waiting for \(w.player ?? "a friend") (\(w.power))" + (deadline.map { ". Soft limit \($0)." } ?? ".") }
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
