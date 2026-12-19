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
    @State private var cardHeight: CGFloat = 0

    private var h: Header { game.header }
    private var moving: Bool { h.human && ["combat_move", "noncombat"].contains(h.phase) }
    /// The card opens by itself only for a real decision: a battle, a purchase, a deployment, research, or a pending
    /// plan or question (retreat, boarding). Moving, waiting and bot turns leave the map clear; Orders reopens it.
    private var decisionPhase: Bool { h.human && ["research", "purchase", "deploy", "combat"].contains(h.phase) }
    private var cardOpen: Bool { game.deciding || h.winner != nil || (cardChoice ?? decisionPhase) }
    private var tray: PanelVM.Location? { game.moveTray }

    var body: some View {
        GeometryReader { geo in
            let safe = geo.safeAreaInsets
            let cardWidth = min(260, geo.size.width * 0.40)
            let covered = UIEdgeInsets(top: safe.top + 52, left: safe.leading, bottom: safe.bottom,
                                       right: safe.trailing + (cardOpen ? cardWidth : 0))
            ZStack {
                MapView(store: store, vm: game.map, covered: covered, focus: store.focus, home: home, orderOwner: orderOwner)
                    .ignoresSafeArea()

                VStack(spacing: 8) {
                    topRow
                    if let online = game.online { OnlineBanner(store: store, online: online, compact: true).frame(maxWidth: .infinity, alignment: .leading) }
                    Spacer(minLength: 0)
                    HStack(alignment: .bottom, spacing: 8) {
                        if let tray { MoveTray(store: store, loc: tray, orders: game.ordersAt(tray.id), onOrders: { withAnimation(.snappy) { cardChoice = true } }) }
                        Spacer(minLength: 0)
                        if moving, !cardOpen { endMoves.frame(width: 160) }
                    }
                }
                .padding(8)
                .padding(.trailing, cardOpen ? cardWidth : 0)

                if cardOpen {
                    ScrollView { PanelView(store: store, game: game, showsLocation: !moving, showsReports: false, onReport: { sheet = .report })
                        .padding(8)
                        .background(GeometryReader { g in Color.clear.preference(key: CardHeightKey.self, value: g.size.height) }) }
                        .onPreferenceChange(CardHeightKey.self) { cardHeight = $0 }
                        .scrollBounceBehavior(.basedOnSize)
                        .frame(width: cardWidth, height: min(cardHeight, geo.size.height - safe.top - safe.bottom - 64))
                        .background(Theme.ink2.opacity(0.94), in: .rect(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.line.opacity(0.6)))
                        .gesture(DragGesture(minimumDistance: 24).onEnded { v in
                            if v.translation.width > 60, !game.deciding, h.winner == nil { withAnimation(.snappy) { cardChoice = false } }
                        })
                        .padding(.trailing, 8 + safe.trailing).padding(.top, safe.top + 56)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                        .transition(.move(edge: .trailing))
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
            .advanceBusy(store.advancing)
    }
}

private struct CardHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
