// Gameplay sharing for local wars (solo and hotseat), asked for first. Web twin: apps/web/src/telemetry.ts and SoloSharing.tsx.
//
// When a local war ends the bridge hands over its record: seed, settings, who played each power (human or CPU), every
// move (never chat) and the result. The upload adds the platform ("ios") and the app version, and, signed out, a random
// install id made on this device (signed in, the server files it under the account's random gameplay id and no install
// id is sent). No name or email is sent.
//
// Nothing is uploaded until the player chooses. The choice is per device: not chosen yet, Share or Don't share. A war is
// sent only when this device says Share AND, when signed in, the account's "Share gameplay data" is on. Consent is per
// war: a war is eligible only if it ended while this device already said Share, or if the player chose Share on that same
// war's question (which names it). A war whose question was put off is never sent because sharing was turned on
// generically or another war's question was answered; Don't share for a war drops it. Waiting wars are kept in Application Support (at most
// `queueMax`), retried with backoff at most `maxTries` times, and sent at most once. Don't share deletes the install id
// and every waiting record for good. An upload already on its way may still finish, and turning sharing off doesn't
// delete games already uploaded. Signing in or out never changes the choice.
import Foundation
import Observation
import SwiftUI

@MainActor @Observable
final class SoloSharing {
    enum Choice: String { case share, dont }
    /// Per war: `ask` waits for the first answer, `pending` may upload (and retries), `never` and `done` never upload.
    enum WarState: String { case ask, pending, never, done }
    /// What the account says, when it matters (signed in): `loading` until `/me` has come back.
    enum AccountGate { case signedOut, loading, on, off }

    /// This device's answer; nil until the player has chosen (nothing is uploaded).
    private(set) var choice: Choice?
    /// Show the first question by itself: the latest finished war waits for its answer, the device choice isn't made,
    /// and the question wasn't put off.
    private(set) var awaitingAnswer = false
    /// The war whose own question was opened from its panel ("Choose for this war").
    private(set) var askingFor: String?
    /// The id of the finished war waiting for the first answer, if any (its panel offers the prompt again).
    private(set) var waitingWar: String?

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let folder: URL
    /// Set by OnlineService: sends one upload, true when the server took it.
    @ObservationIgnored var send: (_ body: [String: Any]) async -> Bool = { _ in false }
    @ObservationIgnored var account: () -> AccountGate = { .signedOut }
    @ObservationIgnored var appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "ios"
    @ObservationIgnored private var flushing: Task<Void, Never>?
    /// The clock (tests move it on to reach retry times).
    @ObservationIgnored var now: () -> Date = { Date() }

    static let queueMax = 5
    static let maxTries = 8
    /// Wait before try n+1: 30 s, 1 min, 2 min ... up to 6 h (the same as the web).
    static func backoff(_ tries: Int) -> TimeInterval { min(30 * pow(2, Double(max(0, tries - 1))), 6 * 3600) }

    static let choiceKey = "soloSharing"
    /// Before the ask-first change: a Bool copied from the account. Only an explicit false is carried over.
    static let legacyKey = "shareGameplay"
    static let installKey = "installId"
    static let warsKey = "soloShareWars"
    /// Per waiting war: [tries so far, next try (seconds since 1970), when it was queued].
    static let retryKey = "soloShareRetry"
    /// Per waiting war: how its question names it (powers, result, round, day).
    static let labelsKey = "soloShareLabels"

    init(defaults: UserDefaults = .standard, folder: URL? = nil) {
        self.defaults = defaults
        self.folder = folder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("SoloShare", isDirectory: true)
        if let old = defaults.object(forKey: Self.legacyKey) as? Bool {
            defaults.removeObject(forKey: Self.legacyKey)
            if !old, defaults.string(forKey: Self.choiceKey) == nil { defaults.set(Choice.dont.rawValue, forKey: Self.choiceKey); defaults.removeObject(forKey: Self.installKey) }
        }
        choice = defaults.string(forKey: Self.choiceKey).flatMap(Choice.init)
        waitingWar = wars.first { $0.value == .ask }?.key
        awaitingAnswer = waitingWar != nil && choice == nil
    }

    // MARK: - State

