// The atlas baked by scripts/build-assets.mjs: polygons already triangulated, in the web map's
// 2000 x 990 projected units (Miller, wrapping east to west).
import Foundation
import simd

struct MapData: Decodable {
    struct Shape: Decodable { let rings: [[Float]]; let tris: [Float] }
    struct Region: Decodable { let id: String; let x, y, size: Float; let rings: [[Float]]; let tris: [Float] }
    struct Sea: Decodable { let id, name: String; let x, y: Float; let rings: [[Float]]; let tris: [Float] }
    struct Barrier: Decodable { let a, b, name: String; let lines: [[Float]]; let marks: [[Float]] }
    struct Canal: Decodable { let id, name: String; let x, y: Float }

    let w, h: Float
    let regions: [Region]
    let seas: [Sea]
    let barriers: [Barrier]
    let canals: [Canal]
    let wild, lakes: Shape
    let rivers, graticule: [[Float]]

    static let shared: MapData = {
        let url = Bundle.main.url(forResource: "map", withExtension: "json")!
        return try! JSONDecoder().decode(MapData.self, from: Data(contentsOf: url))
    }()

    func anchor(_ id: String) -> SIMD2<Float>? {
        if let r = regions.first(where: { $0.id == id }) { return [r.x, r.y] }
        if let s = seas.first(where: { $0.id == id }) { return [s.x, s.y] }
        return nil
    }

    /// The copy of `x` closest to `reference` on the wrapping world.
    func nearest(_ x: Float, to reference: Float) -> Float { x - ((x - reference) / w).rounded() * w }

    private static func contains(_ p: SIMD2<Float>, _ rings: [[Float]]) -> Bool {
        var inside = false
        for r in rings {
            let n = r.count / 2
            var j = n - 1
            for i in 0..<n {
                let xi = r[i * 2], yi = r[i * 2 + 1], xj = r[j * 2], yj = r[j * 2 + 1]
                if (yi > p.y) != (yj > p.y), p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi { inside.toggle() }
                j = i
            }
        }
        return inside
    }

    /// Which territory or sea zone is under `p`. `slop` is a finger radius in map units, so tiny islands stay tappable.
    func location(at point: SIMD2<Float>, slop: Float) -> String? {
        let p = SIMD2<Float>(point.x - (point.x / w).rounded(.down) * w, point.y)
        for r in regions where r.size < 9 && simd_distance(p, [nearest(r.x, to: p.x), r.y]) < max(slop, r.size) { return r.id }
        if let r = regions.first(where: { Self.contains(p, $0.rings) }) { return r.id }
        if Self.contains(p, wild.rings) { return nil }
        return seas.first(where: { Self.contains(p, $0.rings) })?.id
    }
}
