// Adaptive by window size alone, never by device model: a folded phone, an unfolded one, an iPad and a
// split-screen column all get the layout that fits, and switch live without losing state.
import SwiftUI

struct GameView: View {
    let store: GameStore
    let game: GameVM
    /// RootView: the battle board, a battle scene or a dialog is over the game. The top bar's controls (and the rail's,
    /// and the folded cover's status menu) are then not drawn: a same-size placeholder keeps the layout still.
    var barCovered = false
    @State private var barSize: CGSize = .zero

    @State private var barHeight: CGFloat = 56
    @State private var sheet: Sheet?
    @State private var panelHidden = false
    @State private var folded = false
    @State private var endReportShown = false
    @State private var drawer = Drawer.peek
    /// How the panel stood before an attack plan opened it for its confirm card.
    @State private var beforePlan: (drawer: Drawer, hidden: Bool)?
    @GestureState private var drag: CGFloat = 0
    @Environment(\.preferredPencilDoubleTapAction) private var doubleTapAction
    @Environment(\.preferredPencilSqueezeAction) private var squeezeAction

    enum Sheet: String, Identifiable { case diary, report, chat, settings; var id: String { rawValue } }
    enum Drawer { case peek, half, full }

    /// One of the game's own dialogs is up over it: a research result or a move-on confirmation (GameDialog; for
    /// example purchase's "Buy nothing this turn?" with Skip purchase / Go back), or, when `sharing` is given, the
    /// finished-war sharing question. RootView then hides the game (the adaptive layout, or the folded Duo's cover with
    /// its strip and purchase screen) from VoiceOver, as under the battle board, for the first two, which it draws
    /// beside the game (`dialogs`). `.isModal` on the dialog alone left the panel and the shop's steppers listed (#183's
    /// XCUITest finding). The sharing question stays in GameView's overlay (its condition needs GameView's sheet state),
    /// so for it only the UIKit map (MapView, which reads this live) leaves the tree.
    static func dialogCoversGame(_ game: GameVM?, sharing: SoloSharing?) -> Bool {
        guard let game else { return false }
        if game.panel.researchResult != nil || game.panel.advanceAsk != nil { return true }
        // the sharing question's own condition, as in GameView's overlay
        guard let sharing, game.online == nil, game.header.winner != nil, let id = game.header.warId else { return false }
        return sharing.askingFor == id || (sharing.awaitingAnswer && sharing.waitingWar == id)
    }