    private var wars: [String: WarState] {
        get { (defaults.dictionary(forKey: Self.warsKey) as? [String: String] ?? [:]).compactMapValues(WarState.init) }
        set { defaults.set(newValue.mapValues(\.rawValue), forKey: Self.warsKey); waitingWar = newValue.first { $0.value == .ask }?.key }
    }
    func state(of id: String) -> WarState? { wars[id] }
    private var retry: [String: [Double]] {
        get { defaults.dictionary(forKey: Self.retryKey) as? [String: [Double]] ?? [:] }
        set { defaults.set(newValue, forKey: Self.retryKey) }
    }
    /// Wars whose records wait on this device (tests).
    var queued: [String] { retry.keys.sorted() }
    private var labels: [String: String] {
        get { defaults.dictionary(forKey: Self.labelsKey) as? [String: String] ?? [:] }
        set { defaults.set(newValue, forKey: Self.labelsKey) }
    }
    /// How the question names a waiting war; nil once it no longer waits (then no control may send it).
    func label(of id: String) -> String? { retry[id] != nil ? labels[id] : nil }
    var installId: String? { defaults.string(forKey: Self.installKey) }

    private func file(_ id: String) -> URL { folder.appendingPathComponent(id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" } + ".json") }
    private func keep(_ id: String, _ record: String) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? record.write(to: file(id), atomically: true, encoding: .utf8)
    }
    private func drop(_ id: String) { try? FileManager.default.removeItem(at: file(id)) }

    /// The device-wide choice (Settings, the setup screen, the account screen, and the first question). Share applies only
    /// to wars that end from now on: a war still waiting for its own answer stays unanswered.
    func set(_ c: Choice) {
        choice = c
        defaults.set(c.rawValue, forKey: Self.choiceKey)
        var w = wars
        switch c {
        case .dont:
            // forget this device's id and every waiting or retrying upload, so none is ever sent later
            defaults.removeObject(forKey: Self.installKey)
            for (id, s) in w where s != .done { w[id] = .never; drop(id) }
            try? FileManager.default.removeItem(at: folder)
            retry = [:]
            labels = [:]
        case .share:
            break
        }
        wars = w
        awaitingAnswer = false
        askingFor = nil
        flush()
    }

    /// The answer for one war, from the question that names it. Share makes that war (and only it) eligible, if it still
    /// waits; Don't share drops it. Leaves the device-wide choice alone.
    func answer(_ id: String, _ c: Choice) {
        var w = wars
        guard w[id] == .ask else { return }
        if c == .share, retry[id] != nil { w[id] = .pending }
        else { w[id] = .never; drop(id); var r = retry; r[id] = nil; retry = r }
        wars = w
        if askingFor == id { askingFor = nil }
        awaitingAnswer = false
        flush()
    }

    /// The first question, or a war's own question: answers for the war it names, and (first question) the device.
    func answerQuestion(_ id: String, _ c: Choice, general: Bool) {
        answer(id, c)
        if general { set(c) }
    }

    /// The account's "Share gameplay data" switch changed. Off also turns this device off (so signing out later doesn't
    /// start uploading); on never turns this device on. The account screen shows when they disagree.
    func accountChanged(on: Bool) {
        if !on, choice != .dont { set(.dont) } else { flush() }
    }

    /// The prompt was closed without an answer (Escape, or VoiceOver's escape gesture): nothing is sent, and it asks
    /// again the next time a finished war is on screen.
    func notNow() { awaitingAnswer = false; askingFor = nil }
    /// "Choose for this war" on the finished war's panel: open the question that names it.
    func remind(_ id: String) { if waitingWar == id, label(of: id) != nil { askingFor = id } }

    /// A solo war ended (or a finished save was opened again). Seen for the first time, it takes its state from the
    /// choice at that moment; only the latest unanswered war waits, an older one becomes `never`.
    func finished(_ record: String, label: String = "") {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any], let id = obj["id"] as? String else { return }
        var w = wars
        if w[id] == nil {
            var r = retry
            let t = now().timeIntervalSince1970
            switch choice {
            case .share: w[id] = .pending; keep(id, record); r[id] = [0, t, t]
            case .dont: w[id] = .never
            case nil:
                for (old, s) in w where s == .ask { w[old] = .never; drop(old); r[old] = nil }
                w[id] = .ask; keep(id, record); r[id] = [0, t, t]
                var l = labels; l[id] = label; labels = l
                awaitingAnswer = !label.isEmpty
            }
            // at most queueMax wars wait: the oldest goes first
            for old in r.keys.sorted(by: { (r[$0]?[2] ?? 0) < (r[$1]?[2] ?? 0) }).dropLast(Self.queueMax) {
                w[old] = .never; drop(old); r[old] = nil
            }
            retry = r
            wars = w
        }
        flush()
    }

