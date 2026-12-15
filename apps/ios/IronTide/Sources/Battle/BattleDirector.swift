// Stages a resolved battle in RealityKit. Purely presentational: every shot, hit and loss comes from the
// engine's replay (the same data the web viewer plays); nothing here decides an outcome.
import RealityKit
import SwiftUI
import UIKit

@MainActor @Observable
final class BattleHUD {
    struct Roll: Identifiable { let id: Int; let shooter, owner, side: String; let need, roll: Int; let hit: Bool }
    var banner = ""
    var rolls: [Roll] = []
    var attackers = 0
    var defenders = 0
    /// Attack and defence strength of the units still fighting, per side.
    var attackerPower = (atk: 0, def: 0)
    var defenderPower = (atk: 0, def: 0)
    var finished = false
    var speed: Float = 1

    // 2D board dice tray: fixed number of cells per side, the latest dice of the round plus a tally.
    struct Chip: Identifiable { let id: Int; let shooter, owner, side: String; let need, roll: Int; let hit, spin: Bool }
    struct Tally { var shown: [Chip] = []; var total = 0; var hits = 0 }
    var diceAtk = Tally()
    var diceDef = Tally()
    /// Dice tumble before landing (the optional animated-dice setting).
    var animatedDice = false
    /// Playback time of the 2D board, for the full dice list.
    var time: Double = 0
    /// Holds the board still while the full dice list is open.
    var paused = false
}

@MainActor
final class BattleDirector {
    private final class Actor {
        let spec: ReplayItem.Unit
        let body: Entity
        var home: SIMD3<Float>
        var alive = true
        var damage: Int
        let height, radius: Float
        let muzzle: SIMD3<Float>
        let yaw: Float
        var orbit: (center: SIMD3<Float>, radius: Float, speed: Float, phase: Float)?
        var sink: Float?
        var fall: SIMD3<Float>?
        var recoil: Float = 0
        init(spec: ReplayItem.Unit, body: Entity, home: SIMD3<Float>, yaw: Float, height: Float, radius: Float, muzzle: SIMD3<Float>) {
            self.spec = spec; self.body = body; self.home = home; self.yaw = yaw; self.height = height; self.radius = radius; self.muzzle = muzzle; damage = spec.dmg
        }
    }
    private struct Shot { let node: Entity; let from, to: SIMD3<Float>; let arc: Float; var t: Float = 0; let time: Float; let trail: Int; let land: () -> Void }
    private struct Flash { let node: Entity; var t: Float = 0; let life, size: Float; let rise: Float }

    let root = AnchorEntity(world: .zero)
    let camera = PerspectiveCamera()
    let hud: BattleHUD
    let replay: ReplayItem.Replay

    private let sea: Bool
    private let store: GameStore
    private var actors: [String: Actor] = [:]
    private var timeline: [(t: Float, run: () -> Void)] = []
    private var cursor = 0
    private var clock: Float = 0
    private var shots: [Shot] = []
    private var flashes: [Flash] = []
    private var pending: [String: Int] = [:]
    private var doomed: Set<String> = []
    private var camPos = SIMD3<Float>(0, 40, 90), camLook = SIMD3<Float>.zero
    private var wantPos = SIMD3<Float>(0, 40, 90), wantLook = SIMD3<Float>.zero
    private var drift = SIMD3<Float>.zero
    private var shake: Float = 0
    private var rollCount = 0
    /// Width over height of the window; a change (the view's first layout, rotation, unfolding) re-frames the shot.
    var aspect: Float = 1.6 {
        didSet { if abs(aspect - oldValue) > 0.05 { reframe?() } }
    }
    private var reframe: (() -> Void)?
    private var portrait: Bool { aspect < 0.85 }

    private lazy var sphere = MeshResource.generateSphere(radius: 1)
    private lazy var fire = UnlitMaterial(color: UIColor(red: 1, green: 0.62, blue: 0.18, alpha: 1))
    private lazy var tracer = UnlitMaterial(color: UIColor(red: 1, green: 0.92, blue: 0.62, alpha: 1))
    private lazy var tracerRed = UnlitMaterial(color: UIColor(red: 1, green: 0.36, blue: 0.2, alpha: 1))
    private lazy var tracerPale = UnlitMaterial(color: UIColor(red: 1, green: 0.96, blue: 0.7, alpha: 1))
    private lazy var brass = SimpleMaterial(color: UIColor(red: 0.54, green: 0.42, blue: 0.19, alpha: 1), roughness: 0.35, isMetallic: true)
    private lazy var darkSteel = SimpleMaterial(color: UIColor(red: 0.17, green: 0.18, blue: 0.2, alpha: 1), roughness: 0.35, isMetallic: true)
    private lazy var bombOlive = SimpleMaterial(color: UIColor(red: 0.23, green: 0.25, blue: 0.2, alpha: 1), roughness: 0.5, isMetallic: true)
    private lazy var torpedoSteel = SimpleMaterial(color: UIColor(red: 0.42, green: 0.45, blue: 0.47, alpha: 1), roughness: 0.35, isMetallic: true)
    private lazy var smoke: UnlitMaterial = {
        var m = UnlitMaterial(color: UIColor(white: 0.22, alpha: 1))
        m.blending = .transparent(opacity: 0.55)
        return m
    }()
    private lazy var splash: UnlitMaterial = {
        var m = UnlitMaterial(color: UIColor(white: 0.93, alpha: 1))
        m.blending = .transparent(opacity: 0.75)
        return m
    }()

    init(replay: ReplayItem.Replay, store: GameStore, hud: BattleHUD) {
        self.replay = replay
        self.store = store
        self.hud = hud
        sea = replay.sea
        buildWorld()
        layout()
        schedule()
        count()
        root.addChild(camera)
        camera.camera.fieldOfViewInDegrees = 45
        wide(0, snap: true)
    }

    // MARK: - World

    private func random(_ seed: inout UInt32) -> Float {
        seed = seed &* 1664525 &+ 1013904223
        return Float(seed >> 8) / Float(1 << 24)
    }

    private var spec: BiomeSpec?
    private struct Runner { let body: Entity; let x0, z, t0, dist: Float }
    /// Decorative infantry storming off the landing craft at the start of an amphibious battle.
    private var runners: [Runner] = []
    /// Attackers come from the west (1) or, when their real bearing is eastward, from the east (-1): the whole battle is laid out mirrored.
    private var m: Float { replay.atkEast == true ? -1 : 1 }
    /// A landing on a continental coast: sea on the attackers' side, land running off to the horizon on the other.
    private var coastal: Bool { replay.amphib && replay.terrain != "island" }

