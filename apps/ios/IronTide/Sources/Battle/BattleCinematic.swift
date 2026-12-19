// Full-screen battle scene with its HUD: round banner, dice, speed and skip. Shows the top-down 2D board by default, or the 3D cinematic when chosen in settings.
import Combine
import RealityKit
import SwiftUI

struct BattleCinematic: View {
    let store: GameStore
    let item: ReplayItem
    @State private var hud = BattleHUD()
    @State private var showAll = false
    /// Optional: dice tumble on the board and land as each shot is fired (also in Settings on the web).
    @AppStorage("animatedDice") private var animatedDice = false
    /// iPhone in landscape: keep the dice to slim strips so the fight stays visible.
    @Environment(\.verticalSizeClass) private var vSize
    private var compact: Bool { vSize == .compact }

    var body: some View {
        GeometryReader { geo in
            // stood like a laptop: the fighting on the upright half, the dice on the flat one
            stage(below: geo.fold.map { $0.width > $0.height ? geo.size.height - $0.minY + geo.safeAreaInsets.bottom : 0 } ?? 0)
        }
    }

    private func stage(below: CGFloat) -> some View {
        ZStack {
            if let scene = item.scene2d {
                Battle2DSceneView(scene: scene, hud: hud).padding(.bottom, below).ignoresSafeArea()
            } else {
                BattleSceneView(store: store, replay: item.replay, hud: hud).padding(.bottom, below).ignoresSafeArea()
            }
            VStack(spacing: 10) {
                header
                Spacer()
                if hud.finished { result }
                else if item.scene2d != nil { diceTrays.overlay(alignment: .bottom) { controls2D } } // like the web board: the controls sit between the two trays, so nothing stacks above them
                else { dice; controls }
            }
            .padding(12)
            .foregroundStyle(.white)
            // place and round share one slim capsule at the top centre, over the open sky of the board (the units keep clear of it)
            .overlay(alignment: .top) { titleBar.padding(.top, 12) }
            if showAll && !hud.finished { allDice }
        }
        .onAppear { hud.animatedDice = animatedDice }
        .onChange(of: animatedDice) { hud.animatedDice = animatedDice }
        .background(Color.black)
        .accessibilityAddTraits(.isModal)
        // the escape gesture or Escape skips the scene, as on the web
        .accessibilityAction(.escape) { store.send(["kind": "replayDone"]) }
        .background { Button("Skip") { store.send(["kind": "replayDone"]) }.keyboardShortcut(.cancelAction).hidden().accessibilityHidden(true) }
    }

    private var titleBar: some View {
        HStack(spacing: 10) {
            Text(item.replay.sea ? "Sea battle · \(item.replay.name)" : "Battle for \(item.replay.name)")
                .font(.system(compact ? .caption : .headline, design: .serif).bold()).lineLimit(1).minimumScaleFactor(0.6)
            if !hud.banner.isEmpty && hud.banner != item.replay.name {
                Text(hud.banner.uppercased()).font(.system(compact ? .caption2 : .footnote, design: .serif).bold()).kerning(2).foregroundStyle(Color(hex: "#e0b050"))
            }
        }
        .padding(.horizontal, 14).padding(.vertical, compact ? 3 : 5)
        .background(.black.opacity(0.55), in: .capsule)
        .allowsHitTesting(false)
    }

    /// Each power's card sits above its own forces: the scene is mirrored when the attackers come from the east.
    private var header: some View {
        let atk = side(item.replay.attackerOwner, hud.attackers, "Attacking", hud.attackerPower)
        let def = side(item.replay.defenderOwner, hud.defenders, "Defending", hud.defenderPower)
        return HStack {
            if item.scene2d == nil && item.replay.atkEast == true { def; Spacer(); atk } else { atk; Spacer(); def }
        }
    }

