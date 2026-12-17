// Everything on the map that keeps a constant size on screen: names, industry and victory markers, unit
// pieces, move arrows. Rebuilt only when the game changes or the zoom crosses a step; panning is free.
import simd
import UIKit

struct Sprite {
    var anchor: SIMD2<Float>   // map units
    var offset: SIMD2<Float>   // points from the anchor to the top-left corner
    var size: SIMD2<Float>     // points
    var uv0: SIMD2<Float>
    var uv1: SIMD2<Float>
    var tint: SIMD4<Float> = .one
}

struct OverlayResult {
    var sprites: [Sprite] = []
    var arrows: [Segment] = []
    var casings: [Segment] = []
    /// Tappable unit clusters, relative to their map anchor.
    var hits: [(loc: String, anchor: SIMD2<Float>, min: SIMD2<Float>, max: SIMD2<Float>)] = []
    /// Number badges on the land-to-transport and transport-to-land legs: tapping one lists the units that moved.
    var badges: [(at: SIMD2<Float>, owner: String, from: String, to: String, cargo: [String: Int], aboard: [String: Int])] = []
}

struct MapOverlay {
    let map: MapData
    let rules: Rules
    let atlas: SpriteAtlas
    /// Line style indices for arrows, by power id, plus "plan".
    let arrowStyle: [String: UInt32]

    private static let ink = UIColor(red: 0.18, green: 0.13, blue: 0.07, alpha: 1)
    private static let parchment = UIColor(red: 0.96, green: 0.92, blue: 0.78, alpha: 1)
    private static let order = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"]
    private static let abbr = ["J": "JP", "B": "UK", "G": "DE", "A": "US", "R": "SU"]
    nonisolated(unsafe) private static var images: [String: UIImage] = [:]

    private func color(_ owner: String) -> UIColor {
        UIColor(hex: rules.powers.first { $0.id == owner }?.color ?? "#9a8f6c")
    }

    private func serif(_ size: CGFloat, _ weight: UIFont.Weight, italic: Bool = false) -> UIFont {
        var d = UIFont.systemFont(ofSize: size, weight: weight).fontDescriptor.withDesign(.serif)!
        if italic { d = d.withSymbolicTraits(.traitItalic) ?? d }
        return UIFont(descriptor: d, size: size)
    }

    private func sprite(_ e: SpriteAtlas.Entry, at anchor: SIMD2<Float>, dx: Float = 0, dy: Float = 0, alpha: Float = 1) -> Sprite {
        Sprite(anchor: anchor, offset: [dx - e.size.x / 2, dy - e.size.y / 2], size: e.size, uv0: e.uv0, uv1: e.uv1, tint: [alpha, alpha, alpha, alpha])
    }

    // MARK: - Drawing primitives

