// Labels, markers and unit pieces are drawn once with CoreGraphics into one texture and then stamped by
// Metal as instanced quads, so a full board costs a single draw call however far you pan or zoom.
import Metal
import UIKit

final class SpriteAtlas {
    struct Entry { let uv0: SIMD2<Float>; let uv1: SIMD2<Float>; let size: SIMD2<Float> }

    let texture: MTLTexture
    private(set) var displayScale: CGFloat
    private let side: Int
    private var cache: [String: Entry] = [:]
    private var x = 1, y = 1, rowHeight = 0
    /// Set when the atlas filled up and was cleared: sprites built before that must be rebuilt.
    private(set) var overflowed = false

    init(device: MTLDevice, displayScale: CGFloat) {
        side = 2048
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: side, height: side, mipmapped: false)
        d.usage = .shaderRead
        texture = device.makeTexture(descriptor: d)!
        self.displayScale = displayScale
    }

    func reset(displayScale: CGFloat? = nil) {
        if let displayScale { self.displayScale = displayScale }
        cache.removeAll(); x = 1; y = 1; rowHeight = 0
    }

    func beginPass() { overflowed = false }

    func entry(_ key: String, size: CGSize, draw: (CGContext) -> Void) -> Entry {
        if let e = cache[key] { return e }
        // A sprite wider than the texture would write past its edge and show up as clipped fragments; shrink it to fit.
        let limit = CGFloat(side - 4)
        let fit = min(1, limit / max(size.width * displayScale, 1), limit / max(size.height * displayScale, 1))
        let size = fit < 1 ? CGSize(width: size.width * fit, height: size.height * fit) : size
        let w = max(1, Int((size.width * displayScale).rounded(.up))), h = max(1, Int((size.height * displayScale).rounded(.up)))
        if x + w + 1 > side { x = 1; y += rowHeight + 1; rowHeight = 0 }
        if y + h + 1 > side { reset(); overflowed = true }

        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        bytes.withUnsafeMutableBytes { buf in
            let info = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: info)!
            ctx.translateBy(x: 0, y: CGFloat(h))
            ctx.scaleBy(x: displayScale, y: -displayScale)
            UIGraphicsPushContext(ctx)
            draw(ctx)
            UIGraphicsPopContext()
        }
        texture.replace(region: MTLRegionMake2D(x, y, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: w * 4)
        let s = Float(side)
        let e = Entry(uv0: [Float(x) / s, Float(y) / s], uv1: [Float(x + w) / s, Float(y + h) / s],
                      size: [Float(w) / Float(displayScale), Float(h) / Float(displayScale)])
        cache[key] = e
        x += w + 1
        rowHeight = max(rowHeight, h)
        return e
    }
}