    var body: some View {
        Group {
            // The foldable's small outer screen has a layout of its own.
            if folded { CoverView(store: store, game: game, home: home, orderOwner: orderOwner, sheet: $sheet, barCovered: barCovered) } else { adaptive }
        }
        .environment(\.activePower, game.header.active)
        .foldedState($folded)
        // Apple Pencil double-tap or squeeze takes back the last move, unless the person has turned gestures off
        .onPencilDoubleTap { _ in if doubleTapAction != .ignore { undo() } }
        .onPencilSqueeze { phase in if case .ended = phase, squeezeAction != .ignore { undo() } }
        .onChange(of: game.panel.location?.id) { _, id in
            if id != nil, drawer == .peek, game.moveTray == nil { withAnimation(.snappy) { drawer = .half } }
        }
        .onChange(of: game.map.targets.isEmpty) { _, none in
            // make room to tap a destination once units are picked
            if !none, drawer != .peek, (game.panel.location?.picked ?? 0) > 0 || game.header.phase == "deploy" { withAnimation(.snappy) { drawer = .peek } }
        }
        .onChange(of: game.header.phase) { _, phase in
            // Combat, deploy and the rest are decided in the panel: bring it back when the move phases end.
            guard game.header.human, !["combat_move", "noncombat"].contains(phase) else { return }
            withAnimation(.snappy) { panelHidden = false; if drawer == .peek { drawer = .half } }
        }
        .onChange(of: game.deciding) { _, planning in
            withAnimation(.snappy) {
                if planning {
                    beforePlan = (drawer, panelHidden)
                    drawer = .half; panelHidden = false
                } else if let before = beforePlan {
                    // tuck the panel away again if it was closed, as on the web
                    (drawer, panelHidden) = before
                    beforePlan = nil
                }
            }
        }
        .overlay {
            // gameplay sharing asks once, after the finished war's report is closed (nothing is sent before the answer)
            // (by itself only while the device choice isn't made; after that only from this war's own "Choose for this war")
            if game.online == nil, game.header.winner != nil, sheet == nil, let id = game.header.warId,
               store.online.sharing.askingFor == id || (store.online.sharing.awaitingAnswer && store.online.sharing.waitingWar == id) {
                SoloShareDialog(sharing: store.online.sharing, warId: id).id("\(id)-\(store.online.sharing.askingFor ?? "")")
            }
        }
        .onChange(of: game.header.winner) { _, w in
            // The war is over: open the war report first so it is not missed; Done goes back to the map
            if w != nil, sheet == nil { endReportShown = true; sheet = .report }
        }
        .onAppear { if game.header.winner != nil, sheet == nil, !endReportShown { endReportShown = true; sheet = .report } }
        .onChange(of: sheet) { _, s in store.paused = s != nil }
        // VoiceOver: the advance button just tapped is replaced by the next phase's, so say why taps wait (web: the header's live region)
        .onChange(of: game.online?.advancing ?? false) { _, busy in if busy { AccessibilityNotification.Announcement("Waiting for server").post() } }
        .onDisappear { store.paused = false }
        .sheet(item: $sheet) { s in
            switch s {
            case .diary: DiaryView(store: store, diary: game.diary) { sheet = nil }
            case .report: WarReportView(store: store, report: game.report) { sheet = nil }
            case .chat: ChatView(store: store, game: game) { sheet = nil }
            case .settings: SettingsView(store: store, game: game) { sheet = nil }
            }
        }
    }

    /// The game's own move-on and research dialogs, drawn by RootView beside the game (as the battle board is), so the
    /// game behind them can be hidden from VoiceOver: hiding from inside GameView, with the dialog in its overlay, had
    /// no effect in the gate's XCUITest. Conditions are the ones the game's overlay used.
    @ViewBuilder static func dialogs(store: GameStore, game: GameVM) -> some View {
        if let r = game.panel.researchResult { ResearchDialog(r: r) { store.send(["kind": "closeResearch"]) } }
        if let a = game.panel.advanceAsk { AdvanceDialog(ask: a, confirm: { store.send(["kind": "advanceConfirm"]) }, cancel: { store.send(["kind": "advanceCancel"]) }) }
    }

