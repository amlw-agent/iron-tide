import SwiftUI
import GameKit
import Compression
import UserNotifications

// THROWAWAY Game Center spike. Never merged to main.

final class Spike: NSObject, ObservableObject, GKLocalPlayerListener, GKFriendRequestComposeViewControllerDelegate {
    func friendRequestComposeViewControllerDidFinish(_ vc: GKFriendRequestComposeViewController) { vc.dismiss(animated: true) }
    @Published var email = ""
    @Published var log: [String] = []
    @Published var match: GKTurnBasedMatch?
    @Published var showMatchmaker = false
    func say(_ s: String) {
        let f = DateFormatter(); f.dateFormat = "HH:mm:ss"
        print("GCSPIKE \(f.string(from: Date())) \(s)"); DispatchQueue.main.async { self.log.insert("\(f.string(from: Date())) \(s)", at: 0) }
    }
    func auth() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { ok, e in self.say("notif auth=\(ok) \(e?.localizedDescription ?? "")") }
        GKLocalPlayer.local.authenticateHandler = { vc, err in
            if let vc { UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first?.present(vc, animated: true) }
            if let err { let n = err as NSError; self.say("auth error: \(err.localizedDescription) domain=\(n.domain) code=\(n.code) info=\(n.userInfo)"); print("GCSPIKE auth error \(n)") }
            if GKLocalPlayer.local.isAuthenticated {
                self.say("authed as \(GKLocalPlayer.local.displayName) [\(GKLocalPlayer.local.gamePlayerID)]")
                GKLocalPlayer.local.register(self)
            }
        }
    }
    // Listener
    func player(_ player: GKPlayer, receivedTurnEventFor m: GKTurnBasedMatch, didBecomeActive: Bool) {
        say("TURN EVENT match=\(m.matchID.suffix(10)) active=\(didBecomeActive) dataBytes=\(m.matchData?.count ?? -1) msg=\(m.message ?? "nil")")
        DispatchQueue.main.async { if self.match?.matchID == m.matchID || self.match == nil { self.match = m } }
    }
    func player(_ player: GKPlayer, matchEnded m: GKTurnBasedMatch) { say("MATCH ENDED \(m.matchID.suffix(10))") }
    func player(_ player: GKPlayer, wantsToQuitMatch m: GKTurnBasedMatch) { say("wantsToQuit") }

    func describe(_ m: GKTurnBasedMatch) {
        say("match \(m.matchID.suffix(10)) status=\(m.status.rawValue) maxData=\(m.matchDataMaximumSize) dataBytes=\(m.matchData?.count ?? 0)")
        for (i, p) in m.participants.enumerated() {
            say(" p\(i) \(p.player?.displayName ?? "<open seat>") status=\(p.status.rawValue) outcome=\(p.matchOutcome.rawValue) timeout=\(p.timeoutDate.map { "\($0)" } ?? "nil") lastTurn=\(p.lastTurnDate.map { "\($0)" } ?? "nil")")
        }
        say(" current=\(m.currentParticipant?.player?.displayName ?? "none")")
    }
    func reload() {
        guard let m = match else { return }
        m.loadMatchData { d, e in self.say("reload: bytes=\(d?.count ?? -1) err=\(e?.localizedDescription ?? "-")"); self.describe(m) }
    }
    // payload: JSON array of pseudo-random strings, zlib compressed
    func payload(rawKB: Int) -> Data {
        var s = "["; var rng = SystemRandomNumberGenerator()
        while s.utf8.count < rawKB * 1024 { s += "{\"u\":\(UInt32.random(in: 0...99999, using: &rng)),\"n\":\"\(UUID().uuidString)\"}," }
        s += "{}]"
        let raw = Data(s.utf8)
        let out = try! (raw as NSData).compressed(using: .zlib) as Data
        say("payload raw=\(raw.count) zlib=\(out.count)")
        return out
    }
    func endTurn(timeout: TimeInterval, kb: Int, selfNext: Bool = false, message: String = "Your turn: spike") {
        guard let m = match else { return say("no match") }
        let data = payload(rawKB: kb)
        let cur = m.currentParticipant
        let others = m.participants.filter { $0 != cur }
        let next: [GKTurnBasedParticipant] = selfNext ? [cur!] : (others.isEmpty ? [cur!] : others)
        m.message = message
        m.endTurn(withNextParticipants: next, turnTimeout: timeout, match: data) { e in
            self.say("endTurn timeout=\(Int(timeout))s kb=\(kb) next=\(next.map { $0.player?.displayName ?? "open" }) -> \(e?.localizedDescription ?? "OK")")
            self.describe(m)
        }
    }
    func resetAll() {
        GKTurnBasedMatch.loadMatches { ms, e in
            self.say("reset: \(ms?.count ?? 0) matches")
            for m in ms ?? [] {
                let others = m.participants.filter { $0 != m.currentParticipant && $0.status != .done }
                let done: (Error?) -> Void = { e in self.say("quit \(m.matchID.suffix(10)): \(e?.localizedDescription ?? "OK")"); m.remove { e in self.say("remove \(m.matchID.suffix(10)): \(e?.localizedDescription ?? "OK")") } }
                if m.status == .open {
                    if m.currentParticipant?.player == GKLocalPlayer.local && others.isEmpty { for q in m.participants where q.matchOutcome == .none { q.matchOutcome = .tied }; m.endMatchInTurn(withMatch: m.matchData ?? Data(), completionHandler: done) }
                    else if m.currentParticipant?.player == GKLocalPlayer.local { m.participantQuitInTurn(with: .quit, nextParticipants: others, turnTimeout: GKTurnTimeoutNone, match: m.matchData ?? Data(), completionHandler: done) }
                    else { m.participantQuitOutOfTurn(with: .quit, withCompletionHandler: done) }
                } else { done(nil) }
            }
        }
    }
    var friends: [GKPlayer] = []
    func loadFriends() {
        GKLocalPlayer.local.loadFriendsAuthorizationStatus { st, e in self.say("friends auth=\(st.rawValue) \(e?.localizedDescription ?? "")")
            GKLocalPlayer.local.loadFriends { ps, e in self.friends = ps ?? []; self.say("friends: \((ps ?? []).map { $0.displayName }) \(e?.localizedDescription ?? "")") }
        }
    }
    func addFriend(_ email: String) {
        let vc = GKFriendRequestComposeViewController()
        vc.addRecipients(withEmailAddresses: [email])
        vc.composeViewDelegate = self
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first?.present(vc, animated: true)
        say("friend request composer for \(email)")
    }
    func inviteFirstFriend() {
        guard let f = friends.first else { return say("no friends loaded") }
        let r = GKMatchRequest(); r.minPlayers = 2; r.maxPlayers = 3; r.recipients = [f]
        r.recipientResponseHandler = { p, resp in self.say("invite response \(p.displayName): \(resp.rawValue)") }
        GKTurnBasedMatch.find(for: r) { m, e in
            self.say("invite find: \(e?.localizedDescription ?? "OK")")
            if let m { DispatchQueue.main.async { self.match = m }; self.describe(m) }
        }
    }
    func inviteByID() {
        let duo = "A:_1e3b319bbdf7cfde6e91f6a3ef68ad66", pm = "A:_d7532f909b40183ee8c0490f902abb00"
        let other = GKLocalPlayer.local.gamePlayerID == duo ? pm : duo
        GKPlayer.loadPlayers(forIdentifiers: [other]) { ps, e in
            self.say("loadPlayers: \((ps ?? []).map { $0.displayName }) \(e?.localizedDescription ?? "")")
            guard let p = ps?.first else { return }
            let r = GKMatchRequest(); r.minPlayers = 2; r.maxPlayers = 3; r.recipients = [p]
            r.recipientResponseHandler = { p, resp in self.say("invite response \(p.displayName): \(resp.rawValue)") }
            GKTurnBasedMatch.find(for: r) { m, e in
                self.say("invite find: \(e?.localizedDescription ?? "OK")")
                if let m { DispatchQueue.main.async { self.match = m }; self.describe(m) }
            }
        }
    }
    func acceptInvites() {
        GKTurnBasedMatch.loadMatches { ms, e in
            self.say("accept: \(ms?.count ?? 0) matches \(e?.localizedDescription ?? "")")
            for m in ms ?? [] {
                self.describe(m)
                if m.participants.contains(where: { $0.player == GKLocalPlayer.local && $0.status == .invited }) {
                    m.acceptInvite { _, e in self.say("acceptInvite: \(e?.localizedDescription ?? "OK")"); self.describe(m); DispatchQueue.main.async { self.match = m } }
                }
            }
        }
    }
    func auto2() {
        let r = GKMatchRequest(); r.minPlayers = 2; r.maxPlayers = 2; r.playerGroup = 1942
        GKTurnBasedMatch.find(for: r) { m, e in
            self.say("auto2 find: \(e?.localizedDescription ?? "OK")")
            if let m { DispatchQueue.main.async { self.match = m }; self.describe(m) }
        }
    }
    func automatch() {
        let r = GKMatchRequest(); r.minPlayers = 2; r.maxPlayers = 3
        GKTurnBasedMatch.find(for: r) { m, e in
            self.say("find: \(e?.localizedDescription ?? "OK")")
            if let m { DispatchQueue.main.async { self.match = m }; self.describe(m) }
        }
    }
}

