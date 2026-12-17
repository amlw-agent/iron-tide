// One big tile per kind of unit, shared by every layout whose side panel is closed: tap to add one to the
// order, the minus badge to take one back, then tap a destination on the map. Mirrors MoveTray in apps/web.
import SwiftUI

extension GameVM {
    /// A card is waiting for an answer mid-move (attack plan, or which transport to load): layouts that keep the
    /// panel closed while moving must open it.
    var deciding: Bool { panel.plan != nil || panel.boardAsk != nil }

    /// The units that can move from the selected place, when the player is moving and no card is waiting.
    var moveTray: PanelVM.Location? {
        guard header.human, ["combat_move", "noncombat"].contains(header.phase), !deciding,
              let loc = panel.location, loc.canSelect || !ordersAt(loc.id).isEmpty else { return nil }
        return loc
    }

    /// Orders already given that start or end in this place, so they can be cancelled from the map.
    func ordersAt(_ id: String) -> [PanelVM.Move] {
        (panel.moves ?? []).filter { $0.to == id || $0.from == id }
    }
}

struct MoveTray: View {
    let store: GameStore
    let loc: PanelVM.Location
    var orders: [PanelVM.Move] = []
    /// Opens the orders panel (to cancel or edit orders already declared).
    var onOrders: () -> Void = {}

    /// One big tile per kind of unit: tap to add one to the order, the minus badge to take one back.
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(loc.picked > 0 ? "\(loc.picked) picked · tap a destination" : loc.name).font(.caption.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 0)
                if loc.rows.contains(where: \.movable) { Button("All") { store.send(["kind": "selectAll"]) }.buttonStyle(.brass) }
                Button("Orders", systemImage: "list.bullet", action: onOrders).labelStyle(.iconOnly).buttonStyle(.brass)
                Button("Close", systemImage: "xmark") { store.tap(nil) }.labelStyle(.iconOnly).buttonStyle(.brass)
            }
            if !orders.isEmpty, loc.picked == 0 { ScrollView { ordersHere }.frame(maxHeight: min(130, CGFloat(orders.count) * 42 + 30)) }
            if loc.rows.contains(where: \.movable) { ScrollView(.horizontal, showsIndicators: false) {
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
            } }
        }
        .padding(8)
        .frame(maxWidth: 420)
        .background(Theme.ink2.opacity(0.95), in: .rect(cornerRadius: 14))
    }

    /// The orders into or out of this place, each cancellable, plus cancel-all (same as the panel's list).
    private var ordersHere: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text("Orders here").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim)
                Spacer(minLength: 0)
                if orders.count > 1 {
                    Button("Cancel all \(orders.count)", systemImage: "xmark.circle") {
                        store.send(["kind": "cancelOrder", "indices": orders.map(\.index)])
                    }.buttonStyle(.brass).font(.caption)
                }
            }
            ForEach(orders) { m in
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 0) { Text(m.text).font(.caption); Text(m.sub).font(.caption2).foregroundStyle(Theme.dim) }
                    Spacer(minLength: 0)
                    Button { store.send(["kind": "cancelOrder", "index": m.index]) } label: { Image(systemName: "xmark.circle.fill").font(.title3).frame(minWidth: 44, minHeight: 36) }
                        .buttonStyle(.plain).foregroundStyle(Theme.dim)
                        .accessibilityLabel("Cancel \(m.text), \(m.sub)")
                }
            }
        }
    }
}
