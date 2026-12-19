import RealityKit
import SwiftUI
import XCTest
@testable import IronTide

/// These run the real app code: the bundled rules engine, the view-model decoding, the baked map and
/// the battle director.
@MainActor
final class IronTideTests: XCTestCase {
    func testSpriteAtlasReturnsToFullResolutionAfterAFallback() throws {
        let device = try XCTUnwrap(MTLCreateSystemDefaultDevice())
        let atlas = SpriteAtlas(device: device, displayScale: 2)
        func texels() -> Int {
            let e = atlas.entry("probe", size: CGSize(width: 10, height: 10)) { _ in }
            return Int(((e.uv1.x - e.uv0.x) * Float(atlas.texture.width)).rounded())
        }
        XCTAssertEqual(texels(), 20)
        atlas.shrink()
        XCTAssertEqual(texels(), 14)
        atlas.restoreQuality()
        XCTAssertEqual(atlas.quality, 1)
        XCTAssertEqual(texels(), 20)
    }

    private func send(_ engine: EngineHost, _ event: [String: any Sendable]) async -> ViewModel {
        await withCheckedContinuation { c in engine.send(event) { c.resume(returning: $0) } }
    }

    private func controllers(_ engine: EngineHost, human: Set<String>) -> [String: String] {
        Dictionary(uniqueKeysWithValues: engine.rules().powers.map { ($0.id, human.contains($0.id) ? "human" : "bot") })
    }

