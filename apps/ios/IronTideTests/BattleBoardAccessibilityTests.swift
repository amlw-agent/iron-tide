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
