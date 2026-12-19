// The home screen: action up front. Games waiting for your move come first with one-tap "Play your turn";
// everything else (other online games, resuming a solo war, starting new games, friends) follows.
// Web counterpart: the online home in apps/web/src/Online.tsx (games, invitations, friends).
import SwiftUI

struct HomeView: View {
    let store: GameStore
    @State private var sheet: HomeSheet?
    @State private var leaving: OnlineService.Row?

    private enum HomeSheet: String, Identifiable {
        case solo, new, list, about, account
        var id: String { rawValue }
    }

    /// Rules used by "Find a game" (everything on, as in a new solo game).
    static let defaultToggles = ["research": true, "power_abilities": true, "loot": true, "neutral_penalty": true,
                                 "panama_canal": true, "suez_canal": true, "impassable_borders": true, "arctic_winter": true]

    var body: some View {
        let service = store.online
        GeometryReader { geo in
            // sideways: your games on the left, starting something new on the right
            let wide = geo.size.width >= 560 && geo.size.width > geo.size.height
            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("IRON TIDE").font(.system(size: 26, weight: .bold, design: .serif)).kerning(5)
                        Rectangle().fill(Theme.brass).frame(width: 40, height: 2)
                        Spacer()
                        if service.loading { ProgressView().controlSize(.small) }
                        if let me = service.account {
                            Button { sheet = .account } label: { Label("@\(me.handle) · Account", systemImage: "person.crop.circle").font(.caption) }
                                .foregroundStyle(Theme.dim).accessibilityLabel("Account and sign out")
                        }
                        Button { sheet = .about } label: { Label("About / AI use", systemImage: "info.circle").font(.caption) }.foregroundStyle(Theme.dim)
                    }
                    layout {
                        gamesColumn(service).frame(maxWidth: .infinity, alignment: .leading)
                        startColumn(service).frame(maxWidth: wide ? 340 : .infinity, alignment: .leading)
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(wide ? 16 : 24)
                .frame(maxWidth: wide ? 1000 : 560)
                .frame(maxWidth: .infinity)
            }
        }
        .background(Theme.ink)
        // `-demo setup` opens the new-game screen (simulator checks of the setup layout, e.g. at the largest text sizes)
        .onAppear { if UserDefaults.standard.string(forKey: "demo") == "setup" { sheet = .solo } }
        .overlay {
            if let row = leaving {
                ConfirmDialog(title: "Leave this game?", message: "You drop out of the match and it comes off your list. Other players are told you have left.", confirm: "Leave game",
                              onConfirm: { leaving = nil; store.online.leave(row.id) }, onCancel: { leaving = nil })
            }
        }
        .sheet(item: $sheet) { s in
            switch s {
            case .solo: SetupView(store: store) { sheet = nil }
            case .new: OnlineLobbyView(store: store) { sheet = nil }
            case .list: OnlineListView(store: store) { sheet = nil }
            case .about: AboutView(community: store.rules.community) { sheet = nil }
            case .account: AccountView(service: store.online)
            }
        }
    }

    // MARK: - Games (first)

    @ViewBuilder private func gamesColumn(_ service: OnlineService) -> some View {
        let mine = service.rows.filter(\.yourTurn)
        let waiting = service.rows.filter { !$0.yourTurn && !$0.finished }
        VStack(alignment: .leading, spacing: 12) {
            label(mine.isEmpty ? "YOUR MOVE" : "YOUR MOVE (\(mine.count))", color: Theme.brass)
            if mine.isEmpty && service.signedIn && !service.listLoaded {
                // no false "nothing is waiting" while the first list is still on its way
                Card {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("Loading your games…").font(.system(.headline, design: .serif))
                    }
                }
            } else if mine.isEmpty {
                Card {
                    Text("Nothing is waiting for you.").font(.system(.headline, design: .serif))
                    Text(emptyNote(service)).font(.caption).foregroundStyle(Theme.dim)
                    if !service.signedIn {
                        Button { service.askSignIn = true } label: { Text("Sign in to play online") }.buttonStyle(.brass)
                    }
                }
            } else {
                ForEach(mine) { yourMove($0, service: service) }
            }
            if !service.invites.isEmpty {
                label("INVITATIONS", color: Theme.brass)
                ForEach(service.invites) { i in
                    Card {
                        Text(i.name).font(.system(.headline, design: .serif))
                        Text("@\(i.from.handle ?? "someone") invited you to play \(i.groupLabel)").font(.caption).foregroundStyle(Theme.dim)
                        HStack {
                            Button { service.accept(i) } label: { Text("Accept").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                            Button { service.decline(i) } label: { Text("Decline").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                        }
                    }
                }
            }
            if store.soloSaved { soloCard }
            if !waiting.isEmpty {
                label("WAITING FOR OTHERS", color: Theme.dim)
                ForEach(waiting) { row in
                    Button { service.open(row.id) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(opponents(row)).font(.subheadline.weight(.semibold))
                                Text(row.status).font(.caption).foregroundStyle(Theme.dim)
                            }
                            Spacer()
                            Text(row.lobby ? "Open lobby" : "Watch").font(.caption.weight(.semibold)).foregroundStyle(Theme.brass)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.ink3, in: .rect(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line.opacity(0.6)))
                    }.buttonStyle(.plain)
                    .contextMenu { Button("Leave game", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { leaving = row } }
                }
            }
        }
    }

    private func emptyNote(_ service: OnlineService) -> String {
        if !service.signedIn { return service.signInNote ?? "Sign in to play online with friends on iPhone, iPad and the web. Games show up here the moment it is your turn." }
        return "You are all caught up. Start a game on the right or open one of your online games."
    }

    private func opponents(_ row: OnlineService.Row) -> String { row.title }

    /// A game it is your move in: a brass-edged panel with one big button.
    private func yourMove(_ row: OnlineService.Row, service: OnlineService) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("YOUR MOVE").font(.system(size: 11, weight: .semibold, design: .serif)).kerning(2).foregroundStyle(Theme.brass)
            Text(opponents(row)).font(.system(size: 22, weight: .bold, design: .serif))
            Text("Turn passed to you \(row.updated, style: .relative) ago").font(.caption).foregroundStyle(Theme.dim)
            Button { service.open(row.id) } label: { Text("Play your turn").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
            Button("Leave game", role: .destructive) { leaving = row }.font(.caption).foregroundStyle(Theme.dim)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink2, in: .rect(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.brass, lineWidth: 2))
        .shadow(color: Theme.brass.opacity(0.25), radius: 12)
        .accessibilityElement(children: .contain)
    }

    /// The whole card is the button, so a tap anywhere on it resumes.
    private var soloCard: some View {
        let h = store.game.flatMap { $0.online == nil ? $0.header : nil }
        return Button { store.resumeSolo() } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text("Solo game in progress").font(.subheadline.weight(.semibold))
                if let h { Text("Round \(h.round) · \(h.name)").font(.caption).foregroundStyle(Theme.dim) }
                Text("Resume solo game").frame(maxWidth: .infinity).font(.subheadline.weight(.semibold)).padding(.vertical, 10)
                    .background(Theme.ink2, in: .rect(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.brass))
                    .foregroundStyle(Theme.brass)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.ink3, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line.opacity(0.6)))
            .contentShape(.rect(cornerRadius: 12))
        }.buttonStyle(.plain)
    }

    // MARK: - Start something (after)

    @ViewBuilder private func startColumn(_ service: OnlineService) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            label("START A GAME", color: Theme.dim)
            Card {
                Button { findGame(service) } label: { Text("Find a game").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                Button { service.whenSignedIn { sheet = .new } } label: { Text("New online game").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                Button { sheet = .solo } label: { Text("New solo or hotseat game").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                Button { sheet = .list } label: { Text("All online games and friends").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                Text(service.account.map { "Signed in as @\($0.handle). Online games work across iPhone, iPad and the web." } ?? "Online games work across iPhone, iPad and the web. Sign in with Apple to play.")
                    .font(.caption2).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true)
                if service.signedIn {
                    Button { sheet = .account } label: { Label("Account and sign out", systemImage: "person.crop.circle").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                }
            }
            // after the games and the start buttons, so your move and one-tap Play stay first
            ProfileCard(store: store)
        }
    }

    private func findGame(_ service: OnlineService) { service.find(players: 2) }

    private func label(_ text: String, color: Color) -> some View {
        Text(text).font(.system(size: 11, weight: .semibold, design: .serif)).kerning(2).foregroundStyle(color)
    }
}
