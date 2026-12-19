// Screens for online play on the Iron Tide server: a new game (sides, time limit, rules, friends to invite), the lobby,
// the list of games with invitations and friends, and the banner shown over a game. See OnlineService.swift.
// Web counterparts: apps/web/src/Online.tsx and Friends.tsx.
import SwiftUI

/// Turn time limits offered (hours). The server passes a turn when its time runs out.
private let turnChoices: [Double] = [0.25, 1, 12, 24, 48, 72, 168]
private func hoursText(_ h: Double) -> String {
    h < 1 ? "\(Int(h * 60)) minutes" : h == 168 ? "7 days" : h == 1 ? "1 hour" : "\(Int(h)) hours"
}

struct OnlineLobbyView: View {
    /// Said under Find a game before it is pressed (and as its VoiceOver hint): matchmaking always uses public games.
    /// Web: findDisclosure in FindGame.tsx; docs/PRIVACY.md, "Finding players".
    static func findDisclosure(handle: String?) -> String {
        let who = handle.map { " (@\($0))" } ?? ""
        return "Your game and your handle\(who) will appear in Open games, where any signed-in player can see and join it. "
            + "To play only with people you invite, use Create game with Public game off instead."
    }
    /// Under the Public game switch (web: visibilityNote).
    static func visibilityNote(_ isPublic: Bool) -> String {
        isPublic ? "Public: listed in Open games with your handle, where any signed-in player can see and join it."
                 : "Invite only: only players you invite or give the code to can join. Switch Public game on to list it in Open games."
    }
    let store: GameStore
    let done: () -> Void
    @State private var name = ""
    @State private var players = 2
    @State private var side = 0
    @State private var hours = 24.0
    @State private var invite: Set<String> = []
    @State private var code = ""
    @State private var toggles = HomeView.defaultToggles
    @State private var isPublic = false
    @State private var reporting: SafetyTarget?
    @State private var blocking: SafetyTarget?

    private var sides: [[String]] { store.rules.onlineSplits["\(players)"] ?? [] }
    private func label(_ g: [String]) -> String { g.map(store.powerName).joined(separator: " and ") }
    private var service: OnlineService { store.online }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Game name", text: $name)
                    Stepper("\(players) players", value: $players, in: 2...5)
                    Picker("You play", selection: $side) {
                        ForEach(sides.indices, id: \.self) { Text(label(sides[$0])).tag($0) }
                    }
                    Picker("Time per turn", selection: $hours) {
                        ForEach(turnChoices, id: \.self) { Text(hoursText($0)).tag($0) }
                    }
                    Toggle("Public game", isOn: $isPublic).tint(Theme.brass)
                        .accessibilityHint(Self.visibilityNote(isPublic))
                } header: { Text("Game") } footer: {
                    Text(Self.visibilityNote(isPublic) + " "
                         + "When a player's time runs out, their turn passes automatically. Everyone gets a notification when it's their turn.")
                }
                if !service.friends.isEmpty {
                    Section {
                        ForEach(service.friends) { f in
                            Button {
                                if invite.contains(f.id) { invite.remove(f.id) } else if invite.count < players - 1 { invite.insert(f.id) }
                            } label: {
                                HStack {
                                    Text("\(avatar(f.avatar)) \(f.name)").foregroundStyle(Theme.text)
                                    Text("@\(f.handle)").font(.caption).foregroundStyle(Theme.dim)
                                    Spacer()
                                    if invite.contains(f.id) { Image(systemName: "checkmark").foregroundStyle(Theme.brass) }
                                }
                            }
                        }
                    } header: { Text("Invite friends (up to \(players - 1))") } footer: {
                        Text("The game waits in a lobby until every side has a player, or until you press Start now (the CPU plays empty sides, and a player who joins later takes over).")
                    }
                }
                Section("Rules") {
                    ForEach(store.rules.options) { o in
                        Toggle(o.label, isOn: Binding(get: { toggles[o.key] ?? true }, set: { toggles[o.key] = $0 })).tint(Theme.brass)
                    }
                }
                Section {
                    Button("Create game") {
                        service.create(.init(name: name.trimmingCharacters(in: .whitespaces).isEmpty ? "\(service.account?.name ?? "My") war" : name,
                                             players: players, hostGroup: side, turnHours: hours, toggles: toggles, isPublic: isPublic, invite: Array(invite)))
                        done()
                    }.buttonStyle(.brassProminent)
                    Button("Find a game with \(players) players") { service.find(players: players); done() }.buttonStyle(.brass)
                        .accessibilityHint(Self.findDisclosure(handle: service.account.map { $0.handleShown ?? $0.handle }))
                } footer: {
                    Text(Self.findDisclosure(handle: service.account.map { $0.handleShown ?? $0.handle }))
                }
                openGamesSection
                Section("Join with a code") {
                    HStack {
                        TextField("Invite code", text: $code).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Button("Join") { service.join(code: code); done() }.disabled(code.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .onChange(of: players) { side = 0; invite = [] }
            .onAppear { service.loadOpenLobbies() }
            .refreshable { service.loadOpenLobbies() }
            .navigationTitle("New online game")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Cancel", action: done) }
        }
        .modifier(SafetyOverlay(service: service, report: $reporting, block: $blocking))
        .preferredColorScheme(.dark)
    }
}