    private func ground(_ name: String, tiles: Float, tint: UIColor) -> any RealityKit.Material {
        var m = PhysicallyBasedMaterial()
        if let url = Bundle.main.url(forResource: "ground_\(name)", withExtension: "jpg"), let image = UIImage(contentsOfFile: url.path)?.cgImage,
           let t = try? TextureResource(image: image, options: .init(semantic: .color)) {
            var sampler = MaterialParameters.Texture.Sampler()
            sampler.modify { $0.sAddressMode = .repeat; $0.tAddressMode = .repeat }
            m.baseColor = .init(tint: tint, texture: .init(t, sampler: sampler))
            m.textureCoordinateTransform = .init(scale: [tiles, tiles])
        } else {
            m.baseColor = .init(tint: tint)
        }
        m.roughness = 0.95
        m.metallic = 0.0
        return m
    }

    // MARK: - Environment (shared art from web public/env: sky dome, water normal map, tree cards)

    private func envTexture(_ name: String, ext: String, semantic: TextureResource.Semantic, tiled: Bool = false, flatten: CGFloat = 0) -> PhysicallyBasedMaterial.Texture? {
        guard let url = Bundle.main.url(forResource: "env_\(name)", withExtension: ext), let image = UIImage(contentsOfFile: url.path)?.cgImage,
              let t = try? TextureResource(image: flatten > 0 ? Self.flattened(image, by: flatten) : image, options: .init(semantic: semantic)) else { return nil }
        var sampler = MaterialParameters.Texture.Sampler()
        if tiled { sampler.modify { $0.sAddressMode = .repeat; $0.tAddressMode = .repeat } }
        return .init(t, sampler: sampler)
    }