    private var adaptive: some View {
        GeometryReader { geo in
            let safe = geo.safeAreaInsets
            // Partly open: held like a book, the panel takes one page; stood like a laptop, it takes the lower half.
            let fold = geo.fold
            let book = fold.map { $0.height > $0.width ? $0 : nil } ?? nil
            let table = book == nil ? fold : nil
            let wide = table == nil && (book != nil || geo.size.width >= 660)
            // The unfolded Duo reserves a strip down the trailing edge (status indicators on top, empty below): the
            // toolbar buttons and phase tabs move there. Detected by that inset alone, never by device model.
            let rail = wide && book == nil && safe.trailing >= 80
            let panelWidth = book.map { geo.size.width - $0.maxX } ?? min(360, max(geo.size.width >= 800 ? 330 : 290, geo.size.width * 0.32))
            let lower = table.map { geo.size.height - $0.maxY }
            let height = lower ?? drawerHeight(geo.size.height)
            // Panel closed (hidden sidebar, or the phone's drawer at its peek): moving is done on the map with the tray.
            let tray = game.moveTray.flatMap { (wide ? panelHidden : drawer == .peek && lower == nil) ? $0 : nil }
            let closedMoving = game.header.human && ["combat_move", "noncombat"].contains(game.header.phase) && !game.deciding && (wide ? panelHidden : drawer == .peek && lower == nil)
            let covered = UIEdgeInsets(
                top: safe.top + barHeight, left: safe.leading,
                bottom: safe.bottom + (wide ? 0 : lower ?? drawerHeight(geo.size.height, .peek)) + (tray != nil ? 130 : 0),
                right: safe.trailing + (wide && !panelHidden ? book.map { geo.size.width - $0.minX } ?? panelWidth : 0))

            ZStack(alignment: .top) {
                MapView(store: store, vm: game.map, covered: covered, focus: store.focus, home: home, orderOwner: orderOwner)
                    .ignoresSafeArea()

                if barCovered && barSize != .zero {
                    // the same place and size, nothing in it: VoiceOver can't reach a control that isn't there
                    Color.clear.frame(width: barSize.width, height: barSize.height).accessibilityHidden(true).allowsHitTesting(false)
                } else {
                    TopBar(store: store, game: game, compact: geo.size.width < 700, short: geo.size.height < 500, sheet: $sheet, panelHidden: wide ? $panelHidden : nil, railed: rail)
                        .onGeometryChange(for: CGSize.self) { $0.size } action: { barSize = $0; barHeight = $0.height }
                }

                if rail && !barCovered { // an overlay on the trailing strip: leaving it out moves nothing
                    RailView(store: store, game: game, sheet: $sheet, panelHidden: $panelHidden)
                        .frame(width: safe.trailing)
                        .padding(.top, max(safe.top, 0) + 120)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                        .ignoresSafeArea(edges: .trailing)
                        .zIndex(1) // the side panel's backdrop runs to the screen edge and would cover the rail
                }

                if let tray {
                    MoveTray(store: store, loc: tray, orders: game.ordersAt(tray.id), onOrders: { withAnimation(.snappy) { if wide { panelHidden = false } else { drawer = .half } } })
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                        .padding(.leading, max(safe.leading, 8) + 8)
                        .padding(.trailing, 186)
                        .padding(.bottom, (wide ? max(safe.bottom, 0) : (lower ?? drawerHeight(geo.size.height, .peek))) + 8)
                        .allowsHitTesting(true)
                }

                // The panel is where "Go to combat" lives, so with it closed the button rides the map's corner.
                if closedMoving {
                    let unlanded = game.panel.unlanded ?? []
                    EndTurnButton(title: game.header.phase == "combat_move" ? "Go to combat" : "Finish moves",
                                  warning: unlanded.isEmpty ? nil : "Lose \(unlanded.count) aircraft") { store.send(["kind": "endPhase"]) }
                        .advanceBusy(store.advancing)
                        .frame(width: 170)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                        .padding(.trailing, max(safe.trailing, 8) + 8)
                        .padding(.bottom, (wide ? max(safe.bottom, 0) : (lower ?? drawerHeight(geo.size.height, .peek))) + 8)
                }

                if wide {
                    if !panelHidden {
                        ScrollView { PanelView(store: store, game: game, onReport: { sheet = .report }).padding(12) }
                            .frame(width: panelWidth)
                            .background(Theme.ink2.opacity(0.97), ignoresSafeAreaEdges: [.bottom, .trailing])
                            .padding(.top, barHeight)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                } else {
                    VStack(spacing: 0) {
                        Capsule().fill(Theme.dim.opacity(0.6)).frame(width: 40, height: 5)
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .contentShape(.rect)
                            .onTapGesture { withAnimation(.snappy) { drawer = drawer == .peek ? .half : drawer == .half ? .full : .peek } }
                            .gesture(DragGesture(minimumDistance: 8).updating($drag) { v, s, _ in s = v.translation.height }
                                .onEnded { v in snap(height - v.predictedEndTranslation.height, total: geo.size.height) })
                            .accessibilityLabel("Resize command panel")
                            .accessibilityAddTraits(.isButton)
                        ScrollView { PanelView(store: store, game: game, onReport: { sheet = .report }).padding(.horizontal, 10).padding(.bottom, 12) }
                    }
                    .frame(height: max(80, min(geo.size.height - barHeight, height - drag)))
                    .background { UnevenRoundedRectangle(topLeadingRadius: 18, topTrailingRadius: 18).fill(Theme.ink2.opacity(0.97)).ignoresSafeArea(.container, edges: .horizontal) }
                    .background(alignment: .bottom) { Theme.ink2.frame(height: safe.bottom).offset(y: safe.bottom).ignoresSafeArea(.container, edges: .horizontal) }
                    .frame(maxHeight: .infinity, alignment: .bottom)
                }
            }
        }
    }

    private var orderOwner: String? {
        !game.header.bot && ["combat_move", "noncombat"].contains(game.header.phase) ? game.header.active : nil
    }

    private func undo() {
        if !game.header.bot { store.send(["kind": "undo"]) }
    }

    private var home: String? {
        guard !game.header.bot else { return nil }
        return game.map.facilities.filter { game.map.owners[$0.id] == game.header.active }.max { $0.max < $1.max }?.id
    }

    private func drawerHeight(_ total: CGFloat, _ d: Drawer? = nil) -> CGFloat {
        switch d ?? drawer {
        case .peek: min(190, total * 0.3)
        case .half: total * 0.5
        case .full: total - barHeight
        }
    }

    private func snap(_ h: CGFloat, total: CGFloat) {
        let options: [Drawer] = [.peek, .half, .full]
        withAnimation(.snappy) { drawer = options.min { abs(drawerHeight(total, $0) - h) < abs(drawerHeight(total, $1) - h) }! }
    }
}

struct TopBar: View {
    let store: GameStore
    let game: GameVM
    let compact: Bool
    /// A phone held sideways: one row, so the map keeps its height.
    let short: Bool
    @Binding var sheet: GameView.Sheet?
    var panelHidden: Binding<Bool>?
    /// The Duo's trailing rail carries the buttons and phase tabs, so the bar keeps only title and score.
    var railed = false

