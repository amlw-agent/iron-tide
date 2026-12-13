import SwiftUI
import UIKit

/// The game's currency mark (cog-coin), drawn from the shared design tokens (Tokens.currencyPolys).
/// Used inline in text: `Text("\(n)\(Coin.glyph)")`. It is a template image, so it takes the text colour.
enum Coin {
    static let glyph: Image = {
        let size = CGSize(width: 14, height: 14)
        let fmt = UIGraphicsImageRendererFormat(); fmt.scale = 3
        let img = UIGraphicsImageRenderer(size: size, format: fmt).image { ctx in
            let k = size.width / Tokens.currencyBox
            let path = UIBezierPath()
            for poly in Tokens.currencyPolys {
                guard let first = poly.first else { continue }
                path.move(to: CGPoint(x: first.x * k, y: first.y * k))
                for p in poly.dropFirst() { path.addLine(to: CGPoint(x: p.x * k, y: p.y * k)) }
                path.close()
            }
            path.usesEvenOddFillRule = true
            UIColor.black.setFill()
            path.fill()
        }
        return Image(uiImage: img.withRenderingMode(.alwaysTemplate))
    }()
}
