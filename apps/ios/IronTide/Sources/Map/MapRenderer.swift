// Metal renderer for the atlas. Geometry is uploaded once; a game change only rewrites two small style
// tables and the sprite list, and the view redraws only when something moved.
import MetalKit
import simd

struct Uniforms { var viewport: SIMD2<Float>; var offset: SIMD2<Float>; var scale: Float; var pixel: Float; var world: SIMD2<Float> }
struct FillVertex { var pos: SIMD2<Float>; var style: UInt32; var pad: UInt32 = 0 }
struct FillStyle { var base: SIMD4<Float> = .zero; var tint: SIMD4<Float> = .zero; var wash: SIMD4<Float> = .zero }
struct Segment { var a: SIMD2<Float>; var b: SIMD2<Float>; var dist: Float; var style: UInt32 }
struct LineStyle { var color: SIMD4<Float> = .zero; var width: Float = 0; var dash: Float = 0; var gap: Float = 0; var layer: Float = 0 }

/// Where the map is on screen: `screen = map * scale + offset`, in points.
struct Camera: Equatable { var scale: Float = 0; var offset: SIMD2<Float> = .zero }

/// The world is a cylinder: its copies repeat east and west, each `world * scale` points wide.
extension Camera {
    /// The same picture, with the offset kept within one world width so it never grows while you keep scrolling.
    func wrapped(world: Float) -> Camera {
        let width = world * scale
        guard width > 0 else { return self }
        var c = self
        c.offset.x = offset.x.truncatingRemainder(dividingBy: width)
        if c.offset.x > 0 { c.offset.x -= width }
        return c
    }

    /// The x offsets, in points, of the copies of the world that come within `margin` points of a view this wide.
    func copies(world: Float, viewWidth: Float, margin: Float) -> [Float] {
        let width = world * scale
        guard width > 0 else { return [] }
        let first = Int(((-margin - offset.x) / width).rounded(.down)), last = Int(((viewWidth + margin - offset.x) / width).rounded(.down))
        return (first...max(first, last)).map { offset.x + Float($0) * width }
    }
}

@MainActor
final class MapRenderer: NSObject, MTKViewDelegate {
    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let fillPipe, linePipe, spritePipe, oceanPipe, shallowsPipe, paperPipe: MTLRenderPipelineState
    let map = MapData.shared
    private let rules: Rules

    private struct Mesh { let buffer: MTLBuffer; let count: Int }
    private var seaFill, wildFill, regionFill, lakeFill: Mesh!
    private var graticule, seaBorders, regionBorders, coast, rivers, barriers: Mesh!
    private var fillStyles: [FillStyle] = []
    private var lineStyles: [LineStyle] = []
    private var fillStyleBuffer, lineStyleBuffer: MTLBuffer!
    private var arrowStyle: [String: UInt32] = [:]
    private var relief: MTLTexture!
    private var shallows: MTLTexture!

    private(set) var atlas: SpriteAtlas
    private var spriteBuffer: MTLBuffer?
    private var spriteCount = 0
    private var arrowBuffer: MTLBuffer?
    private var arrowCount = 0
    private(set) var hits: [(loc: String, anchor: SIMD2<Float>, min: SIMD2<Float>, max: SIMD2<Float>)] = []
    private(set) var badges: [(at: SIMD2<Float>, owner: String, from: String, to: String, cargo: [String: Int], aboard: [String: Int])] = []

    private var vm: MapVM?
    private var overlayScale: Float = 0
    var camera = Camera()
    var viewSize: SIMD2<Float> = [1, 1]
    var displayScale: Float = 3

    private var R: Int { map.regions.count }
    private var S: Int { map.seas.count }

