// Player safety for online chat (App Store guideline 1.2): report and block, kept entirely on this phone.
//
// Nothing here talks to a server. A report is an email draft the player reads and sends from their own Mail app, so the app
// still collects no data (privacy label "Data Not Collected"). A block is a list in UserDefaults. Game Center has no way for an
// app to stop a particular player being matched or invited, so blocking hides their chat, declines their invitations, and
// flags any match they are in; players can also block someone in Apple's own Game Center settings.
import Foundation
import Observation

/// Players this phone has blocked, by Game Center player id (the alias is kept only to show the list).
@MainActor @Observable
final class BlockList {
    struct Entry: Codable, Hashable, Identifiable { let id: String; var alias: String }

    private(set) var entries: [Entry]
    @ObservationIgnored private let defaults: UserDefaults
    private static let key = "blockedPlayers"

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        entries = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? []
    }

    func isBlocked(_ id: String?) -> Bool { id.map { id in entries.contains { $0.id == id } } ?? false }

    func block(id: String, alias: String) {
        guard !isBlocked(id) else { return }
        entries.append(Entry(id: id, alias: alias))
        save()
    }

    func unblock(id: String) {
        entries.removeAll { $0.id == id }
        save()
    }

    private func save() { defaults.set(try? JSONEncoder().encode(entries), forKey: Self.key) }
}

enum ReportMail {
    /// An email draft addressed to the developer. The player reviews it and presses Send themselves.
    static func url(to email: String, alias: String, message: String?, round: Int?, channel: String?) -> URL? {
        var lines = ["Report from Iron Tide", "", "Reported player (Game Center name): \(alias)"]
        if let message { lines.append("Message: \"\(message)\"") }
        if let round { lines.append("Game round: \(round)") }
        if let channel { lines.append("Channel: \(channel == "team" ? "alliance" : "world")") }
        lines += ["", "What happened (optional):", "", ""]
        return draft(to: email, subject: "Iron Tide report: \(alias)", body: lines.joined(separator: "\n"))
    }

    static func body(of url: URL) -> String {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "body" }?.value ?? ""
    }

    private static func draft(to email: String, subject: String, body: String) -> URL? {
        var c = URLComponents()
        c.scheme = "mailto"
        c.path = email
        c.queryItems = [URLQueryItem(name: "subject", value: subject), URLQueryItem(name: "body", value: body)]
        return c.url
    }
}
