import SwiftUI
import UserNotifications

/// Push notifications: hands the device token to the online service, and opens the game a notification is about.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var store: GameStore?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in self.store?.online.registerDevice(deviceToken) }
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}
    // a push while the app is open: refresh the lists and keep it in Notification Centre only (the home screen already
    // says whose turn it is); a chat message about the game on screen is dropped, since the chat already shows it
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let info = notification.request.content.userInfo
        let kind = info["kind"] as? String, game = info["game"] as? String
        return await MainActor.run {
            self.store?.online.refresh()
            if kind == "chat", let game, game == self.store?.online.openGame { return [] }
            return [.list]
        }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let game = response.notification.request.content.userInfo["game"] as? String
        await MainActor.run { if let game { self.store?.online.open(game) } else { self.store?.online.refresh() } }
    }
}

@main
struct IronTideApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var store = GameStore()

    var body: some Scene {
        WindowGroup {
            RootView(store: store)
                .onAppear { delegate.store = store }
                .preferredColorScheme(.dark)
                .tint(Theme.brass)
        }
    }
}

struct RootView: View {
    let store: GameStore
    @Environment(\.scenePhase) private var scenePhase
    /// The battle board (game.battle) or a battle scene (store.replay) is over the game screen.
    static func battleCoversGame(battle: Bool, replay: Bool) -> Bool { battle || replay }

    var body: some View {
        ZStack {
            Theme.ink.ignoresSafeArea()
            if store.recovering {
                RecoveryView(store: store)
            } else if store.starting && !store.newWarArrived {
                StartingWar() // Start was tapped: the engine is setting up the new war (never the old war or the home screen)
            } else if !store.atHome, let lobby = store.online.lobby {
                ServerLobbyView(store: store, game: lobby)
            } else if let game = store.game, !store.atHome {
                // While the battle board or a battle scene covers the game, nothing behind it is reachable by VoiceOver on any
                // layout (iPhone, iPad, the Duo open or folded with its cover strip and place card): `.isModal` alone does
                // not keep VoiceOver out of the UIKit map and the cover's controls, so the game is hidden outright.
                let covered = Self.battleCoversGame(battle: game.battle != nil, replay: store.replay != nil)
                    || GameView.dialogCoversGame(game, sharing: nil)
                // The top bar's controls (and the folded cover's status menu) are not drawn at all while something covers
                // the game: hiding them from VoiceOver had no effect on them (candidates 1 and 2), so they make room for a
                // same-size, accessibility-hidden placeholder instead (orchestrator decision, reversible). Nothing moves.
                let barCovered = covered || (store.online.communityNoticeDue && !store.online.askSignIn && store.replay == nil)
                GameView(store: store, game: game, barCovered: barCovered)
                    // the first map takes a moment to build: keep "Setting up the war…" over it until it is up
                    .task { try? await Task.sleep(for: .milliseconds(120)); store.gameShown() }
                    .accessibilityHidden(covered)
                // the game's research result and move-on confirmations ("Buy nothing this turn?"), beside the game so
                // the game behind them can be hidden as above
                GameView.dialogs(store: store, game: game).environment(\.activePower, game.header.active)
                if let battle = game.battle, store.replay == nil {
                    // modal for VoiceOver like every dialog; escape closes it like its ✕ (the battle stays pending)
                    BattleBoard(store: store, battle: battle)
                        .accessibilityAddTraits(.isModal)
                        .accessibilityAction(.escape) { store.send(["kind": "closeBattle"]) }
                        .onAppear { AccessibilityNotification.ScreenChanged().post() } // VoiceOver re-reads: the game behind has gone
                }
                if store.starting { StartingWar() }
            } else if store.ready {
                if store.online.launchChecked { HomeView(store: store).transition(.opacity) } else { LaunchWait() }
            } else {
                ProgressView()
            }
            if let replay = store.replay {
                BattleCinematic(store: store, item: replay)
                    .id(replay.replay.key)
                    .transition(.opacity)
            }
            if store.online.communityNoticeDue, !store.online.askSignIn, store.replay == nil {
                CommunityNoticeDialog(community: store.rules.community) { store.online.dismissCommunityNotice() }
            }
            if let toast = store.toast { toastView(toast) }
        }
        .animation(.snappy, value: store.toast)
        .animation(.easeOut(duration: 0.25), value: store.online.launchChecked)
        .sheet(isPresented: Binding(get: { store.online.askSignIn }, set: { store.online.askSignIn = $0 })) {
            SignInView(service: store.online)
        }
        // a launch counts as good once the game has been on screen for a few seconds, or the player leaves it
        .task(id: store.game != nil && !store.atHome) {
            guard store.game != nil, !store.atHome else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { store.launchSettled() }
        }
        // load the account at launch so games waiting for the player are on the home screen right away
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

/// A moment at launch to load the account and list the games, so the home screen opens with the right games first.
private struct LaunchWait: View {
    var body: some View {
        VStack(spacing: 14) {
            Text("IRON TIDE").font(.system(size: 32, weight: .bold, design: .serif)).kerning(5)
            Rectangle().fill(Theme.brass).frame(width: 56, height: 2)
            ProgressView().tint(Theme.brass)
            Text("Checking for games waiting for you…").font(.caption).foregroundStyle(Theme.dim)
        }
        .foregroundStyle(Theme.text)
    }
}

/// From Start until the new war is on screen (web: the setup's Start button reads the same words while it waits).
struct StartingWar: View {
    var body: some View {
        ZStack {
            Theme.ink.ignoresSafeArea()
            VStack(spacing: 14) {
                Text("IRON TIDE").font(.system(size: 32, weight: .bold, design: .serif)).kerning(5)
                Rectangle().fill(Theme.brass).frame(width: 56, height: 2)
                ProgressView().tint(Theme.brass)
                Text("Setting up the war…").font(.subheadline).foregroundStyle(Theme.dim)
            }
            .foregroundStyle(Theme.text)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Setting up the war")
        .accessibilityAddTraits(.updatesFrequently)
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
