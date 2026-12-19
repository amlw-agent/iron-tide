import SwiftUI
import XCTest
@testable import IronTide

/// While the battle board is up, VoiceOver must not reach the game behind it (map, panel, the Duo cover's strip and
/// place card) on any layout. Reported on the folded Duo cover in the simulator (#172).
@MainActor
final class BattleBoardAccessibilityTests: XCTestCase {
    func testTheGameIsHiddenWhileABattleCoversIt() {
        XCTAssertTrue(RootView.battleCoversGame(battle: true, replay: false))
        XCTAssertTrue(RootView.battleCoversGame(battle: true, replay: true))
        XCTAssertTrue(RootView.battleCoversGame(battle: false, replay: true))
        XCTAssertFalse(RootView.battleCoversGame(battle: false, replay: false))
    }

    /// Walks the accessibility tree the hosting view exposes (what VoiceOver reads) at iPhone, folded Duo cover,
    /// open Duo and iPad sizes, with the battle board shown.
    func testNothingBehindTheBattleBoardIsReachable() async throws {
        let store = GameStore()
        let controllers = Dictionary(uniqueKeysWithValues: EngineHost().rules().powers.map { ($0.id, $0.id == "J" ? "human" : "bot") })
        store.newGame(controllers: controllers, toggles: [:], seed: 1942)
        for event: [String: any Sendable] in [["kind": "research", "attempts": 0], ["kind": "advanceConfirm"],
                                             ["kind": "order", "from": "manchu_steppe", "to": "gobi_khanate"], ["kind": "planConfirm"], ["kind": "endPhase"]] {
            store.send(event)
        }
        for _ in 0..<500 where store.game?.battle?.pending != true { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(store.game?.battle?.pending, true)

        var sawTree = false
        for size in [CGSize(width: 852, height: 393), CGSize(width: 523, height: 361), CGSize(width: 1080, height: 904), CGSize(width: 1210, height: 834)] {
            let window = UIWindow(frame: CGRect(origin: .zero, size: size))
            let host = UIHostingController(rootView: RootView(store: store))
            window.rootViewController = host
            window.isHidden = false
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.4))
            var labels: [String] = []
            collect(host.view, into: &labels, depth: 0)
            window.isHidden = true
            if labels.isEmpty { continue }
            sawTree = true
            XCTAssertFalse(labels.contains("World map"), "\(size): the map is reachable behind the battle board")
            XCTAssertFalse(labels.contains { $0.hasPrefix("Next territory") || $0 == "Go to combat" || $0 == "Finish moves" },
                           "\(size): the panel or cover strip is reachable behind the battle board: \(labels)")
        }
        if !sawTree { throw XCTSkip("this test host exposes no accessibility tree; check by hand with VoiceOver (PR #183)") }
    }

    private func collect(_ e: Any, into out: inout [String], depth: Int) {
        guard depth < 30, let o = e as? NSObject else { return }
        if o.isAccessibilityElement, let l = o.accessibilityLabel, !l.isEmpty { out.append(l) }
        if let children = o.accessibilityElements, !children.isEmpty {
            for c in children { collect(c, into: &out, depth: depth + 1) }
        } else {
            let n = o.accessibilityElementCount()
            if n != NSNotFound, n > 0 { for i in 0..<min(n, 400) { if let c = o.accessibilityElement(at: i) { collect(c, into: &out, depth: depth + 1) } } }
        }
    }
}