    init?(view: MTKView, rules: Rules) {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let url = Bundle.main.url(forResource: "Shaders", withExtension: "msl"),
              let source = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        let lib = try! device.makeLibrary(source: source, options: nil)
        self.device = device
        self.queue = queue
        self.rules = rules
        view.device = device
        view.colorPixelFormat = .bgra8Unorm
        view.sampleCount = 4

        func pipe(_ v: String, _ f: String, blend: Bool = true) -> MTLRenderPipelineState {
            let d = MTLRenderPipelineDescriptor()
            d.vertexFunction = lib.makeFunction(name: v)
            d.fragmentFunction = lib.makeFunction(name: f)
            d.rasterSampleCount = 4
            let c = d.colorAttachments[0]!
            c.pixelFormat = .bgra8Unorm
            c.isBlendingEnabled = blend
            c.sourceRGBBlendFactor = .one           // everything outputs premultiplied colour
            c.sourceAlphaBlendFactor = .one
            c.destinationRGBBlendFactor = .oneMinusSourceAlpha
            c.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            return try! device.makeRenderPipelineState(descriptor: d)
        }
        fillPipe = pipe("fill_vertex", "fill_fragment")
        linePipe = pipe("line_vertex", "line_fragment")
        spritePipe = pipe("sprite_vertex", "sprite_fragment")
        oceanPipe = pipe("quad_vertex", "ocean_fragment", blend: false)
        shallowsPipe = pipe("quad_vertex", "shallows_fragment")
        paperPipe = pipe("quad_vertex", "paper_fragment")
        atlas = SpriteAtlas(device: device, displayScale: 3)
        super.init()
        buildGeometry()
        buildStyles()
        loadTextures()
    }

    // MARK: - Static geometry

    private func buffer<T>(_ a: [T]) -> Mesh {
        let data = a.isEmpty ? device.makeBuffer(length: MemoryLayout<T>.stride)! : device.makeBuffer(bytes: a, length: MemoryLayout<T>.stride * a.count)!
        return Mesh(buffer: data, count: a.count)
    }

    private static func vertices(_ tris: [Float], _ style: Int) -> [FillVertex] {
        stride(from: 0, to: tris.count, by: 2).map { FillVertex(pos: [tris[$0], tris[$0 + 1]], style: UInt32(style)) }
    }

    /// `seamWidth`: leave out edges lying along x = 0 or x = seamWidth (the cut where a sea zone meets the map seam is not a border).
    private static func segments(_ lines: [[Float]], closed: Bool, _ style: Int, seamWidth: Float? = nil) -> [Segment] {
        var out: [Segment] = []
        for l in lines {
            let n = l.count / 2
            var dist: Float = 0
            for i in 0..<(closed ? n : max(0, n - 1)) {
                let j = (i + 1) % n
                let a = SIMD2<Float>(l[i * 2], l[i * 2 + 1]), b = SIMD2<Float>(l[j * 2], l[j * 2 + 1])
                if let w = seamWidth, (abs(a.x) < 0.15 && abs(b.x) < 0.15) || (abs(a.x - w) < 0.15 && abs(b.x - w) < 0.15) { continue }
                out.append(Segment(a: a, b: b, dist: dist, style: UInt32(style)))
                dist += simd_distance(a, b)
            }
        }
        return out
    }

    private func buildGeometry() {
        var regionVerts: [FillVertex] = [], regionSegs: [Segment] = [], seaVerts: [FillVertex] = [], seaSegs: [Segment] = []
        for (i, r) in map.regions.enumerated() { regionVerts += Self.vertices(r.tris, i); regionSegs += Self.segments(r.rings, closed: true, i) }
        for (i, s) in map.seas.enumerated() { seaVerts += Self.vertices(s.tris, R + i); seaSegs += Self.segments(s.rings, closed: true, R + i, seamWidth: map.w) }
        regionFill = buffer(regionVerts)
        regionBorders = buffer(regionSegs)
        seaFill = buffer(seaVerts)
        seaBorders = buffer(seaSegs)
        wildFill = buffer(Self.vertices(map.wild.tris, R + S))
        lakeFill = buffer(Self.vertices(map.lakes.tris, R + S + 1))
        let e = R + S   // first extra line style
        coast = buffer(Self.segments(map.wild.rings, closed: true, e) + Self.segments(map.lakes.rings, closed: true, e + 3))
        rivers = buffer(Self.segments(map.rivers, closed: false, e + 1))
        graticule = buffer(Self.segments(map.graticule, closed: false, e + 2))
        barriers = buffer(Self.segments(map.barriers.flatMap(\.lines), closed: false, e + 4))
    }

