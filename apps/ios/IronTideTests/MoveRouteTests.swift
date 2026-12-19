import XCTest
@testable import IronTide

/// The VoiceOver move route (MoveRoute.swift, bridge.ts routeView): a whole move without touching the map.
@MainActor
final class MoveRouteTests: XCTestCase {
    private func send(_ engine: EngineHost, _ event: [String: any Sendable]) async -> ViewModel {
        await withCheckedContinuation { c in engine.send(event) { c.resume(returning: $0) } }
    }
    private func start() async -> (EngineHost, ViewModel) {
        let engine = EngineHost()
        let controllers = Dictionary(uniqueKeysWithValues: engine.rules().powers.map { ($0.id, $0.id == "J" ? "human" : "bot") })
        _ = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers, "toggles": [String: Bool]()])
        _ = await send(engine, ["kind": "research", "attempts": 0])
        return (engine, await send(engine, ["kind": "advanceConfirm"]))
    }

    func testRouteOnlyInTheMovePhasesOfAHuman() async throws {
        let engine = EngineHost()
        let controllers = Dictionary(uniqueKeysWithValues: engine.rules().powers.map { ($0.id, $0.id == "J" ? "human" : "bot") })
        let view = await send(engine, ["kind": "newGame", "seed": 1942, "controllers": controllers, "toggles": [String: Bool]()])
        XCTAssertEqual(view.game?.header.phase, "research")
        XCTAssertNil(view.game?.route)
    }

    func testAKeyboardMoveFromNextToTheOrder() async throws {
        var (engine, view) = await start()
        XCTAssertEqual(view.game?.header.phase, "combat_move")
        let route = try XCTUnwrap(view.game?.route)
        XCTAssertFalse(route.stops.isEmpty)
        XCTAssertTrue(route.dest.isEmpty, "nothing picked yet")
        XCTAssertEqual(route.stops.map(\.label).first?.contains(", Japan, "), true, "a spoken name: place, owner, units")

        // Next: select each place in turn until one has infantry to pick (never a move)
        var moved = false
        for stop in route.stops {
            view = await send(engine, ["kind": "routeSelect", "loc": stop.id])
            XCTAssertEqual(view.game?.map.selected, stop.id)
            guard let row = view.game?.panel.location?.rows.first(where: { $0.movable && $0.type == "infantry" }) else { continue }
            view = await send(engine, ["kind": "bump", "key": row.key, "delta": 1])
            XCTAssertEqual(view.game?.route?.picked, "1 infantry picked")
            let dests = try XCTUnwrap(view.game?.route?.dest)
            XCTAssertEqual(Set(dests.map(\.id)), Set(view.game?.map.targets ?? []), "the list is what the map highlights")
            guard let d = dests.first(where: { !$0.attack }) else { continue }
            XCTAssertTrue(d.label.hasPrefix("Move to \(d.name)"))
            let before = view.game?.route?.orders ?? 0
            view = await send(engine, ["kind": "tap", "loc": d.id]) // choosing a row is a map tap
            XCTAssertEqual(view.game?.route?.orders, before + 1)
            XCTAssertEqual(view.game?.route?.lastOrder, "Moved 1 infantry to \(d.name)")
            XCTAssertTrue(view.game?.route?.dest.isEmpty ?? false)
            moved = true
            break
        }
        XCTAssertTrue(moved, "no infantry could move anywhere")
    }

    func testAttackRowsSayTheOddsAndOpenTheAttackCard() async throws {
        var (engine, view) = await start()
        for stop in view.game?.route?.stops ?? [] {
            view = await send(engine, ["kind": "routeSelect", "loc": stop.id])
            for row in view.game?.panel.location?.rows.filter({ $0.movable && ["infantry", "tank", "artillery"].contains($0.type) }) ?? [] {
                for _ in 0..<row.max { view = await send(engine, ["kind": "bump", "key": row.key, "delta": 1]) }
            }
            guard let attack = view.game?.route?.dest.first(where: \.attack) else { continue }
            XCTAssertTrue(attack.label.hasPrefix("Attack "))
            view = await send(engine, ["kind": "tap", "loc": attack.id])
            XCTAssertNotNil(view.game?.panel.plan, "an attack row opens the attack card")
            view = await send(engine, ["kind": "planConfirm"])
            XCTAssertEqual(view.game?.route?.lastOrder?.hasPrefix("Attack on \(attack.name) queued"), true)
            return
        }
        XCTFail("found no attack for Japan")
    }
}
