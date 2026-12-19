// The folded Duo's full-screen phases: buying, research and the end of the war take the whole small screen
// instead of sharing it with the map, since none of them needs the map. The map is one tap away (CoverView).
import SwiftUI

struct CoverDecision: View {
    let store: GameStore
    let game: GameVM
    var onReport: () -> Void

    private var h: Header { game.header }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if h.winner != nil {
                    PanelView(store: store, game: game, showsLocation: false, showsReports: false, onReport: onReport)
                } else if h.phase == "research" {
                    research
                } else if let shop = game.panel.shop {
                    purchase(shop)
                }
            }
            .padding(.horizontal, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize)
        .foregroundStyle(Theme.text)
    }

    // MARK: - Research

    private var research: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Research").font(.headline)
            if !game.panel.help.isEmpty { Text(game.panel.help).font(.footnote).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 8)], spacing: 8) {
                ForEach(game.panel.research ?? []) { r in
                    Button { store.send(["kind": "research", "attempts": r.n]) } label: {
                        Text(r.title).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(BrassButton(prominent: r.n != 0)).disabled(!r.enabled).advanceBusy(store.advancing)
                }
            }
        }
    }

    // MARK: - Purchase

    private func purchase(_ shop: PanelVM.Shop) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 124), spacing: 8)], spacing: 8) {
                ForEach(shop.rows) { row in cell(row) }
            }
            facilities(shop)
        }
    }

    private func cell(_ row: PanelVM.ShopRow) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                PieceIcon(owner: h.active, type: row.unit, size: 26)
                VStack(alignment: .leading, spacing: 0) {
                    Text(row.label).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                    Text("\(row.cost)\(Coin.glyph) · \(row.stats)").font(.caption2).foregroundStyle(Theme.dim).lineLimit(1).minimumScaleFactor(0.7)
                }
            }
            HStack(spacing: 4) {
                Button { store.send(["kind": "unbuy", "unit": row.unit]) } label: { Image(systemName: "minus") }
                    .buttonStyle(BrassButton(tight: true)).frame(width: 38).disabled(row.count == 0).accessibilityLabel("Fewer \(row.label)")
                Text("\(row.count)").font(.subheadline.weight(.bold).monospacedDigit())
                    .foregroundStyle(row.count > 0 ? Theme.brass : Theme.dim).frame(maxWidth: .infinity)
                Button { store.send(["kind": "buy", "unit": row.unit]) } label: { Image(systemName: "plus") }
                    .buttonStyle(BrassButton(tight: true)).frame(width: 38).disabled(!row.canBuy).accessibilityLabel("More \(row.label)")
            }
        }
        .padding(8)
        .background(row.count > 0 ? Theme.brass.opacity(0.12) : Theme.ink2, in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(row.count > 0 ? Theme.brass.opacity(0.7) : Theme.line))
    }

    /// Damaged facilities to repair and a new one to build; building switches to the map to pick the territory.
    private func facilities(_ shop: PanelVM.Shop) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(shop.facilities.filter { $0.damage > 0 }) { f in
                HStack {
                    Text(f.name).font(.caption)
                    Text(f.capacity).font(.caption.monospacedDigit()).foregroundStyle(Theme.bad)
                    Spacer()
                    Button("Repair \(f.repair)\(Coin.glyph)") { store.send(["kind": "repair", "at": f.id, "points": f.repair]) }
                        .buttonStyle(.brass).disabled(f.repair < 1)
                }
            }
            Button { store.send(["kind": "toggleBuild"]) } label: {
                Label("Build a facility · \(shop.buildCost)\(Coin.glyph)", systemImage: "building.2").font(.caption)
            }
            .buttonStyle(.brass(on: shop.building)).disabled(!shop.canBuild)
        }
    }
}