    private static let terrain: [String: String] = [
        "plains": "#dcd0ae", "island": "#dcd0ae", "forest": "#c9b998", "jungle": "#c2ad88", "desert": "#e6d8b0", "mountain": "#bdb4a2", "tundra": "#e0ddd2",
    ]
    private static func rgb(_ hex: String, _ a: Float = 1) -> SIMD4<Float> { var c = UIColor(hex: hex).rgba; c.w = a; return c }

    private func buildStyles() {
        fillStyles = Array(repeating: FillStyle(), count: R + S + 3)
        for (i, r) in map.regions.enumerated() { fillStyles[i].base = Self.rgb(Self.terrain[rules.regions[r.id]?.terrain ?? "plains"] ?? "#dcd0ae") }
        fillStyles[R + S].base = Self.rgb("#cbc2a3")
        fillStyles[R + S + 1].base = Self.rgb("#a3c1c8")
        fillStyles[R + S + 2].base = Self.rgb("#12303c", 0.28)

        lineStyles = Array(repeating: LineStyle(), count: R + S + 12)
        let e = R + S
        lineStyles[e] = LineStyle(color: Self.rgb("#8b7a58"), width: 0.6)
        lineStyles[e + 1] = LineStyle(color: Self.rgb("#7fa3ad"), width: 0.8)
        lineStyles[e + 2] = LineStyle(color: Self.rgb("#ffffff", 0.3), width: 0.6)
        lineStyles[e + 3] = LineStyle(color: Self.rgb("#7d9ea6"), width: 0.6)
        lineStyles[e + 4] = LineStyle(color: Self.rgb("#6b5636"), width: 2.4, dash: 7, gap: 3)
        for (i, p) in rules.powers.enumerated() {
            lineStyles[e + 5 + i] = LineStyle(color: Self.rgb(p.color, 1), width: Tokens.arrowWidth)
            arrowStyle[p.id] = UInt32(e + 5 + i)
        }
        lineStyles[e + 10] = LineStyle(color: Self.rgb("#e0951e"), width: Tokens.arrowWidth, dash: 9, gap: 6)
        lineStyles[e + 11] = LineStyle(color: Self.rgb(Tokens.arrowCasing, Tokens.arrowCasingAlpha), width: Tokens.arrowCasingWidth)
        arrowStyle["casing"] = UInt32(e + 11)
        arrowStyle["plan"] = UInt32(e + 10)
        fillStyleBuffer = device.makeBuffer(length: MemoryLayout<FillStyle>.stride * fillStyles.count)
        lineStyleBuffer = device.makeBuffer(length: MemoryLayout<LineStyle>.stride * lineStyles.count)
        restyle()
    }

