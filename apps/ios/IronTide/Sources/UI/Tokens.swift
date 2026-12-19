// GENERATED from packages/design/tokens.json by `pnpm tokens`. Do not edit.
import SwiftUI

enum Tokens {
    static let ink = "#15110c"
    static let ink2 = "#1d1812"
    static let ink3 = "#28211a"
    static let line = "#3a3126"
    static let lineSoft = "#2b241b"
    static let text = "#efe6d0"
    static let dim = "#a39577"
    static let faint = "#968a6e"
    static let brass = "#d6a94a"
    static let brass2 = "#b8892e"
    static let paper = "#eadcb6"
    static let paperInk = "#2c2110"
    static let good = "#4fae73"
    static let bad = "#cf5a49"
    static let warn = "#f0a03c"
    static let powers: [String: String] = ["J": "#d4a017", "B": "#7a3fb0", "G": "#4a5d73", "A": "#2f9e4f", "R": "#c0392b", "N": "#9a8f6c"]
    static let teams: [String: String] = ["Allies": "#2f6fe0", "Axis": "#0a0a0b", "edge": "#9b9279"]
    /// Label colour on a button filled with the power colour.
    static let powerInks: [String: String] = ["J": "#231806", "B": "#ffffff", "G": "#ffffff", "A": "#0d1d12", "R": "#ffffff", "N": "#231806"]
    static let arrowCasing = "#1b140a"
    static let arrowCasingAlpha: Float = 0.85
    static let arrowWidth: Float = 3.6
    static let arrowCasingWidth: Float = 7.2
    static let fontUI = "Inter"
    static let fontSerif = "Cormorant Garamond"
    static let fontCaps = "Cinzel"
    /// Text sizes (pt) and the minimum tap target, shared with the web.
    static let textBody: CGFloat = 15
    static let textSmall: CGFloat = 13.5
    static let textMicro: CGFloat = 12
    static let minTarget: CGFloat = 40
    static let radius: CGFloat = 10
    static let radiusSmall: CGFloat = 7
    /// Currency mark (cog-coin), polygons in a 24-unit box, filled even-odd.
    static let currencyBox: CGFloat = 24
    static let currencyPolys: [[CGPoint]] = [
        [CGPoint(x: 20.88, y: 9.25), CGPoint(x: 23.43, y: 10.04), CGPoint(x: 23.43, y: 13.96), CGPoint(x: 20.88, y: 14.75), CGPoint(x: 20.23, y: 16.34), CGPoint(x: 21.47, y: 18.7), CGPoint(x: 18.7, y: 21.47), CGPoint(x: 16.34, y: 20.23), CGPoint(x: 14.75, y: 20.88), CGPoint(x: 13.96, y: 23.43), CGPoint(x: 10.04, y: 23.43), CGPoint(x: 9.25, y: 20.88), CGPoint(x: 7.66, y: 20.23), CGPoint(x: 5.3, y: 21.47), CGPoint(x: 2.53, y: 18.7), CGPoint(x: 3.77, y: 16.34), CGPoint(x: 3.12, y: 14.75), CGPoint(x: 0.57, y: 13.96), CGPoint(x: 0.57, y: 10.04), CGPoint(x: 3.12, y: 9.25), CGPoint(x: 3.77, y: 7.66), CGPoint(x: 2.53, y: 5.3), CGPoint(x: 5.3, y: 2.53), CGPoint(x: 7.66, y: 3.77), CGPoint(x: 9.25, y: 3.12), CGPoint(x: 10.04, y: 0.57), CGPoint(x: 13.96, y: 0.57), CGPoint(x: 14.75, y: 3.12), CGPoint(x: 16.34, y: 3.77), CGPoint(x: 18.7, y: 2.53), CGPoint(x: 21.47, y: 5.3), CGPoint(x: 20.23, y: 7.66)],
        [CGPoint(x: 18.2, y: 12), CGPoint(x: 18.15, y: 12.81), CGPoint(x: 17.99, y: 13.6), CGPoint(x: 17.73, y: 14.37), CGPoint(x: 17.37, y: 15.1), CGPoint(x: 16.92, y: 15.77), CGPoint(x: 16.38, y: 16.38), CGPoint(x: 15.77, y: 16.92), CGPoint(x: 15.1, y: 17.37), CGPoint(x: 14.37, y: 17.73), CGPoint(x: 13.6, y: 17.99), CGPoint(x: 12.81, y: 18.15), CGPoint(x: 12, y: 18.2), CGPoint(x: 11.19, y: 18.15), CGPoint(x: 10.4, y: 17.99), CGPoint(x: 9.63, y: 17.73), CGPoint(x: 8.9, y: 17.37), CGPoint(x: 8.23, y: 16.92), CGPoint(x: 7.62, y: 16.38), CGPoint(x: 7.08, y: 15.77), CGPoint(x: 6.63, y: 15.1), CGPoint(x: 6.27, y: 14.37), CGPoint(x: 6.01, y: 13.6), CGPoint(x: 5.85, y: 12.81), CGPoint(x: 5.8, y: 12), CGPoint(x: 5.85, y: 11.19), CGPoint(x: 6.01, y: 10.4), CGPoint(x: 6.27, y: 9.63), CGPoint(x: 6.63, y: 8.9), CGPoint(x: 7.08, y: 8.23), CGPoint(x: 7.62, y: 7.62), CGPoint(x: 8.23, y: 7.08), CGPoint(x: 8.9, y: 6.63), CGPoint(x: 9.63, y: 6.27), CGPoint(x: 10.4, y: 6.01), CGPoint(x: 11.19, y: 5.85), CGPoint(x: 12, y: 5.8), CGPoint(x: 12.81, y: 5.85), CGPoint(x: 13.6, y: 6.01), CGPoint(x: 14.37, y: 6.27), CGPoint(x: 15.1, y: 6.63), CGPoint(x: 15.77, y: 7.08), CGPoint(x: 16.38, y: 7.62), CGPoint(x: 16.92, y: 8.23), CGPoint(x: 17.37, y: 8.9), CGPoint(x: 17.73, y: 9.63), CGPoint(x: 17.99, y: 10.4), CGPoint(x: 18.15, y: 11.19)],
        [CGPoint(x: 15.6, y: 12), CGPoint(x: 15.57, y: 12.47), CGPoint(x: 15.48, y: 12.93), CGPoint(x: 15.33, y: 13.38), CGPoint(x: 15.12, y: 13.8), CGPoint(x: 14.86, y: 14.19), CGPoint(x: 14.55, y: 14.55), CGPoint(x: 14.19, y: 14.86), CGPoint(x: 13.8, y: 15.12), CGPoint(x: 13.38, y: 15.33), CGPoint(x: 12.93, y: 15.48), CGPoint(x: 12.47, y: 15.57), CGPoint(x: 12, y: 15.6), CGPoint(x: 11.53, y: 15.57), CGPoint(x: 11.07, y: 15.48), CGPoint(x: 10.62, y: 15.33), CGPoint(x: 10.2, y: 15.12), CGPoint(x: 9.81, y: 14.86), CGPoint(x: 9.45, y: 14.55), CGPoint(x: 9.14, y: 14.19), CGPoint(x: 8.88, y: 13.8), CGPoint(x: 8.67, y: 13.38), CGPoint(x: 8.52, y: 12.93), CGPoint(x: 8.43, y: 12.47), CGPoint(x: 8.4, y: 12), CGPoint(x: 8.43, y: 11.53), CGPoint(x: 8.52, y: 11.07), CGPoint(x: 8.67, y: 10.62), CGPoint(x: 8.88, y: 10.2), CGPoint(x: 9.14, y: 9.81), CGPoint(x: 9.45, y: 9.45), CGPoint(x: 9.81, y: 9.14), CGPoint(x: 10.2, y: 8.88), CGPoint(x: 10.62, y: 8.67), CGPoint(x: 11.07, y: 8.52), CGPoint(x: 11.53, y: 8.43), CGPoint(x: 12, y: 8.4), CGPoint(x: 12.47, y: 8.43), CGPoint(x: 12.93, y: 8.52), CGPoint(x: 13.38, y: 8.67), CGPoint(x: 13.8, y: 8.88), CGPoint(x: 14.19, y: 9.14), CGPoint(x: 14.55, y: 9.45), CGPoint(x: 14.86, y: 9.81), CGPoint(x: 15.12, y: 10.2), CGPoint(x: 15.33, y: 10.62), CGPoint(x: 15.48, y: 11.07), CGPoint(x: 15.57, y: 11.53)],
        [CGPoint(x: 14, y: 12), CGPoint(x: 13.98, y: 12.26), CGPoint(x: 13.93, y: 12.52), CGPoint(x: 13.85, y: 12.77), CGPoint(x: 13.73, y: 13), CGPoint(x: 13.59, y: 13.22), CGPoint(x: 13.41, y: 13.41), CGPoint(x: 13.22, y: 13.59), CGPoint(x: 13, y: 13.73), CGPoint(x: 12.77, y: 13.85), CGPoint(x: 12.52, y: 13.93), CGPoint(x: 12.26, y: 13.98), CGPoint(x: 12, y: 14), CGPoint(x: 11.74, y: 13.98), CGPoint(x: 11.48, y: 13.93), CGPoint(x: 11.23, y: 13.85), CGPoint(x: 11, y: 13.73), CGPoint(x: 10.78, y: 13.59), CGPoint(x: 10.59, y: 13.41), CGPoint(x: 10.41, y: 13.22), CGPoint(x: 10.27, y: 13), CGPoint(x: 10.15, y: 12.77), CGPoint(x: 10.07, y: 12.52), CGPoint(x: 10.02, y: 12.26), CGPoint(x: 10, y: 12), CGPoint(x: 10.02, y: 11.74), CGPoint(x: 10.07, y: 11.48), CGPoint(x: 10.15, y: 11.23), CGPoint(x: 10.27, y: 11), CGPoint(x: 10.41, y: 10.78), CGPoint(x: 10.59, y: 10.59), CGPoint(x: 10.78, y: 10.41), CGPoint(x: 11, y: 10.27), CGPoint(x: 11.23, y: 10.15), CGPoint(x: 11.48, y: 10.07), CGPoint(x: 11.74, y: 10.02), CGPoint(x: 12, y: 10), CGPoint(x: 12.26, y: 10.02), CGPoint(x: 12.52, y: 10.07), CGPoint(x: 12.77, y: 10.15), CGPoint(x: 13, y: 10.27), CGPoint(x: 13.22, y: 10.41), CGPoint(x: 13.41, y: 10.59), CGPoint(x: 13.59, y: 10.78), CGPoint(x: 13.73, y: 11), CGPoint(x: 13.85, y: 11.23), CGPoint(x: 13.93, y: 11.48), CGPoint(x: 13.98, y: 11.74)]
    ]
}