    /// Parity gate: every recorded scenario (packages/scenarios, shared with the web's tests) must replay on the
    /// bundled engine to exactly the digests the web produced. A failure means iOS and web have drifted apart.
    func testRecordedScenariosMatchTheWeb() throws {
        let dir = try XCTUnwrap(Bundle(for: IronTideTests.self).url(forResource: "scenarios", withExtension: nil), "scenarios folder missing from the test bundle")
        let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        XCTAssertGreaterThanOrEqual(files.count, 5)
        let engine = EngineHost()
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            let recorded = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
            let expected = try XCTUnwrap(recorded["expect"] as? [String: Any])
            let got = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(engine.runScenario(text).utf8)) as? [String: Any])
            let name = file.lastPathComponent
            XCTAssertTrue(got["error"] is NSNull, "\(name): \(String(describing: got["error"]))")
            XCTAssertEqual(got["summary"] as? NSDictionary, expected["summary"] as? NSDictionary, "\(name): summary differs from the web")
            XCTAssertEqual(got["checkpoints"] as? NSArray, expected["checkpoints"] as? NSArray, "\(name): state digests differ from the web")
        }
    }

    /// Every view model of a whole war must decode, and the war must end.
    func testBotsPlayAFullWar() async {
        let engine = EngineHost()
        var view = await send(engine, ["kind": "newGame", "seed": 5, "controllers": controllers(engine, human: []), "toggles": [String: Bool]()])
        var steps = 0
        let start = Date()
        while let game = view.game, game.header.winner == nil, steps < 4000 {
            view = await send(engine, view.replay == nil ? ["kind": "botStep"] : ["kind": "replayDone"])
            XCTAssertNil(view.toast)
            steps += 1
        }
        XCTAssertNotNil(view.game?.header.winner, "no winner after \(steps) steps")
        print("war: \(steps) bot actions, \(String(format: "%.1f", Date().timeIntervalSince(start) * 1000 / Double(max(1, steps)))) ms each")
    }

    /// Plays Japan's first turn through the same events the touch UI sends, fighting what it starts.
    func testHumanTurnWithAttackAndBattle() async throws {
        let engine = EngineHost()
        var view = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers(engine, human: ["J"]), "toggles": [String: Bool]()])
        XCTAssertEqual(view.game?.header.phase, "research")
        view = await send(engine, ["kind": "research", "attempts": 0])
        XCTAssertEqual(view.game?.header.phase, "purchase")
        view = await send(engine, ["kind": "buy", "unit": "infantry"])
        XCTAssertEqual(view.game?.panel.shop?.reserve, 1)
        view = await send(engine, ["kind": "endPhase"])
        XCTAssertEqual(view.game?.header.phase, "combat_move")

        // try every Japanese stack until one can attack something
        let stacks = try XCTUnwrap(view.game?.map.stacks).filter { $0.owner == "J" }
        var planned = false
        search: for loc in Set(stacks.map(\.loc)).sorted() {
            _ = await send(engine, ["kind": "tap"])
            view = await send(engine, ["kind": "tap", "loc": loc])
            for row in view.game?.panel.location?.rows.filter({ $0.movable && ["infantry", "tank", "artillery"].contains($0.type) }) ?? [] {
                for _ in 0..<row.max { view = await send(engine, ["kind": "bump", "key": row.key, "delta": 1]) }
            }
            guard (view.game?.panel.location?.picked ?? 0) > 0 else { continue }
            for target in view.game?.map.targets ?? [] where view.game?.map.owners[target] != nil && view.game?.map.owners[target] != "J" {
                let tried = await send(engine, ["kind": "tap", "loc": target])
                if tried.game?.panel.plan?.legal == true { view = tried; planned = true; break search }
                _ = await send(engine, ["kind": "planCancel"])
            }
        }
        XCTAssertTrue(planned, "found no land attack for Japan")
        XCTAssertNotNil(view.game?.panel.plan?.odds)
        view = await send(engine, ["kind": "planConfirm"])
        XCTAssertFalse(view.game?.map.arrows.isEmpty ?? true)
        XCTAssertEqual(view.game?.header.canUndo, true)
        view = await send(engine, ["kind": "endPhase"])
        XCTAssertEqual(view.game?.header.phase, "combat")
        let battle = try XCTUnwrap(view.game?.battle, "battle board should open")
        view = await send(engine, ["kind": "fight", "loc": battle.loc, "mode": "all"])
        let item = try XCTUnwrap(view.replay, "a fought battle queues a 3D scene")
        XCTAssertFalse(item.replay.rounds.isEmpty)
        let save = try XCTUnwrap(view.save)

        // the director must end with exactly the units the engine says are left
        let store = GameStore()
        let hud = BattleHUD()
        let director = BattleDirector(replay: item.replay, store: store, hud: hud)
        hud.speed = 4
        for _ in 0..<20000 where !hud.finished { director.update(1.0 / 60) }
        XCTAssertTrue(hud.finished)
        let dead = Set(item.replay.rounds.flatMap(\.beats).filter(\.destroyed).map(\.targetId))
        let defenders = item.replay.units.filter { $0.side == "def" && !dead.contains($0.id) }.count
        XCTAssertEqual(hud.defenders, defenders)

        // a save reloads into the same position
        let again = await send(EngineHost(), ["kind": "load", "data": save])
        XCTAssertEqual(again.game?.header.phase, "combat")
        XCTAssertEqual(again.game?.map.owners, view.game?.map.owners)
    }

    /// Draws every screen, at phone, small outer screen and tablet sizes. Simulator builds are linked with the
    /// phone's 1 MB stack, so a view tree too deep for a phone takes the test run down here.
    func testScreensDrawWithinThePhoneStack() async throws {
        XCTAssertLessThanOrEqual(pthread_get_stacksize_np(pthread_self()), 0x100000, "simulator build lost its 1 MB stack")
        let store = GameStore()
        draw(SetupView(store: store))
        store.newGame(controllers: controllers(EngineHost(), human: ["J"]), toggles: [:], seed: 1942)
        for event: [String: any Sendable] in [["kind": "research", "attempts": 0], ["kind": "advanceConfirm"],
                                             ["kind": "order", "from": "manchu_steppe", "to": "gobi_khanate"], ["kind": "planConfirm"], ["kind": "endPhase"]] {
            store.send(event)
        }
        try await waitUntil { store.game?.battle?.pending == true }
        let battle = try XCTUnwrap(store.game?.battle)
        draw(BattleBoard(store: store, battle: battle))
        draw(RootView(store: store))

        store.send(["kind": "fight", "loc": battle.loc, "mode": "all"])
        try await waitUntil { store.game?.battle?.result != nil }
        draw(RootView(store: store)) // the 3D battle scene
        let game = try XCTUnwrap(store.game)
        draw(BattleBoard(store: store, battle: try XCTUnwrap(game.battle)))
        draw(GameView(store: store, game: game))
        draw(PanelView(store: store, game: game))
        draw(WarReportView(store: store, report: game.report) {})
        draw(DiaryView(store: store, diary: game.diary) {})
        draw(SettingsView(store: store, game: game) {})
    }

    private func waitUntil(_ done: () -> Bool) async throws {
        for _ in 0..<500 where !done() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(done())
    }

    private func draw(_ view: some View) {
        for size in [CGSize(width: 852, height: 393), CGSize(width: 523, height: 361), CGSize(width: 1210, height: 834)] {
            let window = UIWindow(frame: CGRect(origin: .zero, size: size))
            window.rootViewController = UIHostingController(rootView: view)
            window.isHidden = false
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.3))
            window.isHidden = true
        }
    }

    /// A line drawn with Apple Pencil from a stack to a place plans the move for everyone who can get there.
    func testDrawnOrderPlansAMove() async throws {
        let engine = EngineHost()
        _ = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers(engine, human: ["J"]), "toggles": [String: Bool]()])
        _ = await send(engine, ["kind": "research", "attempts": 0])
        let ready = await send(engine, ["kind": "advanceConfirm"])
        XCTAssertEqual(ready.game?.header.phase, "combat_move")

        let view = await send(engine, ["kind": "order", "from": "manchu_steppe", "to": "gobi_khanate"])
        XCTAssertNil(view.toast)
        XCTAssertNotNil(view.game?.panel.plan, "an attack opens the plan card")

        let refused = await send(engine, ["kind": "order", "from": "manchu_steppe", "to": "verdant_basin"])
        XCTAssertNotNil(refused.toast, "an impossible order says why")
        XCTAssertNil(refused.game?.panel.plan)
    }

    func testEveryTerritoryAndSeaIsTappable() {
        let map = MapData.shared
        var missed: [String] = []
        for r in map.regions where map.location(at: [r.x, r.y], slop: 6) != r.id { missed.append(r.id) }
        for s in map.seas where map.location(at: [s.x, s.y], slop: 6) != s.id { missed.append(s.id) }
        XCTAssertEqual(missed, [], "anchors that do not hit their own territory")
    }

    func testTheWorldWrapsEastAndWest() {
        let map = MapData.shared
        for r in map.regions {
            for dx in [-map.w, map.w] { XCTAssertEqual(map.location(at: [r.x + dx, r.y], slop: 1), map.location(at: [r.x, r.y], slop: 1)) }
        }
        // the short way from just east of the seam to just west of it is across the seam
        XCTAssertEqual(map.nearest(map.w - 10, to: 10), -10)

        // however far you scroll, the offset stays within one world and the copies cover the whole view
        for x: Float in [-12_345, -1, 0, 1, 9_876] {
            let camera = Camera(scale: 0.5, offset: [x, 0]).wrapped(world: map.w)
            XCTAssertLessThanOrEqual(camera.offset.x, 0)
            XCTAssertGreaterThan(camera.offset.x, -map.w * 0.5)
            let copies = camera.copies(world: map.w, viewWidth: 2500, margin: 0)
            XCTAssertLessThanOrEqual(copies.first!, 0)
            XCTAssertGreaterThanOrEqual(copies.last! + map.w * 0.5, 2500)
        }
    }

    /// The converted tanks must load, stand on the ground and face along +X at the built tank's size.
    func testScannedTanksLoad() {
        for (owner, variant) in [("A", 0), ("B", 0), ("G", 0), ("G", 1), ("R", 0)] {
            let tank = ModelLibrary.shared.unit("tank", owner: owner, accent: .red, allies: owner != "G", variant: variant)
            let bounds = tank.body.visualBounds(relativeTo: tank.body)
            XCTAssertEqual(bounds.extents.x, 6.9, accuracy: 0.05, "\(owner)\(variant) length")
            XCTAssertLessThan(bounds.extents.z, bounds.extents.x, "\(owner)\(variant) lies along X")
            XCTAssertEqual(bounds.min.y, 0, accuracy: 0.05, "\(owner)\(variant) on the ground")
            XCTAssertEqual(tank.radius, 3.8, "\(owner)\(variant) is the scan, not the built model")
        }
    }

    func testAllUnitModelsBuild() {
        for type in ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"] {
            for (owner, allies) in [("A", true), ("G", false)] {
                let e = ModelLibrary.shared.make(type, owner: owner, accent: .red, allies: allies)
                let bounds = e.visualBounds(relativeTo: nil).extents
                XCTAssertGreaterThan(bounds.x, 0.5, "\(type) has no body")
            }
        }
    }

    func testRulebookLoadsFromTheSharedSource() {
        let book = Rulebook.shared
        XCTAssertGreaterThanOrEqual(book.chapters.count, 10)
        XCTAssertTrue(book.chapters.allSatisfy { !$0.blocks.isEmpty })
    }

    /// The record the bridge hands over when a war ends decodes, and its date (JavaScript ISO time with milliseconds) parses.
    func testFinishedWarDecodes() throws {
        let json = #"{"toast":null,"game":null,"replay":null,"save":null,"finished":{"id":"w1","finishedAt":"2026-12-16T10:00:00.123Z","power":"G","team":"Axis","result":"loss","rounds":13,"winner":"Allies","reason":"held 10 victory points","html":"<p>report</p>"}}"#
        let view = try JSONDecoder().decode(ViewModel.self, from: Data(json.utf8))
        let war = try XCTUnwrap(view.finished)
        XCTAssertEqual(war.result, "loss")
        XCTAssertGreaterThan(war.date.timeIntervalSince1970, 1_700_000_000)
        var r = Record3(); r.add("win"); r.add("loss"); r.add("draw")
        XCTAssertEqual(r.text, "1–1–1")
    }

    /// Japan's first attack move, everything in Manchuria picked (6 infantry, 2 artillery, a tank).
    private func pickManchuria(_ engine: EngineHost) async throws -> ViewModel {
        _ = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers(engine, human: ["J"]), "toggles": [String: Bool]()])
        _ = await send(engine, ["kind": "research", "attempts": 0])
        var view = await send(engine, ["kind": "advanceConfirm"])
        XCTAssertEqual(view.game?.header.phase, "combat_move")
        view = await send(engine, ["kind": "tap", "loc": "manchu_steppe"])
        for row in try XCTUnwrap(view.game?.panel.location).rows where row.movable {
            view = await send(engine, ["kind": "bump", "key": row.key, "delta": row.max])
        }
        XCTAssertEqual(view.game?.panel.location?.picked, 9)
        return view
    }

    /// Smoke test, build 5912325: after cancelling an attack plan, tapping Manchuria said "No border between
    /// Manchuria and Manchuria". Cancel now shows the picked stack again, and tapping it clears the pick quietly.
    func testCancelledAttackGoesBackToThePickedStack() async throws {
        let engine = EngineHost()
        _ = try await pickManchuria(engine)
        var view = await send(engine, ["kind": "tap", "loc": "kamchatka"])
        XCTAssertNotNil(view.game?.panel.plan, "an attack on the Russian Far East opens the plan card")
        // the move coach keeps step 1 on the picked stack, never "nothing of yours can move from here" on the target
        XCTAssertEqual(view.game?.panel.moveHint?.steps.first, "Selected 9 units in Manchuria")
        XCTAssertEqual(view.game?.panel.moveHint?.step, 3)
        view = await send(engine, ["kind": "planCancel"])
        XCTAssertNil(view.game?.panel.plan)
        XCTAssertEqual(view.game?.map.selected, "manchu_steppe")
        XCTAssertEqual(view.game?.panel.location?.id, "manchu_steppe")
        XCTAssertEqual(view.game?.panel.location?.picked, 9)
        view = await send(engine, ["kind": "tap", "loc": "manchu_steppe"])
        XCTAssertNil(view.toast, "tapping the picked units' own territory is never a move to itself")
        XCTAssertEqual(view.game?.map.selected, "manchu_steppe")
        XCTAssertEqual(view.game?.panel.location?.picked, 0)
        XCTAssertEqual(view.game?.map.targets, [])
    }

    /// Smoke test: Japan's territory stayed open in the panel after the turn passed to the United Kingdom.
    func testTurnChangeClearsTheSelection() async throws {
        let engine = EngineHost()
        _ = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers(engine, human: ["J", "B"]), "toggles": [String: Bool]()])
        var view = await send(engine, ["kind": "tap", "loc": "rising_isles"])
        XCTAssertEqual(view.game?.panel.location?.name, "Japan")
        var steps = 0
        while view.game?.header.active == "J", steps < 12 {
            steps += 1
            if let b = view.game?.battle { view = await send(engine, ["kind": "fight", "loc": b.loc, "mode": "all"]); continue }
            view = await send(engine, ["kind": "endPhase"])
            if view.game?.panel.advanceAsk != nil { view = await send(engine, ["kind": "advanceConfirm"]) }
            if view.game?.header.active == "J" { view = await send(engine, ["kind": "tap", "loc": "rising_isles"]) }
        }
        XCTAssertEqual(view.game?.header.active, "B")
        XCTAssertNil(view.game?.map.selected)
        XCTAssertNil(view.game?.panel.location)
    }

    /// Start shows "Setting up the war…" at once and keeps it until the new war is on screen.
    func testStartShowsSettingUpUntilTheWarIsIn() async throws {
        let store = GameStore()
        store.newGame(controllers: controllers(EngineHost(), human: ["J"]), toggles: [:], seed: 1942)
        XCTAssertTrue(store.starting)
        XCTAssertFalse(store.newWarArrived)
        store.gameShown() // too early: the war is not in yet
        XCTAssertTrue(store.starting)
        try await waitUntil { store.newWarArrived }
        XCTAssertEqual(store.game?.header.active, "J")
        store.gameShown()
        XCTAssertFalse(store.starting)
    }

    @MainActor func testReportPDFHasOneA4PagePerSheet() async throws {
        let html = """
            <!doctype html><style>.sheet{width:210mm;min-height:297mm}</style>
            <section class="sheet">Cover</section><section class="sheet">Map</section><section class="sheet">Tables</section>
            """
        let data = try await ReportPDF.data(html: html)
        let doc = try XCTUnwrap(CGDataProvider(data: data as CFData).flatMap(CGPDFDocument.init))
        XCTAssertEqual(doc.numberOfPages, 3)
        let box = try XCTUnwrap(doc.page(at: 1)).getBoxRect(.mediaBox)
        XCTAssertEqual(box.width, 595.2, accuracy: 0.5)
        XCTAssertEqual(box.height, 841.8, accuracy: 0.5)
    }
}