    /// Rewrites owner tints and selection/target/battle highlighting.
    private func restyle() {
        let targets = Set(vm?.targets ?? []), sources = Set(vm?.sources ?? []), battles = Set(vm?.battles ?? [])
        let selected = vm?.selected, frozen = vm?.frozen ?? false
        for (i, r) in map.regions.enumerated() {
            let owner = vm?.owners[r.id] ?? "N"
            let color = rules.powers.first { $0.id == owner }?.color
            fillStyles[i].tint = color.map { Self.rgb($0, 0.4) } ?? .zero
            var line = color.map { LineStyle(color: Self.rgb($0, 0.95), width: 1.4) } ?? LineStyle(color: Self.rgb("#5d4e33", 0.75), width: 0.8, dash: 4, gap: 3)
            var wash = SIMD4<Float>.zero
            if targets.contains(r.id) { line = LineStyle(color: Self.rgb("#d98a12"), width: 3.4, dash: 8, gap: 4, layer: 1); wash = Self.rgb("#ffd36b", 0.28) }
            if sources.contains(r.id) { line = LineStyle(color: Self.rgb("#1f9c58"), width: 3.2, layer: 1) }
            if battles.contains(r.id) { line = LineStyle(color: Self.rgb("#c0392b"), width: 3.4, layer: 1); wash = Self.rgb("#c0392b", 0.18) }
            if selected == r.id { line = LineStyle(color: Self.rgb("#ffffff"), width: 3.2, layer: 1); wash = Self.rgb("#ffffff", 0.22) }
            fillStyles[i].wash = wash
            lineStyles[i] = line
        }
        for (i, s) in map.seas.enumerated() {
            let ice = frozen && ["arctic", "arctic_e", "arctic_w"].contains(s.id)
            var line = LineStyle(color: Self.rgb("#4d7a8a", 0.75), width: 0.8, dash: 2, gap: 5)
            var wash = ice ? Self.rgb("#ebf4fa", 0.8) : SIMD4<Float>.zero
            if targets.contains(s.id) { line = LineStyle(color: Self.rgb("#b9791a"), width: 2.4, dash: 6, gap: 4, layer: 1); wash = Self.rgb("#ffd36b", 0.34) }
            if sources.contains(s.id) { line = LineStyle(color: Self.rgb("#1f9c58"), width: 2.4, layer: 1) }
            if battles.contains(s.id) { line = LineStyle(color: Self.rgb("#c0392b"), width: 2.8, layer: 1); wash = Self.rgb("#c0392b", 0.16) }
            if selected == s.id { line = LineStyle(color: Self.rgb("#ffffff"), width: 2.2, layer: 1); wash = Self.rgb("#ffffff", 0.28) }
            fillStyles[R + i].base = .init(wash.x, wash.y, wash.z, wash.w)
            lineStyles[R + i] = line
        }
        fillStyles.withUnsafeBytes { fillStyleBuffer.contents().copyMemory(from: $0.baseAddress!, byteCount: $0.count) }
        lineStyles.withUnsafeBytes { lineStyleBuffer.contents().copyMemory(from: $0.baseAddress!, byteCount: $0.count) }
    }

