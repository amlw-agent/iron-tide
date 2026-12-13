// Ink chrome, brass accent: the same design system as the web client.
import SwiftUI

enum Theme {
    static let ink = Color(hex: "#15110c")
    static let ink2 = Color(hex: "#1d1812")
    static let ink3 = Color(hex: "#28211a")
    static let line = Color(hex: "#3a3126")
    static let text = Color(hex: "#efe6d0")
    static let dim = Color(hex: "#a39577")
    static let brass = Color(hex: "#d6a94a")
    static let paper = Color(hex: "#eadcb6")
    static let paperInk = Color(hex: "#2c2110")
    static let good = Color(hex: "#4fae73")
    static let bad = Color(hex: "#cf5a49")
}

struct BrassButton: ButtonStyle {
    var prominent = false
    var on = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(prominent ? .semibold : .medium))
            .foregroundStyle(prominent ? Color(hex: "#231806") : Theme.text)
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
            .background(prominent ? Theme.brass : on ? Color(hex: "#3a2e18") : Theme.ink3, in: .rect(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(on || prominent ? Theme.brass : Theme.line))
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
            if let url = Bundle.main.url(forResource: "piece_\(owner)_\(type)", withExtension: "png"), let image = UIImage(contentsOfFile: url.path) {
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
    let odds: Odds
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            GeometryReader { g in
                HStack(spacing: 0) {
                    Theme.good.frame(width: g.size.width * odds.win)
                    Theme.dim.frame(width: g.size.width * odds.draw)
                    Theme.bad.frame(width: g.size.width * odds.lose)
                }
            }
            .frame(height: 8)
            .clipShape(.capsule)
            Text("Attacker wins \(Int((odds.win * 100).rounded()))% · defender holds \(Int((odds.lose * 100).rounded()))%")
                .font(.caption).foregroundStyle(Theme.dim)
        }
    }
}
