// Single source of truth for the UI. Survives any window resize (fold / unfold / split view) because
// no view owns game state.
import Observation
import SwiftUI

@MainActor @Observable
final class GameStore {
    private(set) var game: GameVM?
    private(set) var replay: ReplayItem?
    private(set) var toast: String?
    private(set) var ready = false
    let rules: Rules
    /// Bumped to ask the map to fly to a location.
    private(set) var focus: (loc: String, n: Int)?

    /// Set while a sheet is up: the war waits, and the sheet's menus aren't rebuilt under the player's finger.
    var paused = false {
        didSet { if paused { botTask?.cancel() } else { scheduleBot() } }
    }

    @ObservationIgnored private let engine = EngineHost()
    @ObservationIgnored private var botTask: Task<Void, Never>?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var inFlight = 0

    private static let saveURL = URL.documentsDirectory.appending(path: "ironTide.save.json")

    init() {
        rules = engine.rules()
        if let data = try? String(contentsOf: Self.saveURL, encoding: .utf8), !data.isEmpty {
            send(["kind": "load", "data": data])
        } else {
            ready = true
        }
        Self.applyLaunchArguments(self)
    }

    func send(_ event: [String: any Sendable]) {
        inFlight += 1
        engine.send(event) { [weak self] view in self?.apply(view) }
    }

    func focus(on loc: String) { focus = (loc, (focus?.n ?? 0) + 1) }
    func tap(_ loc: String?) { send(loc.map { ["kind": "tap", "loc": $0] } ?? ["kind": "tap"]) }

    func power(_ id: String) -> Rules.Power? { rules.powers.first { $0.id == id } }
    func color(_ id: String) -> Color { Color(hex: power(id)?.color ?? "#9a8f6c") }
    func powerName(_ id: String) -> String { power(id)?.name ?? "Neutral" }

    private func apply(_ view: ViewModel) {
        inFlight -= 1
        ready = true
        game = view.game
        if view.replay?.replay.key != replay?.replay.key { replay = view.replay }
        if let save = view.save { try? save.write(to: Self.saveURL, atomically: true, encoding: .utf8) }
        if let t = view.toast {
            toast = t
            toastTask?.cancel()
            toastTask = Task { try? await Task.sleep(for: .seconds(3.2)); if !Task.isCancelled { toast = nil } }
        }
        scheduleBot()
    }

    /// Bots play one action at a time so the player can watch the war move.
    private func scheduleBot() {
        botTask?.cancel()
        guard !paused, inFlight == 0, let h = game?.header, h.bot, replay == nil else { return }
        let delay = h.phase == "combat" ? 450 : 110
        botTask = Task {
            try? await Task.sleep(for: .milliseconds(delay))
            if !Task.isCancelled { send(["kind": "botStep"]) }
        }
    }

    // MARK: - New games

    func newGame(controllers: [String: String], toggles: [String: Bool], seed: Int = .random(in: 1..<1_000_000_000)) {
        send(["kind": "newGame", "seed": seed, "controllers": controllers, "toggles": toggles])
    }

    /// `-demo solo|hotseat|battle` starts straight into a game; used for simulator testing.
    private static func applyLaunchArguments(_ store: GameStore) {
        #if DEBUG
        guard let demo = UserDefaults.standard.string(forKey: "demo") else { return }
        let ids = store.rules.powers.map(\.id)
        let controllers = Dictionary(uniqueKeysWithValues: ids.map { ($0, demo == "hotseat" || $0 == "J" ? "human" : "bot") })
        store.newGame(controllers: controllers, toggles: [:], seed: 1942)
        #endif
    }
}

extension Color {
    init(hex: String) {
        let v = UInt32(hex.dropFirst(), radix: 16) ?? 0x999999
        self.init(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
    }
}
