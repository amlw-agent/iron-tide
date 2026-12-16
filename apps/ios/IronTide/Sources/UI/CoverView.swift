// The layout for the foldable's small outer screen, held sideways: the map fills it, the forces in the
// selected place are a tray under the thumbs, and everything else opens in a card on the right.
import SwiftUI

struct CoverView: View {
    let store: GameStore
    let game: GameVM
    let home: String?
    let orderOwner: String?
    @Binding var sheet: GameView.Sheet?
    /// The player's own choice to open or close the card; nil follows the phase.
    @State private var cardChoice: Bool?

    private var h: Header { game.header }
    private var moving: Bool { h.human && ["combat_move", "noncombat"].contains(h.phase) }
    /// Moving is done on the map, so the card stays out of the way unless there is something to decide.
    private var cardOpen: Bool { game.panel.plan != nil || h.winner != nil || (cardChoice ?? !moving) }
    private var tray: PanelVM.Location? {
        guard moving, game.panel.plan == nil, let loc = game.panel.location, loc.canSelect else { return nil }
        return loc
    }

    var body: some View {
        GeometryReader { geo in
            let safe = geo.safeAreaInsets
            let cardWidth = min(290, geo.size.width * 0.48)
            let covered = UIEdgeInsets(top: safe.top + 52, left: safe.leading, bottom: safe.bottom,
                                       right: safe.trailing + (cardOpen ? cardWidth : 0))
            ZStack {
                MapView(store: store, vm: game.map, covered: covered, focus: store.focus, home: home, orderOwner: orderOwner)
                    .ignoresSafeArea()

                VStack(spacing: 8) {
                    topRow
                    if let online = game.online { OnlineBanner(store: store, online: online) }
                    Spacer(minLength: 0)
                    HStack(alignment: .bottom, spacing: 8) {
                        if let tray { unitTray(tray) }
                        Spacer(minLength: 0)
                        if moving, !cardOpen { endMoves.frame(width: 160) }
                    }
                }
                .padding(8)
                .padding(.trailing, cardOpen ? cardWidth : 0)

                if cardOpen {
                    ScrollView { PanelView(store: store, game: game, showsLocation: !moving, onReport: { sheet = .report }).padding(8) }
                        .frame(width: cardWidth)
                        .background(Theme.ink2.opacity(0.97), ignoresSafeAreaEdges: [.top, .bottom, .trailing])
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .foregroundStyle(Theme.text)
        }
        .onChange(of: h.phase) { cardChoice = nil }
    }

    private var topRow: some View {
        HStack(spacing: 8) {
            Menu {
                Button("War report", systemImage: "chart.bar.xaxis") { sheet = .report }
                Button("War diary", systemImage: "book.closed") { sheet = .diary }
                Button(game.chat.unread > 0 ? "Chat (\(game.chat.unread) new)" : "Chat", systemImage: "bubble.left.and.bubble.right") { sheet = .chat }
                Button("Settings", systemImage: "gearshape") { sheet = .settings }
            } label: {
                HStack(spacing: 8) {
                    Circle().fill(store.color(h.active)).frame(width: 18, height: 18)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(h.name) · \(h.credits)\(Coin.glyph)").font(.subheadline.weight(.semibold).monospacedDigit())
                        Text("\(h.phaseLabel) · R\(h.round) · ★\(h.axis)/\(h.allies)").font(.caption2).foregroundStyle(Theme.dim)
                    }
                    .lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption2)
                }
                .padding(.horizontal, 10).frame(height: 44)
                .background(Theme.ink.opacity(0.92), in: .capsule)
            }
            .accessibilityLabel("\(h.name), \(h.phaseLabel). War report, war diary, chat and settings")
            Spacer(minLength: 0)
            if h.canUndo, !cardOpen {
                Button("Undo", systemImage: "arrow.uturn.backward") { store.send(["kind": "undo"]) }.labelStyle(.iconOnly).buttonStyle(.brass)
            }
            Button(cardOpen ? "Hide orders" : "Orders", systemImage: cardOpen ? "chevron.right" : "list.bullet") {
                withAnimation(.snappy) { cardChoice = !cardOpen }
            }
            .labelStyle(.iconOnly).buttonStyle(.brass)
        }
    }

    private var endMoves: some View {
        let unlanded = game.panel.unlanded ?? []
        return EndTurnButton(title: h.phase == "combat_move" ? "Go to combat" : "Finish moves",
                             warning: unlanded.isEmpty ? nil : "Lose \(unlanded.count) aircraft") { store.send(["kind": "endPhase"]) }
    }

    /// One big tile per kind of unit: tap to add one to the order, the minus badge to take one back.
    private func unitTray(_ loc: PanelVM.Location) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(loc.picked > 0 ? "\(loc.picked) picked · tap a destination" : loc.name).font(.caption.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 0)
                Button("All") { store.send(["kind": "selectAll"]) }.buttonStyle(.brass)
                Button("Close", systemImage: "xmark") { store.tap(nil) }.labelStyle(.iconOnly).buttonStyle(.brass)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(loc.rows.filter(\.movable)) { row in
                        Button { store.send(["kind": "bump", "key": row.key, "delta": 1]) } label: {
                            VStack(spacing: 1) {
                                PieceIcon(owner: row.owner, type: row.type, size: 28)
                                Text(row.label.replacingOccurrences(of: #"^\d+× "#, with: "", options: .regularExpression))
                                    .font(.caption2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                                Text("A/D " + (row.stats.split(separator: "·").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""))
                                    .font(.system(size: 10).monospacedDigit()).foregroundStyle(Theme.dim)
                                Text("\(row.selected)/\(row.max)").font(.caption.weight(.bold).monospacedDigit())
                            }
                            .frame(width: 92, height: 82)
                        }
                        .buttonStyle(.brass(on: row.selected > 0))
                        .accessibilityLabel("\(row.label), \(row.selected) picked")
                        .overlay(alignment: .topTrailing) {
                            if row.selected > 0 {
                                Button("Fewer \(row.label)", systemImage: "minus.circle.fill") { store.send(["kind": "bump", "key": row.key, "delta": -1]) }
                                    .labelStyle(.iconOnly).font(.title3).foregroundStyle(Theme.brass, Theme.ink)
                                    .offset(x: 6, y: -6)
                            }
                        }
                    }
                }
                .padding(.top, 6).padding(.trailing, 8)
            }
        }
        .padding(8)
        .frame(maxWidth: 380)
        .background(Theme.ink2.opacity(0.95), in: .rect(cornerRadius: 14))
    }
}