    private func side(_ owner: String, _ n: Int, _ role: String, _ power: (atk: Int, def: Int)) -> some View {
        HStack(spacing: 8) {
            Circle().fill(store.color(owner)).frame(width: 14, height: 14)
            VStack(alignment: .leading, spacing: 0) {
                Text(store.powerName(owner)).font(.subheadline.bold())
                Text("\(role) · \(n)").font(.caption2).opacity(0.8)
                if !compact {
                    Label("\(power.atk) attack · \(power.def) defence", systemImage: "shield.lefthalf.filled")
                        .font(.caption2.monospacedDigit()).opacity(0.9)
                        .accessibilityLabel("Attack strength \(power.atk), defence strength \(power.def)")
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(.black.opacity(0.5), in: .rect(cornerRadius: 10))
    }

    /// Attacker's dice on one row, defender's on the other; green is a hit, red a miss.
    private var dice: some View {
        VStack(alignment: .leading, spacing: compact ? 3 : 5) {
            diceRow(hud.rolls.filter { $0.side == "atk" }, owner: item.replay.attackerOwner, role: "Attacker")
            diceRow(hud.rolls.filter { $0.side == "def" }, owner: item.replay.defenderOwner, role: "Defender")
        }
    }

    /// 2D board: each side's dice tray sits in its own bottom corner and never changes size. A round with more dice than cells shows the latest ones and a tally;
    /// the expand button opens every die.
    private var diceTrays: some View {
        let cellH: CGFloat = compact ? 22 : 42
        return GeometryReader { g in
            HStack(alignment: .bottom, spacing: 8) {
                DiceTray(tally: hud.diceAtk, name: store.powerName(item.replay.attackerOwner), color: store.color(item.replay.attackerOwner), cellH: cellH, tick: Int(hud.time * 14), open: openAll)
                    .frame(width: g.size.width * 0.27)
                Spacer(minLength: 0)
                DiceTray(tally: hud.diceDef, name: store.powerName(item.replay.defenderOwner), color: store.color(item.replay.defenderOwner), cellH: cellH, tick: Int(hud.time * 14), open: openAll)
                    .frame(width: g.size.width * 0.27)
            }
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
        .frame(height: DiceTray.height(cellH: cellH))
    }

    private func openAll() { hud.paused = true; showAll = true }
    private func closeAll() { showAll = false; hud.paused = false }

    /// Every die so far, by round and side, grouped by the unit that rolled it. The board holds still while this is open.
    private var allDice: some View {
        let rolls = (item.scene2d?.rolls ?? []).filter { $0.t <= hud.time }
        let rounds = Array(Set(rolls.map(\.round))).sorted()
        return VStack(spacing: 8) {
            HStack {
                Text("Every die rolled").font(.system(.headline, design: .serif).bold())
                Spacer()
                Text("\(rolls.count) dice · \(rolls.filter(\.hit).count) hits").font(.caption)
                Button("Close", systemImage: "xmark") { closeAll() }.buttonStyle(.brassProminent)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(rounds, id: \.self) { rd in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(rd == 0 ? "OPENING FIRE" : "ROUND \(rd)").font(.caption.bold()).kerning(2).foregroundStyle(Color(hex: "#e0b050"))
                            HStack(alignment: .top, spacing: 14) {
                                ForEach(["atk", "def"], id: \.self) { sd in
                                    sideDice(sd == "atk" ? item.replay.attackerOwner : item.replay.defenderOwner, rolls.filter { $0.round == rd && $0.side == sd })
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(14)
        .frame(maxWidth: 820, maxHeight: 340)
        .background(Color(hex: "#18110a").opacity(0.96), in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color(hex: "#d6b66a").opacity(0.55)))
        .padding(16)
    }

    private func sideDice(_ owner: String, _ mine: [Scene2D.Roll]) -> some View {
        var keys: [String] = []
        for r in mine { let k = "\(r.shooter)|\(r.need)"; if !keys.contains(k) { keys.append(k) } }
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 5) {
                Circle().fill(store.color(owner)).frame(width: 9, height: 9)
                Text("\(store.powerName(owner)) · \(mine.filter(\.hit).count) of \(mine.count) hit").font(.caption.bold())
            }
            ForEach(keys, id: \.self) { k in
                let g = mine.filter { "\($0.shooter)|\($0.need)" == k }
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(unitLabel(g[0].shooter)) ≤\(g[0].need) · \(g.filter(\.hit).count)/\(g.count)").font(.caption2).opacity(0.85)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 26), spacing: 3)], alignment: .leading, spacing: 3) {
                        ForEach(g, id: \.id) { r in
                            Text("\(r.roll)").font(.caption.bold().monospacedDigit()).frame(maxWidth: .infinity, minHeight: 22)
                                .background((r.hit ? Theme.hit : Theme.miss).opacity(0.9), in: .rect(cornerRadius: 5))
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func unitLabel(_ t: String) -> String { t == "aa_gun" ? "Anti Air Gun" : t == "mobile_aa_gun" ? "Mobile Anti Air Gun" : t.prefix(1).uppercased() + t.dropFirst() }

    private func diceRow(_ rolls: [BattleHUD.Roll], owner: String, role: String) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 5) {
                Circle().fill(store.color(owner)).frame(width: 9, height: 9)
                if !compact { Text(role).font(.caption2.bold()) }
            }
            .frame(width: compact ? 14 : 84, alignment: .leading)
            .accessibilityLabel(role)
            DiceFlow(compact: compact) {
                ForEach(rolls) { r in
                    DieCard(roll: r, role: role)
                }
            }
        }
        .padding(.horizontal, 8).padding(.vertical, compact ? 2 : 3)
        .background(.black.opacity(compact ? 0.3 : 0.4), in: .rect(cornerRadius: 10))
    }

    /// 2D board controls: one speed button that cycles (as on the web board), the dice toggle and Skip, small enough for the gap between the trays on an iPhone.
    private var controls2D: some View {
        HStack(spacing: 6) {
            Button("\(Int(hud.speed))×") { hud.speed = hud.speed == 1 ? 2 : hud.speed == 2 ? 4 : 1 }.buttonStyle(.brass)
                .accessibilityLabel("Playback speed \(Int(hud.speed))")
            Button { animatedDice.toggle() } label: { Label(animatedDice ? "On" : "Off", systemImage: "dice") }
                .buttonStyle(.brass(on: animatedDice)).accessibilityLabel(animatedDice ? "Animated dice on" : "Animated dice off")
            Button("Skip", systemImage: "forward.end.fill") { store.send(["kind": "replayDone"]) }.buttonStyle(.brass)
        }
    }

    private var controls: some View {
        HStack {
            ForEach([Float(1), 2, 4], id: \.self) { s in
                Button("\(Int(s))×") { hud.speed = s }.buttonStyle(.brass(on: hud.speed == s))
            }
            if item.scene2d != nil {
                Button { animatedDice.toggle() } label: { Label(animatedDice ? "Dice on" : "Dice off", systemImage: "dice") }
                    .buttonStyle(.brass(on: animatedDice))
            }
            Spacer()
            Button("Skip", systemImage: "forward.end.fill") { store.send(["kind": "replayDone"]) }.buttonStyle(.brass)
        }
    }

    private var result: some View {
        VStack(spacing: 10) {
            Text(item.outcome.isEmpty ? "Round over" : item.outcome).font(.system(.largeTitle, design: .serif).bold())
            Text("\(hud.attackers) attackers and \(hud.defenders) defenders standing").font(.caption)
            Button { store.send(["kind": "replayDone"]) } label: { Text("Continue").frame(maxWidth: 220) }.buttonStyle(.brassProminent)
        }
        .padding(18)
        .background(.black.opacity(0.65), in: .rect(cornerRadius: 16))
    }
}

struct BattleSceneView: UIViewRepresentable {
    let store: GameStore
    let replay: ReplayItem.Replay
    let hud: BattleHUD

    final class Coordinator {
        var director: BattleDirector?
        var updates: Cancellable?
    }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ARView {
        let view = ARView(frame: .zero, cameraMode: .nonAR, automaticallyConfigureSession: false)
        let sky = replay.terrain == "desert" ? "#c9ad84" : replay.terrain == "tundra" ? "#aebfcb" : "#93aec4"
        view.environment.background = .color(UIColor(hex: sky))
        view.renderOptions.insert([.disableMotionBlur, .disableDepthOfField])
        let director = BattleDirector(replay: replay, store: store, hud: hud)
        view.scene.addAnchor(director.root)
        context.coordinator.director = director
        context.coordinator.updates = view.scene.subscribe(to: SceneEvents.Update.self) { [weak view] event in
            MainActor.assumeIsolated {
                if let size = view?.bounds.size, size.height > 0 { director.aspect = Float(size.width / size.height) }
                director.update(Float(event.deltaTime))
            }
        }
        return view
    }

    func updateUIView(_ uiView: ARView, context: Context) {}

    static func dismantleUIView(_ uiView: ARView, coordinator: Coordinator) {
        coordinator.updates?.cancel()
        uiView.scene.anchors.removeAll()
        coordinator.director = nil
    }
}

/// One die: the card grows with the space the layout gives it.
private struct DieCard: View {
    let roll: BattleHUD.Roll
    let role: String

    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            VStack(spacing: 1) {
                PieceIcon(owner: roll.owner, type: roll.shooter, size: w * 0.36)
                Text("\(roll.roll)").font(.system(size: w * 0.42, weight: .semibold).monospacedDigit())
                Text("≤\(roll.need)").font(.system(size: max(7, w * 0.2)))
            }
            .frame(width: w, height: g.size.height)
            .background((roll.hit ? Theme.hit : Theme.miss).opacity(0.9), in: .rect(cornerRadius: w * 0.2))
            .overlay(alignment: .topTrailing) { Image(systemName: roll.hit ? "checkmark" : "xmark").font(.system(size: max(8, w * 0.2), weight: .heavy)).padding(3) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(role) rolled \(roll.roll), needed \(roll.need), \(roll.hit ? "hit" : "miss")")
    }
}

/// Lays dice out in as few lines as possible, each card as large as fits up to `maxCard` (sized by count, not stretched to the panel),
/// shrinking to `minCard` before another line is started (at most `maxLines`, then they shrink further).
private struct DiceFlow: Layout {
    var compact = false
    var gap: CGFloat = 5
    private var minCard: CGFloat { compact ? 24 : 36 }
    private var maxCard: CGFloat { compact ? 34 : 56 }
    private var maxLines: Int { compact ? 2 : 3 }
    private var aspect: CGFloat { compact ? 1.15 : 1.25 }

    private func plan(_ n: Int, _ width: CGFloat) -> (card: CGFloat, cols: Int) {
        guard n > 0, width > 0 else { return (minCard, 1) }
        for lines in 1...maxLines {
            let cols = Int((Double(n) / Double(lines)).rounded(.up))
            let card = min(maxCard, (width - gap * CGFloat(cols - 1)) / CGFloat(cols))
            if card >= minCard || lines == maxLines { return (max(card, 20), cols) }
        }
        return (minCard, n)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 400
        let p = plan(subviews.count, width)
        let lines = max(1, Int((Double(subviews.count) / Double(p.cols)).rounded(.up)))
        // hug the content: only as wide and as tall as the cards need
        let used = subviews.isEmpty ? 0 : CGFloat(min(p.cols, subviews.count)) * p.card + CGFloat(min(p.cols, subviews.count) - 1) * gap
        return CGSize(width: min(width, used), height: subviews.isEmpty ? 0 : CGFloat(lines) * p.card * aspect + CGFloat(lines - 1) * gap)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let p = plan(subviews.count, bounds.width)
        for (i, v) in subviews.enumerated() {
            let x = bounds.minX + CGFloat(i % p.cols) * (p.card + gap)
            let y = bounds.minY + CGFloat(i / p.cols) * (p.card * aspect + gap)
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: p.card, height: p.card * aspect))
        }
    }
}

/// One side's dice tray on the 2D board: always 8 cells (4 x 2) of one fixed size. Past 8 dice in a round the cells show the latest 8 and the header shows the tally.
private struct DiceTray: View {
    static let cols = 4, rows = 2
    static func height(cellH: CGFloat) -> CGFloat { cellH * CGFloat(rows) + 3 * CGFloat(rows - 1) + cellH * 0.7 + 16 }
    let tally: BattleHUD.Tally
    let name: String
    let color: Color
    let cellH: CGFloat
    let tick: Int
    let open: () -> Void

    var body: some View {
        VStack(spacing: 3) {
            HStack(spacing: 6) {
                Circle().fill(color).frame(width: 9, height: 9)
                Text(name).font(.system(size: cellH * 0.34, weight: .bold, design: .serif)).lineLimit(1)
                Spacer(minLength: 0)
                Text(tally.total == 0 ? "no dice yet" : "\(tally.hits) of \(tally.total) hit" + (tally.total > 8 ? " · latest 8" : ""))
                    .font(.system(size: cellH * 0.3, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7).opacity(0.85)
                Button(action: open) { Image(systemName: "arrow.up.left.and.arrow.down.right").font(.system(size: cellH * 0.3, weight: .bold)).padding(.horizontal, 5).padding(.vertical, 2).background(Color(hex: "#8a6a2c").opacity(0.7), in: .rect(cornerRadius: 5)) }
                    .disabled(tally.shown.isEmpty).opacity(tally.shown.isEmpty ? 0.35 : 1)
                    .accessibilityLabel("Show every die rolled")
            }
            .frame(height: cellH * 0.7)
            ForEach(0..<Self.rows, id: \.self) { row in
                HStack(spacing: 3) {
                    ForEach(0..<Self.cols, id: \.self) { col in
                        cell(row * Self.cols + col)
                    }
                }
            }
        }
        .padding(.horizontal, 6).padding(.vertical, 4)
        .background(.black.opacity(0.6), in: .rect(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(color.opacity(0.7), lineWidth: 1))
    }

    private func faceText(_ r: BattleHUD.Chip, _ i: Int) -> String {
        if !r.spin { return "\(r.roll)" }
        let n: Int = 1 + (tick * 7 + r.id * 5 + i * 3) % 10
        return "\(n)"
    }

    private func fill(_ r: BattleHUD.Chip) -> Color {
        if r.spin { return Color(hex: "#5a5a62") }
        return r.hit ? Theme.hit : Theme.miss
    }

    @ViewBuilder private func cell(_ i: Int) -> some View {
        if i < tally.shown.count {
            let r = tally.shown[i]
            let tilt: Double = r.spin ? (tick % 2 == 0 ? -5 : 5) : 0
            let label: String = r.spin ? "Rolling" : "Rolled \(r.roll), needed \(r.need), \(r.hit ? "hit" : "miss")"
            HStack(spacing: 2) {
                Text(faceText(r, i)).font(.system(size: cellH * 0.55, weight: .heavy).monospacedDigit())
                if !r.spin { Text("≤\(r.need)").font(.system(size: cellH * 0.28)).opacity(0.85) }
            }
            .frame(maxWidth: .infinity)
            .frame(height: cellH)
            .background(fill(r).opacity(0.92), in: .rect(cornerRadius: 6))
            .rotationEffect(.degrees(tilt))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
        } else {
            RoundedRectangle(cornerRadius: 6).fill(.white.opacity(0.06)).frame(maxWidth: .infinity).frame(height: cellH)
        }
    }
}