    var body: some View {
        let h = game.header
        VStack(spacing: 6) {
            HStack(spacing: compact ? 7 : 10) {
                Circle().fill(store.color(h.active)).frame(width: 22, height: 22).overlay(Circle().stroke(Theme.text.opacity(0.4), lineWidth: 1.5))
                VStack(alignment: .leading, spacing: 0) {
                    Text(h.name).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(compact ? 0.7 : 0.9)
                    Text("\(compact ? "R" : "Round ")\(h.round)/\(h.turnLimit) · \(h.season)").font(.caption2).foregroundStyle(Theme.dim).lineLimit(1).minimumScaleFactor(0.8)
                }
                Spacer(minLength: 4)
                if short && !railed { phases(h, labelled: false); Spacer(minLength: 4) }
                VStack(alignment: .trailing, spacing: 0) {
                    Text("\(h.credits)\(Coin.glyph)  +\(h.income)").font(.subheadline.weight(.semibold).monospacedDigit()).lineLimit(1)
                    Text(compact || short ? "★ Axis \(h.axis) Allies \(h.allies)/\(h.vpTarget)" : "★ Axis \(h.axis) · Allies \(h.allies) of \(h.vpTarget)").font(.caption2).foregroundStyle(Theme.dim).lineLimit(1).minimumScaleFactor(0.7)
                }
                if railed {
                    EmptyView()
                } else if compact || short {
                    // phones: one button for both records, so the Main menu button fits without squeezing the title and score
                    Menu {
                        Button("War report", systemImage: "chart.bar.xaxis") { sheet = .report }
                        Button("War diary", systemImage: "book.closed") { sheet = .diary }
                    } label: { Label("War records", systemImage: "book.closed") }
                        .labelStyle(.iconOnly).buttonStyle(.brass)
                } else {
                    Button("War report", systemImage: "chart.bar.xaxis") { sheet = .report }.labelStyle(.iconOnly).buttonStyle(.brass)
                    Button("War diary", systemImage: "book.closed") { sheet = .diary }.labelStyle(.iconOnly).buttonStyle(.brass)
                }
                if !railed {
                    Button("Chat", systemImage: "bubble.left.and.bubble.right") { sheet = .chat }.labelStyle(.iconOnly).buttonStyle(.brass)
                        .overlay(alignment: .topTrailing) { ChatBadge(unread: game.chat.unread).offset(x: 6, y: -6) }
                    Button("Main menu", systemImage: "house") { store.goHome() }.labelStyle(.iconOnly).buttonStyle(.brass)
                    Button("Settings", systemImage: "gearshape") { sheet = .settings }.labelStyle(.iconOnly).buttonStyle(.brass)
                }
                if !railed, let panelHidden {
                    Button(panelHidden.wrappedValue ? "Show panel" : "Hide panel", systemImage: "sidebar.right") { withAnimation(.snappy) { panelHidden.wrappedValue.toggle() } }
                        .labelStyle(.iconOnly).buttonStyle(.brass)
                }
            }
            if !short && !railed { phases(h, labelled: !compact) }
            if let online = game.online { OnlineBanner(store: store, online: online) }
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(Theme.ink.opacity(0.96), ignoresSafeAreaEdges: [.top, .horizontal])
    }

    private func phases(_ h: Header, labelled: Bool) -> some View {
        HStack(spacing: 2) {
            ForEach(h.phases, id: \.id) { p in
                let on = p.id == h.phase
                if !labelled && !on {
                    Capsule().fill(Theme.line).frame(height: 5).frame(maxWidth: short ? 16 : 30).accessibilityHidden(true)
                } else {
                    Text(p.label).font(.caption2.weight(on ? .bold : .regular)).lineLimit(1).fixedSize()
                        .foregroundStyle(on ? Color(hex: "#231806") : Theme.dim)
                        .padding(.horizontal, 10).padding(.vertical, 3)
                        .background(on ? Theme.brass : .clear, in: .capsule)
                }
            }
        }
    }
}

/// The unfolded Duo's trailing strip, below the system indicators: records, chat, home, settings, the panel
/// toggle and the phase tabs stacked down it. A native layout difference (see docs/PARITY.md).
struct RailView: View {
    let store: GameStore
    let game: GameVM
    @Binding var sheet: GameView.Sheet?
    @Binding var panelHidden: Bool

