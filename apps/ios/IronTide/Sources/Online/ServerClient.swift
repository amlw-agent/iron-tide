// Talks to the Iron Tide server (apps/server): HTTPS for requests, a WebSocket for "something changed" notes.
// The same server the web app uses, so an account, its friends and its games are the same on every device.
// Tokens are kept in this device's Keychain. Nothing about the device itself is sent beyond "ios", its kind ("iPhone" or "iPad"),
// the push token once notifications are allowed and, with shared local games (SoloSharing.swift), the app version and,
// when signed out, a random install id.
import CryptoKit
import Foundation
import Security
import UIKit

enum ServerConfig {
    /// Debug builds talk to staging, Release builds (TestFlight, App Store) to production. Set per build in project.yml.
    /// `-server <url>` on the command line overrides it (simulator tests against a local server).
    static var baseURL: URL {
        if let s = UserDefaults.standard.string(forKey: "server"), let u = URL(string: s) { return u }
        let s = Bundle.main.object(forInfoDictionaryKey: "IronTideServer") as? String ?? "https://irontide1942.com"
        return URL(string: s)!
    }
    static func url(_ path: String) -> URL { URL(string: baseURL.absoluteString + path)! }
    static var socketURL: URL {
        var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "http" ? "ws" : "wss"
        c.path = "/ws"
        return c.url!
    }
}

struct ServerError: LocalizedError, Sendable {
    let status: Int
    let message: String
    /// Seconds the server asked us to wait (Retry-After on a 429).
    var retryAfter: TimeInterval? = nil
    /// The server refused sign-in because the account is suspended (`suspended: true`).
    var suspended = false
    /// The server's error code, when it sends one (`not_found`, `not_suspended`, `in_progress`, `replayed`, `name_not_allowed`).
    var code: String? = nil
    /// For a refused name: the field ("name", "handle", "gameName") and where to report a mistake.
    var field: String? = nil
    var report: String? = nil
    var errorDescription: String? { message }
    /// Every 429 reads the same, whatever the server's wording (web: TOO_MANY in api.ts).
    static let tooMany = "Too many requests. Try again in a moment."
    var nameNotAllowed: Bool { code == "name_not_allowed" }
}

/// The sign-in tokens, in the Keychain, readable only on this device after its first unlock.
enum TokenStore {
    private static let service = "com.johntyler.irontide.server"
    static func get(_ account: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func set(_ account: String, _ value: String?) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(q as CFDictionary)
        guard let value else { return }
        var add = q
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    /// Set in UserDefaults on the first launch of this install. Deleting the app deletes UserDefaults but iOS can keep
    /// the Keychain, so a launch without it is a fresh install (or a reinstall).
    static let installMarker = "keychainInstallChecked"
    /// R3 (candidate 2): on the first launch after an install, forget a sign-in the Keychain kept from before the app was
    /// deleted, so reinstalling doesn't sign the player straight back in. An update of an install that has signed in
    /// before (its UserDefaults survive, with "onlineUsed") keeps its sign-in. Returns true when it cleared.
    @discardableResult
    static func clearIfReinstalled(_ defaults: UserDefaults = .standard, clear: () -> Void = { set("access", nil); set("refresh", nil) }) -> Bool {
        guard !defaults.bool(forKey: installMarker) else { return false }
        defaults.set(true, forKey: installMarker)
        if defaults.bool(forKey: "onlineUsed") { return false } // updated in place, not reinstalled
        clear()
        return true
    }
}

/// A signed-in player, as `/me` returns it.
struct Account: Decodable, Sendable, Equatable {
    let id: String
    let email: String?
    let name: String
    let handle: String
    /// The handle as other players see it (the name filter stars out a flagged one); nil from older servers.
    let handleShown: String?
    let avatar: String
    let notify: Bool
    let share_analytics: Bool?
    /// Chat push notifications per channel (absent from older servers: team on, global off).
    let push_team_chat: Bool?
    let push_global_chat: Bool?
    /// The stored name or handle is one the name filter now refuses; other players see it starred out (absent from older servers).
    let nameNeedsChange: Bool?
    /// A moderator's neutral name and handle, shown to other players in place of the player's own (absent: none).
    var shown_name: String? = nil
    var shown_handle: String? = nil
    /// What other players see instead, when a moderator changed it: "Player 4821 @player-4821".
    var moderatedAs: String? {
        let parts = [shown_name, shown_handle.map { "@\($0)" }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }
}

struct SignInResult: Decodable, Sendable { let accessToken: String; let refreshToken: String; let user: Account; let created: Bool? }
struct TokenPair: Decodable, Sendable { let accessToken: String; let refreshToken: String }

@MainActor
final class ServerClient {
    static let shared = ServerClient()
    /// Called when the server no longer accepts this device's sign-in (signed out elsewhere, or the account was deleted).
    var onSignedOut: (() -> Void)?
    private var refreshing: Task<Bool, Never>?

    init() { TokenStore.clearIfReinstalled() } // before anything reads the tokens

    var hasSession: Bool { TokenStore.get("refresh") != nil }
    var accessToken: String? { TokenStore.get("access") }

    func setTokens(access: String?, refresh: String?) {
        TokenStore.set("access", access)
        TokenStore.set("refresh", refresh)
    }

    /// Sent with every sign-in so the account's device list reads "iPhone" or "iPad"; no identifiers.
    static var device: [String: Any] { ["platform": "ios", "label": UIDevice.current.model] }