    private func loadTextures() {
        let loader = MTKTextureLoader(device: device)
        let url = Bundle.main.url(forResource: "relief", withExtension: "jpg")!
        relief = try! loader.newTexture(URL: url, options: [.SRGB: false, .generateMipmaps: true])

        // coastal shallows: three soft strokes of every coastline, baked once
        let w = Int(map.w), h = Int(map.h)
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        ctx.translateBy(x: 0, y: CGFloat(h)); ctx.scaleBy(x: 1, y: -1)
        let path = CGMutablePath()
        for ring in map.regions.flatMap(\.rings) + map.wild.rings {
            let pts = stride(from: 0, to: ring.count, by: 2).map { CGPoint(x: CGFloat(ring[$0]), y: CGFloat(ring[$0 + 1])) }
            path.addLines(between: pts); path.closeSubpath()
        }
        ctx.setLineJoin(.round)
        // the coasts on both neighbouring copies too, so the shallows carry on across the seam
        for (width, gray) in [(28.0, 0.14), (14.0, 0.38), (6.0, 0.7)] {
            ctx.setLineWidth(width); ctx.setStrokeColor(gray: gray, alpha: 1)
            for dx in [-CGFloat(map.w), 0, CGFloat(map.w)] {
                ctx.saveGState(); ctx.translateBy(x: dx, y: 0); ctx.addPath(path); ctx.strokePath(); ctx.restoreGState()
            }
        }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: w, height: h, mipmapped: false)
        shallows = device.makeTexture(descriptor: d)
        shallows.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: ctx.data!, bytesPerRow: w)
    }

    // MARK: - State

    func update(_ new: MapVM) {
        guard new != vm else { return }
        vm = new
        restyle()
        rebuildOverlay()
    }

    func rebuildOverlay() {
        guard let vm, camera.scale > 0 else { return }
        overlayScale = camera.scale
        let overlay = MapOverlay(map: map, rules: rules, atlas: atlas, arrowStyle: arrowStyle)
        let out = overlay.build(vm, scale: overlayScale)
        spriteCount = out.sprites.count
        spriteBuffer = out.sprites.isEmpty ? nil : device.makeBuffer(bytes: out.sprites, length: MemoryLayout<Sprite>.stride * out.sprites.count)
        let allArrows = out.casings + out.arrows   // casings first, so every line sits on its dark outline
        arrowCount = allArrows.count
        arrowBuffer = allArrows.isEmpty ? nil : device.makeBuffer(bytes: allArrows, length: MemoryLayout<Segment>.stride * allArrows.count)
        hits = out.hits
        badges = out.badges
    }

    /// Re-lay out labels and pieces once the zoom has drifted far enough from the last layout.
    func rebuildIfZoomed(tolerance: Float = 1.14) {
        if overlayScale == 0 || camera.scale / overlayScale > tolerance || overlayScale / camera.scale > tolerance { rebuildOverlay() }
    }

    func setDisplayScale(_ s: CGFloat) {
        guard Float(s) != displayScale || atlas.displayScale != s else { return }
        displayScale = Float(s)
        atlas.reset(displayScale: s)
        rebuildOverlay()
    }

    // MARK: - Drawing

    nonisolated func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        guard camera.scale > 0, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
              let cmd = queue.makeCommandBuffer() else { return }
        pass.colorAttachments[0].loadAction = .dontCare
        guard let enc = cmd.makeRenderCommandEncoder(descriptor: pass) else { return }
        encode(enc)
        enc.endEncoding()
        cmd.present(drawable)
        cmd.commit()
    }

    /// Draws one frame into a new image without a view, at `viewSize` points and `displayScale`.
    func snapshot() -> CGImage? {
        let w = Int(viewSize.x * displayScale), h = Int(viewSize.y * displayScale)
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: w, height: h, mipmapped: false)
        d.usage = .renderTarget
        d.storageMode = .shared
        guard let target = device.makeTexture(descriptor: d) else { return nil }
        d.textureType = .type2DMultisample
        d.sampleCount = 4
        d.storageMode = .private
        guard let msaa = device.makeTexture(descriptor: d), let cmd = queue.makeCommandBuffer() else { return nil }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = msaa
        pass.colorAttachments[0].resolveTexture = target
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].storeAction = .multisampleResolve
        guard let enc = cmd.makeRenderCommandEncoder(descriptor: pass) else { return nil }
        encode(enc)
        enc.endEncoding()
        cmd.commit()
        cmd.waitUntilCompleted()
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        target.getBytes(&bytes, bytesPerRow: w * 4, from: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0)
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        return CGDataProvider(data: Data(bytes) as CFData).flatMap {
            CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: info, provider: $0, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
        }
    }

    private func encode(_ enc: MTLRenderCommandEncoder) {
        var u = Uniforms(viewport: viewSize, offset: camera.offset, scale: camera.scale, pixel: 1 / displayScale, world: [map.w, map.h])
        // Each pass is drawn once per visible copy before the next pass starts, so no copy paints over its neighbour.
        // Names and pieces overhang their anchors and arrows can reach half a world, so those look further out.
        func copies(_ margin: Float) -> [Float] { camera.copies(world: map.w, viewWidth: viewSize.x, margin: margin) }
        let ground = copies(16), markers = copies(240), reach = copies(map.w * camera.scale / 2)
        func repeated(_ offsets: [Float], _ draw: () -> Void) {
            for x in offsets {
                u.offset.x = x
                enc.setVertexBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
                draw()
            }
            u.offset = camera.offset
        }

        func quad(_ pipe: MTLRenderPipelineState, _ texture: MTLTexture? = nil) {
            enc.setRenderPipelineState(pipe)
            enc.setVertexBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            if let texture { enc.setFragmentTexture(texture, index: 0) }
            enc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
        }
        func fill(_ mesh: Mesh, relief amount: Float = 0, shift: SIMD2<Float> = .zero, style override: MTLBuffer? = nil) {
            guard mesh.count > 0 else { return }
            var shift = shift, amount = amount
            enc.setRenderPipelineState(fillPipe)
            enc.setVertexBuffer(mesh.buffer, offset: 0, index: 0)
            enc.setVertexBytes(&shift, length: 8, index: 2)
            enc.setFragmentBuffer(override ?? fillStyleBuffer, offset: 0, index: 0)
            enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            enc.setFragmentBytes(&amount, length: 4, index: 2)
            enc.setFragmentTexture(relief, index: 0)
            repeated(ground) { enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: mesh.count) }
        }
        func lines(_ buffer: MTLBuffer, _ count: Int, layer: Float = 0, across: [Float]? = nil) {
            guard count > 0 else { return }
            var layer = layer
            enc.setRenderPipelineState(linePipe)
            enc.setVertexBuffer(buffer, offset: 0, index: 0)
            enc.setVertexBuffer(lineStyleBuffer, offset: 0, index: 2)
            enc.setVertexBytes(&layer, length: 4, index: 3)
            enc.setFragmentBuffer(lineStyleBuffer, offset: 0, index: 0)
            enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            repeated(across ?? ground) { enc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4, instanceCount: count) }
        }

        quad(oceanPipe)
        lines(graticule.buffer, graticule.count)
        quad(shallowsPipe, shallows)
        // land drop shadow: the same triangles in one flat colour, nudged south-east
        var shadow = [FillStyle](repeating: FillStyle(base: fillStyles[R + S + 2].base), count: 1)
        let shadowBuffer = device.makeBuffer(bytes: &shadow, length: MemoryLayout<FillStyle>.stride)
        for x in ground {
            u.offset.x = x
            fillShadow(enc, &u, shadowBuffer, [regionFill, wildFill])
        }
        u.offset = camera.offset
        fill(seaFill)
        lines(seaBorders.buffer, seaBorders.count, layer: 0)
        fill(wildFill, relief: 0.9)
        fill(regionFill, relief: 0.9)
        fill(lakeFill)
        lines(coast.buffer, coast.count)
        lines(rivers.buffer, rivers.count)
        lines(regionBorders.buffer, regionBorders.count, layer: 0)
        lines(seaBorders.buffer, seaBorders.count, layer: 1)
        lines(regionBorders.buffer, regionBorders.count, layer: 1)
        if vm?.barriersOn ?? true { lines(barriers.buffer, barriers.count) }
        quad(paperPipe)
        if let arrowBuffer { lines(arrowBuffer, arrowCount, across: reach) }
        if let spriteBuffer {
            enc.setRenderPipelineState(spritePipe)
            enc.setVertexBuffer(spriteBuffer, offset: 0, index: 0)
            enc.setFragmentTexture(atlas.texture, index: 0)
            // arrow counts sit mid-way along arrows, so sprites follow the arrows as far as they go
            repeated(reach.count > markers.count ? reach : markers) { enc.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4, instanceCount: spriteCount) }
        }
    }

    private var shadowFill: [ObjectIdentifier: MTLBuffer] = [:]
    /// Re-uses the land meshes with every vertex pointed at style 0 of a one-entry table.
    private func fillShadow(_ enc: MTLRenderCommandEncoder, _ u: inout Uniforms, _ style: MTLBuffer?, _ meshes: [Mesh?]) {
        var shift = SIMD2<Float>(1.2, 2), amount: Float = 0
        for mesh in meshes.compactMap({ $0 }) {
            let key = ObjectIdentifier(mesh.buffer as AnyObject)
            if shadowFill[key] == nil {
                let src = mesh.buffer.contents().bindMemory(to: FillVertex.self, capacity: mesh.count)
                var verts = Array(UnsafeBufferPointer(start: src, count: mesh.count))
                for i in verts.indices { verts[i].style = 0 }
                shadowFill[key] = device.makeBuffer(bytes: verts, length: MemoryLayout<FillVertex>.stride * verts.count)
            }
            enc.setRenderPipelineState(fillPipe)
            enc.setVertexBuffer(shadowFill[key], offset: 0, index: 0)
            enc.setVertexBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            enc.setVertexBytes(&shift, length: 8, index: 2)
            enc.setFragmentBuffer(style, offset: 0, index: 0)
            enc.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 1)
            enc.setFragmentBytes(&amount, length: 4, index: 2)
            enc.setFragmentTexture(relief, index: 0)
            enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: mesh.count)
        }
    }
}