extension OnlineLobbyView {
    /// Open games: public lobbies other players opened, each side with a Join button while it's free.
    @ViewBuilder var openGamesSection: some View {
        Section {
            if let until = service.openThrottledUntil {
                // Text, not colour: the countdown, the stale list, and a Retry VoiceOver can reach. Nothing moves focus.
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    let left = max(1, Int(until.timeIntervalSince(ctx.date).rounded(.up)))
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(OpenGamesThrottle.retryingIn(left)).font(.footnote.weight(.semibold))
                            Spacer()
                            Button("Retry") { service.loadOpenLobbies() }
                                .accessibilityHint("Open games will update by itself in \(left) seconds.")
                        }
                        Text("Not up to date. " + (service.openLobbiesUpdated.map { "Showing the list from \($0.formatted(date: .omitted, time: .shortened))." } ?? "The list couldn't be loaded yet."))
                            .font(.footnote).foregroundStyle(Theme.dim)
                    }
                }
            } else if let notice = service.openLobbiesNotice {
                Text(notice).font(.footnote).foregroundStyle(Theme.brass)
            }
            if let lobbies = service.openLobbies {
                if lobbies.isEmpty {
                    Text("No open games right now. Use Find a game, or create a public game.").font(.footnote).foregroundStyle(Theme.dim)
                }
                ForEach(lobbies) { l in
                    let target = SafetyTarget(l)
                    VStack(alignment: .leading, spacing: 6) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(l.name).font(.headline)
                            Text("\(l.players) players · \(hoursText(l.turnHours)) per turn" + (l.host.handle.map { " · hosted by @\($0)" } ?? ""))
                                .font(.caption).foregroundStyle(Theme.dim)
                        }
                        .accessibilityElement(children: .combine)
                        .safetyActions(target, report: { reporting = target }, block: { blocking = target })
                        SafetyButtons(target: target, report: { reporting = target }, block: { blocking = target })
                        ForEach(l.groups, id: \.index) { g in
                            HStack(spacing: 10) {
                                HStack(spacing: 3) { ForEach(g.powers, id: \.self) { Circle().fill(store.color($0)).frame(width: 9, height: 9) } }
                                Text(g.label).font(.subheadline)
                                Spacer()
                                if g.open {
                                    Button("Join") { service.join(lobby: l.id, side: g.index); done() }.buttonStyle(.brass)
                                } else {
                                    Text("@\(g.player ?? "player")").font(.caption).foregroundStyle(Theme.dim)
                                }
                            }
                        }
                    }.padding(.vertical, 4)
                }
            } else if service.signedIn {
                if service.openLobbiesNotice == nil { Text("Loading…").font(.footnote).foregroundStyle(Theme.dim) }
            } else {
                Text("Sign in to see public games waiting for players.").font(.footnote).foregroundStyle(Theme.dim)
            }
        } header: {
            HStack { Text("Open games"); Spacer(); Button("Refresh", systemImage: "arrow.clockwise") { service.loadOpenLobbies() }.labelStyle(.iconOnly) }
        } footer: {
            Text("Public games waiting for players. Pick the side you want to play.")
        }
    }
}

