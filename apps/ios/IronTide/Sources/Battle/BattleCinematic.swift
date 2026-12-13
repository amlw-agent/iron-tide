// Full-screen battle scene with its HUD: round banner, dice, speed and skip.
import Combine
import RealityKit
import SwiftUI

struct BattleCinematic: View {
    let store: GameStore
    let item: ReplayItem
    @State private var hud = BattleHUD()

    var body: some View {
        GeometryReader { geo in
            // stood like a laptop: the fighting on the upright half, the dice on the flat one
            stage(below: geo.fold.map { $0.width > $0.height ? geo.size.height - $0.minY + geo.safeAreaInsets.bottom : 0 } ?? 0)
        }
    }

    private func stage(below: CGFloat) -> some View {
        ZStack {
            BattleSceneView(store: store, replay: item.replay, hud: hud).padding(.bottom, below).ignoresSafeArea()
            VStack(spacing: 10) {
                header
                if !hud.banner.isEmpty {
                    Text(hud.banner.uppercased())
                        .font(.system(.title3, design: .serif).bold()).kerning(3)
                        .padding(.horizontal, 16).padding(.vertical, 6)
                        .background(.black.opacity(0.45), in: .capsule)
                }
                Spacer()
                if hud.finished { result } else { dice; controls }
            }
            .padding(12)
            .foregroundStyle(.white)
        }
        .background(Color.black)
        .accessibilityAddTraits(.isModal)
    }

    private var header: some View {
        HStack {
            side(item.replay.attackerOwner, hud.attackers, "Attacking")
            Spacer()
            side(item.replay.defenderOwner, hud.defenders, "Defending")
        }
    }

    private func side(_ owner: String, _ n: Int, _ role: String) -> some View {
        HStack(spacing: 8) {
            Circle().fill(store.color(owner)).frame(width: 14, height: 14)
            VStack(alignment: .leading, spacing: 0) {
                Text(store.powerName(owner)).font(.subheadline.bold())
                Text("\(role) · \(n)").font(.caption2).opacity(0.8)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(.black.opacity(0.5), in: .rect(cornerRadius: 10))
    }

    /// Attacker's dice on one row, defender's on the other; green is a hit, red a miss.
    private var dice: some View {
        VStack(spacing: 6) {
            diceRow(hud.rolls.filter { $0.side == "atk" }, owner: item.replay.attackerOwner, role: "Attacker")
            diceRow(hud.rolls.filter { $0.side == "def" }, owner: item.replay.defenderOwner, role: "Defender")
        }
    }

    private func diceRow(_ rolls: [BattleHUD.Roll], owner: String, role: String) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 5) {
                Circle().fill(store.color(owner)).frame(width: 9, height: 9)
                Text(role).font(.caption2.bold())
            }
            .frame(width: 84, alignment: .leading)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    ForEach(rolls) { r in
                        VStack(spacing: 1) {
                            PieceIcon(owner: r.owner, type: r.shooter, size: 14)
                            Text("\(r.roll)").font(.headline.monospacedDigit())
                            Text("≤\(r.need)").font(.system(size: 9))
                        }
                        .frame(width: 40, height: 52)
                        .background((r.hit ? Theme.hit : Theme.miss).opacity(0.9), in: .rect(cornerRadius: 8))
                        .overlay(alignment: .topTrailing) { Image(systemName: r.hit ? "checkmark" : "xmark").font(.system(size: 8, weight: .heavy)).padding(3) }
                        .accessibilityLabel("\(role) rolled \(r.roll), needed \(r.need), \(r.hit ? "hit" : "miss")")
                    }
                }
            }
            .defaultScrollAnchor(.leading, for: .alignment)
            .frame(height: 54)
        }
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(.black.opacity(0.4), in: .rect(cornerRadius: 10))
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
