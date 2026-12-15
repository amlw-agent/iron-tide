// Full-screen battle scene with its HUD: round banner, dice, speed and skip. Shows the top-down 2D board by default, or the 3D cinematic when chosen in settings.
import Combine
import RealityKit
import SwiftUI

struct BattleCinematic: View {
    let store: GameStore
    let item: ReplayItem
    @State private var hud = BattleHUD()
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
                Text(item.replay.sea ? "Sea battle · \(item.replay.name)" : "Battle for \(item.replay.name)")
                    .font(.system(compact ? .subheadline : .title2, design: .serif).bold())
                    .lineLimit(1).minimumScaleFactor(0.6)
                    .padding(.horizontal, 14).padding(.vertical, compact ? 3 : 5)
                    .background(.black.opacity(0.5), in: .capsule)
                if !hud.banner.isEmpty && hud.banner != item.replay.name {
                    Text(hud.banner.uppercased())
                        .font(.system(.title3, design: .serif).bold()).kerning(3)
                        .padding(.horizontal, 16).padding(.vertical, 6)
                        .background(.black.opacity(0.45), in: .capsule)
                }
                Spacer()
                if hud.finished { result } else { if item.scene2d != nil { diceCorners } else { dice }; controls }
            }
            .padding(12)
            .foregroundStyle(.white)
        }
        .background(Color.black)
        .accessibilityAddTraits(.isModal)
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

    /// 2D board: each side's dice sit in its own empty bottom corner of the picture, so they never cover the fighting.
    private var diceCorners: some View {
        GeometryReader { g in
            HStack(alignment: .bottom, spacing: 8) {
                diceRow(hud.rolls.filter { $0.side == "atk" }, owner: item.replay.attackerOwner, role: "Attacker").frame(maxWidth: g.size.width * 0.34)
                Spacer(minLength: 0)
                diceRow(hud.rolls.filter { $0.side == "def" }, owner: item.replay.defenderOwner, role: "Defender").frame(maxWidth: g.size.width * 0.34)
            }
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
        .frame(height: compact ? 74 : 110)
    }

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

    private var controls: some View {
        HStack {
            ForEach([Float(1), 2, 4], id: \.self) { s in
                Button("\(Int(s))×") { hud.speed = s }.buttonStyle(.brass(on: hud.speed == s))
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
