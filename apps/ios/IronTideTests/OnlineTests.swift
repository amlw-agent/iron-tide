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

    /// Report and Block host: the VoiceOver and button names, what is sent to the server, and who can be reported.
    func testOpenGamesSafetyLabelsAndRequests() throws {
        let t = SafetyTarget(id: "g1", name: "Open war (4 players)", hostHandle: "ann_1")
        XCTAssertEqual(SafetyText.reportLabel(t), "Report game Open war (4 players)")
        XCTAssertEqual(SafetyText.blockLabel(t), "Block host @ann_1")
        XCTAssertEqual(SafetyText.blockLabel(SafetyTarget(id: "g1", name: "Open war", hostHandle: nil)), "Block the host of Open war")
        XCTAssertEqual(ReportReason.allCases.map(\.rawValue), ["player_name", "game_name", "game_other"]) // what the server takes
        XCTAssertEqual(ReportReason.allCases.map(\.title), ["The host's name is offensive", "The game name is offensive", "Something else"])
        XCTAssertEqual(OnlineService.reportBody(reason: .gameName, note: "  ") as? [String: String], ["reason": "game_name"])
        let long = OnlineService.reportBody(reason: .other, note: " " + String(repeating: "x", count: 400))
        XCTAssertEqual((long["note"] as? String)?.count, SafetyText.noteLimit)
        XCTAssertEqual(SafetyText.reported, "Reported. Our moderator will review it.") // the same words as chat reports (web #194)
        XCTAssertEqual(SafetyText.already("You've already reported this game"), "You've already reported this game. There's nothing more to do.")
        XCTAssertTrue(SafetyText.reportFooter.contains("isn't told who reported it"))
        XCTAssertTrue(SafetyText.blockMessage.hasSuffix("You can unblock them in Account."))

        let lobby = try JSONDecoder().decode(OpenLobby.self, from: Data(#"{"id":"g2","name":"Rude","players":2,"turnHours":24,"host":{"handle":"player-4821"},"groups":[]}"#.utf8))
        XCTAssertEqual(SafetyTarget(lobby), SafetyTarget(id: "g2", name: "Rude", hostHandle: "player-4821"))
        let game = try JSONDecoder().decode(ServerGame.self, from: Data("""
        {"id":"g3","name":"Friday war","status":"lobby","version":1,"inviteCode":null,"hostId":"u1","mine":["B"],"config":{"turnHours":24},
         "seats":[{"power":"J","kind":"human","userName":"Ann","handle":"ann_1","userId":"u1"},{"power":"B","kind":"human","userName":"Ben","handle":"ben_1","userId":"u2"}]}
        """.utf8))
        XCTAssertEqual(SafetyTarget(game, me: "u2")?.hostHandle, "ann_1")
        XCTAssertNil(SafetyTarget(game, me: "u1"), "the host can't report their own game")
    }

    /// A moderator's neutral name comes with the account; the app says so in Account.
    func testAccountShowsAModeratorOverride() throws {
        let base = #""id":"u1","email":null,"name":"Ann Rude","handle":"rude_ann","avatar":"star","notify":true"#
        let plain = try JSONDecoder().decode(Account.self, from: Data("{\(base)}".utf8))
        XCTAssertNil(plain.moderatedAs)
        let moderated = try JSONDecoder().decode(Account.self, from: Data(#"{\#(base),"shown_name":"Player 4821","shown_handle":"player-4821"}"#.utf8))
        XCTAssertEqual(moderated.moderatedAs, "Player 4821 @player-4821")
        XCTAssertEqual(moderated.name, "Ann Rude") // the player's own name is kept
        let nameOnly = try JSONDecoder().decode(Account.self, from: Data(#"{\#(base),"shown_name":"Commander","shown_handle":null}"#.utf8))
        XCTAssertEqual(nameOnly.moderatedAs, "Commander")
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
}
