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
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Theme.ink.ignoresSafeArea()
            if store.recovering {
                RecoveryView(store: store)
            } else if let game = store.game, !store.atHome {
                GameView(store: store, game: game)
                if let battle = game.battle, store.replay == nil {
                    BattleBoard(store: store, battle: battle)
                }
            } else if store.ready {
                HomeView(store: store)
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
        .sheet(isPresented: Binding(get: { store.online.matchmaker != nil }, set: { if !$0 && store.online.matchmaker != nil { store.online.matchmakerClosed(cancelled: false) } })) {
            MatchmakerSheet(service: store.online)
        }
        // a launch counts as good once the game has been on screen for a few seconds, or the player leaves it
        .task(id: store.game != nil && !store.atHome) {
            guard store.game != nil, !store.atHome else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { store.launchSettled() }
        }
        // sign in to Game Center at launch so games waiting for the player are on the home screen right away
        .task { store.online.startOnLaunch() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active && !store.recovering { store.launchSettled() }
            if phase == .active, store.online.signedIn { store.online.refresh() }
        }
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

/// Shown instead of the game when opening it last time ended in a crash. Kept deliberately plain.
private struct RecoveryView: View {
    let store: GameStore

    var body: some View {
        VStack(spacing: 14) {
            Text("Iron Tide closed unexpectedly").font(.system(.title2, design: .serif).bold())
            Text("Your game is still saved. Resume it with any open battle closed, or set it aside and start a new one.")
                .font(.subheadline).foregroundStyle(Theme.dim).multilineTextAlignment(.center)
            Button("Resume my game") { store.resumeSavedGame() }.buttonStyle(.brassProminent)
            Button("Start a new game") { store.setSaveAside() }.buttonStyle(.brass)
        }
        .foregroundStyle(Theme.text)
        .frame(maxWidth: 420)
        .padding(24)
    }
}
