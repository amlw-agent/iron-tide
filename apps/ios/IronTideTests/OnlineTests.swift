import XCTest
@testable import IronTide

/// Online play (Game Center). The hand-off and seat logic is tested in the engine and bridge (packages/engine/src/match.test.ts,
/// apps/web/src/online-bridge.test.ts); these check the Swift side that cannot run there.
final class OnlineTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    func testRemindersMatchTheEngine() {
        let ms = start.timeIntervalSince1970 * 1000
        XCTAssertEqual(OnlineService.reminderDates(startedAtMs: ms, turnHours: 24, now: start).map(\.hoursLeft), [12, 6, 1])
        XCTAssertEqual(OnlineService.reminderDates(startedAtMs: ms, turnHours: 6, now: start).map(\.hoursLeft), [1])
        XCTAssertTrue(OnlineService.reminderDates(startedAtMs: ms, turnHours: 24, now: start.addingTimeInterval(25 * 3600)).isEmpty)
        XCTAssertEqual(OnlineService.reminderDates(startedAtMs: ms, turnHours: 24, now: start.addingTimeInterval(19 * 3600)).map(\.hoursLeft), [1])
    }

    func testMatchDataSurvivesCompression() throws {
        let json = String(repeating: "{\"unit\":\"infantry\",\"n\":3}", count: 4000)
        let blob = try XCTUnwrap(OnlineService.deflate(json))
        XCTAssertLessThan(blob.count, json.utf8.count / 5)
        XCTAssertEqual(OnlineService.inflate(blob), json)
        XCTAssertNil(OnlineService.inflate(Data("not zlib".utf8)))
    }

    @MainActor func testRulesOfferTheOnlineSides() {
        let rules = EngineHost().rules()
        XCTAssertEqual(rules.onlineSplits.keys.sorted(), ["2", "3", "4", "5"])
        for (n, sides) in rules.onlineSplits {
            XCTAssertEqual(sides.count, Int(n))
            XCTAssertEqual(Set(sides.flatMap { $0 }).count, rules.powers.count)
        }
    }
}
