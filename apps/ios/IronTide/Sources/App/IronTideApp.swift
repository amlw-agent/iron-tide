import SwiftUI

@main
struct IronTideApp: App {
    @State private var store = GameStore()

    var body: some Scene {
        WindowGroup {
            RootView(store: store)
                .preferredColorScheme(.dark)
                .tint(Theme.brass)
        }
    }
}

struct RootView: View {
    let store: GameStore

    var body: some View {
        ZStack {
            Theme.ink.ignoresSafeArea()
            if let game = store.game {
                GameView(store: store, game: game)
                if let battle = game.battle, store.replay == nil {
                    BattleBoard(store: store, battle: battle)
                }
            } else if store.ready {
                SetupView(store: store)
            } else {
                ProgressView()
            }
            if let replay = store.replay {
                BattleCinematic(store: store, item: replay)
                    .id(replay.replay.key)
                    .transition(.opacity)
            }
            if let toast = store.toast { toastView(toast) }
        }
        .animation(.snappy, value: store.toast)
    }

    /// Partly open like a book, the message keeps to one page instead of lying across the fold.
    private func toastView(_ message: String) -> some View {
        GeometryReader { geo in
            let fold = geo.fold
            Text(message)
                .font(.subheadline)
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Theme.ink3, in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.brass))
                .padding(.horizontal, 24)
                .frame(maxWidth: .infinity)
                .padding(.trailing, fold.map { $0.height > $0.width ? geo.size.width - $0.minX : 0 } ?? 0)
                .padding(.top, 80)
        }
        .allowsHitTesting(false)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}