    /// A normal map blended toward the flat normal (128, 128, 255), which weakens its relief.
    private static func flattened(_ image: CGImage, by amount: CGFloat) -> CGImage {
        let w = image.width, h = image.height
        guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return image }
        let all = CGRect(x: 0, y: 0, width: w, height: h)
        c.draw(image, in: all)
        c.setFillColor(red: 0.5, green: 0.5, blue: 1, alpha: amount)
        c.fill(all)
        return c.makeImage() ?? image
    }

    /// Photographic sky dome plus a horizon haze ring, so the field fades into the distance instead of ending in a flat band.
    private func buildSky() {
        var sky = UnlitMaterial()
        if let t = envTexture("sky_dome", ext: "jpg", semantic: .color) { sky.color = .init(tint: .white, texture: .init(t.resource)) }
        else { sky.color = .init(tint: UIColor(red: 0.55, green: 0.7, blue: 0.9, alpha: 1)) }
        if let spec { sky.color.tint = spec.skyColor }
        else if replay.terrain == "desert" { sky.color.tint = UIColor(red: 1, green: 0.93, blue: 0.82, alpha: 1) }
        else if replay.terrain == "tundra" { sky.color.tint = UIColor(red: 0.9, green: 0.94, blue: 1, alpha: 1) }
        sky.faceCulling = .none
        let dome = ModelEntity(mesh: .generateSphere(radius: 3000), materials: [sky])
        dome.scale = [-1, 1, 1]
        root.addChild(dome)

        // vertical gradient: haze colour, opaque at the bottom, clear at the top
        let size = CGSize(width: 4, height: 128)
        let img = UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [UIColor(red: 0.68, green: 0.69, blue: 0.74, alpha: 0).cgColor, UIColor(red: 0.68, green: 0.69, blue: 0.74, alpha: 0.55).cgColor, UIColor(red: 0.68, green: 0.69, blue: 0.74, alpha: 1).cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.55, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            }
        }
        guard let cg = img.cgImage, let tex = try? TextureResource(image: cg, options: .init(semantic: .color)) else { return }
        var haze = UnlitMaterial()
        haze.color = .init(tint: .white, texture: .init(tex))
        haze.blending = .transparent(opacity: 1.0)
        haze.faceCulling = .none
        // one closed cylinder: overlapping flat panels doubled the haze at each joint and drew faint vertical lines
        let n = 64, radius: Float = 1700, height: Float = 340
        var positions: [SIMD3<Float>] = [], uvs: [SIMD2<Float>] = [], indices: [UInt32] = []
        for i in 0...n {
            let a = Float(i) / Float(n) * 2 * .pi
            positions += [[sin(a) * radius, -12, cos(a) * radius], [sin(a) * radius, height - 12, cos(a) * radius]]
            uvs += [[0.5, 0], [0.5, 1]]
            if i < n { let k = UInt32(i * 2); indices += [k, k + 2, k + 1, k + 1, k + 2, k + 3] }
        }
        var ring = MeshDescriptor(name: "haze")
        ring.positions = .init(positions)
        ring.textureCoordinates = .init(uvs)
        ring.primitives = .triangles(indices)
        if let mesh = try? MeshResource.generate(from: [ring]) { root.addChild(ModelEntity(mesh: mesh, materials: [haze])) }
    }

    private func treeCard(_ name: String, height: Float, aspect: Float, tint: UIColor) -> (ModelEntity)? {
        guard let t = envTexture("tree_\(name)", ext: "png", semantic: .color) else { return nil }
        // unlit: the cards are renders with their light baked in, and lighting them again washed them out to grey
        var m = UnlitMaterial()
        m.color = .init(tint: tint, texture: .init(t.resource))
        m.blending = .transparent(opacity: 1.0)
        m.opacityThreshold = 0.45
        m.faceCulling = .none
        let plane = MeshResource.generatePlane(width: height * aspect, height: height)
        let card = ModelEntity()
        for angle in [Float(0), .pi / 2] {
            let p = ModelEntity(mesh: plane, materials: [m])
            p.position.y = height / 2
            p.orientation = simd_quatf(angle: angle, axis: [0, 1, 0])
            card.addChild(p)
        }
        return card
    }

    // MARK: - Region biomes (shared table: packages/design/biomes.json; cosmetic only)

    struct BiomeSpec: Decodable {
        struct Trees: Decodable { let mix: [String]; let count: Int }
        let height, ground: String
        let tint, sky: [Float]
        let trees: Trees
        let rocks, massifs: Int
        var tintColor: UIColor { UIColor(red: CGFloat(tint[0]), green: CGFloat(tint[1]), blue: CGFloat(tint[2]), alpha: 1) }
        var skyColor: UIColor { UIColor(red: CGFloat(sky[0]), green: CGFloat(sky[1]), blue: CGFloat(sky[2]), alpha: 1) }
    }
    private struct BiomeFile: Decodable { let biomes: [String: BiomeSpec]; let regions: [String: String] }

    private static func biome(for loc: String) -> BiomeSpec? {
        guard let url = Bundle.main.url(forResource: "env_biomes", withExtension: "json"), let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(BiomeFile.self, from: data), let id = file.regions[loc] else { return nil }
        return file.biomes[id]
    }

    // MARK: - Terrain shapes

    private static func hash(_ x: Int, _ y: Int, _ s: Int) -> Float {
        var h = UInt32(truncatingIfNeeded: x &* 374761393 &+ y &* 668265263 &+ s &* 2147483647)
        h = (h ^ (h >> 13)) &* 1274126177
        return Float((h ^ (h >> 16)) & 0xFFFF) / 65535
    }
    private static func vnoise(_ x: Float, _ z: Float, _ s: Int) -> Float {
        let xi = Int(floor(x)), zi = Int(floor(z)), fx = x - floor(x), fz = z - floor(z)
        let u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz)
        let a = hash(xi, zi, s), b = hash(xi + 1, zi, s), c = hash(xi, zi + 1, s), d = hash(xi + 1, zi + 1, s)
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
    }
    private static func fbm(_ x: Float, _ z: Float, _ s: Int, octaves: Int = 4) -> Float {
        var amp: Float = 0.5, f: Float = 1, sum: Float = 0
        for o in 0..<octaves { sum += amp * vnoise(x * f, z * f, s + o * 17); amp *= 0.5; f *= 2.03 }
        return sum / 0.94
    }

    /// Ground height for the terrain: flat where the armies stand, rising into hills, ridges or dunes by biome.
    private func groundHeight(_ x: Float, _ z: Float) -> Float {
        let d = (x * x + z * z * 1.25).squareRoot()
        let t = min(max((d - 75) / 90, 0), 1), flat = t * t * (3 - 2 * t)
        let edge = 1 - min(max((d - 250) / 50, 0), 1)
        let s = Int(replay.seed % 997)
        var h: Float
        switch spec?.height ?? replay.terrain {
        case "mountain":
            let r = 1 - abs(Self.fbm(x * 0.007 + 40, z * 0.007, s, octaves: 5) * 2 - 1)
            h = pow(r, 2.2) * 38 + (Self.fbm(x * 0.05, z * 0.05, s + 5) - 0.5) * 3
        case "desert":
            let r = 1 - abs(Self.fbm(x * 0.011, z * 0.011 + 9, s, octaves: 5) * 2 - 1)
            h = pow(r, 2) * 15 + sin(x * 0.05 + Self.fbm(z * 0.02, 0, s) * 6) * 1.6
        case "plains": h = (Self.fbm(x * 0.012, z * 0.012, s) - 0.45) * 12
        case "tundra": h = (Self.fbm(x * 0.01, z * 0.01, s) - 0.4) * 16
        default: h = (Self.fbm(x * 0.012, z * 0.012, s) - 0.45) * 18   // forest, jungle
        }
        var out = (h * flat + (Self.fbm(x * 0.09, z * 0.09, s + 11) - 0.5) * 0.6 * flat) * edge
        if coastal {   // sea on the attackers' side: the shore drops away into the water
            let u = x * m, t = min(max((-54 - u) / 18, 0), 1)
            out = out - t * t * (3 - 2 * t) * 12 + (t < 1 ? 0.5 * (1 - t) : 0)
        }
        return out
    }

    /// Smooth-shaded mesh from positions, uvs and triangle indices.
    private func shapedMesh(_ pos: [SIMD3<Float>], _ uv: [SIMD2<Float>], _ idx: [UInt32]) -> MeshResource? {
        var nrm = [SIMD3<Float>](repeating: .zero, count: pos.count)
        var k = 0
        while k + 2 < idx.count {
            let a = Int(idx[k]), b = Int(idx[k + 1]), c = Int(idx[k + 2])
            let n = simd_cross(pos[b] - pos[a], pos[c] - pos[a])
            nrm[a] += n; nrm[b] += n; nrm[c] += n
            k += 3
        }
        for i in nrm.indices { nrm[i] = simd_length(nrm[i]) > 1e-6 ? simd_normalize(nrm[i]) : [0, 1, 0] }
        var d = MeshDescriptor(name: "shape")
        d.positions = MeshBuffers.Positions(pos)
        d.normals = MeshBuffers.Normals(nrm)
        d.textureCoordinates = MeshBuffers.TextureCoordinates(uv)
        d.primitives = .triangles(idx)
        return try? MeshResource.generate(from: [d])
    }

    private func terrainMesh(size: Float, cells n: Int) -> MeshResource? {
        var pos = [SIMD3<Float>](), uv = [SIMD2<Float>](), idx = [UInt32]()
        for j in 0...n { for i in 0...n {
            let x = (Float(i) / Float(n) - 0.5) * size, z = (Float(j) / Float(n) - 0.5) * size
            pos.append([x, groundHeight(x, z), z]); uv.append([Float(i) / Float(n), Float(j) / Float(n)])
        } }
        for j in 0..<n { for i in 0..<n {
            let a = UInt32(j * (n + 1) + i), b = a + 1, c = a + UInt32(n + 1), d = c + 1
            idx += [a, c, b, b, c, d]
        } }
        return shapedMesh(pos, uv, idx)
    }

    /// A lumpy boulder: displaced sphere with a flat base, so rocks and crags read as stone, not domes.
    private func rockMesh(seed: Int) -> MeshResource? {
        let rings = 12, segs = 16
        var pos = [SIMD3<Float>](), uv = [SIMD2<Float>](), idx = [UInt32]()
        for r in 0...rings { for q in 0...segs {
            let phi = Float(r) / Float(rings) * .pi, th = Float(q) / Float(segs) * 2 * .pi
            let dir = SIMD3<Float>(sin(phi) * cos(th), cos(phi), sin(phi) * sin(th))
            let lump = 0.62 + 0.55 * Self.fbm(dir.x * 1.7 + 5, dir.z * 1.7 + dir.y * 1.3, seed, octaves: 4)
            let ridge = 1 - 0.25 * abs(sin(th * 3 + Float(seed)))   // vertical facets
            var p = dir * lump * ridge
            p.y = max(p.y, -0.25)
            p.x *= 1.25
            pos.append(p); uv.append([Float(q) / Float(segs) * 2, Float(r) / Float(rings) * 2])
        } }
        for r in 0..<rings { for q in 0..<segs {
            let a = UInt32(r * (segs + 1) + q), b = a + 1, c = a + UInt32(segs + 1), d = c + 1
            idx += [a, b, c, b, d, c]
        } }
        return shapedMesh(pos, uv, idx)
    }

    private func buildWorld() {
        spec = sea || replay.terrain == "island" ? nil : Self.biome(for: replay.loc)
        let sun = DirectionalLight()
        sun.light.intensity = 5200
        sun.light.color = UIColor(red: 1, green: 0.95, blue: 0.85, alpha: 1)
        sun.shadow = DirectionalLightComponent.Shadow(maximumDistance: 260, depthBias: 4)
        sun.look(at: .zero, from: [30, 60, 45], relativeTo: nil)
        root.addChild(sun)
        let fill = DirectionalLight()
        fill.light.intensity = 1600
        fill.light.color = UIColor(red: 0.7, green: 0.8, blue: 1, alpha: 1)
        fill.look(at: .zero, from: [-40, 30, -30], relativeTo: nil)
        root.addChild(fill)

        buildSky()
        var water = PhysicallyBasedMaterial()
        water.baseColor = .init(tint: UIColor(red: 0.09, green: 0.24, blue: 0.31, alpha: 1))
        water.roughness = 0.12
        water.metallic = 0.15
        water.specular = .init(floatLiteral: 1.0)
        // at full strength the swell read as liquid metal, so the map is blended most of the way to flat
        if let n = envTexture("water_normal", ext: "png", semantic: .normal, tiled: true, flatten: 0.7) {
            water.normal = .init(texture: .init(n.resource, sampler: n.sampler))
            water.textureCoordinateTransform = .init(scale: [260, 260])
        }
        let shore = replay.terrain == "island"
        if sea || shore || coastal {
            let plane = ModelEntity(mesh: .generatePlane(width: 6000, depth: 6000), materials: [water])
            plane.position.y = sea ? 0 : -0.6
            root.addChild(plane)
        }
        guard !sea else { return }

        let style: (String, UIColor) = if let spec { (spec.ground, spec.tintColor) } else { switch replay.terrain {
        case "desert": ("dense_sand", UIColor(white: 1, alpha: 1))
        case "island": ("coast_sand_01", UIColor(white: 0.95, alpha: 1))
        case "jungle": ("forest_ground_04", UIColor(red: 0.75, green: 0.95, blue: 0.7, alpha: 1))
        case "forest": ("forest_ground_04", UIColor(white: 0.95, alpha: 1))
        case "tundra": ("snow_02", UIColor(white: 0.92, alpha: 1))
        case "mountain": ("dry_ground_rocks", UIColor(red: 0.85, green: 0.82, blue: 0.78, alpha: 1))
        default: ("leafy_grass", UIColor(white: 0.95, alpha: 1))
        } }
        let width: Float = shore ? 130 : 600
        let landMesh = shore ? MeshResource.generatePlane(width: width, depth: 120, cornerRadius: 30) : (terrainMesh(size: 600, cells: 150) ?? .generatePlane(width: 600, depth: 600))
        let land = ModelEntity(mesh: landMesh, materials: [ground(style.0, tiles: width / 14, tint: style.1)])
        land.position = [shore ? 12 : 0, 0, 0]
        root.addChild(land)
        if !shore && !coastal {   // the ground carries on to the haze instead of stopping at the edge of the field
            let far = ModelEntity(mesh: .generatePlane(width: 6000, depth: 6000), materials: [ground(style.0, tiles: 6000 / 14, tint: style.1)])
            far.position.y = -0.3
            root.addChild(far)
        }
        if coastal {   // far side of a continental coast: land to the horizon, shore edge hidden by the near terrain
            let far = ModelEntity(mesh: .generatePlane(width: 3000, depth: 6000), materials: [ground(style.0, tiles: 3000 / 14, tint: style.1)])
            far.position = [m * 1470, -0.3, 0]
            root.addChild(far)
        }

        // scenery keeps clear of the fighting lanes
        var seed = replay.seed
        let trunk = SimpleMaterial(color: UIColor(red: 0.3, green: 0.21, blue: 0.13, alpha: 1), roughness: 1, isMetallic: false)
        let leafColor = switch replay.terrain {
        case "jungle": UIColor(red: 0.16, green: 0.38, blue: 0.17, alpha: 1)
        case "tundra": UIColor(red: 0.55, green: 0.66, blue: 0.62, alpha: 1)
        default: UIColor(red: 0.24, green: 0.36, blue: 0.18, alpha: 1)
        }
        let leaves = SimpleMaterial(color: leafColor, roughness: 1, isMetallic: false)
        let rock = SimpleMaterial(color: UIColor(white: 0.42, alpha: 1), roughness: 1, isMetallic: false)
        let trees = spec?.trees.count ?? ["forest": 90, "jungle": 130, "plains": 34, "tundra": 30, "island": 24, "mountain": 16, "desert": 0][replay.terrain] ?? 34
        // (name, height m, width/height) for the photographic cards rendered from CC0 scans; matches web TREE_CARD_META
        let conifer: [(String, Float, Float)] = [("fir_tall", 9, 0.648), ("fir_small", 6, 0.635)]
        let broad: [(String, Float, Float)] = [("broadleaf", 6.5, 1.243), ("olive", 4.5, 1.943)]
        let table: [String: (String, Float, Float)] = ["fir_tall": conifer[0], "fir_small": conifer[1], "broadleaf": broad[0], "olive": broad[1], "palm": broad[0]]
        let mix: [(String, Float, Float)] = if let spec { spec.trees.mix.compactMap { table[$0] } } else { switch replay.terrain {
        case "tundra", "mountain": conifer
        case "forest": [conifer[1], broad[0], broad[0]]
        case "island": [broad[1], broad[0]]
        default: broad
        } }
        let tint = replay.terrain == "tundra" || spec?.ground == "snow_02" ? UIColor(red: 0.85, green: 0.89, blue: 0.9, alpha: 1) : replay.terrain == "jungle" || spec?.trees.mix.contains("palm") == true ? UIColor(red: 0.72, green: 0.92, blue: 0.66, alpha: 1) : .white
        let cards = mix.compactMap { m in treeCard(m.0, height: m.1, aspect: m.2, tint: tint) }
        for i in 0..<trees {
            let x = (random(&seed) - 0.5) * (shore ? 100 : 190) + (shore ? 14 : 0)
            var z = (random(&seed) - 0.5) * (shore ? 96 : 190)
            if abs(x) < 60 && abs(z) < 30 { z = z < 0 ? z - 30 : z + 30 }
            if coastal && groundHeight(x, z) < 0.3 { continue }
            let s = 0.75 + random(&seed) * 0.7
            let rot = random(&seed) * 6.28
            let tree: Entity
            if !cards.isEmpty { tree = cards[i % cards.count].clone(recursive: true) }
            else {   // fallback when the card art is missing
                tree = Entity()
                let t = ModelEntity(mesh: MeshResource.generateCylinder(height: 2, radius: 0.35), materials: [trunk]); t.position.y = 1
                let c = ModelEntity(mesh: MeshResource.generateCone(height: 5, radius: 2), materials: [leaves]); c.position.y = 4.2
                tree.addChild(t); tree.addChild(c)
            }
            tree.position = [x, shore ? 0 : groundHeight(x, z) - 0.1, z]; tree.scale = .init(repeating: s)
            tree.orientation = simd_quatf(angle: rot, axis: [0, 1, 0])
            root.addChild(tree)
        }
        // a distant tree line on the horizon
        if !cards.isEmpty && !shore && !["desert", "mountain"].contains(spec?.height ?? replay.terrain) {
            for i in 0..<70 {
                let a = random(&seed) * 2 * .pi, d = 330 + random(&seed) * 70
                if coastal && cos(a) * d * m < -40 { continue }
                let s = 2.4 + random(&seed) * 1.8
                let tree = cards[i % cards.count].clone(recursive: true)
                tree.position = [cos(a) * d, -0.5, sin(a) * d]; tree.scale = .init(repeating: s)
                tree.orientation = simd_quatf(angle: random(&seed) * 6.28, axis: [0, 1, 0])
                root.addChild(tree)
            }
        }
        let rockMat = ground(replay.terrain == "desert" ? "dense_sand" : "dry_ground_rocks", tiles: 3, tint: UIColor(white: replay.terrain == "tundra" ? 0.95 : 0.8, alpha: 1))
        let rockMeshes = (0..<4).compactMap { rockMesh(seed: $0 * 7 + Int(replay.seed % 50)) }
        if !rockMeshes.isEmpty {
            let count = spec?.rocks ?? (replay.terrain == "mountain" || replay.terrain == "desert" ? 46 : 16)
            for i in 0..<count {
                let x = (random(&seed) - 0.5) * (shore ? 100 : 180) + (shore ? 14 : 0)
                var z = (random(&seed) - 0.5) * (shore ? 96 : 180)
                if abs(x) < 55 && abs(z) < 28 { z = z < 0 ? z - 28 : z + 28 }
                if coastal && groundHeight(x, z) < 0.3 { continue }
                let k = 0.6 + random(&seed) * random(&seed) * 3
                let r = ModelEntity(mesh: rockMeshes[i % rockMeshes.count], materials: [rockMat])
                r.scale = [k * 1.2, k * (0.7 + random(&seed) * 0.6), k]
                r.orientation = simd_quatf(angle: random(&seed) * 6.28, axis: [0, 1, 0])
                r.position = [x, (shore ? 0 : groundHeight(x, z)) + k * 0.1, z]
                root.addChild(r)
            }
            // crags and massifs on the skyline of arid and mountain regions
            if !shore && (spec != nil ? spec!.massifs > 0 : (replay.terrain == "mountain" || replay.terrain == "desert")) {
                for i in 0..<(spec?.massifs ?? (replay.terrain == "mountain" ? 22 : 9)) {
                    let a = random(&seed) * 2 * .pi, d = 120 + random(&seed) * 170
                    let x = cos(a) * d, z = sin(a) * d
                    let k = 14 + random(&seed) * 26
                    if coastal && x * m < 0 { continue }   // no mountains standing in the sea
                    let r = ModelEntity(mesh: rockMeshes[i % rockMeshes.count], materials: [rockMat])
                    r.scale = [k * 1.3, k * (0.8 + random(&seed) * 0.9), k]
                    r.orientation = simd_quatf(angle: random(&seed) * 6.28, axis: [0, 1, 0])
                    r.position = [x, groundHeight(x, z) - k * 0.1, z]
                    root.addChild(r)
                }
            }
        }
    }

    // MARK: - Forces

    private static let airTypes: Set<String> = ["fighter", "bomber"]
    private static let seaTypes: Set<String> = ["submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"]

    private func layout() {
        let gap: Float = sea ? 95 : 30
        for side in ["atk", "def"] {
            let sign: Float = (side == "atk" ? -1 : 1) * m
            var rows: [[ReplayItem.Unit]] = [[], [], [], []]   // front, middle, rear, air
            for u in replay.units where u.side == side {
                if Self.airTypes.contains(u.type) { rows[3].append(u) }
                else if sea { rows[["carrier", "transport"].contains(u.type) ? 2 : ["battleship", "cruiser"].contains(u.type) ? 1 : 0].append(u) }
                else { rows[["infantry", "tank"].contains(u.type) ? 0 : ["artillery", "aa_gun", "mobile_aa_gun"].contains(u.type) ? 1 : 2].append(u) }
            }
            let spacing: Float = sea ? 32 : 10.5, rowGap: Float = sea ? 30 : 11, cols = sea ? 5 : 6
            var rowX = gap / 2
            for row in rows.prefix(3) where !row.isEmpty {
                for (i, u) in row.enumerated() {
                    let sub = i / cols, c = i % cols, inRow = min(cols, row.count - sub * cols)
                    let z = (Float(c) - Float(inRow - 1) / 2) * spacing + (sub % 2 == 1 ? spacing / 2 : 0)
                    let x = sign * (rowX + Float(sub) * rowGap * 0.9 + Float(c % 2) * (sea ? 6 : 2.5))
                    add(u, at: [x, 0, z], side: side)
                }
                rowX += (ceil(Float(row.count) / Float(cols)) * 0.9 + 0.6) * rowGap
            }
            for (n, u) in rows[3].enumerated() {
                let actor = add(u, at: [sign * gap * 0.3, 0, 0], side: side)
                let alt = (sea ? 34 : 18) + Float(n % 4) * (sea ? 7 : 3.5) + (u.type == "bomber" ? 5 : 0)
                actor.orbit = ([sign * gap * 0.15, alt, 0], (sea ? 80 : 34) + Float(n % 3) * (sea ? 22 : 10),
                               Float(u.type == "bomber" ? 0.3 : 0.45) * (n % 2 == 1 ? 1 : -1), Float(n) / Float(max(1, rows[3].count)) * 2 * .pi + (side == "atk" ? 0 : .pi))
            }
        }
        // bombarding ships supporting a landing sit offshore behind the attackers
        if !sea {
            for (k, a) in actors.values.filter({ $0.spec.side == "atk" && Self.seaTypes.contains($0.spec.type) }).sorted(by: { $0.spec.id < $1.spec.id }).enumerated() {
                a.home = [m * (-165 - Float(k) * 9), -0.6, (k % 2 == 1 ? 1 : -1) * (26 + 26 * Float(k / 2))]
                a.body.position = a.home
            }
            // landing craft beached on the shoreline, bow ramps down, with infantry storming off them at the start (scenery only)
            if replay.amphib {
                let power = store.power(replay.attackerOwner)
                let accent = UIColor(hex: power?.color ?? "#9a8f6c"), allies = power?.team == "Allies"
                for (i, z) in [Float(-30), 1, 31].enumerated() {
                    let cx = -64 - Float(i % 2) * 2.5
                    let craft = ModelLibrary.shared.unit("landing_craft", owner: replay.attackerOwner, accent: accent, allies: allies, variant: i)
                    craft.body.position = [m * cx, -0.45, z]
                    craft.body.orientation = simd_quatf(angle: (m < 0 ? .pi : 0) + Float(i - 1) * 0.05, axis: [0, 1, 0])
                    root.addChild(craft.body)
                    for j in 0..<5 {
                        let man = ModelLibrary.shared.unit("infantry", owner: replay.attackerOwner, accent: accent, allies: allies, variant: i * 5 + j)
                        let x0 = cx - 4.5 + Float(j % 3) * 1.6, zz = z + Float((j * 7) % 5 - 2) * 0.55
                        man.body.position = [m * x0, -0.2, zz]
                        man.body.orientation = simd_quatf(angle: m < 0 ? .pi : 0, axis: [0, 1, 0])
                        root.addChild(man.body)
                        runners.append(Runner(body: man.body, x0: x0, z: zz, t0: 0.3 + Float(j) * 0.45 + Float(i) * 0.25, dist: 15 + Float(j % 3) * 2.5))
                    }
                }
            }
        }
        for a in actors.values { sync(a, 0) }
    }

    @discardableResult
    private func add(_ u: ReplayItem.Unit, at: SIMD3<Float>, side: String) -> Actor {
        let power = store.power(u.owner)
        let allies = power?.team == "Allies"
        let library = ModelLibrary.shared
        let model = library.unit(u.type, owner: u.owner, accent: UIColor(hex: power?.color ?? "#9a8f6c"), allies: allies,
                                 variant: "\(u.id)".unicodeScalars.reduce(0) { $0 + Int($1.value) })
        let body = model.body
        var home = at
        if Self.seaTypes.contains(u.type) { home.y = u.type == "submarine" ? -1.4 : -0.6 }
        let yaw: Float = (side == "atk" ? 0 : .pi) + (m < 0 ? .pi : 0)
        body.position = home
        body.orientation = simd_quatf(angle: yaw, axis: [0, 1, 0])
        root.addChild(body)
        let actor = Actor(spec: u, body: body, home: home, yaw: yaw, height: max(1.5, model.height), radius: max(2, model.radius),
                          muzzle: model.muzzle)
        actors[u.id] = actor
        return actor
    }

    private func sync(_ a: Actor, _ dt: Float) {
        if let o = a.orbit, a.alive {
            let phase = o.phase + o.speed * clock
            let p = o.center + [cos(phase) * o.radius * 1.25, sin(phase * 3) * 1.1, sin(phase) * o.radius * 0.8]
            let ahead = phase + 0.02 * (o.speed > 0 ? 1 : -1)
            let q = o.center + [cos(ahead) * o.radius * 1.25, 0, sin(ahead) * o.radius * 0.8]
            a.body.position = p
            let heading = atan2(-(q.z - p.z), q.x - p.x)
            a.body.orientation = simd_quatf(angle: heading, axis: [0, 1, 0]) * simd_quatf(angle: o.speed > 0 ? -0.32 : 0.32, axis: [1, 0, 0])
        }
        if a.alive { for part in a.body.children where part.name.hasPrefix("prop") { part.orientation *= simd_quatf(angle: dt * 40, axis: [1, 0, 0]) } }
        if var v = a.fall {
            v.y -= 22 * dt
            a.fall = v
            a.body.position += v * dt
            a.body.orientation *= simd_quatf(angle: dt * 2.6, axis: simd_normalize([1, 0.2, 0.4]))
            if a.body.position.y <= 0.8 {
                a.fall = nil
                let at = SIMD3<Float>(a.body.position.x, 0.5, a.body.position.z)
                explode(at, size: 2.6, water: sea)
                if sea { a.body.isEnabled = false } else { a.body.position.y = 0.6; char(a.body) }
            }
        }
        if var s = a.sink {
            s += dt
            a.sink = s
            let k = min(1, s / 7)
            a.body.position.y = a.home.y - k * k * (a.height + 5)
            a.body.orientation = simd_quatf(angle: a.yaw, axis: [0, 1, 0]) * simd_quatf(angle: min(1, k * 2.4) * 0.45, axis: [1, 0, 0])
            if k >= 1 { a.body.isEnabled = false; a.sink = nil }
        }
        if a.alive, a.orbit == nil {
            if a.recoil > 0 { a.recoil = max(0, a.recoil - dt * 3) }
            let back = simd_quatf(angle: a.yaw, axis: [0, 1, 0]).act([-a.recoil * 0.5, 0, 0])
            var p = a.home + back
            if Self.seaTypes.contains(a.spec.type) { p.y += sin(clock * 0.9 + a.home.z) * 0.25 }
            a.body.position = p
        }
    }

    private func char(_ e: Entity) {
        if var model = e.components[ModelComponent.self] {
            model.materials = model.materials.map { _ in SimpleMaterial(color: UIColor(white: 0.09, alpha: 1), roughness: 1, isMetallic: false) }
            e.components.set(model)
        }
        for c in e.children { char(c) }
    }

    private func count() {
        hud.attackers = actors.values.filter { $0.spec.side == "atk" && $0.alive && (sea || !Self.seaTypes.contains($0.spec.type)) }.count
        hud.defenders = actors.values.filter { $0.spec.side == "def" && $0.alive }.count
        func power(_ side: String) -> (atk: Int, def: Int) {
            let alive = Set(actors.values.filter { $0.alive }.map { $0.spec.id })
            return replay.units.filter { $0.side == side && alive.contains($0.id) && (side == "def" || sea || !Self.seaTypes.contains($0.type)) }
                .reduce((atk: 0, def: 0)) { ($0.atk + ($1.atk ?? 0), $0.def + ($1.def ?? 0)) }
        }
        hud.attackerPower = power("atk")
        hud.defenderPower = power("def")
    }

    // MARK: - Script

    private func schedule() {
        var t: Float = 1.2
        func at(_ time: Float, _ run: @escaping () -> Void) { timeline.append((time, run)) }
        hud.banner = replay.name
        var index = 0
        for round in replay.rounds where !round.beats.isEmpty {
            let beats = round.beats
            let i = round.round > 0 ? index : 0
            if round.round > 0 { index += 1 }
            let pace = 1 + min(1.2, 0.3 * Float(i))
            at(t) { [unowned self] in
                for b in beats { pending[b.shooterId, default: 0] += 1 }   // fire is simultaneous
                hud.banner = round.round == 0 ? "Opening fire" : "Round \(round.round)"
                hud.rolls = []
                wide(i, snap: true)
            }
            t += 1.3 / pace
            // the exchanges worth a close look: kills first, then hits, both sides seen
            let ranked = beats.enumerated().filter { !$0.element.targetId.isEmpty }
                .sorted { ($0.element.destroyed ? 4 : 0) + ($0.element.hit ? 2 : 0) > ($1.element.destroyed ? 4 : 0) + ($1.element.hit ? 2 : 0) }
            let featuredMax = max(2, 5 - i)
            var featured: Set<Int> = []
            var want = ["atk": (featuredMax + 1) / 2, "def": featuredMax / 2]
            for b in ranked where featured.count < featuredMax && (want[b.element.shooterSide] ?? 0) > 0 { featured.insert(b.offset); want[b.element.shooterSide]! -= 1 }
            let background = beats.indices.filter { !featured.contains($0) }
            let start = t
            var cursorTime = t
            let order = featured.sorted()
            let span = max(1.2, order.reduce(Float(0)) { $0 + (beats[$1].destroyed ? 2.8 : 2.1) / pace })
            for (n, k) in background.enumerated() {
                let beat = beats[k]
                at(start + 0.3 + Float(n) / Float(max(1, background.count)) * span) { [unowned self] in roll(beat); fire(beat, hero: false) }
            }
            for k in order {
                let beat = beats[k]
                at(cursorTime) { [unowned self] in frame(beat) }
                at(cursorTime + 0.15) { [unowned self] in roll(beat) }
                at(cursorTime + 0.75 / pace) { [unowned self] in fire(beat, hero: true) }
                cursorTime += (beat.destroyed ? 2.8 : 2.1) / pace
            }
            t = max(cursorTime, start + span) + 0.4
            at(t) { [unowned self] in wide(i + 1, snap: false) }
            t += 1.4 / pace
            at(t) { [unowned self] in settle() }
            t += 0.3
        }
        at(t + 1.0) { [unowned self] in finish() }
        timeline.sort { $0.t < $1.t }
    }

    private func settle() {
        for id in doomed { if let a = actors[id] { kill(a) } }
        doomed = []
        pending = [:]
    }

    private func finish() {
        settle()
        hud.banner = ""
        hud.finished = true
    }

    func skip() {
        timeline = []
        shots = []
        finish()
    }

    private func roll(_ b: ReplayItem.Beat) {
        rollCount += 1
        let owner = actors[b.shooterId]?.spec.owner ?? "N"
        hud.rolls.append(.init(id: rollCount, shooter: b.shooterType, owner: owner, side: b.shooterSide, need: b.need, roll: b.roll, hit: b.hit))
        // keep the latest few of each side, so one side's volley never pushes the other's off the strip
        for side in ["atk", "def"] {
            let mine = hud.rolls.filter { $0.side == side }
            if mine.count > 8 { let drop = Set(mine.prefix(mine.count - 8).map(\.id)); hud.rolls.removeAll { drop.contains($0.id) } }
        }
    }

    private func focusPoint(_ a: Actor) -> SIMD3<Float> { a.body.position + [0, a.height * 0.5, 0] }

    private func fire(_ b: ReplayItem.Beat, hero: Bool) {
        guard let shooter = actors[b.shooterId] else { return }
        pending[b.shooterId, default: 1] -= 1
        let target = actors[b.targetId]
        let from = shooter.body.convert(position: shooter.muzzle, to: nil)
        var to = target.map(focusPoint) ?? from + [(shooter.spec.side == "atk" ? 30 : -30) * m, 0, 0]
        if !b.hit { to += [Float.random(in: -5...5), -to.y * (sea || to.y < 6 ? 1 : 0), (Bool.random() ? 1 : -1) * Float.random(in: 4...9)] }
        shooter.recoil = 1
        flash(from, size: hero ? 1.1 : 0.7, material: fire, life: 0.16)
        let indirect = ["artillery", "battleship", "cruiser", "destroyer", "bomber"].contains(b.shooterType)
        let distance = simd_distance(from, to)
        // the round looks like what the unit fires: tank penetrator, field-gun shell, naval shell, finned bomb, torpedo, or a tracer
        let type = b.shooterType
        var shotFrom = from, shotTo = to
        let node: ModelEntity
        var speed: Float = 150, arc: Float = 0.3, trail = 0
        switch type {
        case "tank":
            node = ModelEntity(mesh: .generateBox(size: [0.16, 0.16, 1.8]), materials: [tracerPale]); speed = 220
        case "artillery":
            node = ModelEntity(mesh: .generateBox(size: [0.5, 0.5, 1.6], cornerRadius: 0.25), materials: [brass]); speed = 80; arc = distance * 0.3; trail = 2
        case "battleship", "cruiser", "destroyer":
            let big: Float = type == "destroyer" ? 0.6 : 0.9
            node = ModelEntity(mesh: .generateBox(size: [big, big, big * 3.2], cornerRadius: big / 2), materials: [darkSteel]); speed = 80; arc = distance * 0.12; trail = 2
        case "bomber":
            node = ModelEntity(mesh: .generateBox(size: [0.8, 0.8, 2.0], cornerRadius: 0.4), materials: [bombOlive]); speed = 40; arc = distance * 0.1
        case "submarine":
            node = ModelEntity(mesh: .generateBox(size: [0.8, 0.8, 4.6], cornerRadius: 0.4), materials: [torpedoSteel]); speed = 30; arc = 0; trail = 1
            shotFrom.y = 0.15; shotTo.y = 0.15
        case "aa_gun", "mobile_aa_gun":
            node = ModelEntity(mesh: .generateBox(size: [0.2, 0.2, 2.4]), materials: [tracerRed])
        case "fighter":
            node = ModelEntity(mesh: .generateBox(size: [0.14, 0.14, 2.2]), materials: [tracerPale])
        default:
            node = ModelEntity(mesh: .generateBox(size: [0.1, 0.1, 1.6]), materials: [tracer])
        }
        root.addChild(node)
        _ = indirect
        shots.append(Shot(node: node, from: shotFrom, to: shotTo, arc: arc, time: max(0.18, simd_distance(shotFrom, shotTo) / speed), trail: trail, land: { [unowned self] in
            guard b.hit, let target else {
                explode(to, size: 0.7, water: sea || to.y < 0.2 && replay.amphib)
                return
            }
            explode(to, size: hero ? 2.2 : 1.4, water: false)
            shake = max(shake, hero ? 0.9 : 0.35)
            if b.destroyed {
                // a unit that still has to shoot this round goes down afterwards
                if (pending[b.targetId] ?? 0) > 0 { doomed.insert(b.targetId) } else { kill(target) }
            } else {
                target.damage += 1
                column(target.body.position + [0, target.height * 0.6, 0], size: 1)
            }
        }))
    }

    private func kill(_ a: Actor) {
        guard a.alive else { return }
        a.alive = false
        let at = focusPoint(a)
        explode(at, size: Self.seaTypes.contains(a.spec.type) ? 4.5 : 2.8, water: false)
        if Self.airTypes.contains(a.spec.type) {
            let heading = a.body.orientation.act([1, 0, 0])
            a.fall = heading * 16 + [0, 1, 0]
        } else if Self.seaTypes.contains(a.spec.type) {
            a.sink = 0
            column(at, size: 3.5)
        } else {
            char(a.body)
            a.body.orientation *= simd_quatf(angle: Float.random(in: -0.22...0.22), axis: [1, 0, 0])
            for part in a.body.children where part.name == "turret" {
                part.position += [Float.random(in: -1...1), 0.5, Float.random(in: -1...1)]
                part.orientation *= simd_quatf(angle: Float.random(in: -0.8...0.8), axis: simd_normalize([0.3, 1, 0.5]))
            }
            column(a.body.position + [0, 1, 0], size: 1.8)
        }
        count()
    }

    // MARK: - Effects

    private func flash(_ at: SIMD3<Float>, size: Float, material: any RealityKit.Material, life: Float, rise: Float = 0) {
        let e = ModelEntity(mesh: sphere, materials: [material])
        e.position = at
        e.scale = .init(repeating: 0.01)
        root.addChild(e)
        flashes.append(Flash(node: e, life: life, size: size, rise: rise))
    }

    private func explode(_ at: SIMD3<Float>, size: Float, water: Bool) {
        if water {
            flash(at, size: size * 1.5, material: splash, life: 0.7, rise: 4)
            flash(at + [0.6, 0.4, -0.5], size: size, material: splash, life: 0.9, rise: 7)
            return
        }
        flash(at, size: size, material: fire, life: 0.35)
        for i in 0..<4 {
            let jitter = SIMD3<Float>(Float.random(in: -1...1), Float.random(in: 0...1), Float.random(in: -1...1)) * size * 0.6
            flash(at + jitter, size: size * (i < 2 ? 0.55 : 0.75), material: i < 2 ? fire : smoke, life: i < 2 ? 0.45 : 1.3, rise: i < 2 ? 1 : 3)
        }
    }

    private func column(_ at: SIMD3<Float>, size: Float) {
        for i in 0..<6 {
            flash(at + [Float.random(in: -0.6...0.6), Float(i) * size * 0.45, Float.random(in: -0.6...0.6)], size: size * (0.55 + Float(i) * 0.12),
                  material: smoke, life: 1.6 + Float(i) * 0.35, rise: 2.4)
        }
    }

    // MARK: - Camera

    /// Narrow windows see less sideways, so the camera backs off to keep both forces in frame.
    private var pullBack: Float { max(1, 1.35 / max(0.4, aspect)) }

    private func wide(_ i: Int, snap: Bool) {
        reframe = { [unowned self] in wide(i, snap: true) }
        // A tall window looks down the line of battle from behind the attackers: one army near, one far.
        if portrait {
            let ground = actors.values.filter { $0.orbit == nil && (sea || !Self.seaTypes.contains($0.spec.type)) }
            let halfZ = (ground.map { abs($0.home.z) }.max() ?? 20) + (sea ? 14 : 5)
            let halfX = ground.map { abs($0.home.x) }.max() ?? 20
            let distance = max(55, halfZ / (0.414 * aspect) + halfX * 0.4)
            let angle: Float = [-1.3, -1.12, -1.42][i % 3]
            wantPos = [sin(angle) * distance, distance * 0.55, cos(angle) * distance]
            wantLook = [-halfX * 0.2, 0, 0]
            drift = [1.4, -0.3, 0]
            if snap { camPos = wantPos; camLook = wantLook }
            return
        }
        let angle: Float = [0.5, -0.45, 0.12][i % 3] * ((replay.seed >> 4) & 1 == 1 ? 1 : -1)
        let scale: Float = (sea ? 2.1 : 1) * pullBack
        let distance: Float = 70 * scale, height: Float = [30, 21, 40][i % 3] * scale
        wantPos = [sin(angle) * distance * 0.8, height, cos(angle) * distance]
        wantLook = [0, sea ? 4 : 2, 0]
        drift = [angle > 0 ? -1.8 : 1.8, 0.3, -0.9]
        if snap { camPos = wantPos; camLook = wantLook }
    }

    /// Over-the-shoulder two-shot of one exchange.
    private func frame(_ b: ReplayItem.Beat) {
        guard let s = actors[b.shooterId], let t = actors[b.targetId] else { return }
        reframe = { [unowned self] in frame(b) }
        let a = focusPoint(s), z = focusPoint(t)
        let mid = (a + z) / 2
        var along = z - a
        along.y = 0
        let length = max(8, simd_length(along))
        let dir = simd_length(along) > 0.01 ? simd_normalize(along) : [1, 0, 0]
        var side = SIMD3<Float>(-dir.z, 0, dir.x)
        if side.z < 0 { side = -side }   // always shoot from the same side of the line
        let distance = (length * 0.62 + s.radius + t.radius + 6) * pullBack
        if portrait {
            // over the shooter's shoulder, so the target sits above rather than off to one side
            wantPos = mid - dir * distance * 0.55 + side * distance * 0.25 + [0, max(8, distance * 0.3), 0]
        } else {
            wantPos = mid + side * distance - dir * length * 0.18 + [0, max(5, distance * 0.3), 0]
        }
        wantPos.y = max(3, wantPos.y)
        wantLook = mid
        drift = dir * 1.4
        camPos = wantPos
        camLook = wantLook
    }

    // MARK: - Frame

    func update(_ realDt: Float) {
        let dt = min(0.05, realDt) * hud.speed
        clock += dt
        for r in runners {
            let k = min(max((clock - r.t0) * 3.1, 0), r.dist), x = r.x0 + k, moving = k > 0 && k < r.dist
            let wx = m * x
            let ground = x < -57 ? Float(-0.55) : max(groundHeight(wx, r.z), -9)
            r.body.position = [wx, ground + (moving ? abs(sin(clock * 9 + r.z)) * 0.12 : 0), r.z]
        }
        while cursor < timeline.count, timeline[cursor].t <= clock { let e = timeline[cursor]; cursor += 1; e.run() }
        for a in actors.values { sync(a, dt) }

        var landed: [() -> Void] = []
        for i in shots.indices {
            shots[i].t += dt / shots[i].time
            let s = shots[i], k = min(1, s.t)
            let before = s.node.position
            let next = simd_mix(s.from, s.to, .init(repeating: k)) + [0, sin(k * .pi) * s.arc, 0]
            s.node.position = next
            if simd_distance(before, next) > 1e-3 { s.node.look(at: next + (next - before), from: next, relativeTo: root) }
            if s.trail > 0, Int(s.t * 30) != Int((s.t - dt / s.time) * 30) {
                flash(next, size: s.trail == 1 ? 0.8 : 0.5, material: s.trail == 1 ? splash : smoke, life: s.trail == 1 ? 0.8 : 0.7)
            }
            if s.t >= 1 { s.node.removeFromParent(); landed.append(s.land) }
        }
        shots.removeAll { $0.t >= 1 }
        for l in landed { l() }

        for i in flashes.indices {
            flashes[i].t += dt
            let f = flashes[i], k = min(1, f.t / f.life)
            // bloom fast, then shrink away
            let grow = k < 0.25 ? k / 0.25 : 1 - pow((k - 0.25) / 0.75, 2)
            f.node.scale = .init(repeating: max(0.01, f.size * grow))
            f.node.position.y += f.rise * dt
            if k >= 1 { f.node.removeFromParent() }
        }
        flashes.removeAll { $0.t >= $0.life }

        wantPos += drift * dt
        let k = 1 - exp(-3 * dt)
        camPos = simd_mix(camPos, wantPos, .init(repeating: k))
        camLook = simd_mix(camLook, wantLook, .init(repeating: k))
        shake = max(0, shake - dt * 1.6)
        let tr = shake * shake, s = clock * 22
        let jitter = SIMD3<Float>(sin(s * 1.3), sin(s * 1.7 + 2), sin(s * 1.1 + 5)) * tr * 0.9
        camera.look(at: camLook, from: camPos + jitter, relativeTo: nil)
    }
}