    private func text(_ s: String, font: UIFont, fill: UIColor, halo: UIColor?, tracking: CGFloat = 0) -> SpriteAtlas.Entry {
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: fill, .kern: tracking]
        let size = (s as NSString).size(withAttributes: attrs)
        return atlas.entry("t|\(s)|\(font.pointSize)|\(fill.hashValue)|\(halo?.hashValue ?? 0)|\(font.fontName)", size: CGSize(width: size.width + 6, height: size.height + 4)) { ctx in
            if let halo {
                ctx.setLineJoin(.round)
                (s as NSString).draw(at: CGPoint(x: 3, y: 2), withAttributes: [.font: font, .kern: tracking, .strokeColor: halo, .strokeWidth: 3.0 / font.pointSize * 100])
            }
            (s as NSString).draw(at: CGPoint(x: 3, y: 2), withAttributes: attrs)
        }
    }

    private func centered(_ s: String, in r: CGRect, size: CGFloat, weight: UIFont.Weight, color: UIColor) {
        let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color]
        let sz = (s as NSString).size(withAttributes: attrs)
        (s as NSString).draw(at: CGPoint(x: r.midX - sz.width / 2, y: r.midY - sz.height / 2), withAttributes: attrs)
    }

    private func badge(_ s: String, diameter: CGFloat, fill: UIColor, textColor: UIColor, stroke: UIColor) -> SpriteAtlas.Entry {
        let w = max(diameter, CGFloat(s.count) * diameter * 0.34 + diameter * 0.55)
        return atlas.entry("b|\(s)|\(diameter)|\(fill.hashValue)|\(stroke.hashValue)", size: CGSize(width: w + 2, height: diameter + 2)) { _ in
            let p = UIBezierPath(roundedRect: CGRect(x: 1, y: 1, width: w, height: diameter), cornerRadius: diameter / 2)
            fill.setFill(); p.fill(); stroke.setStroke(); p.lineWidth = 1.2; p.stroke()
            centered(s, in: CGRect(x: 1, y: 1, width: w, height: diameter), size: diameter * 0.66, weight: .bold, color: textColor)
        }
    }

    private func production(_ n: Int, radius r: CGFloat) -> SpriteAtlas.Entry {
        atlas.entry("hex|\(n)|\(r)", size: CGSize(width: r * 2 + 2, height: r * 2 + 2)) { _ in
            let p = UIBezierPath()
            for i in 0..<6 {
                let a = CGFloat(i) / 6 * 2 * .pi - .pi / 2
                let pt = CGPoint(x: r + 1 + cos(a) * r, y: r + 1 + sin(a) * r)
                i == 0 ? p.move(to: pt) : p.addLine(to: pt)
            }
            p.close()
            Self.parchment.setFill(); p.fill(); Self.ink.setStroke(); p.lineWidth = 1; p.stroke()
            centered("\(n)", in: CGRect(x: 1, y: 1, width: r * 2, height: r * 2), size: r * 1.15, weight: .bold, color: Self.ink)
        }
    }

    /// A tower ringed in the capital power's colour (dashed ring while an enemy holds it), filled with its current holder.
    private func capitalMark(power: String, holder: String) -> SpriteAtlas.Entry {
        let lost = holder != power
        return atlas.entry("cap|\(power)|\(holder)", size: CGSize(width: 22, height: 22)) { _ in
            let c = CGPoint(x: 11, y: 11)
            let ring = UIBezierPath(arcCenter: c, radius: 9, startAngle: 0, endAngle: 2 * .pi, clockwise: true)
            Self.parchment.setFill(); ring.fill()
            color(power).setStroke(); ring.lineWidth = 2.2
            if lost { ring.setLineDash([3, 2], count: 2, phase: 0) }
            ring.stroke()
            let t = UIBezierPath()
            let pts: [(CGFloat, CGFloat)] = [(6.5, 15.5), (6.5, 10), (8.2, 10), (8.2, 7.8), (9.6, 7.8), (9.6, 10), (12.4, 10), (12.4, 7.8), (13.8, 7.8), (13.8, 10), (15.5, 10), (15.5, 15.5)]
            for (i, p) in pts.enumerated() { i == 0 ? t.move(to: CGPoint(x: p.0, y: p.1)) : t.addLine(to: CGPoint(x: p.0, y: p.1)) }
            t.close()
            color(lost ? holder : power).setFill(); t.fill(); Self.ink.setStroke(); t.lineWidth = 0.6; t.stroke()
            let f = UIBezierPath(); f.move(to: CGPoint(x: 11, y: 7.6)); f.addLine(to: CGPoint(x: 11, y: 4)); f.addLine(to: CGPoint(x: 13.8, y: 4)); f.addLine(to: CGPoint(x: 12.8, y: 5.4)); f.addLine(to: CGPoint(x: 13.8, y: 6.6)); f.addLine(to: CGPoint(x: 11, y: 6.6))
            Self.ink.setStroke(); f.lineWidth = 0.7; f.stroke()
        }
    }

    private func star(owner: String, radius r: CGFloat) -> SpriteAtlas.Entry {
        atlas.entry("vp|\(owner)|\(r)", size: CGSize(width: r * 2 + 4, height: r * 2 + 4)) { _ in
            let c = CGPoint(x: r + 2, y: r + 2)
            let disc = UIBezierPath(arcCenter: c, radius: r, startAngle: 0, endAngle: 2 * .pi, clockwise: true)
            UIColor(red: 0.16, green: 0.12, blue: 0.07, alpha: 1).setFill(); disc.fill()
            color(owner).setStroke(); disc.lineWidth = 2; disc.stroke()
            let s = UIBezierPath()
            for i in 0..<10 {
                let a = CGFloat(i) / 10 * 2 * .pi - .pi / 2, rr = i % 2 == 0 ? r * 0.72 : r * 0.3
                let pt = CGPoint(x: c.x + cos(a) * rr, y: c.y + sin(a) * rr)
                i == 0 ? s.move(to: pt) : s.addLine(to: pt)
            }
            s.close()
            UIColor(red: 0.95, green: 0.78, blue: 0.32, alpha: 1).setFill(); s.fill()
        }
    }

    private func facility(_ txt: String, hurt: Bool) -> SpriteAtlas.Entry {
        let w = 20 + CGFloat(txt.count) * 6.2
        return atlas.entry("fac|\(txt)|\(hurt)", size: CGSize(width: w + 2, height: 17)) { ctx in
            let r = UIBezierPath(roundedRect: CGRect(x: 1, y: 1, width: w, height: 15), cornerRadius: 4)
            (hurt ? UIColor(red: 0.55, green: 0.12, blue: 0.1, alpha: 1) : UIColor(red: 0.2, green: 0.17, blue: 0.13, alpha: 0.95)).setFill(); r.fill()
            UIColor(red: 0.84, green: 0.66, blue: 0.29, alpha: 1).setStroke(); r.lineWidth = 0.8; r.stroke()
            // factory silhouette
            let f = UIBezierPath()
            let pts: [(CGFloat, CGFloat)] = [(5, 13), (5, 7), (8.5, 9), (8.5, 7), (12, 9), (12, 3.5), (15, 3.5), (15, 13)]
            for (i, p) in pts.enumerated() { i == 0 ? f.move(to: CGPoint(x: p.0, y: p.1)) : f.addLine(to: CGPoint(x: p.0, y: p.1)) }
            f.close(); Self.parchment.setFill(); f.fill()
            centered(txt, in: CGRect(x: 15, y: 1, width: w - 16, height: 15), size: 10, weight: .bold, color: Self.parchment)
        }
    }

    private func flag(owner: String) -> SpriteAtlas.Entry {
        atlas.entry("flag|\(owner)", size: CGSize(width: 22, height: 22)) { _ in
            Self.ink.setFill(); UIRectFill(CGRect(x: 3, y: 2, width: 1.4, height: 18))
            let p = UIBezierPath()
            p.move(to: CGPoint(x: 4.4, y: 2.5)); p.addLine(to: CGPoint(x: 20, y: 2.5)); p.addLine(to: CGPoint(x: 17, y: 7.5))
            p.addLine(to: CGPoint(x: 20, y: 12.5)); p.addLine(to: CGPoint(x: 4.4, y: 12.5)); p.close()
            color(owner).setFill(); p.fill(); Self.ink.setStroke(); p.lineWidth = 0.7; p.stroke()
            centered(Self.abbr[owner] ?? owner, in: CGRect(x: 4.4, y: 2.5, width: 12.5, height: 10), size: 7, weight: .heavy, color: owner == "J" ? Self.ink : .white)
        }
    }

    private func pieceImage(_ owner: String, _ type: String) -> UIImage? {
        let name = "piece_\(owner)_\(type == "mobile_aa_gun" ? "aa_gun" : type)"
        if let i = Self.images[name] { return i }
        guard let url = Bundle.main.url(forResource: name, withExtension: "png"), let i = UIImage(contentsOfFile: url.path) else { return nil }
        Self.images[name] = i
        return i
    }

    /// A sculpted piece standing on a base in its owner's colour, with stack count and cargo.
    private func token(_ s: MapVM.Stack, size: CGFloat) -> SpriteAtlas.Entry {
        let w = size * 1.3, h = size * 1.08
        return atlas.entry("pc|\(s.owner)|\(s.type)|\(s.n)|\(s.cargo)|\(s.dmg > 0)|\(size)", size: CGSize(width: w, height: h)) { ctx in
            let base = UIBezierPath(ovalIn: CGRect(x: w * 0.08, y: h * 0.6, width: w * 0.84, height: h * 0.34))
            ctx.saveGState()
            ctx.setShadow(offset: CGSize(width: 0, height: 1.5), blur: 2, color: UIColor(white: 0, alpha: 0.45).cgColor)
            color(s.owner).setFill(); base.fill()
            ctx.restoreGState()
            Self.parchment.withAlphaComponent(0.85).setStroke(); base.lineWidth = 0.8; base.stroke()
            if let img = pieceImage(s.owner, s.type) {
                let box = CGSize(width: w * 0.92, height: h * 0.8)
                let k = min(box.width / img.size.width, box.height / img.size.height)
                let d = CGSize(width: img.size.width * k, height: img.size.height * k)
                img.draw(in: CGRect(x: (w - d.width) / 2, y: h * 0.82 - d.height, width: d.width, height: d.height))
            }
            if s.n > 1 {
                let d = max(11, size * 0.44), tw = max(d, CGFloat("\(s.n)".count) * d * 0.45 + d * 0.5)
                let r = CGRect(x: w - tw, y: 0, width: tw, height: d)
                let p = UIBezierPath(roundedRect: r, cornerRadius: d / 2)
                Self.parchment.setFill(); p.fill(); Self.ink.setStroke(); p.lineWidth = 0.8; p.stroke()
                centered("\(s.n)", in: r, size: d * 0.72, weight: .heavy, color: Self.ink)
            }
            if s.cargo > 0 {
                let r = CGRect(x: 0, y: h - 11, width: 17, height: 10)
                Self.ink.withAlphaComponent(0.9).setFill(); UIBezierPath(roundedRect: r, cornerRadius: 3).fill()
                centered("+\(s.cargo)", in: r, size: 8, weight: .bold, color: Self.parchment)
            }
            if s.dmg > 0 {
                UIColor(red: 0.75, green: 0.16, blue: 0.12, alpha: 1).setFill()
                UIBezierPath(roundedRect: CGRect(x: w * 0.2, y: h - 2.6, width: w * 0.6, height: 2.6), cornerRadius: 1.3).fill()
            }
        }
    }

    private func total(owner: String, n: Int, size: CGFloat) -> SpriteAtlas.Entry {
        badge("\(n)", diameter: size, fill: color(owner), textColor: owner == "J" ? Self.ink : .white, stroke: Self.parchment)
    }

    // MARK: - Layout

    private struct Box { var x, y, w, h: Float; var own: String }
    private struct Cluster { var loc: String; var anchor: SIMD2<Float>; var x, y, w, h: Float; var items: [(SpriteAtlas.Entry, SIMD2<Float>)] }

    func build(_ vm: MapVM, scale: Float) -> OverlayResult {
        // A sprite drawn before the atlas filled up points at texels that later sprites overwrite (pieces and badges
        // came out sliced). Whenever a pass overflows, lay out again: first into the cleared atlas, then, if the scene
        // still does not fit, at a lower backing resolution (same point sizes).
        atlas.restoreQuality()
        var out = OverlayResult()
        for attempt in 0..<4 {
            if attempt >= 2 { atlas.shrink() }
            atlas.beginPass()
            out = assemble(vm, scale: scale)
            if !atlas.overflowed { break }
        }
        return out
    }

    private func assemble(_ vm: MapVM, scale: Float) -> OverlayResult {
        var out = OverlayResult()
        let detail = scale >= 1.05
        let tiny = scale < 0.42
        let occupied = Set(vm.stacks.map(\.loc))
        let facilities = Dictionary(uniqueKeysWithValues: vm.facilities.map { ($0.id, $0) })
        var obstacles: [Box] = []
        var placedLabels: [Box] = []
        var labelSprites: [Int] = []

        // sea names
        if scale >= 0.55 {
            for s in map.seas {
                let e = text(s.name, font: serif(min(13, max(9, CGFloat(scale) * 7)), .medium, italic: true), fill: UIColor(red: 0.18, green: 0.33, blue: 0.41, alpha: 0.9), halo: nil, tracking: 1)
                if e.size.x > 110 * scale && scale < 1.2 { continue }
                out.sprites.append(sprite(e, at: [s.x, s.y], dy: -8))
            }
        }

        // region names: biggest first, skip any that would collide
        for r in map.regions.sorted(by: { $0.size > $1.size }) {
            guard let reg = rules.regions[r.id] else { continue }
            let px = min(15, r.size * 1.9 / (Float(reg.name.count) * 0.55) * scale)
            if px < 8.2 { continue }
            let e = text(reg.name, font: serif(CGFloat((px * 2).rounded() / 2), .bold), fill: Self.ink, halo: Self.parchment.withAlphaComponent(0.85))
            let c = SIMD2<Float>(r.x, r.y) * scale
            let box = Box(x: c.x - e.size.x / 2, y: c.y - 13 - e.size.y, w: e.size.x, h: e.size.y, own: r.id)
            if placedLabels.contains(where: { overlap(box, $0, 0, scale) }) { continue }
            placedLabels.append(box)
            labelSprites.append(out.sprites.count)
            out.sprites.append(sprite(e, at: [r.x, r.y], dy: -13 - e.size.y / 2))
        }
        obstacles += placedLabels

        // industry, victory points, facilities and control flags
        for r in map.regions {
            guard let reg = rules.regions[r.id] else { continue }
            let at = SIMD2<Float>(r.x, r.y), owner = vm.owners[r.id] ?? "N"
            let rb: CGFloat = scale < 0.8 ? 6 : 8.5
            let showProd = scale >= 0.6 && reg.income > 0
            var row: [SpriteAtlas.Entry] = []
            if showProd { row.append(production(reg.income, radius: rb)) }
            if reg.vp > 0 { row.append(star(owner: owner, radius: tiny ? 5 : rb)) }
            if let f = facilities[r.id], scale >= 0.6 { row.append(facility(f.damage > 0 ? "\(f.capacity)/\(f.max)" : "\(f.max)", hurt: f.damage > 0)) }
            var x = -row.reduce(0) { $0 + $1.size.x } / 2
            let rowStart = x
            for e in row { out.sprites.append(sprite(e, at: at, dx: x + e.size.x / 2, dy: 2)); x += e.size.x }
            if !row.isEmpty { let c = at * scale; obstacles.append(Box(x: c.x + rowStart, y: c.y - 8, w: x - rowStart, h: 18, own: r.id)) }
            if scale >= 0.6, let cap = rules.capitals.first(where: { $0.region == r.id }) {
                out.sprites.append(sprite(capitalMark(power: cap.id, holder: owner), at: at, dx: -17, dy: -15))
            }
            if owner != "N" && !occupied.contains(r.id) && scale >= 0.6 {
                out.sprites.append(sprite(flag(owner: owner), at: at, dx: 0, dy: row.isEmpty ? 8 : 21))
            }
        }

        // unit clusters
        var byLoc: [String: [MapVM.Stack]] = [:]
        for s in vm.stacks { byLoc[s.loc, default: []].append(s) }
        let pieceSize = CGFloat(min(34, max(21, 17 + scale * 5)))
        func cluster(_ loc: String, _ anchor: SIMD2<Float>, _ entries: [SpriteAtlas.Entry], cols: Int, overlapX: Float) -> Cluster {
            var items: [(SpriteAtlas.Entry, SIMD2<Float>)] = []
            let rows = (entries.count + cols - 1) / cols
            var y: Float = 0, width: Float = 0
            for row in 0..<rows {
                let slice = entries[(row * cols)..<min(entries.count, (row + 1) * cols)]
                let rw = slice.reduce(0) { $0 + $1.size.x - overlapX } + overlapX
                var x = -rw / 2
                for e in slice { items.append((e, [x, y])); x += e.size.x - overlapX }
                y += (slice.first?.size.y ?? 0) + 1
                width = max(width, rw)
            }
            let c = anchor * scale
            return Cluster(loc: loc, anchor: anchor, x: c.x - width / 2, y: c.y + (detail ? 14 : 10), w: width, h: y, items: items)
        }

        var clusters: [(Cluster, Cluster?)] = []
        for loc in byLoc.keys.sorted() {
            guard let anchor = map.anchor(loc) else { continue }
            let stacks = byLoc[loc]!.sorted { ($0.owner, Self.order.firstIndex(of: $0.type) ?? 0) < ($1.owner, Self.order.firstIndex(of: $1.type) ?? 0) }
            var totals: [String: Int] = [:]
            for s in stacks { totals[s.owner, default: 0] += s.n }
            let pills = totals.keys.sorted().map { total(owner: $0, n: totals[$0]!, size: tiny ? 12 : 17) }
            let compact = cluster(loc, anchor, pills, cols: 3, overlapX: tiny ? 2 : 0)
            if detail {
                let pieces = stacks.map { token($0, size: pieceSize) }
                clusters.append((cluster(loc, anchor, pieces, cols: pieces.count > 6 ? 4 : 3, overlapX: 4), compact))
            } else {
                clusters.append((compact, nil))
            }
        }
        clusters.sort { $0.0.w * $0.0.h > $1.0.w * $1.0.h }

        var taken: [Box] = []
        func hits(_ x: Float, _ y: Float, _ c: Cluster) -> Bool {
            let b = Box(x: x, y: y, w: c.w, h: c.h, own: c.loc)
            return obstacles.contains { $0.own != c.loc && overlap(b, $0, 1, scale) } || taken.contains { overlap(b, $0, detail ? 3 : 1, scale) }
        }
        for (first, alt) in clusters {
            var c = first
            if let alt, hits(c.x, c.y, c) { c = alt }
            if hits(c.x, c.y, c) {
                search: for ring in 1...2 {
                    for a in 0..<16 {
                        let ang = Float(a) / 16 * 2 * .pi + .pi / 2
                        let x = c.x + cos(ang) * (c.w * 0.5 + Float(ring) * 12), y = c.y + sin(ang) * (c.h * 0.5 + Float(ring) * 10)
                        if !hits(x, y, c) { c.x = x; c.y = y; break search }
                    }
                }
            }
            taken.append(Box(x: c.x, y: c.y, w: c.w, h: c.h, own: c.loc))
            let base = c.anchor * scale
            let origin = SIMD2<Float>(c.x + c.w / 2, c.y) - base
            for (e, p) in c.items {
                out.sprites.append(Sprite(anchor: c.anchor, offset: origin + p, size: e.size, uv0: e.uv0, uv1: e.uv1))
            }
            out.hits.append((c.loc, c.anchor, [origin.x - c.w / 2, origin.y], [origin.x + c.w / 2, origin.y + c.h]))
        }

        // Zoomed out, a name that armies would cover is left off: half a word reads worse than none.
        if scale < 1.05 {
            let covered = zip(placedLabels, labelSprites).filter { label, _ in
                taken.contains { overlap(label, $0, -3, scale) }
            }
            for (_, i) in covered.reversed() { out.sprites.remove(at: i) }
        }

        // canals and mountain barriers
        for canal in map.canals where scale >= 0.55 {
            let st = vm.canals.first { $0.id == canal.id }
            let open = st?.open ?? false
            let e = badge(open ? "⇋" : "✕", diameter: 15, fill: Self.parchment, textColor: Self.ink, stroke: open ? color(st?.owner ?? "N") : .gray)
            out.sprites.append(sprite(e, at: [canal.x, canal.y]))
        }
        if vm.barriersOn {
            let peak = atlas.entry("peak", size: CGSize(width: 14, height: 11)) { _ in
                let p = UIBezierPath()
                for (i, pt) in [(1.0, 9.0), (5.0, 2.0), (7.5, 5.5), (9.5, 3.0), (13.0, 9.0)].enumerated() {
                    i == 0 ? p.move(to: CGPoint(x: pt.0, y: pt.1)) : p.addLine(to: CGPoint(x: pt.0, y: pt.1))
                }
                p.close()
                UIColor(red: 0.55, green: 0.45, blue: 0.3, alpha: 1).setFill(); p.fill(); Self.ink.setStroke(); p.lineWidth = 0.7; p.stroke()
            }
            for b in map.barriers {
                var last: SIMD2<Float>?
                for m in b.marks {
                    let p = SIMD2<Float>(m[0], m[1])
                    if let l = last, simd_distance(l, p) * scale < 13 { continue }
                    last = p
                    out.sprites.append(sprite(peak, at: p))
                }
            }
        }

        arrows(vm, scale: scale, into: &out)

        for id in vm.warn { if let a = map.anchor(id) { out.sprites.append(sprite(badge("✈!", diameter: 17, fill: UIColor(red: 0.75, green: 0.16, blue: 0.12, alpha: 1), textColor: .white, stroke: .white), at: a, dx: -14, dy: -14)) } }
        for (id, c) in vm.costs.sorted(by: { $0.key < $1.key }) { if let a = map.anchor(id) { out.sprites.append(sprite(badge("\(c)", diameter: 15, fill: UIColor(red: 0.85, green: 0.54, blue: 0.07, alpha: 1), textColor: .white, stroke: Self.parchment), at: a, dx: 14, dy: -14)) } }

        // cartouche
        let title = text("THE IRON TIDE", font: serif(min(34, max(8, CGFloat(scale) * 19)), .bold), fill: Self.ink, halo: nil, tracking: 2)
        out.sprites.append(sprite(title, at: [map.w - 190, map.h - 52], alpha: 0.8))
        return out
    }

    /// Boxes on opposite edges of the map are neighbours, so `b` is first moved to its copy nearest `a`.
    private func overlap(_ a: Box, _ other: Box, _ pad: Float, _ scale: Float) -> Bool {
        var b = other
        let width = map.w * scale
        b.x -= ((b.x + b.w / 2 - a.x - a.w / 2) / width).rounded() * width
        return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y
    }

    private func arrows(_ vm: MapVM, scale: Float, into out: inout OverlayResult) {
        for (i, a) in vm.arrows.enumerated() {
            guard let p = map.anchor(a.from), var q = map.anchor(a.to), let style = arrowStyle[a.plan ? "plan" : ownerKey(a.color)] else { continue }
            q.x = map.nearest(q.x, to: p.x)   // the short way round the world
            let d = q - p, len = max(simd_length(d), 1)
            let off = (len * scale < 90 ? max(42, min(140, 60 / scale)) : min(60, len * 0.22)) * (i % 2 == 0 ? 1 : -1)   // short hops (land to the transport beside it) still bow out enough to show
            let c = (p + q) / 2 + SIMD2<Float>(-d.y, d.x) / len * off
            let end = q - d * min(0.3, 12 / (len * scale))
            func at(_ t: Float) -> SIMD2<Float> { let u = 1 - t; return u * u * p + 2 * u * t * c + t * t * end }
            var prev = p, dist: Float = 0
            var segs: [Segment] = []
            for k in 1...24 {
                let n = at(Float(k) / 24)
                segs.append(Segment(a: prev, b: n, dist: dist, style: style))
                dist += simd_distance(prev, n); prev = n
            }
            let dir = simd_normalize(end - at(0.92))
            let head = 10 / scale
            for sign: Float in [-1, 1] {
                let n = SIMD2<Float>(-dir.y, dir.x) * sign
                segs.append(Segment(a: end, b: end - dir * head + n * head * 0.55, dist: 0, style: style))
            }
            // a dark casing under the line, drawn first, so arrows stand out on any terrain
            if let casing = arrowStyle["casing"] { out.casings += segs.map { Segment(a: $0.a, b: $0.b, dist: 0, style: casing) } }
            out.arrows += segs
            let mid = 0.25 * p + 0.5 * c + 0.25 * q
            out.sprites.append(sprite(badge("\(a.n)", diameter: a.cargo == nil ? 15 : 19, fill: Self.parchment, textColor: Self.ink, stroke: Self.ink), at: mid))
            if let cargo = a.cargo { out.badges.append((at: mid, owner: a.owner ?? ownerKey(a.color), from: a.from, to: a.to, cargo: cargo, aboard: a.aboard ?? [:])) }
        }
    }

    private func ownerKey(_ color: String) -> String { rules.powers.first { $0.color == color }?.id ?? "plan" }
}

extension UIColor {
    convenience init(hex: String) {
        let v = UInt32(hex.dropFirst(), radix: 16) ?? 0x999999
        self.init(red: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }
    var rgba: SIMD4<Float> {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: &a)
        return [Float(r), Float(g), Float(b), Float(a)]
    }
}
