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

    /// Every queued move goes with its request id, undo too, so a retry after a lost answer undoes once on the server.
    func testQueuedMovesCarryTheirRequestIds() throws {
        let undo = try OnlineService.request(for: .init(seq: 3, kind: "undo", requestId: "t-3", action: nil, expect: nil), game: "g1")
        XCTAssertEqual(undo.path, "/games/g1/undo")
        XCTAssertEqual(undo.body["requestId"] as? String, "t-3")
        let end = try OnlineService.request(for: .init(seq: 4, kind: "action", requestId: "t-4", action: #"{"type":"endPhase"}"#,
                                                       expect: #"{"phase":"purchase","round":1,"active":"J"}"#), game: "g1")
        XCTAssertEqual(end.path, "/games/g1/action")
        XCTAssertEqual(end.body["requestId"] as? String, "t-4")
        XCTAssertEqual((end.body["action"] as? [String: Any])?["type"] as? String, "endPhase")
        XCTAssertEqual((end.body["expect"] as? [String: Any])?["phase"] as? String, "purchase")
        let buy = try OnlineService.request(for: .init(seq: 5, kind: "action", requestId: "t-5", action: #"{"type":"buy","unit":"infantry","n":1}"#, expect: nil), game: "g1")
        XCTAssertNil(buy.body["expect"])
    }

    /// The offline banner and toast say what is waiting (the bridge's words, shared with the web offline bar).
    @MainActor func testOfflineWordsFollowTheQueue() async throws {
        XCTAssertEqual(OnlineService.offlineNote(nil), "You're offline. Reconnect, then tap Retry.")
        XCTAssertEqual(OnlineService.offlineNote(.init(title: "You're offline.", body: "Your undo may not have reached the server.")),
                       "You're offline. Your undo may not have reached the server.")
        let engine = EngineHost()
        let state = try XCTUnwrap(engine.debugNewGameState(seed: 7))
        let view = """
        {"id":"g1","name":"Test","status":"active","version":1,"winner":null,"deadline":null,"mine":["J","G"],"canUndo":false,
         "config":{"turnHours":24,"groups":[["J","G"],["B","A","R"]]},"seats":[],"state":\(state)}
        """
        let exp = expectation(description: "views")
        engine.send(["kind": "serverView", "view": view], failed: nil) { vm in
            XCTAssertTrue(vm.game?.online?.offline?.body.hasPrefix("Nothing is waiting") ?? false) // nothing queued: no "move wasn't sent"
        }
        engine.send(["kind": "chatSend", "text": "hello", "channel": "all"], failed: nil) { vm in
            XCTAssertTrue(vm.game?.online?.offline?.body.hasPrefix("Your message may not have reached the server") ?? false)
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
