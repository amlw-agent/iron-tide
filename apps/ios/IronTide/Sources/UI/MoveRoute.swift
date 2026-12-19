// The VoiceOver (and Full Keyboard Access) move route: step through the places with units to move, pick units with the
// territory card's steppers, then choose a destination from "Move to". A row does exactly what a map tap there does
// (store.tap), so an attack opens the same attack card with its odds. Labels come from the bridge, which uses the web's
// wording (apps/web/src/routeData.ts); web twin: apps/web/src/MoveRoute.tsx.
import SwiftUI

struct MoveRouteView: View {
    let store: GameStore
    let route: RouteVM
    let selected: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Units to move").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim).accessibilityAddTraits(.isHeader)
                Spacer()
                Text(position).font(.caption2).foregroundStyle(Theme.dim)
            }
            HStack(spacing: 8) {
                Button { step(back: true) } label: { Label("Previous", systemImage: "chevron.left").frame(maxWidth: .infinity) }
                    .buttonStyle(.brass).accessibilityLabel("Previous territory with units to move")
                Button { step(back: false) } label: { Label("Next", systemImage: "chevron.right").labelStyle(TrailingIcon()).frame(maxWidth: .infinity) }
                    .buttonStyle(.brass).accessibilityLabel("Next territory with units to move")
            }
            .disabled(route.stops.isEmpty)
            if !route.dest.isEmpty {
                Text("Move to").font(.caption.weight(.semibold)).foregroundStyle(Theme.dim).accessibilityAddTraits(.isHeader)
                ScrollView {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(route.dest) { d in
                            Button { store.tap(d.id) } label: {
                                HStack {
                                    if d.attack { Image(systemName: "bolt.fill").foregroundStyle(Theme.bad) }
                                    Text(d.name).font(.subheadline)
                                    Spacer()
                                }
                                .frame(minHeight: 36)
                            }
                            .buttonStyle(.brass)
                            .accessibilityLabel(d.label)
                        }
                    }
                }
                .frame(maxHeight: 200)
            }
        }
        // Spoken confirmations, as on the web's live region
        .onChange(of: route.picked) { _, said in AccessibilityNotification.Announcement(said ?? "Nothing picked").post() }
        .onChange(of: route.orders) { old, new in if new > old, let said = route.lastOrder { AccessibilityNotification.Announcement(said).post() } }
    }

    private var position: String {
        guard let s = selected, let i = route.stops.firstIndex(where: { $0.id == s }) else { return route.stops.isEmpty ? "none left" : "\(route.stops.count) places" }
        return "\(i + 1) of \(route.stops.count)"
    }

    private func step(back: Bool) {
        let stops = route.stops
        guard !stops.isEmpty else { return }
        let i = selected.flatMap { s in stops.firstIndex { $0.id == s } }
        let next = i.map { stops[(back ? $0 + stops.count - 1 : $0 + 1) % stops.count] } ?? (back ? stops[stops.count - 1] : stops[0])
        store.send(["kind": "routeSelect", "loc": next.id])
        store.focus(on: next.id)
        AccessibilityNotification.Announcement(next.label).post()
    }
}

private struct TrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View { HStack(spacing: 4) { configuration.title; configuration.icon } }
}
