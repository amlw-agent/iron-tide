// Runs the shared TypeScript rules engine (Resources/Generated/engine.js) in JavaScriptCore on its own
// serial queue, so bot turns and battle odds never block a frame. The same code runs in the browser and
// on the server, which is what keeps phone and web players on identical rules.
import Foundation
import JavaScriptCore
import os

final class EngineHost: @unchecked Sendable {
    private let queue = DispatchQueue(label: "irontide.engine", qos: .userInitiated)
    private var context: JSContext!
    private var dispatchFn: JSValue!
    private let log = Logger(subsystem: "com.johntyler.irontide", category: "engine")

    init() {
        queue.sync {
            context = JSContext()!
            context.exceptionHandler = { [log] _, error in log.error("JS: \(error?.toString() ?? "?", privacy: .public)") }
            // JavaScriptCore has no structuredClone; the game state is plain JSON.
            context.evaluateScript("""
            function structuredClone(v) {
              if (v === null || typeof v !== "object") return v;
              if (Array.isArray(v)) { const a = new Array(v.length); for (let i = 0; i < v.length; i++) a[i] = structuredClone(v[i]); return a; }
              const o = {}; for (const k in v) { const x = v[k]; if (x !== undefined) o[k] = structuredClone(x); } return o;
            }
            """)
            let url = Bundle.main.url(forResource: "engine", withExtension: "js")!
            context.evaluateScript(try! String(contentsOf: url, encoding: .utf8), withSourceURL: url)
            dispatchFn = context.objectForKeyedSubscript("IronTide")!.objectForKeyedSubscript("dispatch")
        }
    }

    private func raw(_ event: [String: Any]) -> Data {
        let json = String(decoding: try! JSONSerialization.data(withJSONObject: event), as: UTF8.self)
        return Data((dispatchFn.call(withArguments: [json])?.toString() ?? "{}").utf8)
    }

    func rules() -> Rules {
        queue.sync { try! JSONDecoder().decode(Rules.self, from: raw(["kind": "rules"])) }
    }

    /// Replays a recorded cross-platform scenario (packages/scenarios) on this engine. Takes and returns raw JSON.
    func runScenario(_ scenarioJSON: String) -> String {
        queue.sync { dispatchFn.call(withArguments: ["{\"kind\":\"scenario\",\"scenario\":" + scenarioJSON + "}"])?.toString() ?? "{}" }
    }

    /// A fresh game's state as JSON (tests: stands in for the server's view of a game).
    func debugNewGameState(seed: Int) -> String? {
        queue.sync { dispatchFn.call(withArguments: ["{\"kind\":\"newGameState\",\"seed\":\(seed)}"])?.toString() }
    }

    /// Events are applied in the order they are sent; `completion` runs on the main queue.
    func send(_ event: [String: any Sendable], failed: (@MainActor @Sendable () -> Void)? = nil, completion: @escaping @MainActor @Sendable (ViewModel) -> Void) {
        queue.async { [self] in
            let start = CFAbsoluteTimeGetCurrent()
            let data = raw(event)
            let ms = (CFAbsoluteTimeGetCurrent() - start) * 1000
            if ms > 50 { log.info("\(event["kind"] as? String ?? "?", privacy: .public) took \(Int(ms)) ms") }
            do {
                let view = try JSONDecoder().decode(ViewModel.self, from: data)
                DispatchQueue.main.async { MainActor.assumeIsolated { completion(view) } }
            } catch {
                log.error("decode: \(String(describing: error), privacy: .public)")
                if let failed { DispatchQueue.main.async { MainActor.assumeIsolated { failed() } } }
            }
        }
    }
}