    var body: some View {
        let h = game.header
        // A Live Activity expands the Dynamic Island down the trailing strip and pushes the clock and Wi-Fi over its top
        // third, without changing the safe area. The buttons sit in pairs and hug the bottom so all of them stay below that.
        GeometryReader { rg in
        ScrollView {
            VStack(spacing: 8) {
                Spacer(minLength: 0)
                Grid(horizontalSpacing: 6, verticalSpacing: 6) {
                    GridRow {
                        Button("War report", systemImage: "chart.bar.xaxis") { sheet = .report }
                        Button("War diary", systemImage: "book.closed") { sheet = .diary }
                    }
                    GridRow {
                        Button("Chat", systemImage: "bubble.left.and.bubble.right") { sheet = .chat }
                            .overlay(alignment: .topTrailing) { ChatBadge(unread: game.chat.unread).offset(x: 6, y: -6) }
                        Button("Main menu", systemImage: "house") { store.goHome() }
                    }
                    GridRow {
                        Button("Settings", systemImage: "gearshape") { sheet = .settings }
                        Button(panelHidden ? "Show panel" : "Hide panel", systemImage: "sidebar.right") { withAnimation(.snappy) { panelHidden.toggle() } }
                    }
                }
                .buttonStyle(BrassButton(tight: true))
                Divider().overlay(Theme.line).padding(.vertical, 2)
                ForEach(h.phases, id: \.id) { p in
                    let on = p.id == h.phase
                    Text(p.label).font(.caption2.weight(on ? .bold : .regular)).multilineTextAlignment(.center)
                        .lineLimit(2).minimumScaleFactor(0.8)
                        .foregroundStyle(on ? Color(hex: "#231806") : Theme.dim)
                        .frame(maxWidth: .infinity).padding(.vertical, 4)
                        .background(on ? Theme.brass : .clear, in: .capsule)
                }
            }
            .labelStyle(.iconOnly)
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 6)
            .frame(minHeight: rg.size.height)
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.bottom)
        }
    }
}
