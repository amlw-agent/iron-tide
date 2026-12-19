// About / AI use disclosure. Keep the wording in step with AboutPanel in apps/web/src/App.tsx.
import SwiftUI

struct AboutView: View {
    var community: Rules.Community? = nil
    let onClose: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("About this game and AI use").font(.system(size: 22, weight: .bold, design: .serif))
                Text("I built Iron Tide with Claude, an AI assistant made by Anthropic. I am a hobbyist war strategy gamer, and I have played video and board strategy games for more than 20 years, including Axis & Allies, Stellaris, the Total War series, Age of Empires II and IV, and countless tabletop games.")
                Text("I used AI because I am one person making this in my spare time. I have put real thought and care into the mechanics and the balance, and I believe long-time players of tabletop grand strategy games will find it compelling.")
                Text("Feedback is welcome. Email me at [support@irontide1942.com](mailto:support@irontide1942.com).")
                Link(destination: URL(string: community?.privacyUrl ?? "https://irontide1942.com/privacy")!) { Label("Privacy policy", systemImage: "hand.raised") }
                    .foregroundStyle(Theme.brass)
                Link(destination: URL(string: community?.url ?? "https://irontide1942.com/community")!) { Label("Community rules", systemImage: "person.2") }
                    .foregroundStyle(Theme.brass)
                    .accessibilityHint("Opens the rules for playing online with other people")
                Text("To report a player, touch and hold their message in a game's chat, or email [moderation@irontide1942.com](mailto:moderation@irontide1942.com).")
                    .tint(Theme.brass)
                Text("The games named above are my influences. Iron Tide is an original game and is not affiliated with them.").font(.caption).foregroundStyle(Theme.dim)
                Button(action: onClose) { Text("Close").lineLimit(1).padding(.horizontal, 16) }.buttonStyle(.brassProminent).fixedSize()
            }
            .padding(24)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Theme.text)
        .background(Theme.ink)
    }
}

// MARK: - Community rules (web counterpart: apps/web/src/Community.tsx)

/// "By signing in you agree to the Community rules and Privacy policy.", the two names as links (the sentence comes from
/// the engine, so it reads the same as on the web).
struct SignInAgreement: View {
    let community: Rules.Community

    private var text: AttributedString {
        var s = AttributedString(community.agreement)
        for (label, url) in [("Community rules", community.url), ("Privacy policy", community.privacyUrl)] {
            if let r = s.range(of: label), let u = URL(string: url) { s[r].link = u; s[r].underlineStyle = .single }
        }
        return s
    }

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(Theme.dim)
            .tint(Theme.brass)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityHint("Contains links to the Community rules and the Privacy policy")
    }
}

/// The one-time notice for players who signed in before the community rules (or before their current version).
/// OK, Escape (VoiceOver: two-finger scrub) or a tap outside dismisses it; nothing is sent to the server.
struct CommunityNoticeDialog: View {
    let community: Rules.Community
    let onClose: () -> Void
    @AccessibilityFocusState private var focused: Bool

    var body: some View {
        GameDialog(badge: "Community", title: "We've added Community rules", onClose: onClose) {
            Text("They cover chat, names and fair play with other players: no harassment, hate or threats, no sexual content, no cheating, and respect for blocks. Playing online means you agree to them.")
                .font(.body)
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityFocused($focused)
            if let u = URL(string: community.url) {
                Link(destination: u) { Label("Read the Community rules", systemImage: "person.2") }
                    .font(.body)
                    .foregroundStyle(Theme.brass)
                    .frame(minHeight: 44)
            }
            Button(action: onClose) { Text("OK").frame(maxWidth: .infinity, minHeight: 28) }
                .buttonStyle(.brassProminent)
                .keyboardShortcut(.cancelAction) // Escape on a hardware keyboard
        }
        .accessibilityAction(.escape, onClose)
        .onAppear { focused = true }
    }
}