    func call<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any]? = nil, as type: T.Type = T.self) async throws -> T {
        let data = try await send(method, path, body: body.map { try JSONSerialization.data(withJSONObject: $0) })
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// For calls whose answer is not needed.
    @discardableResult
    func post(_ path: String, _ body: [String: Any]? = nil) async throws -> Data {
        try await send("POST", path, body: body.map { try JSONSerialization.data(withJSONObject: $0) })
    }

    func send(_ method: String, _ path: String, body: Data?, retry: Bool = true) async throws -> Data {
        var req = URLRequest(url: ServerConfig.url(path))
        req.httpMethod = method
        req.timeoutInterval = 20
        if let body { req.httpBody = body; req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let t = accessToken { req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
        let (data, resp): (Data, URLResponse)
        do { (data, resp) = try await URLSession.shared.data(for: req) }
        catch let e as URLError where [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed].contains(e.code) {
            // no connection was made, so the request was never sent (-1); other errors may come after the server acted (0)
            throw ServerError(status: -1, message: "Can't reach the Iron Tide server. Check your connection.")
        }
        catch { throw ServerError(status: 0, message: "Can't reach the Iron Tide server. Check your connection.") }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401, retry, hasSession, !path.hasPrefix("/auth/") {
            if await refresh() { return try await send(method, path, body: body, retry: false) }
        }
        if status == 429 {
            let after = ((resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After")).flatMap { TimeInterval($0) }
            throw ServerError(status: 429, message: ServerError.tooMany, retryAfter: after.flatMap { $0 > 0 ? $0 : nil })
        }
        guard (200..<300).contains(status) else {
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            throw ServerError(status: status, message: (obj?["error"] as? String) ?? "The server couldn't do that (\(status)).",
                              suspended: (obj?["suspended"] as? Bool) == true, code: obj?["code"] as? String,
                              field: obj?["field"] as? String, report: obj?["report"] as? String)
        }
        return data
    }

    /// Swaps the refresh token for new tokens. Only one refresh runs at a time.
    func refresh() async -> Bool {
        if let r = refreshing { return await r.value }
        let task = Task<Bool, Never> { @MainActor in
            defer { self.refreshing = nil }
            guard let rt = TokenStore.get("refresh") else { return false }
            do {
                let body = try JSONSerialization.data(withJSONObject: ["refreshToken": rt])
                let data = try await self.send("POST", "/auth/refresh", body: body, retry: false)
                let t = try JSONDecoder().decode(TokenPair.self, from: data)
                self.setTokens(access: t.accessToken, refresh: t.refreshToken)
                return true
            } catch let e as ServerError where e.status == 401 {
                self.setTokens(access: nil, refresh: nil)
                self.onSignedOut?()
                return false
            } catch { return false }
        }
        refreshing = task
        return await task.value
    }

    // MARK: Sign in with Apple support

    /// A fresh random nonce. Apple gets its SHA-256 (hex); the server gets the nonce itself and checks the two match.
    nonisolated static func makeNonce() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }
    nonisolated static func sha256Hex(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined() }
}

/// The live connection: the server sends a short note when one of our games or our friends or invitations change,
/// and the app fetches what changed. While it is down the app looks again every 30 seconds instead.
@MainActor
final class LiveSocket {
    var onGame: ((String, Int) -> Void)?
    var onUser: ((String) -> Void)?
    private(set) var connected = false
    private var task: URLSessionWebSocketTask?
    private var games = Set<String>()
    private var backoff = 1.0
    private var running = false
    private var pinger: Task<Void, Never>?

    func start() {
        guard !running else { return }
        running = true
        connect()
    }

    func stop() {
        running = false
        pinger?.cancel()
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        connected = false
    }

    func watch(game id: String) { games.insert(id); sendJSON(["type": "subscribe", "game": id]) }
    func unwatch(game id: String) { games.remove(id); sendJSON(["type": "unsubscribe", "game": id]) }

    private func connect() {
        guard running, let token = ServerClient.shared.accessToken else { return }
        let t = URLSession.shared.webSocketTask(with: ServerConfig.socketURL)
        task = t
        t.resume()
        sendJSON(["type": "auth", "token": token])
        receive(t)
        pinger?.cancel()
        pinger = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(25))
                self?.sendJSON(["type": "ping"])
            }
        }
    }

    private func sendJSON(_ obj: [String: Any]) {
        guard let task, let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else { return }
        task.send(.string(s)) { _ in }
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            Task { @MainActor in
                guard let self, self.task === t else { return }
                switch result {
                case .failure: self.dropped()
                case .success(let m):
                    if case .string(let s) = m { self.handle(s) }
                    self.receive(t)
                }
            }
        }
    }

    private func handle(_ s: String) {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any], let type = obj["type"] as? String else { return }
        switch type {
        case "ready":
            connected = true; backoff = 1
            for g in games { sendJSON(["type": "subscribe", "game": g]) }
        case "game":
            if let id = obj["id"] as? String { onGame?(id, obj["version"] as? Int ?? -1) }
        case "user":
            onUser?(obj["what"] as? String ?? "")
        case "error" where (obj["error"] as? String) == "Sign in again":
            Task { if await ServerClient.shared.refresh() { self.dropped() } }
        default: break
        }
    }

    private func dropped() {
        connected = false
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        guard running else { return }
        let wait = backoff
        backoff = min(backoff * 2, 30)
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            self?.connect()
        }
    }
}
