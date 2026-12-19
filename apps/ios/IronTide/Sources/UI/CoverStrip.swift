// The folded Duo's command strip: one bar under the thumbs that carries the phase's choices and its main button,
// so the map above it is never covered by a panel. Undo on the left, the phase's main button on the right.
import SwiftUI

extension GameVM {
    /// Shelling targets, bombing raids or raid results are waiting in the combat phase.
    var hasCombatChoices: Bool {
        header.human && header.phase == "combat"
            && !((panel.bombard ?? []).isEmpty && (panel.raids ?? []).isEmpty && (panel.raidLog ?? []).isEmpty)
    }
}

struct CoverStrip: View {
    let store: GameStore
    let game: GameVM
    /// Opens the orders and details sheet.
    var onOrders: () -> Void

    static let height: CGFloat = 56
    private var h: Header { game.header }

    var body: some View {
        HStack(spacing: 8) {
            if h.canUndo {
                Button("Undo", systemImage: "arrow.uturn.backward") { store.send(["kind": "undo"]) }
                    .labelStyle(.iconOnly).buttonStyle(.brass)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) { middle }.padding(.vertical, 4)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            trailing
        }
        .padding(.horizontal, 8)
        .frame(height: Self.height)
        .background(Theme.ink2.opacity(0.95), in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.line.opacity(0.6)))
    }

    // MARK: - Middle: the phase's choices

    @ViewBuilder private var middle: some View {
        if h.winner != nil {
            Text("The war is over").font(.caption).foregroundStyle(Theme.dim)
        } else if h.bot {
            ProgressView().controlSize(.small)
            Text("\(h.name) is moving…").font(.caption).foregroundStyle(Theme.dim)
        } else if !h.human {
            Text(game.online.map { OnlineBanner(store: store, online: $0, compact: true).text } ?? "\(h.name) to move")
                .font(.caption).foregroundStyle(Theme.dim).lineLimit(1)
        } else {
            switch h.phase {
            case "deploy": deployChips
            case "combat": battleChips
            case "combat_move", "noncombat": moveChips
            case "purchase":
                if let shop = game.panel.shop {
                    Text("Bought \(shop.reserve) of \(shop.capacity) · room for \(shop.room) more").font(.caption).foregroundStyle(Theme.dim).lineLimit(1)
                }
            case "research":
                Text("Choose how many research tries to buy, or skip").font(.caption).foregroundStyle(Theme.dim).lineLimit(1)
            default: EmptyView()
            }
        }
    }

    @ViewBuilder private var deployChips: some View {
        let types = game.panel.deploy?.types ?? []
        if types.isEmpty { Text("Nothing in reserve").font(.caption).foregroundStyle(Theme.dim) }
        ForEach(types) { t in
            Button { store.send(["kind": "deployType", "unit": t.unit]) } label: {
                HStack(spacing: 6) {
                    PieceIcon(owner: h.active, type: t.unit, size: 24)
                    // the picked type says its name; the others are icon and count, so five fit across
                    if t.selected { Text(t.label).font(.caption.weight(.semibold)).lineLimit(1) }
                    Text("×\(t.count)").font(.caption.weight(.bold).monospacedDigit())
                }
                .padding(.horizontal, 4).frame(minHeight: 32)
            }
            .buttonStyle(.brass(on: t.selected))
            .accessibilityLabel("\(t.label), \(t.count)").accessibilityAddTraits(t.selected ? .isSelected : [])
        }
    }

    @ViewBuilder private var battleChips: some View {
        let battles = game.panel.battles ?? []
        if battles.isEmpty { Text("No battles left").font(.caption).foregroundStyle(Theme.dim) }
        ForEach(battles) { b in
            Button { store.focus(on: b.loc); store.send(["kind": "openBattle", "loc": b.loc]) } label: {
                HStack(spacing: 6) {
                    Image(systemName: "flame").font(.caption)
                    Text(b.name).font(.caption.weight(.semibold)).lineLimit(1)
                    if let w = b.win {
                        Text("\(Int((w * 100).rounded()))%").font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(w > 0.5 ? Theme.good : Theme.bad)
                    }
                }
                .padding(.horizontal, 4).frame(minHeight: 32)
            }
            .buttonStyle(.brass)
            .accessibilityLabel("Fight the battle in \(b.name)")
        }
    }

    @ViewBuilder private var moveChips: some View {
        if let tray = game.moveTray, tray.rows.contains(where: \.movable) { unitChips(tray) } else { orderChips }
    }

    /// The selected place's movable units, one chip per kind: tap to add one, the minus to take one back.
    @ViewBuilder private func unitChips(_ loc: PanelVM.Location) -> some View {
        ForEach(loc.rows.filter(\.movable)) { row in
            HStack(spacing: 2) {
                if row.selected > 0 {
                    Button("Fewer \(row.label)", systemImage: "minus") { store.send(["kind": "bump", "key": row.key, "delta": -1]) }
                        .labelStyle(.iconOnly).buttonStyle(.brass)
                }
                Button { store.send(["kind": "bump", "key": row.key, "delta": 1]) } label: {
                    HStack(spacing: 4) {
                        PieceIcon(owner: row.owner, type: row.type, size: 24)
                        Text("\(row.selected)/\(row.max)").font(.caption.weight(.bold).monospacedDigit())
                    }
                    .frame(minHeight: 32)
                }
                .buttonStyle(.brass(on: row.selected > 0))
                .accessibilityLabel("\(row.label), \(row.selected) of \(row.max) picked")
            }
        }
        if loc.picked < loc.rows.filter(\.movable).reduce(0, { $0 + $1.max }) {
            Button("All") { store.send(["kind": "selectAll"]) }.buttonStyle(.brass)
        } else {
            Button("Clear") { store.send(["kind": "clearPick"]) }.buttonStyle(.brass)
        }
    }

    @ViewBuilder private var orderChips: some View {
        let orders = game.panel.moves?.count ?? 0
        Button(action: onOrders) {
            Label(orders == 0 ? "No orders" : orders == 1 ? "1 order" : "\(orders) orders", systemImage: "list.bullet").font(.caption.weight(.semibold))
                .padding(.horizontal, 4).frame(minHeight: 32)
        }.buttonStyle(.brass)
        if let first = game.panel.unlanded?.first, let n = game.panel.unlanded?.count {
            Button { store.focus(on: first.loc); store.tap(first.loc) } label: {
                Label(n == 1 ? "1 plane to land" : "\(n) planes to land", systemImage: "exclamationmark.triangle").font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.bad).padding(.horizontal, 4).frame(minHeight: 32)
            }.buttonStyle(.brass)
        }
    }

    // MARK: - Trailing: the phase's main button

    @ViewBuilder private var trailing: some View {
        if h.human, h.winner == nil {
            switch h.phase {
            case "deploy":
                EndTurnButton(title: "End turn", warning: nil) { store.send(["kind": "endPhase"]) }.fixedSize().advanceBusy(store.advancing)
            case "combat":
                if (game.panel.battles ?? []).isEmpty {
                    Button { store.send(["kind": "endPhase"]) } label: { Text("Continue").padding(.horizontal, 8) }.buttonStyle(.brassProminent).fixedSize().advanceBusy(store.advancing)
                }
            case "combat_move", "noncombat":
                let unlanded = game.panel.unlanded ?? []
                EndTurnButton(title: h.phase == "combat_move" ? "Go to combat" : "Finish moves",
                              warning: unlanded.isEmpty ? nil : "Lose \(unlanded.count) aircraft") { store.send(["kind": "endPhase"]) }.fixedSize().advanceBusy(store.advancing)
            case "purchase":
                Button { store.send(["kind": "endPhase"]) } label: { Text("Done buying").padding(.horizontal, 8) }.buttonStyle(.brassProminent).fixedSize().advanceBusy(store.advancing)
            default: EmptyView()
            }
        }
    }
}
