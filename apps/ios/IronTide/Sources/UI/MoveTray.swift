// One big tile per kind of unit, shared by every layout whose side panel is closed: tap to add one to the
// order, the minus badge to take one back, then tap a destination on the map. Mirrors MoveTray in apps/web.
import SwiftUI

extension GameVM {
    /// The units that can move from the selected place, when the player is moving and no attack plan is open.
    var moveTray: PanelVM.Location? {
        guard header.human, ["combat_move", "noncombat"].contains(header.phase), panel.plan == nil,
              let loc = panel.location, loc.canSelect else { return nil }
        return loc
    }
}

struct MoveTray: View {
    let store: GameStore
    let loc: PanelVM.Location
    /// Opens the orders panel (to cancel or edit orders already declared).
    var onOrders: () -> Void = {}

    /// One big tile per kind of unit: tap to add one to the order, the minus badge to take one back.
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(loc.picked > 0 ? "\(loc.picked) picked · tap a destination" : loc.name).font(.caption.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 0)
                Button("All") { store.send(["kind": "selectAll"]) }.buttonStyle(.brass)
                Button("Orders", systemImage: "list.bullet", action: onOrders).labelStyle(.iconOnly).buttonStyle(.brass)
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