    /// Sends every pending war that may go now. A failure keeps it for the next try (launch, sign-in, a change of choice),
    /// but only while Share stays on. Signed in with the account's sharing off, the war becomes `never`.
    func flush() {
        let before = flushing
        flushing = Task { await before?.value; await self.flushNow() } // one after another, so a war is never sent twice at once
    }

    /// Waits for the uploads started so far (tests).
    func settle() async { await flushing?.value }

    private func flushNow() async {
        for (id, s) in wars where s == .pending {
            guard choice == .share else { return }
            if let r = retry[id], r[1] > now().timeIntervalSince1970 { continue } // not yet: backing off
            let gate = account()
            if gate == .loading { return }
            if gate == .off { mark(id, .never); continue }
            guard let text = try? String(contentsOf: file(id), encoding: .utf8),
                  var body = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { mark(id, .never); continue }
            body["platform"] = "ios"
            body["appVersion"] = appVersion
            if gate == .signedOut {
                let iid = installId ?? UUID().uuidString.lowercased()
                defaults.set(iid, forKey: Self.installKey)
                body["installId"] = iid
            }
            if await send(body) { mark(id, .done); continue }
            guard wars[id] == .pending else { continue } // turned off meanwhile
            var r = retry[id] ?? [0, 0, now().timeIntervalSince1970]
            r[0] += 1
            if Int(r[0]) >= Self.maxTries { mark(id, .never); continue } // given up
            r[1] = now().timeIntervalSince1970 + Self.backoff(Int(r[0]))
            var all = retry; all[id] = r; retry = all
        }
    }

    private func mark(_ id: String, _ s: WarState) {
        var w = wars
        guard w[id] == .pending else { return } // turned off meanwhile: it stays never
        w[id] = s; wars = w
        drop(id)
        var r = retry; r[id] = nil; retry = r
        var l = labels; l[id] = nil; labels = l
    }
}

// MARK: - The prompt and the switch (wording matches SoloSharing.tsx)

enum SoloShareText {
    static let title = "Share finished local games?"
    static let body = "Help balance Iron Tide and improve the CPU by sharing finished local games (solo and hotseat). We send each game's settings, moves and result, the platform and app version, and a random ID: one made for this device, or your account's gameplay ID if you're signed in. No chat, name or email. Nothing is sent unless you choose Share. You can change this any time in Settings; turning it off stops future uploads, but can't stop one already on its way or delete games already sent."
    static func note(_ c: SoloSharing.Choice?) -> String {
        switch c {
        case .share: "On: local games that end from now on are shared."
        case .dont: "Off: nothing from this device is shared."
        case nil: "Not chosen yet: nothing is shared until you choose."
        }
    }
    static let warTitle = "Share this war?"
    static let scopeGeneral = [("This war", "sent only if you choose Share."), ("Future local games", "follow your choice; change it any time in Settings.")]
    static let scopeWar = [("This war", "sent only if you choose Share this war."), ("Future local games", "not changed by this answer.")]
    static let warBody = "It wasn't shared because you hadn't answered when it ended. Share sends only this war: its settings, moves and result, the platform and app version, and a random ID. No chat, name or email. Your setting for other games doesn't change."
    static let what = "Solo and hotseat games: settings, moves and result with a random ID; never chat, your name or email. A war you didn't answer for is only sent if you choose Share on that war's own question. Turning it off can't stop an upload already on its way or delete games already sent."
    static let privacy = URL(string: "https://irontide1942.com/privacy")!
}