/// The pre-game lobby: each side and who holds it, invitations, the invite code, and the host's Start now.
struct ServerLobbyView: View {
    /// Shown to the host of a public lobby whose time for joining ran out (web: LISTING_EXPIRED in Online.tsx).
    static let listingExpired = "This lobby is no longer listed publicly (open for joining expired). Players with the invite code or an invitation can still join, and you can start now."
    let store: GameStore
    let game: ServerGame
    @State private var confirmStart = false
    @State private var confirmLeave = false
    @State private var reporting: SafetyTarget?
    @State private var blocking: SafetyTarget?
    private var service: OnlineService { store.online }

    private var groups: [[String]] { game.config.groups ?? game.seats.map { [$0.power] } }
    private func holder(_ g: [String]) -> ServerGame.Seat? { game.seats.first { g.contains($0.power) && $0.kind == "human" } }
    private var isHost: Bool { game.hostId != nil && game.hostId == service.account?.id }
    private var open: Int { groups.filter { holder($0) == nil }.count }
    private var seated: Set<String> { Set(game.seats.compactMap(\.userId)) }
    /// P1: players this account has blocked who are in this lobby, once each (web: blockedInLobbyNote in Online.tsx).
    private var blockedHere: [ServerGame.Seat] {
        var seen = Set<String>()
        return game.seats.filter { $0.blockedByYou == true && $0.kind == "human" && seen.insert($0.userId ?? $0.power).inserted }
    }
    static func blockedNote(isHost: Bool, who: String) -> String {
        isHost ? "You've blocked \(who). They stay in this lobby unless you remove them; if you do, they're only told they were removed."
               : "You've blocked \(who). You can leave this lobby; leaving costs you nothing."
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(groups.indices, id: \.self) { i in
                        let h = holder(groups[i])
                        HStack(spacing: 10) {
                            HStack(spacing: 3) { ForEach(groups[i], id: \.self) { Circle().fill(store.color($0)).frame(width: 9, height: 9) } }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(groups[i].map(store.powerName).joined(separator: " and ")).font(.subheadline.weight(.semibold))
                                Text(store.power(groups[i][0])?.team ?? "").font(.caption).foregroundStyle(Theme.dim)
                            }
                            Spacer()
                            if let h {
                                Text((h.userName ?? "Player") + (h.handle.map { " (@\($0))" } ?? "") + (h.userId == service.account?.id ? " (you)" : "")).font(.caption.weight(.semibold)).foregroundStyle(Theme.brass)
                            } else {
                                Text("Open").font(.caption).foregroundStyle(Theme.dim)
                            }
                        }
                    }
                } header: { Text("\(game.name) · \(hoursText(game.config.turnHours)) per turn · \(game.config.public == true ? "Public" : "Invite only")") } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if isHost && game.publicListing == "expired" { Text(Self.listingExpired).foregroundStyle(Theme.brass) }
                        Text(isHost ? "The game starts by itself when every side has a player. Start now gives empty sides to the CPU; a player who joins later takes over."
                                    : "The game starts when every side has a player, or when the host starts it.")
                    }
                }
                if let code = game.inviteCode {
                    Section("Invite") {
                        HStack {
                            Text("Code: \(code)").font(.body.monospaced())
                            Spacer()
                            ShareLink(item: "Join my game of Iron Tide with the code \(code)") { Label("Share", systemImage: "square.and.arrow.up") }
                        }
                        let free = service.friends.filter { !seated.contains($0.id) }
                        if open > 0 {
                            ForEach(free) { f in
                                HStack {
                                    Text("\(avatar(f.avatar)) \(f.name)")
                                    if f.online == true { Text("online").font(.caption2).foregroundStyle(.green) }
                                    Spacer()
                                    Button("Invite") { service.invite(f, to: game.id) }.buttonStyle(.brass)
                                }
                            }
                        }
                    }
                }
                if let target = SafetyTarget(game, me: service.account?.id) {
                    Section {
                        SafetyButtons(target: target, report: { reporting = target }, block: { blocking = target })
                            .safetyActions(target, report: { reporting = target }, block: { blocking = target })
                    } footer: { Text("Something wrong with this game or its host? A moderator reads every report.") }
                }
                ForEach(blockedHere, id: \.power) { seat in
                    let who = seat.handle.map { "@\($0)" } ?? seat.userName ?? "this player"
                    Section {
                        Text(Self.blockedNote(isHost: isHost, who: who)).font(.footnote)
                        if isHost { Button("Remove \(who) from the lobby", role: .destructive) { service.removeSeat(game.id, power: seat.power) } }
                        else { Button("Leave lobby", role: .destructive) { service.leave(game.id) } }
                    }
                }
                Section {
                    if isHost {
                        Button(open == 0 ? "Start the game" : "Start now, CPU plays \(open == 1 ? "the empty side" : "\(open) empty sides")") {
                            if open == 0 { service.startNow(game.id) } else { confirmStart = true }
                        }.buttonStyle(.brassProminent)
                    }
                    Button(isHost ? "Cancel the game" : "Leave game", role: .destructive) { confirmLeave = true }
                }
            }
            .refreshable { service.reload(game.id) }
            .navigationTitle("Game lobby")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Main menu", systemImage: "house") { service.closed(); store.goHome() } }
        }
        .overlay {
            if confirmStart {
                ConfirmDialog(title: "Start without everyone?", message: "Empty sides are played by the CPU. A player who joins later takes over their side.", confirm: "Start now",
                              onConfirm: { confirmStart = false; service.startNow(game.id) }, onCancel: { confirmStart = false })
            } else if confirmLeave {
                ConfirmDialog(title: isHost ? "Cancel this game?" : "Leave this game?",
                              message: isHost ? "The game ends before it starts and comes off everyone's list." : "Your seat opens up for someone else.",
                              confirm: isHost ? "Cancel game" : "Leave game",
                              onConfirm: { confirmLeave = false; service.leave(game.id) }, onCancel: { confirmLeave = false })
            }
        }
        .modifier(SafetyOverlay(service: service, report: $reporting, block: $blocking))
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

