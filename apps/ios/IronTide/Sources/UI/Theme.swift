// Ink chrome, brass accent: the same design system as the web client.
import SwiftUI

enum Theme {
    // values come from packages/design/tokens.json via the generated Tokens.swift
    static let ink = Color(hex: Tokens.ink)
    static let ink2 = Color(hex: Tokens.ink2)
    static let ink3 = Color(hex: Tokens.ink3)
    static let line = Color(hex: Tokens.line)
    static let text = Color(hex: Tokens.text)
    static let dim = Color(hex: Tokens.dim)
    static let brass = Color(hex: Tokens.brass)
    static let paper = Color(hex: Tokens.paper)
    static let paperInk = Color(hex: Tokens.paperInk)
    static let good = Color(hex: Tokens.good)
    static let bad = Color(hex: Tokens.bad)
    /// Mild warning (a turn's final minute).
    static let warn = Color(hex: Tokens.warn)
    /// Dice: a hit is green and a miss red, the same on web and iOS.
    static let hit = Color(hex: "#2f9e4f")
    static let miss = Color(hex: "#b23a35")
}

private struct ActivePowerKey: EnvironmentKey { static let defaultValue: String? = nil }
extension EnvironmentValues {
    /// The power whose turn it is; prominent buttons are filled with its colour.
    var activePower: String? {
        get { self[ActivePowerKey.self] }
        set { self[ActivePowerKey.self] = newValue }
    }
}

struct BrassButton: ButtonStyle {
    var prominent = false
    var on = false
    /// No side padding and fills its column: for icon buttons that share a narrow row.
    var tight = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.activePower) private var power

    private var fill: Color { prominent ? (power.flatMap { Tokens.powers[$0] }.map { Color(hex: $0) } ?? Theme.brass) : Theme.brass }
    private var ink: Color { Color(hex: power.flatMap { Tokens.powerInks[$0] } ?? "#231806") }

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(prominent ? .semibold : .medium))
            .lineLimit(1).minimumScaleFactor(0.8) // short labels such as "Close" must never wrap letter by letter
            .foregroundStyle(prominent ? ink : Theme.text)
            .padding(.horizontal, tight ? 0 : 12)
            .frame(maxWidth: tight ? .infinity : nil, minHeight: tight ? 44 : 40)
            .background(prominent ? fill : on ? Color(hex: "#3a2e18") : Theme.ink3, in: .rect(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(prominent ? fill : on ? Theme.brass : Theme.line))
            .opacity(enabled ? 1 : 0.38)
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
    }
}

extension ButtonStyle where Self == BrassButton {
    static var brass: BrassButton { BrassButton() }
    static var brassProminent: BrassButton { BrassButton(prominent: true) }
    static func brass(on: Bool) -> BrassButton { BrassButton(on: on) }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Theme.ink3, in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.line.opacity(0.6)))
    }
}

struct PieceIcon: View {
    let owner, type: String
    var size: CGFloat = 26
    var body: some View {
        Group {
            if let url = Bundle.main.url(forResource: "piece_\(owner)_\(type == "mobile_aa_gun" ? "aa_gun" : type)", withExtension: "png"), let image = UIImage(contentsOfFile: url.path) {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: "questionmark")
            }
        }
        .frame(width: size * 1.35, height: size)
        .accessibilityHidden(true)
    }
}

struct OddsBar: View {
    let win, draw, lose: Double
    init(odds: Odds) { win = odds.win; draw = odds.draw; lose = odds.lose }
    init(odds: OrderOdds) { win = odds.win; draw = odds.draw; lose = odds.lose }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            GeometryReader { g in
                HStack(spacing: 0) {
                    Theme.good.frame(width: g.size.width * win)
                    Theme.dim.frame(width: g.size.width * draw)
                    Theme.bad.frame(width: g.size.width * lose)
                }
            }
            .frame(height: 8)
            .clipShape(.capsule)
            Text("Attacker wins \(Int((win * 100).rounded()))% · draw \(Int((draw * 100).rounded()))% · defender holds \(Int((lose * 100).rounded()))%")
                .font(.caption).foregroundStyle(Theme.dim)
        }
    }
}

/// Wraps its children onto new lines, like flex-wrap on the web.
struct FlowRow: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(width: proposal.width ?? .infinity, subviews).size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let r = arrange(width: bounds.width, subviews)
        for (i, f) in r.frames.enumerated() { subviews[i].place(at: CGPoint(x: bounds.minX + f.minX, y: bounds.minY + f.minY), proposal: .unspecified) }
    }
    private func arrange(width: CGFloat, _ subviews: Subviews) -> (size: CGSize, frames: [CGRect]) {
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, maxX: CGFloat = 0
        var frames: [CGRect] = []
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0, x + s.width > width { x = 0; y += rowH + spacing; rowH = 0 }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: s))
            x += s.width + spacing; rowH = max(rowH, s.height); maxX = max(maxX, x - spacing)
        }
        return (CGSize(width: maxX, height: y + rowH), frames)
    }
}
