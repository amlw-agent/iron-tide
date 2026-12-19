import XCTest
@testable import IronTide

/// Online play on the Iron Tide server. The server and the bridge are tested on Linux (apps/server, apps/web/src/online-bridge.test.ts);
/// these check the Swift side that cannot run there: decoding what the server and the bridge send, and the Apple nonce.
final class OnlineTests: XCTestCase {
    func testAppleNonceIsHashedForApple() {
        // Apple gets the SHA-256 (hex) of the nonce, the server the nonce itself (apps/server/src/auth.ts checks they match)
        XCTAssertEqual(ServerClient.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        XCTAssertEqual(ServerClient.makeNonce().count, 64)
        XCTAssertNotEqual(ServerClient.makeNonce(), ServerClient.makeNonce())
    }

    func testServerTimesParse() {
        XCTAssertNotNil(OnlineService.date("2026-12-19T03:02:48.037Z"))
        XCTAssertNotNil(OnlineService.date("2026-12-19T03:02:48Z"))
        XCTAssertNil(OnlineService.date("yesterday"))
    }

    func testLobbyDecodesFromTheServer() throws {
        let json = """
        {"id":"g1","name":"Friday war","status":"lobby","version":1,"winner":null,"inviteCode":"abc123","hostId":"u1","deadline":null,
         "mine":["J","G"],"canUndo":false,"config":{"seed":5,"toggles":{"research":true,"turn_limit":12},"turnHours":24,"players":2,"groups":[["J","G"],["B","A","R"]]},
         "seats":[{"power":"J","kind":"human","userName":"Ann","handle":"ann_1","userId":"u1","cpuFill":false},{"power":"B","kind":"open","userName":null,"handle":null,"userId":null,"cpuFill":false}],
         "state":null}
        """
        let g = try JSONDecoder().decode(ServerGame.self, from: Data(json.utf8))
        XCTAssertEqual(g.config.groups?.count, 2)
        XCTAssertEqual(g.seats.first?.userName, "Ann")
        XCTAssertEqual(g.config.turnHours, 24)
    }

    /// The bridge's view of an online game, end to end in JavaScriptCore: queued moves come back with ids for the server.
    @MainActor func testBridgeQueuesMovesForTheServer() async throws {
        let engine = EngineHost()
        let state = try XCTUnwrap(engine.debugNewGameState(seed: 7))
        let view = """
        {"id":"g1","name":"Test","status":"active","version":1,"winner":null,"deadline":null,"mine":["J","G"],"canUndo":false,
         "config":{"turnHours":24,"groups":[["J","G"],["B","A","R"]]},"seats":[],"state":\(state)}
        """
        let exp = expectation(description: "views")
        engine.send(["kind": "serverView", "view": view], failed: nil) { _ in }
        engine.send(["kind": "endPhase"], failed: nil) { _ in }
        engine.send(["kind": "advanceConfirm"], failed: nil) { vm in
            let o = vm.game?.online
            XCTAssertEqual(o?.gameId, "g1")
            XCTAssertGreaterThanOrEqual(o?.outbox.count ?? 0, 1)
            XCTAssertEqual(o?.outbox.first?.kind, "action")
            XCTAssertTrue(o?.outbox.first?.action?.contains("endPhase") ?? false)
            exp.fulfill()
        }
        await fulfillment(of: [exp], timeout: 10)
    }

    @MainActor func testRulesOfferTheOnlineSides() {
        let rules = EngineHost().rules()
        XCTAssertEqual(rules.onlineSplits.keys.sorted(), ["2", "3", "4", "5"])
        for (n, sides) in rules.onlineSplits {
            XCTAssertEqual(sides.count, Int(n))
            XCTAssertEqual(Set(sides.flatMap { $0 }).count, rules.powers.count)
        }
    }

    /// The community rules come from the engine (packages/engine/src/community.ts), so iOS shows the web's links and line.
    @MainActor func testRulesCarryTheCommunityRules() {
        let c = EngineHost().rules().community
        XCTAssertEqual(c.url, "https://irontide1942.com/community")
        XCTAssertEqual(c.privacyUrl, "https://irontide1942.com/privacy")
        XCTAssertEqual(c.agreement, "By signing in you agree to the Community rules and Privacy policy.")
        XCTAssertEqual(c.reportEmail, "moderation@irontide1942.com")
        XCTAssertEqual(c.supportEmail, "support@irontide1942.com")
        XCTAssertNotNil(c.version.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression))
        XCTAssertEqual(OnlineService.communityKey("u1"), "ironTide.communitySeen.u1") // same key as the web's communityKey
    }
}