/// Avatar ids (shared with the server and the web) as the glyph shown beside a name.
func avatar(_ id: String) -> String {
    ["anchor": "⚓", "eagle": "🦅", "star": "★", "bear": "🐻", "lion": "🦁", "sun": "☀", "wings": "🕊", "tank": "🛡", "ship": "🚢", "plane": "✈"][id] ?? "★"
}

/// All online games, invitations and friends.
struct OnlineListView: View {
    let store: GameStore
    let done: () -> Void
    @State private var leaving: OnlineService.Row?
    @State private var handle = ""
    @State private var note: String?
    /// The handle the note is about (lowercased, no @).
    @State private var noteFor: String?
    private static func bare(_ h: String) -> String { h.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "@", with: "").lowercased() }
    @State private var account = false

    var body: some View {
        let service = store.online
        NavigationStack {
            List {
                if !service.signedIn {
                    Section {
                        Text(service.signInNote ?? "Sign in to play online with friends on iPhone, iPad and the web.").font(.footnote).foregroundStyle(Theme.dim)
                        Button("Sign in") { service.askSignIn = true }.buttonStyle(.brassProminent)
                    }
                } else {
                    if !service.invites.isEmpty {
                        Section("Invitations") {
                            ForEach(service.invites) { i in
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(i.name).font(.headline)
                                    Text("@\(i.from.handle ?? "someone") invited you to play \(i.groupLabel)").font(.caption).foregroundStyle(Theme.dim)
                                    HStack {
                                        Button("Accept") { service.accept(i); done() }.buttonStyle(.brassProminent)
                                        Button("Decline") { service.decline(i) }.buttonStyle(.brass)
                                    }
                                }
                            }
                        }
                    }
                    let mine = service.rows.filter(\.yourTurn)
                    let waiting = service.rows.filter { !$0.yourTurn && !$0.finished }
                    let finished = service.rows.filter(\.finished)
                    if service.rows.isEmpty {
                        Section { Text(service.loading || !service.listLoaded ? "Loading your games…" : "No online games yet. Start one from the home screen.").font(.footnote).foregroundStyle(Theme.dim) }
                    }
                    if !mine.isEmpty {
                        Section {
                            ForEach(mine) { gameRow($0, service: service) }
                        } header: {
                            Label("Your move (\(mine.count))", systemImage: "bell.badge.fill").font(.subheadline.weight(.bold)).foregroundStyle(Theme.brass)
                        }
                    }
                    if !waiting.isEmpty { Section("Waiting for others") { ForEach(waiting) { gameRow($0, service: service) } } }
                    if !finished.isEmpty { Section("Finished") { ForEach(finished) { gameRow($0, service: service) } } }
                    friendsSection(service)
                }
            }
            .refreshable { service.refresh() }
            .onAppear { service.refresh() }
            .navigationTitle("Online")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if service.signedIn { ToolbarItem(placement: .topBarLeading) { Button("Account", systemImage: "person.crop.circle") { account = true } } }
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
            }
            .sheet(isPresented: $account) { AccountView(service: service) }
        }
        .overlay {
            if let row = leaving {
                ConfirmDialog(title: "Leave this game?", message: "Your powers go to the CPU (in a lobby, your seat opens up) and the game comes off your list.", confirm: "Leave game",
                              onConfirm: { leaving = nil; service.leave(row.id) }, onCancel: { leaving = nil })
            }
        }
        .preferredColorScheme(.dark)
    }

    @ViewBuilder private func friendsSection(_ service: OnlineService) -> some View {
        Section {
            ForEach(service.incoming) { f in
                HStack {
                    Text("\(avatar(f.avatar)) \(f.name)"); Text("@\(f.handle)").font(.caption).foregroundStyle(Theme.dim)
                    Spacer()
                    Button("Accept") { service.acceptFriend(f) }.buttonStyle(.brassProminent)
                    Button("Decline") { service.removeFriend(f) }.buttonStyle(.brass)
                }
            }
            ForEach(service.friends) { f in
                HStack {
                    Text("\(avatar(f.avatar)) \(f.name)"); Text("@\(f.handle)").font(.caption).foregroundStyle(Theme.dim)
                    if f.online == true { Text("online").font(.caption2).foregroundStyle(.green) }
                }
                .swipeActions { Button("Remove", role: .destructive) { service.removeFriend(f) } }
            }
            ForEach(service.outgoing) { f in
                HStack { Text("\(avatar(f.avatar)) \(f.name)"); Spacer(); Text("request sent").font(.caption).foregroundStyle(Theme.dim) }
                    .swipeActions { Button("Cancel", role: .destructive) { service.removeFriend(f) } }
            }
            HStack {
                TextField("Friend's handle, e.g. @ann_1234", text: $handle).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Add") {
                    let h = handle; handle = ""
                    Task { note = await service.addFriend(handle: h); noteFor = Self.bare(h) }
                }
                    .disabled(handle.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            // the message follows the request: once the friend list has them, the request was accepted
            if let note {
                let accepted = noteFor.map { h in service.friends.contains { $0.handle.lowercased() == h } } ?? false
                Text(accepted ? "You and @\(noteFor ?? "") are now friends." : note).font(.caption).foregroundStyle(Theme.dim)
            }
        } header: { Text("Friends") } footer: {
            Text("Your handle is @\(service.account?.handle ?? "…"). Friends see when you're online and can invite you to games.")
        }
    }

    /// A game it is your move in gets a brass badge, a brass edge and a tinted background so it can't be missed.
    @ViewBuilder private func gameRow(_ row: OnlineService.Row, service: OnlineService) -> some View {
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
        .swipeActions(allowsFullSwipe: false) { if !row.finished { Button("Leave", role: .destructive) { leaving = row } } }
        .accessibilityLabel(row.yourTurn ? "Your move. \(row.title)" : "\(row.title). \(row.status)")
    }
}