/// The question about one finished war, which names it: by itself after its report closes while the device choice isn't
/// made ("Share finished local games?", which also sets the device choice), or from its panel ("Share this war?", which
/// answers only for it). Both answers have the same style, size and weight.
struct SoloShareDialog: View {
    let sharing: SoloSharing
    let warId: String
    @State private var general: Bool
    @State private var details = false
    @AccessibilityFocusState private var titleFocused: Bool

    init(sharing: SoloSharing, warId: String) {
        self.sharing = sharing
        self.warId = warId
        _general = State(initialValue: sharing.choice == nil)
    }

    var body: some View {
        if let label = sharing.label(of: warId) { panel(label) } // a war the question can't name is never offered
    }

    private func panel(_ label: String) -> some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("GAMEPLAY SHARING").font(.system(.caption2, design: .serif).weight(.semibold)).kerning(2).foregroundStyle(Theme.brass)
                        .accessibilityHidden(true)
                    Text(general ? SoloShareText.title : SoloShareText.warTitle).font(.system(.title2, design: .serif).weight(.bold)).foregroundStyle(Theme.text)
                        .accessibilityAddTraits(.isHeader).accessibilityFocused($titleFocused)
                    (Text(general ? "The war that just ended: " : "This war: ").bold() + Text(label))
                        .font(.body).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.ink3, in: .rect(cornerRadius: 9))
                        .overlay(alignment: .leading) { Rectangle().fill(Theme.brass).frame(width: 3) }
                        .clipShape(.rect(cornerRadius: 9))
                    // the scope at a glance: this war, and games that end later
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(general ? SoloShareText.scopeGeneral : SoloShareText.scopeWar, id: \.0) { k, v in
                            (Text("\(k): ").bold() + Text(v)).font(.body).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { buttons(label) }
                        VStack(spacing: 10) { buttons(label) }
                    }
                    // the native disclosure (its chevron turns, VoiceOver hears expanded / collapsed), with a 44 pt row,
                    // a Show / Hide label and the details at 12.9:1 (paper token; web: .soloprompt-details)
                    DisclosureGroup(isExpanded: $details) {
                        Text(general ? SoloShareText.body + " Your answer also applies to this war." : SoloShareText.warBody)
                            .font(.body).foregroundStyle(Theme.paper).lineSpacing(5).fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                    } label: {
                        Text(details ? "Hide details" : "Show details").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
                    }
                    .tint(Theme.brass)
                    Link("Privacy policy", destination: SoloShareText.privacy).font(.body).foregroundStyle(Theme.dim)
                    // a hardware keyboard's Escape closes it without an answer
                    Button("Not now", action: sharing.notNow).keyboardShortcut(.cancelAction).frame(width: 0, height: 0).opacity(0).accessibilityHidden(true)
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: 460, maxHeight: 560)
            .fixedSize(horizontal: false, vertical: true)
            .background(Theme.ink2, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.line))
            .padding(16)
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape, sharing.notNow)
        }
        .onAppear { titleFocused = true }
    }

    @ViewBuilder private func buttons(_ label: String) -> some View {
        Button { sharing.answerQuestion(warId, .share, general: general) } label: { Text(general ? "Share" : "Share this war").frame(maxWidth: .infinity) }.buttonStyle(.brass)
            .accessibilityHint(general ? "Shares this war (\(label)) and local games that end later" : "Shares only this war: \(label)")
        Button { sharing.answerQuestion(warId, .dont, general: general) } label: { Text(general ? "Don't share" : "Don't share this war").frame(maxWidth: .infinity) }.buttonStyle(.brass)
            .accessibilityHint(general ? "Nothing from this device is shared" : "This war is never shared")
    }
}

/// The permanent switch: Settings, the new-game screen and the account screen. Off until the player turns it on.
struct SoloShareToggle: View {
    let sharing: SoloSharing

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Toggle("Share finished local games", isOn: Binding(get: { sharing.choice == .share }, set: { sharing.set($0 ? .share : .dont) }))
                .tint(Theme.brass)
                .accessibilityValue(sharing.choice == nil ? "Off, not chosen yet" : sharing.choice == .share ? "On" : "Off")
            Text("\(SoloShareText.note(sharing.choice)) \(SoloShareText.what)").font(.caption).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true)
            Link("Privacy policy", destination: SoloShareText.privacy).font(.caption).foregroundStyle(Theme.dim)
        }
    }
}
