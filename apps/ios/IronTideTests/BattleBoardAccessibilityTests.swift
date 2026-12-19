import XCTest
@testable import IronTide

/// While the battle board or a battle scene is up, the game behind it leaves the accessibility tree. The real check is
/// the XCUITest IronTideUITests/BattleBoardModalUITests (it drives the app to a battle and queries the tree); this
/// covers the rule that decides it and the UIKit map's side of it.
@MainActor
final class BattleBoardAccessibilityTests: XCTestCase {
    func testTheGameIsHiddenWhileABattleCoversIt() {
        XCTAssertTrue(RootView.battleCoversGame(battle: true, replay: false))
        XCTAssertTrue(RootView.battleCoversGame(battle: true, replay: true))
        XCTAssertTrue(RootView.battleCoversGame(battle: false, replay: true))
        XCTAssertFalse(RootView.battleCoversGame(battle: false, replay: false))
    }

    private func send(_ engine: EngineHost, _ event: [String: any Sendable]) async -> ViewModel {
        await withCheckedContinuation { c in engine.send(event) { c.resume(returning: $0) } }
    }

    /// The purchase confirmation ("Buy nothing this turn?") and the other in-game dialogs hide the game behind them,
    /// on every layout (GameView hides its content, adaptive or the folded cover); closing them brings it back.
    func testTheGameIsHiddenWhileItsOwnDialogIsUp() async throws {
        let engine = EngineHost()
        let controllers = Dictionary(uniqueKeysWithValues: engine.rules().powers.map { ($0.id, $0.id == "J" ? "human" : "bot") })
        var view = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers, "toggles": [String: Bool]()])
        XCTAssertFalse(GameView.dialogCoversGame(view.game, sharing: nil), "nothing covers a fresh game")
        // skip research, then move on from purchase having bought nothing: the engine asks first (idleAdvance)
        for _ in 0..<6 where view.game?.panel.advanceAsk?.confirm != "Skip purchase" {
            if view.game?.panel.advanceAsk != nil { view = await send(engine, ["kind": "advanceConfirm"]); continue }
            if view.game?.panel.researchResult != nil { view = await send(engine, ["kind": "closeResearch"]); continue }
            view = await send(engine, view.game?.header.phase == "research" ? ["kind": "research", "attempts": 0] : ["kind": "endPhase"])
        }
        XCTAssertEqual(view.game?.header.phase, "purchase")
        XCTAssertEqual(view.game?.panel.advanceAsk?.confirm, "Skip purchase", "the purchase confirmation is up")
        XCTAssertTrue(GameView.dialogCoversGame(view.game, sharing: nil), "the game behind the purchase confirmation is hidden")
        view = await send(engine, ["kind": "advanceCancel"]) // Go back
        XCTAssertNil(view.game?.panel.advanceAsk)
        XCTAssertFalse(GameView.dialogCoversGame(view.game, sharing: nil), "back when the dialog closes")
        XCTAssertEqual(view.game?.header.phase, "purchase", "Go back stays in purchase")
    }

    func testTheMapLeavesTheAccessibilityTreeUnderABattle() {
        let map = AtlasView(rules: EngineHost().rules())
        XCTAssertTrue(map.isAccessibilityElement)
        XCTAssertEqual(map.accessibilityLabel, "World map")
        XCTAssertEqual(map.accessibilityCustomActions?.map(\.name), ["Recentre map"])
        var battle = true
        map.underBattle = { battle }
        XCTAssertFalse(map.isAccessibilityElement)
        XCTAssertTrue(map.accessibilityElementsHidden)
        XCTAssertNil(map.accessibilityLabel)
        XCTAssertNil(map.accessibilityCustomActions)
        battle = false
        XCTAssertTrue(map.isAccessibilityElement, "back when the board closes")
        XCTAssertEqual(map.accessibilityLabel, "World map")
    }
}