/// A line over the game: whose turn it is online, when it passes, and a Retry if a move could not be sent.
struct OnlineBanner: View {
    let store: GameStore
    let online: OnlineVM
    /// One line for the folded phone's cover screen: who, and the limit.
    var compact = false

    private var deadline: String? {
        online.deadline.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.dateTime.weekday(.abbreviated).hour().minute()) }
    }

    /// Seconds left when the turn is in its final minute (web: `countdown` in App.tsx shows "0:25 left" the same way).
    private func finalSeconds(_ now: Date) -> Int? {
        guard online.status != "finished", let d = online.deadline else { return nil }
        let left = d / 1000 - now.timeIntervalSince1970
        return left > 0 && left < 60 ? Int(left.rounded(.up)) : nil
    }

    private func finalMinute(_ s: Int) -> String {
        let who = online.holdsTurn ? "Your turn" : online.waitingFor.map { "Waiting for \($0.player ?? "an opponent")" } ?? online.name
        return "\(who) · 0:\(String(format: "%02d", s)) left"
    }

    var text: String {
        if online.status == "finished" { return "Online game finished." }
        if compact {
            if let w = online.waitingFor { return "Waiting for \(w.player ?? "an opponent")" + (deadline.map { " · until \($0)" } ?? "") }
            if online.holdsTurn { return "Your turn" + (deadline.map { " · by \($0)" } ?? "") }
            return online.name
        }
        if let w = online.waitingFor { return "Waiting for \(w.player ?? "an opponent") · \(w.power)" + (deadline.map { ". Their turn passes at \($0)." } ?? ".") }
        if online.holdsTurn { return "Your turn" + (deadline.map { ". It passes automatically at \($0)." } ?? ".") }
        return online.name
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "person.2.wave.2").font(.caption)
            TimelineView(.periodic(from: .now, by: 1)) { tl in
                if store.online.sendFailed {
                    // what is waiting, so Retry is understood (same words as the web offline bar)
                    Text(OnlineService.offlineNote(online.offline)).font(.caption).lineLimit(compact ? 1 : 2).minimumScaleFactor(0.85)
                } else if let s = finalSeconds(tl.date) {
                    Text(finalMinute(s)).font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(Theme.warn).lineLimit(1)
                } else {
                    Text(text).font(.caption).lineLimit(compact ? 1 : 2).minimumScaleFactor(0.85)
                }
            }
            Spacer(minLength: 4)
            if store.online.sendFailed {
                Button("Retry") { store.online.retry() }.font(.caption.weight(.bold)).buttonStyle(.brass)
            } else if online.sending {
                ProgressView().controlSize(.small)
            }
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(Theme.ink3, in: .rect(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.line.opacity(0.6)))
    }
}

