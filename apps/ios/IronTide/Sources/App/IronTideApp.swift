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
            if let toast = store.toast {
                Text(toast)
                    .font(.subheadline)
                    .foregroundStyle(Theme.text)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Theme.ink3, in: .rect(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.brass))
                    .padding(.horizontal, 24)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .padding(.top, 80)
                    .allowsHitTesting(false)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: store.toast)
    }
}
