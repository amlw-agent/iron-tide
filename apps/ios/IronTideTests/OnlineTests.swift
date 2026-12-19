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

    func testRefusedNameIsRecognisedAndTheAppealMatchesTheWeb() {
        // The server's 400 for a refused name carries code "name_not_allowed"; other errors don't.
        XCTAssertTrue(ServerError(status: 400, message: "x", code: "name_not_allowed", field: "handle").nameNotAllowed)
        XCTAssertFalse(ServerError(status: 400, message: "Name the game").nameNotAllowed)
        // Same text as apps/web/src/appeal.ts appealText.
        XCTAssertEqual(AccountView.appealText("Ann Smith"), "I think this name was refused by mistake: Ann Smith\n\nWhy it's fine (for example, it's my real name):\n")
    }

    /// R4 (iOS twin of #193): a live note heard while a move is in flight is remembered and the game reloads once the
    /// queue is idle: after the answer, or after Retry when the send failed; never while more moves are queued.
    func testANoteHeardWhileAMoveIsInFlightReloadsOnceIdle() {
        // what is remembered: the newest version; a note without a version (a block on another device) always reloads
        XCTAssertEqual(OnlineService.heard(nil, version: 7), 7)
        XCTAssertEqual(OnlineService.heard(9, version: 7), 9)
        XCTAssertEqual(OnlineService.heard(7, version: -1), Int.max)
        XCTAssertEqual(OnlineService.heard(Int.max, version: 12), Int.max)
        // nothing heard: no reload
        XCTAssertFalse(OnlineService.shouldCatchUp(heard: nil, version: 6, inFlight: false, failed: false, queued: 0))
        // a hide (v7) heard while the move (answered as v6) was in flight: reload once idle
        XCTAssertFalse(OnlineService.shouldCatchUp(heard: 7, version: 6, inFlight: true, failed: false, queued: 1))
        XCTAssertTrue(OnlineService.shouldCatchUp(heard: 7, version: 6, inFlight: false, failed: false, queued: 0))
        // the answer already included it (v7 or later): nothing to do
        XCTAssertFalse(OnlineService.shouldCatchUp(heard: 7, version: 7, inFlight: false, failed: false, queued: 0))
        // more moves queued: their answers bring the game, so wait
        XCTAssertFalse(OnlineService.shouldCatchUp(heard: 7, version: 6, inFlight: false, failed: false, queued: 2))
        // stalled offline: wait for Retry; once Retry's answer is in and the queue is empty, reload
        XCTAssertFalse(OnlineService.shouldCatchUp(heard: Int.max, version: 6, inFlight: false, failed: true, queued: 1))
        XCTAssertTrue(OnlineService.shouldCatchUp(heard: Int.max, version: 8, inFlight: false, failed: false, queued: 0))
    }

    /// P3 (candidate 2): the server sends other players as per-viewer references ("p_..."), not account ids, in the same
    /// fields. Both shapes decode, and a view without the fields at all (an older server) still decodes.
    func testGameViewsDecodeWithPlayerReferencesOrIds() throws {
        let seat = { (id: String) in #"{"power":"B","kind":"human","userName":"Ben","handle":"ben_2","userId":"\#(id)","cpuFill":false}"# }
        let me = #"{"power":"J","kind":"human","userName":"Me","handle":"me_1","userId":"11111111-1111-4111-8111-111111111111","cpuFill":false}"#
        for other in ["p_0123456789abcdef01234567", "22222222-2222-4222-8222-222222222222"] {
            let json = #"{"id":"g1","name":"War","status":"lobby","version":1,"hostId":"\#(other)","mine":["J"],"seats":[\#(me),\#(seat(other))],"config":{"turnHours":24}}"#
            let g = try JSONDecoder().decode(ServerGame.self, from: Data(json.utf8))
            XCTAssertEqual(g.seats.first { $0.userId == g.hostId }?.handle, "ben_2") // the host's seat is found by the same value
        }
        let bare = #"{"id":"g1","name":"War","status":"lobby","version":1,"mine":["J"],"seats":[{"power":"J","kind":"open"}],"config":{"turnHours":24}}"#
        XCTAssertNil(try JSONDecoder().decode(ServerGame.self, from: Data(bare.utf8)).hostId)
        let f = try JSONDecoder().decode(Friend.self, from: Data(#"{"id":"p_0123456789abcdef01234567","handle":"ben_2","name":"Ben","avatar":"star"}"#.utf8))
        XCTAssertEqual(f.id, "p_0123456789abcdef01234567") // accept, remove and invite send it back as it is
    }

    /// P1: the blocker's note matches the web's words, and a seat marked blockedByYou decodes (absent: nil).
    func testABlockInALobbyOffersLeaveOrRemoveWithTheWebsWords() throws {
        XCTAssertEqual(ServerLobbyView.blockedNote(isHost: false, who: "@ben_2"), "You've blocked @ben_2. You can leave this lobby; leaving costs you nothing.")
        XCTAssertEqual(ServerLobbyView.blockedNote(isHost: true, who: "@ben_2"), "You've blocked @ben_2. They stay in this lobby unless you remove them; if you do, they're only told they were removed.")
        XCTAssertEqual(OnlineService.removedFromLobby, "You were removed from the lobby.")
        let s = try JSONDecoder().decode(ServerGame.Seat.self, from: Data(#"{"power":"B","kind":"human","userId":"p_0123456789abcdef01234567","blockedByYou":true}"#.utf8))
        XCTAssertEqual(s.blockedByYou, true)
        XCTAssertNil(try JSONDecoder().decode(ServerGame.Seat.self, from: Data(#"{"power":"B","kind":"open"}"#.utf8)).blockedByYou)
    }

    /// R3: a reinstall (no UserDefaults marker) clears the Keychain sign-in once; an update of a signed-in install doesn't.
    func testAReinstallForgetsTheKeychainSignInOnce() throws {
        let name = "irontide.tests.r3.\(UUID().uuidString)"
        let d = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { d.removePersistentDomain(forName: name) }
        var cleared = 0
        XCTAssertTrue(TokenStore.clearIfReinstalled(d) { cleared += 1 })   // first launch after (re)install
        XCTAssertFalse(TokenStore.clearIfReinstalled(d) { cleared += 1 })  // every later launch
        XCTAssertEqual(cleared, 1)
        let updated = "irontide.tests.r3u.\(UUID().uuidString)"
        let u = try XCTUnwrap(UserDefaults(suiteName: updated))
        defer { u.removePersistentDomain(forName: updated) }
        u.set(true, forKey: "onlineUsed") // an earlier build of this install signed in: its defaults survived the update
        XCTAssertFalse(TokenStore.clearIfReinstalled(u) { cleared += 1 })
        XCTAssertEqual(cleared, 1)
        XCTAssertTrue(u.bool(forKey: TokenStore.installMarker))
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
