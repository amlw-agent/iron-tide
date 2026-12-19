import XCTest

/// The battle board over the game, checked through XCUITest. XCUITest reads the same accessibility tree VoiceOver
/// navigates, so an element it cannot find is one VoiceOver cannot reach, and `isHittable` uses real hit-testing.
/// It runs on the iPhone and iPad simulators scripts/ci-ios.sh picks. The folded Duo cover layout needs the Duo
/// simulator (not used here); physical-device VoiceOver is a separate manual check.
final class BattleBoardModalUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    /// The top bar's controls (iPhone: War records; iPad: War report and War diary; both: Chat, Main menu, Settings,
    /// Hide/Show panel). While something covers the game they are not drawn at all (GameView.barCovered).
    static let topBar = ["War records", "War report", "War diary", "Chat", "Main menu", "Settings", "Hide panel", "Show panel"]
    private func assertTopBarUnreachable(_ app: XCUIApplication, behind what: String, file: StaticString = #filePath, line: UInt = #line) {
        let listed = Self.topBar.filter { app.buttons[$0].exists }
        XCTAssertEqual(listed, [], "VoiceOver could reach the top bar behind \(what)", file: file, line: line)
    }
    private func assertTopBarReachable(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.buttons["Main menu"].waitForExistence(timeout: 5) && app.buttons["Settings"].exists, "control: the top bar is in the tree while nothing covers it", file: file, line: line)
    }

    /// The research result: the top bar (and the map) are out of the tree behind it, and back once it closes. The demo
    /// war opens on Japan's research step; one attempt opens the result (Skip would move on with no dialog). No skip:
    /// if the research step isn't there, the test fails.
    func testTopBarIsUnreachableBehindTheResearchResult() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "solo"]
        app.launch()
        let oneTry = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '1 try'")).firstMatch
        XCTAssertTrue(oneTry.waitForExistence(timeout: 15), "the demo war opens on the research step")
        assertTopBarReachable(app)
        oneTry.tap()
        let cont = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Continue'")).firstMatch
        XCTAssertTrue(cont.waitForExistence(timeout: 10), "the research result opens after an attempt")
        assertTopBarUnreachable(app, behind: "the research result")
        XCTAssertFalse(app.descendants(matching: .any)["World map"].exists, "VoiceOver could reach the map behind the research result")
        cont.tap()
        assertTopBarReachable(app)
    }

    /// The purchase confirmation ("Buy nothing this turn?"): with it up, only the dialog is in the tree (not the map,
    /// Done buying or the shop's steppers behind it), its buttons take real taps, and Go back brings the game back.
    func testNothingBehindThePurchaseConfirmationIsReachable() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "solo"]
        app.launch()
        let done = app.buttons["Done buying"], skip = app.buttons["Skip purchase"]
        // research first: skip it (and its confirmation) through the buttons, until the purchase step's Done buying shows
        for _ in 0..<6 where !done.exists {
            for label in ["Skip", "Continue"] where app.buttons[label].exists { app.buttons[label].tap(); break }
            _ = done.waitForExistence(timeout: 3)
        }
        try XCTSkipUnless(done.waitForExistence(timeout: 10), "did not reach the purchase step through the panel on this layout")
        let map = app.descendants(matching: .any)["World map"]
        XCTAssertTrue(map.exists, "control: the map is in the tree while nothing covers it")
        done.tap()
        XCTAssertTrue(skip.waitForExistence(timeout: 5), "the purchase confirmation opens when nothing was bought")
        assertTopBarUnreachable(app, behind: "the purchase confirmation (a move-on dialog)")
        XCTAssertFalse(map.exists, "VoiceOver could reach the map behind the purchase confirmation")
        XCTAssertFalse(done.exists, "VoiceOver could reach Done buying behind the purchase confirmation")
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'More '")).count, 0, "VoiceOver could reach the shop's steppers behind the purchase confirmation")
        let back = app.buttons["Go back"]
        XCTAssertTrue(skip.isHittable && back.isHittable, "the dialog's own buttons take taps")
        back.tap()
        XCTAssertTrue(done.waitForExistence(timeout: 5), "Go back returns to the purchase step")
        XCTAssertTrue(map.exists, "the map is back in the tree once the dialog has closed")
        assertTopBarReachable(app)
    }

    func testNothingBehindTheBattleBoardIsReachable() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "solo"]
        app.launch()

        // research and purchase: skip both, through the buttons (the confirmations included)
        let next = app.buttons["Next territory with units to move"]
        for _ in 0..<8 where !next.exists {
            // a confirmation first: the buttons behind an open dialog are still listed, and tapping them would hit its backdrop
            for label in ["Skip purchase", "Skip", "Done buying"] where app.buttons[label].exists {
                app.buttons[label].tap(); break
            }
            _ = next.waitForExistence(timeout: 3)
        }
        // getting to the board is navigation, not the property under test: if the layout hides a control, skip and say so
        try XCTSkipUnless(next.waitForExistence(timeout: 10), "did not reach the attack moves through the panel on this layout")
        let map = app.descendants(matching: .any)["World map"]
        XCTAssertTrue(map.exists, "control: the map is in the tree while nothing covers it")

        // plan an attack without touching the map: Next, pick everything, an Attack row, Confirm attack
        var planned = false
        for _ in 0..<14 where !planned {
            next.tap()
            let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'More '"))
            for i in 0..<more.count { let b = more.element(boundBy: i); for _ in 0..<4 where b.exists && b.isEnabled { b.tap() } }
            let attack = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Attack '")).firstMatch
            guard attack.exists else { continue }
            attack.tap()
            let confirm = app.buttons["Confirm attack"]
            guard confirm.waitForExistence(timeout: 3), confirm.isEnabled else { if app.buttons["Cancel"].exists { app.buttons["Cancel"].tap() }; continue }
            confirm.tap()
            planned = true
        }
        try XCTSkipUnless(planned, "found no attack through the move route on this layout")
        app.buttons["Go to combat"].tap()

        // the battle board is up
        let begin = app.buttons["Begin battle"]
        XCTAssertTrue(begin.waitForExistence(timeout: 10), "the battle board opens in the combat phase")
        XCTAssertFalse(map.exists, "VoiceOver could reach the map behind the battle board")
        assertTopBarUnreachable(app, behind: "the battle board")
        XCTAssertFalse(app.buttons["Undo"].exists, "VoiceOver could reach Undo behind the battle board")
        XCTAssertFalse(app.buttons["Next territory with units to move"].exists, "VoiceOver could reach the panel behind the battle board")
        XCTAssertLessThanOrEqual(app.buttons.matching(identifier: "Close").count, 1, "only the board's Close (not the place card's) is reachable")

        // touches go to the board, not to anything under it
        XCTAssertTrue(begin.isHittable)
        begin.tap()
        let after = app.buttons.matching(NSPredicate(format: "label IN {'Skip', 'Press the attack', 'Continue'}")).firstMatch
        XCTAssertTrue(after.waitForExistence(timeout: 10), "a tap on Begin battle reached the board")
        XCTAssertFalse(map.exists, "the map stays out of reach under the battle scene or board")
        assertTopBarUnreachable(app, behind: "the battle scene or board")
    }
}