// MARK: - Report and Block host (Open games and the lobby)
// Web counterpart: apps/web/src/OpenGameSafety.tsx. The server keeps one report per target, at most 10 an hour, never
// about your own game, and hides nothing by itself: a moderator decides.

/// What a report from Open games or the lobby is about. Raw values are what the server takes.
enum ReportReason: String, CaseIterable, Identifiable, Sendable {
    case playerName = "player_name", gameName = "game_name", other = "game_other"
    var id: String { rawValue }
    var title: String {
        switch self {
        case .playerName: "The host's name is offensive"
        case .gameName: "The game name is offensive"
        case .other: "Something else"
        }
    }
}

/// A game someone can report, or whose host they can block.
struct SafetyTarget: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let hostHandle: String?
    init(id: String, name: String, hostHandle: String?) { self.id = id; self.name = name; self.hostHandle = hostHandle }
    init(_ l: OpenLobby) { self.init(id: l.id, name: l.name, hostHandle: l.host.handle) }
    /// The lobby you're in; nil when you're its host (you can't report your own game).
    init?(_ g: ServerGame, me: String?) {
        guard let host = g.hostId, host != me else { return nil }
        self.init(id: g.id, name: g.name, hostHandle: g.seats.first { $0.userId == host }?.handle)
    }
}

/// The words for these actions, shared by the buttons, the VoiceOver actions and the tests.
enum SafetyText {
    /// "Report game Open war (4 players)".
    static func reportLabel(_ t: SafetyTarget) -> String { "Report game \(t.name)" }
    /// "Block host @ann_1", or "Block the host of Open war" when the handle isn't known.
    static func blockLabel(_ t: SafetyTarget) -> String { t.hostHandle.map { "Block host @\($0)" } ?? "Block the host of \(t.name)" }
    /// The same words as the chat's Report and Block (web safety.ts COPY, #194).
    static let reported = "Reported. Our moderator will review it."
    /// A repeat report: the server answers 409 with what was already reported, as it does for chat messages.
    static func already(_ serverMessage: String) -> String { "\(serverMessage). There's nothing more to do." }
    static let reportFooter = "What you report, the game and your reason go to our moderator. Nothing is hidden or changed until they decide, and the host isn't told who reported it."
    static let blockPoints = [
        "Their chat is hidden from you in every game, on all your devices.",
        "If you are friends, the friendship ends.",
        "Neither of you can find the other by handle, send a friend request or invite, or join a game the other hosts, including through Find a game.",
        "You could still meet in a game someone else hosts. Iron Tide doesn't tell them you blocked them.",
    ]
    static var blockMessage: String { (blockPoints.map { "• \($0)" } + ["You can unblock them in Account."]).joined(separator: "\n") }
    /// The longest note the server takes.
    static let noteLimit = 300
}

