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
                    VStack(alignment: .leading, spacing: 6) {
                        Text(l.name).font(.headline)
                        Text("\(l.players) players · \(hoursText(l.turnHours)) per turn" + (l.host.handle.map { " · hosted by @\($0)" } ?? ""))
                            .font(.caption).foregroundStyle(Theme.dim)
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
    private var service: OnlineService { store.online }

    private var groups: [[String]] { game.config.groups ?? game.seats.map { [$0.power] } }
    private func holder(_ g: [String]) -> ServerGame.Seat? { game.seats.first { g.contains($0.power) && $0.kind == "human" } }
    private var isHost: Bool { game.hostId != nil && game.hostId == service.account?.id }
    private var open: Int { groups.filter { holder($0) == nil }.count }
    private var seated: Set<String> { Set(game.seats.compactMap(\.userId)) }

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
                if let s = finalSeconds(tl.date) {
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
