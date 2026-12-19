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
    /// The last launch died before it settled, or the save would not load: ask before opening it again.
    private(set) var recovering = false
    /// Finished wars, kept on this device only. Created once; also fed by online matches.
    let profile = ProfileStore()
    let rules: Rules
    /// The home screen shows (every launch starts there). Opening or starting a game sets it false; Home in settings sets it true.
    var atHome = true {
        didSet { if atHome { botTask?.cancel() } else { scheduleBot() } }
    }
    /// A solo war is saved on this device and can be resumed from the home screen.
    private(set) var soloSaved = false
    /// From Start until the new war is on screen: the setup's Start button is disabled and "Setting up the war…" shows,
    /// instead of the home screen (or the previous war) sitting there for the seconds the first map takes to build.
    private(set) var starting = false
    private var startWait = 0
    /// Bumped to ask the map to fly to a location.
    private(set) var focus: (loc: String, n: Int)?

    /// Set while a sheet is up: the war waits, and the sheet's menus aren't rebuilt under the player's finger.
    var paused = false {
        didSet { if paused { botTask?.cancel() } else { scheduleBot() } }
    }

    /// Online play (the Iron Tide server). Created once; people who only play solo are never asked to sign in.
    @ObservationIgnored let online = OnlineService()
    @ObservationIgnored private let engine = EngineHost()
    @ObservationIgnored private var botTask: Task<Void, Never>?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var inFlight = 0
    @ObservationIgnored private var advanceGate = AdvanceTapGate()
    @ObservationIgnored private var advanceTask: Task<Void, Never>?

    /// Online, a phase advance is on its way to the server (advance buttons say "Waiting for server").
    var advancing: Bool { game?.online?.advancing ?? false }

    private static let saveURL = URL.documentsDirectory.appending(path: "ironTide.save.json")

    /// Set while a launch is still unproven. A crash leaves it set, which is how the next launch knows.
    private static let unfinishedKey = "launchUnfinished"

    init() {
        rules = engine.rules()
        online.store = self
        soloSaved = Self.savedGame != nil
        let crashed = UserDefaults.standard.bool(forKey: Self.unfinishedKey)
        if Self.savedGame == nil {
            ready = true
        } else if crashed {
            recovering = true
            ready = true
        } else {
            load()
        }
        Self.applyLaunchArguments(self)
    }

    private static var savedGame: String? {
        guard let data = try? String(contentsOf: saveURL, encoding: .utf8), !data.isEmpty else { return nil }
        return data
    }

    private func load() {
        guard let data = Self.savedGame else { ready = true; return }
        UserDefaults.standard.set(true, forKey: Self.unfinishedKey)
        send(["kind": "load", "data": data]) { [weak self] in
            self?.inFlight -= 1
            if let s = self, s.startWait > 0 { s.startWait -= 1 }
            self?.recovering = true
            self?.ready = true
        }
    }

    /// The app has stayed up with the game on screen, or is leaving the foreground normally.
    func launchSettled() { UserDefaults.standard.set(false, forKey: Self.unfinishedKey) }

    /// Loads the save with any open battle closed, so the screen that may have failed isn't rebuilt at once.
    func resumeSavedGame() {
        recovering = false
        ready = false
        load()
        send(["kind": "closeBattle"])
    }

    /// Sets the save aside (it is kept beside the new one, not deleted) and goes to the setup screen.
    func setSaveAside() {
        let backup = Self.saveURL.deletingPathExtension().appendingPathExtension("bak.json")
        try? FileManager.default.removeItem(at: backup)
        try? FileManager.default.moveItem(at: Self.saveURL, to: backup)
        recovering = false
        launchSettled()
    }

    func send(_ event: [String: any Sendable], failed: (@MainActor @Sendable () -> Void)? = nil) {
        guard advanceGate.allow(event["kind"] as? String, at: .now) else { return } // a double tap on Done buying, End turn...
        inFlight += 1
        engine.send(event, failed: failed) { [weak self] view in self?.apply(view) }
    }

    /// A short message over the game, the same one bridge messages use.
    func show(_ message: String) {
        toast = message
        toastTask?.cancel()
        toastTask = Task { try? await Task.sleep(for: .seconds(3.2)); if !Task.isCancelled { toast = nil } }
    }

    func focus(on loc: String) { focus = (loc, (focus?.n ?? 0) + 1) }
    func tap(_ loc: String?) { send(loc.map { ["kind": "tap", "loc": $0] } ?? ["kind": "tap"]) }

    /// How the sharing question names a finished war: the human power(s), the result, the round and the day (web: describeWar).
    func warLabel(_ g: GameVM?) -> String {
        guard let g else { return "" }
        let humans = rules.powers.filter { g.controllers[$0.id] == "human" }.map(\.name)
        let result = g.header.winner == "draw" ? "a draw" : g.header.winner.map { "\($0) won" } ?? "unfinished"
        return "\(humans.isEmpty ? "CPU only" : humans.joined(separator: ", ")), \(result) in round \(g.header.round), \(Date().formatted(date: .abbreviated, time: .omitted))"
    }

    func power(_ id: String) -> Rules.Power? { rules.powers.first { $0.id == id } }
    func color(_ id: String) -> Color { Color(hex: power(id)?.color ?? "#9a8f6c") }
    func powerName(_ id: String) -> String { power(id)?.name ?? "Neutral" }

    private func apply(_ view: ViewModel) {
        inFlight -= 1
        if startWait > 0 { startWait -= 1 }
        ready = true
        game = view.game
        if let f = view.finished { profile.add(f) }
        if let t = view.telemetry { online.uploadSolo(t, label: warLabel(view.game)) }
        if view.game == nil { atHome = true }
        online.sync(view.game?.online)
        // the bridge holds advances while one is on its way, for at most a few seconds: ask again when that ends
        advanceTask?.cancel()
        if let ms = view.game?.online?.advanceWait, ms > 0 {
            advanceTask = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(Int(ms) + 20))
                if !Task.isCancelled { self?.send(["kind": "refresh"]) }
            }
        }
        if view.replay?.replay.key != replay?.replay.key { replay = view.replay }
        // an online game lives on the server and never sends a save, so the solo save is left alone
        if let save = view.save { try? save.write(to: Self.saveURL, atomically: true, encoding: .utf8); soloSaved = !save.isEmpty }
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
        guard !paused, !atHome, inFlight == 0, let h = game?.header, h.bot, replay == nil else { return }
        let delay = h.phase == "combat" ? 450 : 110
        botTask = Task {
            try? await Task.sleep(for: .milliseconds(delay))
            if !Task.isCancelled { send(["kind": "botStep"]) }
        }
    }

    func goHome() { atHome = true }

    /// Back into the saved solo war. An online game may have replaced it in the engine, so it is loaded again from the save.
    func resumeSolo() {
        online.closed()
        atHome = false
        if game == nil || game?.online != nil { load() }
    }

    // MARK: - New games

    func newGame(controllers: [String: String], toggles: [String: Bool], seed: Int = .random(in: 1..<1_000_000_000)) {
        starting = true
        startWait = inFlight + 1 // views arrive in the order events were sent: this many more, and the new war is in
        atHome = false
        send(["kind": "newGame", "seed": seed, "controllers": controllers, "toggles": toggles]) { [weak self] in
            self?.inFlight -= 1
            self?.startWait = 0
            self?.starting = false
            self?.show("Couldn't start the war. Try again.")
            self?.atHome = true
        }
    }

    /// The new war's first view has arrived (the game screen can be built under the "Setting up the war…" screen).
    var newWarArrived: Bool { startWait == 0 }

    /// The game screen is up with the new war: the "Setting up the war…" screen goes.
    func gameShown() { if starting, newWarArrived { starting = false } }

    /// `-demo solo|hotseat|battle` starts straight into a game, `-demo setup` opens the new-game screen; for simulator testing.
    private static func applyLaunchArguments(_ store: GameStore) {
        #if DEBUG
        guard let demo = UserDefaults.standard.string(forKey: "demo") else { return }
        if demo == "home" { store.online.loadDemoRows(); return }
        if demo == "setup" { return } // HomeView opens the new-game screen
        let ids = store.rules.powers.map(\.id)
        let controllers = Dictionary(uniqueKeysWithValues: ids.map { ($0, demo == "hotseat" || $0 == "J" ? "human" : "bot") })
        store.recovering = false
        store.newGame(controllers: controllers, toggles: [:], seed: 1942)
        // `-demoEvents '[{"kind":"tap","loc":"manchu_steppe"},…]'`: bridge events played after the demo starts (flat values
        // only), so a simulator screenshot can show a given moment of a turn.
        let args = ProcessInfo.processInfo.arguments // read raw: the defaults domain would parse the JSON as a property list
        if let i = args.firstIndex(of: "-demoEvents"), i + 1 < args.count, case let json = args[i + 1],
           let list = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [[String: Any]] {
            for e in list {
                var event: [String: any Sendable] = [:]
                for (k, v) in e {
                    if let n = v as? NSNumber { event[k] = CFGetTypeID(n) == CFBooleanGetTypeID() ? n.boolValue : n.intValue } else if let s = v as? String { event[k] = s }
                }
                store.send(event)
            }
        }
        #endif
    }

}

/// Drops a second tap on a button that moves the game to its next phase (Done buying, Go to combat, End turn, research,
/// the "move on?" confirm) within `gap` seconds of the first, so a double tap never skips a phase. Every other event,
/// including buying (+ three times buys three), always goes through. Online, the bridge also waits for the server's
/// answer before taking another advance (bridge.ts advanceWait); web: remote.ts advanceTiming.
struct AdvanceTapGate {
    static let kinds: Set<String> = ["endPhase", "advanceConfirm", "research"]
    var gap: TimeInterval = 0.6
    private var last: [String: Date] = [:]

    mutating func allow(_ kind: String?, at now: Date) -> Bool {
        guard let kind, Self.kinds.contains(kind) else { return true }
        if let t = last[kind], now.timeIntervalSince(t) >= 0, now.timeIntervalSince(t) < gap { return false }
        last[kind] = now
        return true
    }
}

extension Color {
    init(hex: String) {
        let v = UInt32(hex.dropFirst(), radix: 16) ?? 0x999999
        self.init(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
    }
}