/// Report and Block host buttons for one game, sized by Dynamic Type.
struct SafetyButtons: View {
    let target: SafetyTarget
    let report: () -> Void
    let block: () -> Void
    var body: some View {
        HStack(spacing: 8) {
            Button("Report", systemImage: "flag", action: report).accessibilityLabel(SafetyText.reportLabel(target))
            Button("Block host", systemImage: "hand.raised", action: block).accessibilityLabel(SafetyText.blockLabel(target))
        }
        .font(.footnote)
        .buttonStyle(.borderless)
        .tint(Theme.dim)
    }
}

extension View {
    /// The same two actions as VoiceOver custom actions on the row (swipe up or down to pick, double-tap to run).
    func safetyActions(_ t: SafetyTarget, report: @escaping () -> Void, block: @escaping () -> Void) -> some View {
        accessibilityActions {
            Button(SafetyText.reportLabel(t), action: report)
            Button(SafetyText.blockLabel(t), action: block)
        }
    }
}

/// The report dialog: pick what's wrong, add a note if you like, send. Modal for VoiceOver; the escape gesture closes it.
struct ReportGameDialog: View {
    let target: SafetyTarget
    let send: (ReportReason, String) async -> String
    let onClose: () -> Void
    @State private var reason: ReportReason?
    @State private var note = ""
    @State private var result: String?
    @State private var busy = false

    var body: some View {
        GameDialog(badge: "Report", title: "Report \u{201C}\(target.name)\u{201D}", onClose: onClose) {
            if let result {
                Text(result).font(.subheadline).foregroundStyle(Theme.text)
                Button(action: onClose) { Text("Close").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
            } else {
                Text("What's wrong?").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
                ForEach(ReportReason.allCases) { r in
                    Button { reason = r } label: {
                        HStack(spacing: 10) {
                            Image(systemName: reason == r ? "largecircle.fill.circle" : "circle").foregroundStyle(Theme.brass)
                            Text(r.title).font(.body).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 44).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(reason == r ? .isSelected : [])
                }
                TextField("Details (optional)", text: $note, axis: .vertical)
                    .lineLimit(2...4).font(.body).textFieldStyle(.roundedBorder)
                    .onChange(of: note) { if note.count > SafetyText.noteLimit { note = String(note.prefix(SafetyText.noteLimit)) } }
                Text(SafetyText.reportFooter).font(.footnote).foregroundStyle(Theme.dim)
                HStack {
                    Button(action: onClose) { Text("Cancel").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                    Button {
                        guard let reason else { return }
                        busy = true
                        Task { result = await send(reason, note); busy = false }
                    } label: { Text("Send report").frame(maxWidth: .infinity) }
                    .buttonStyle(.brassProminent).disabled(reason == nil || busy)
                }
            }
        }
        .accessibilityAction(.escape, onClose)
    }
}

/// "Block @ann_1?" with what blocking does.
struct BlockHostDialog: View {
    let target: SafetyTarget
    let onConfirm: () -> Void
    let onCancel: () -> Void
    var body: some View {
        ConfirmDialog(title: "Block \(target.hostHandle.map { "@\($0)" } ?? "this host")?", message: SafetyText.blockMessage, confirm: "Block",
                      onConfirm: onConfirm, onCancel: onCancel)
            .accessibilityAction(.escape, onCancel)
    }
}

/// Shows whichever safety dialog is asked for, over the screen it is attached to.
struct SafetyOverlay: ViewModifier {
    let service: OnlineService
    @Binding var report: SafetyTarget?
    @Binding var block: SafetyTarget?
    var blocked: () -> Void = {}
    func body(content: Content) -> some View {
        content.overlay {
            if let t = report {
                ReportGameDialog(target: t, send: { await service.reportGame(t.id, reason: $0, note: $1) }, onClose: { report = nil })
            } else if let t = block {
                BlockHostDialog(target: t, onConfirm: { block = nil; service.blockHost(of: t.id); blocked() }, onCancel: { block = nil })
            }
        }
    }
}
