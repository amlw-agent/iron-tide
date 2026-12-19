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

    func testOpenGamesWaitOutRetryAfter() {
        var t = OpenGamesThrottle()
        let now = Date(timeIntervalSince1970: 1_000)
        XCTAssertFalse(t.blocks(at: now))
        XCTAssertEqual(t.throttled(retryAfter: 40, at: now), 40)
        XCTAssertTrue(t.blocks(at: now.addingTimeInterval(39)))   // pull and Refresh send nothing meanwhile
        XCTAssertFalse(t.blocks(at: now.addingTimeInterval(40)))  // then it loads again
        XCTAssertEqual(t.throttled(retryAfter: nil, at: now), OpenGamesThrottle.defaultWait) // no Retry-After: a minute
        t.cleared()
        XCTAssertFalse(t.blocks(at: now))
        XCTAssertEqual(ServerError(status: 429, message: ServerError.tooMany).retryAfter, nil)
    }

    func testFindAGameSaysItIsListedBeforeYouPressIt() {
        let s = OnlineLobbyView.findDisclosure(handle: "ann_1")
        XCTAssertEqual(s, "Your game and your handle (@ann_1) will appear in Open games, where any signed-in player can see and join it. "
                          + "To play only with people you invite, use Create game with Public game off instead.")
        XCTAssertFalse(OnlineLobbyView.findDisclosure(handle: nil).contains("@")) // signed out: no handle to show yet
        XCTAssertTrue(OnlineLobbyView.visibilityNote(false).hasPrefix("Invite only"))
        XCTAssertTrue(OnlineLobbyView.visibilityNote(true).contains("Open games"))
    }

    @MainActor func testThrottledOpenGamesTellVoiceOverOnceAndShowACountdown() {
        let service = OnlineService()
        var said: [String] = []
        service.announce = { said.append($0) }
        let now = Date(timeIntervalSince1970: 5_000)
        service.openLobbiesThrottled(retryAfter: 20, now: now)
        service.openLobbiesThrottled(retryAfter: 20, now: now.addingTimeInterval(1)) // still throttled: no second announcement
        XCTAssertEqual(said, ["Too many requests. Updating is paused and will retry by itself."])
        XCTAssertEqual(service.openLobbiesNotice, ServerError.tooMany)
        XCTAssertEqual(service.openThrottledUntil, now.addingTimeInterval(21))
        XCTAssertEqual(OpenGamesThrottle.retryingIn(20), "Updating paused — retrying in 20 s")
        var t = OpenGamesThrottle()
        _ = t.throttled(retryAfter: 20, at: now)
        XCTAssertEqual(t.secondsLeft(at: now.addingTimeInterval(0.4)), 20)
        XCTAssertEqual(t.secondsLeft(at: now.addingTimeInterval(25)), 0)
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
        XCTAssertNil(g.publicListing) // older servers and private lobbies send none
        let expired = try JSONDecoder().decode(ServerGame.self, from: Data(json.replacingOccurrences(of: "\"state\":null", with: "\"state\":null,\"publicListing\":\"expired\"").utf8))
        XCTAssertEqual(expired.publicListing, "expired")
    }

    func testOpenLobbiesDecodeFromTheServer() throws {
        let json = """
        {"id":"g2","name":"Open four","players":4,"turnHours":12,"toggles":{"research":true},"host":{"handle":"cy_1"},
         "createdAt":"2026-12-19T12:00:00.000Z","groups":[{"index":0,"label":"Germany","powers":["G"],"open":false,"player":"cy_1"},
         {"index":1,"label":"United States and Russia","powers":["A","R"],"open":true,"player":null}]}
        """
        let l = try JSONDecoder().decode(OpenLobby.self, from: Data(json.utf8))
        XCTAssertEqual(l.groups.map(\.open), [false, true])
        XCTAssertEqual(l.groups[1].powers, ["A", "R"])
        XCTAssertEqual(l.host.handle, "cy_1")
        let g = try JSONDecoder().decode(ServerGame.Config.self, from: Data(#"{"turnHours":24,"public":true}"#.utf8))
        XCTAssertEqual(g.public, true)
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

    /// A double tap on an advance (Done buying, Go to combat, End turn) queues one advance, which says where the game was
    /// so the server ignores a repeat; buys are never held back. Same rules as the web (apps/web/src/remote.ts).
    @MainActor func testBridgeQueuesOneAdvanceForADoubleTap() async throws {
        let engine = EngineHost()
        let state = try XCTUnwrap(engine.debugNewGameState(seed: 7))
        let view = """
        {"id":"g1","name":"Test","status":"active","version":1,"winner":null,"deadline":null,"mine":["J","G"],"canUndo":false,
         "config":{"turnHours":24,"groups":[["J","G"],["B","A","R"]]},"seats":[],"state":\(state)}
        """
        let exp = expectation(description: "views")
        engine.send(["kind": "serverView", "view": view], failed: nil) { _ in }
        // the game opens in research: move on (confirming the "move on?" question), then tap twice more at once
        engine.send(["kind": "endPhase"], failed: nil) { _ in }
        engine.send(["kind": "advanceConfirm"], failed: nil) { _ in }
        engine.send(["kind": "endPhase"], failed: nil) { _ in }       // the second tap, now on "Done buying"
        engine.send(["kind": "advanceConfirm"], failed: nil) { _ in }
        for _ in 0..<3 { engine.send(["kind": "buy", "unit": "infantry"], failed: nil) { _ in } }
        engine.send(["kind": "refresh"], failed: nil) { vm in
            let o = vm.game?.online
            XCTAssertEqual(vm.game?.header.phase, "purchase")
            let advances = o?.outbox.filter { $0.action?.contains("endPhase") ?? false } ?? []
            XCTAssertEqual(advances.count, 1)
            XCTAssertTrue(advances.first?.expect?.contains("\"research\"") ?? false)
            XCTAssertEqual(o?.outbox.filter { $0.action?.contains("\"buy\"") ?? false }.count, 3)
            XCTAssertNil(o?.outbox.last?.expect)
            XCTAssertEqual(o?.advancing, true)
            XCTAssertGreaterThan(o?.advanceWait ?? 0, 0)
            exp.fulfill()
        }
        await fulfillment(of: [exp], timeout: 10)
    }

    func testAdvanceTapGateDropsADoubleTapButNotRepeatBuys() {
        var gate = AdvanceTapGate()
        let t = Date(timeIntervalSince1970: 1_000)
        XCTAssertTrue(gate.allow("endPhase", at: t))
        XCTAssertFalse(gate.allow("endPhase", at: t.addingTimeInterval(0.05)))   // double tap
        XCTAssertTrue(gate.allow("advanceConfirm", at: t.addingTimeInterval(0.3))) // the "move on?" confirm is its own button
        XCTAssertTrue(gate.allow("endPhase", at: t.addingTimeInterval(0.7)))      // a deliberate next advance
        XCTAssertTrue(gate.allow("research", at: t))
        XCTAssertFalse(gate.allow("research", at: t.addingTimeInterval(0.1)))
        for i in 0..<3 { XCTAssertTrue(gate.allow("buy", at: t.addingTimeInterval(Double(i) * 0.01))) } // + three times buys three
        XCTAssertTrue(gate.allow("unbuy", at: t))
        XCTAssertTrue(gate.allow(nil, at: t))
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