struct Matchmaker: UIViewControllerRepresentable {
    let spike: Spike
    func makeUIViewController(context: Context) -> GKTurnBasedMatchmakerViewController {
        let r = GKMatchRequest(); r.minPlayers = 2; r.maxPlayers = 3
        let vc = GKTurnBasedMatchmakerViewController(matchRequest: r)
        vc.turnBasedMatchmakerDelegate = context.coordinator
        return vc
    }
    func updateUIViewController(_ u: GKTurnBasedMatchmakerViewController, context: Context) {}
    func makeCoordinator() -> Coord { Coord(spike) }
    final class Coord: NSObject, GKTurnBasedMatchmakerViewControllerDelegate {
        let s: Spike; init(_ s: Spike) { self.s = s }
        func turnBasedMatchmakerViewControllerWasCancelled(_ v: GKTurnBasedMatchmakerViewController) { s.showMatchmaker = false }
        func turnBasedMatchmakerViewController(_ v: GKTurnBasedMatchmakerViewController, didFailWithError e: Error) { s.say("matchmaker err \(e.localizedDescription)"); s.showMatchmaker = false }
    }
}

@main struct SpikeApp: App {
    @StateObject var s = Spike()
    var body: some Scene {
        WindowGroup {
            VStack(spacing: 6) {
                Text(s.match.map { "Match \($0.matchID.prefix(6))" } ?? "No match").font(.headline)
                ScrollView(.horizontal) { HStack {
                    Button("Matchmaker") { s.showMatchmaker = true }
                    Button("RESET ALL") { s.resetAll() }
                    Button("Automatch") { s.automatch() }
                    Button("AUTO2") { s.auto2() }
                    Button("INVITE OTHER") { s.inviteByID() }
                    Button("ACCEPT") { s.acceptInvites() }
                    Button("Friends") { s.loadFriends() }
                    Button("Add friend") { s.addFriend(s.email) }
                    Button("Invite 1st") { s.inviteFirstFriend() }
                    Button("Describe") { if let m = s.match { s.describe(m) } }
                    Button("Reload") { s.reload() }
                    Button("Load all") { GKTurnBasedMatch.loadMatches { ms, e in s.say("matches: \(ms?.count ?? -1) \(e?.localizedDescription ?? "")"); if let m = ms?.first(where: { $0.status == .open }) ?? ms?.first { DispatchQueue.main.async { s.match = m }; s.describe(m) } } }
                }.buttonStyle(.bordered) }
                TextField("other account email", text: $s.email).textFieldStyle(.roundedBorder).textInputAutocapitalization(.never).autocorrectionDisabled()
                Text("End turn (next=other, 8KB):")
                ScrollView(.horizontal) { HStack {
                    Button("1h") { s.endTurn(timeout: 3600, kb: 8) }
                    Button("12h") { s.endTurn(timeout: 43200, kb: 8) }
                    Button("24h") { s.endTurn(timeout: 86400, kb: 8) }
                    Button("7d") { s.endTurn(timeout: 604800, kb: 8) }
                    Button("none") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 8) }
                }.buttonStyle(.bordered) }
                Text("Payload (raw KB -> zlib), next=other:")
                ScrollView(.horizontal) { HStack {
                    Button("7KB") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 7) }
                    Button("60KB") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 60) }
                    Button("300KB") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 300) }
                    Button("1MB") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 1024) }
                    Button("SELF 1KB") { s.endTurn(timeout: GKTurnTimeoutNone, kb: 1, selfNext: true, message: "spectator update") }
                }.buttonStyle(.bordered) }
                List(s.log, id: \.self) { Text($0).font(.system(size: 10, design: .monospaced)) }.listStyle(.plain)
            }
            .padding(8)
            .sheet(isPresented: $s.showMatchmaker) { Matchmaker(spike: s) }
            .onAppear { s.auth() }
        }
    }
}
