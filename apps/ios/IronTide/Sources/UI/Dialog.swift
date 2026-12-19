// In-game dialogs, in place of stock system alerts: ink panel, brass edge, serif heading, brass buttons.
// Web counterpart: .rbox / .cargopop in apps/web/src (design.css, styles.css).
import SwiftUI

/// A centred panel over a dimmed backdrop. Scrolls when a phone held sideways has little height.
struct GameDialog<Content: View>: View {
    var badge: String? = nil
    var badgeColor: Color = Theme.brass
    var edge: Color = Theme.line
    let title: String
    let onClose: () -> Void
    @ViewBuilder var content: Content
    /// VoiceOver starts on the title when the dialog opens (web: a11y/modal.ts moves focus into the dialog).
    @AccessibilityFocusState private var titleFocused: Bool

    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let badge { Text(badge.uppercased()).font(.system(size: 11, weight: .semibold, design: .serif)).kerning(2).foregroundStyle(badgeColor) }
                    Text(title).font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(Theme.text)
                        .accessibilityAddTraits(.isHeader).accessibilityFocused($titleFocused)
                    content
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: 440, maxHeight: 520)
            .fixedSize(horizontal: false, vertical: true)
            .background(Theme.ink2, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(edge))
            .shadow(color: .black.opacity(0.6), radius: 30, y: 16)
            .padding(16)
        }
        .transition(.opacity)
        // Modal for VoiceOver (nothing behind is reachable); the escape gesture (two-finger Z) and a hardware keyboard's
        // Escape close it like a tap outside, the same as Escape on the web. Dialogs that must be answered pass their
        // cancel choice as onClose (AdvanceDialog: Go back; ConfirmDialog: Cancel), so escaping never confirms anything.
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, onClose)
        .background { Button("Close", action: onClose).keyboardShortcut(.cancelAction).hidden().accessibilityHidden(true) }
        .onAppear { titleFocused = true }
        // focus goes back to the screen behind (VoiceOver re-reads it) when the dialog closes
        .onDisappear { AccessibilityNotification.ScreenChanged().post() }
    }
}

struct ResearchDialog: View {
    let r: PanelVM.ResearchResult
    let onClose: () -> Void

    var body: some View {
        let wins = r.attempts.filter(\.hit)
        let title = wins.isEmpty ? "\(r.name)'s research comes up empty" : wins.count == 1 ? "\(r.name) makes a breakthrough" : "\(wins.count) breakthroughs for \(r.name)"
        GameDialog(badge: wins.isEmpty ? "No breakthrough" : "Breakthrough",
                   badgeColor: wins.isEmpty ? Color(hex: "#e07a72") : Color(hex: "#6fcf8a"),
                   edge: wins.isEmpty ? Color(hex: "#b3261e").opacity(0.4) : Color(hex: "#6fcf8a").opacity(0.4),
                   title: title, onClose: onClose) {
            HStack(spacing: 8) {
                ForEach(Array(r.attempts.enumerated()), id: \.offset) { _, a in
                    VStack(spacing: 2) {
                        Text("\(a.roll)").font(.system(size: 22, weight: .bold, design: .serif).monospacedDigit())
                        Text(a.hit ? "Success" : "Failed").font(.caption2)
                    }
                    .frame(width: 64, height: 56)
                    .foregroundStyle(a.hit ? Theme.hit : Theme.miss)
                    .background(Theme.ink3, in: .rect(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(a.hit ? Theme.hit : Theme.miss))
                }
            }
            Text("Each attempt succeeds on a roll of 2 or less. Rolled \(r.attempts.map { String($0.roll) }.joined(separator: ", ")). Spent \(r.cost)\(Coin.glyph).")
                .font(.footnote).foregroundStyle(Theme.dim)
            ForEach(Array(r.attempts.enumerated()), id: \.offset) { _, a in
                if a.hit, let n = a.name {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(n).font(.subheadline.weight(.semibold))
                        Text(a.text ?? "").font(.footnote).foregroundStyle(Theme.dim)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                    .background(Theme.ink3, in: .rect(cornerRadius: 9))
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.brass).frame(width: 3) }
                    .clipShape(.rect(cornerRadius: 9))
                }
            }
            if wins.isEmpty { Text("Misses carry nothing forward; each attempt is rolled fresh next turn.").font(.footnote).foregroundStyle(Theme.dim) }
            Button(action: onClose) { Text("Continue to purchase").frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
        }
    }
}

/// Confirmation in the same style, for destructive choices.
struct ConfirmDialog: View {
    let title: String, message: String?, confirm: String
    let onConfirm: () -> Void, onCancel: () -> Void
    var body: some View {
        GameDialog(title: title, onClose: onCancel) {
            if let message { Text(message).font(.footnote).foregroundStyle(Theme.dim) }
            HStack {
                Button(action: onCancel) { Text("Cancel").frame(maxWidth: .infinity) }.buttonStyle(.brass)
                Button(action: onConfirm) { Text(confirm).frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
            }
        }
    }
}

/// "Move on without doing anything in this phase?" (and "end turn with units in reserve?"). Wording comes from the shared engine helper `idleAdvance`; web counterpart: ConfirmAdvance.tsx.
struct AdvanceDialog: View {
    let ask: PanelVM.AdvanceAsk
    let confirm: () -> Void
    let cancel: () -> Void

    var body: some View {
        GameDialog(badge: "Next phase", title: ask.title, onClose: cancel) {
            Text(ask.body).font(.subheadline).foregroundStyle(Theme.dim)
            HStack(spacing: 10) {
                Button(action: confirm) { Text(ask.confirm).frame(maxWidth: .infinity) }.buttonStyle(.brassProminent)
                Button(action: cancel) { Text("Go back").frame(maxWidth: .infinity) }.buttonStyle(.brass)
            }
        }
    }
}
