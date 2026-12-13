// Loads the unit models exported from the web client's three.js builders (same silhouettes on every
// platform) into RealityKit meshes. Prototypes are built once per owner and cloned.
// Tanks with a scanned model (Resources/Tanks, made by scripts/tanks-to-usdz.mjs) load that instead.
import RealityKit
import UIKit

struct ModelFile: Decodable {
    struct Mesh: Decodable { let color: String; let rough, metal: Float; let vertices, indices, pos, nor, idx: Int; let uv: Int? }
    struct Part: Decodable { let name: String; let pivot: [Float]; let meshes: [Mesh] }
    let height, radius: Float
    let muzzle, size: [Float]
    let parts: [Part]
}

@MainActor
final class ModelLibrary {
    static let shared = ModelLibrary()

    private let files: [String: ModelFile]
    private let data: Data
    private var prototypes: [String: Entity] = [:]
    private var decals: [String: TextureResource] = [:]
    private var scans: [String: Entity] = [:]

    /// The same choice per power as the web's tankModels.ts. Japan and neutrals keep the built model.
    private static let tanks = ["A": ["sherman"], "B": ["sherman"], "G": ["panzer-iv", "tiger-1"], "R": ["t-34"]]

    private init() {
        let json = Bundle.main.url(forResource: "models", withExtension: "json")!
        files = try! JSONDecoder().decode([String: ModelFile].self, from: Data(contentsOf: json))
        data = try! Data(contentsOf: Bundle.main.url(forResource: "models", withExtension: "bin")!, options: .mappedIfSafe)
    }

    func info(_ type: String, allies: Bool) -> ModelFile { files["\(type)_\(allies ? "allies" : "axis")"] ?? files["infantry_allies"]! }

    /// A unit ready to place, with the measurements the battle choreography needs.
    struct Unit { let body: Entity; let height, radius: Float; let muzzle: SIMD3<Float> }

    /// `variant` picks between a power's scanned tanks, so one unit always looks the same.
    func unit(_ type: String, owner: String, accent: UIColor, allies: Bool, variant: Int = 0) -> Unit {
        if type == "infantry", let squad = licensedInfantry(owner: owner) { return squad }
        if type == "tank", let names = Self.tanks[owner], let tank = scan(names[abs(variant % names.count)]) { return tank }
        let info = info(type, allies: allies)
        return Unit(body: make(type, owner: owner, accent: accent, allies: allies), height: info.height, radius: info.radius,
                    muzzle: [info.muzzle[0], info.muzzle[1], info.muzzle[2]])
    }

    /// The soldier wears a US uniform; each power gets it tinted (same table as web soldierModel.ts).
    private static let uniforms: [String: UIColor] = [
        "A": UIColor(red: 0.82, green: 0.95, blue: 0.76, alpha: 1),
        "B": UIColor(red: 1, green: 0.98, blue: 0.9, alpha: 1),
        "G": UIColor(red: 0.64, green: 0.76, blue: 0.95, alpha: 1),
        "R": UIColor(red: 1, green: 0.76, blue: 0.56, alpha: 1),
        "J": UIColor(red: 1, green: 0.93, blue: 0.56, alpha: 1),
    ]

    private func dress(_ e: Entity, _ c: UIColor) {
        if var model = e.components[ModelComponent.self] {
            model.materials = model.materials.map { mat in
                // only the textured body: the rifle is plain colours and keeps its own wood and steel
                guard var p = mat as? PhysicallyBasedMaterial, p.baseColor.texture != nil else { return mat }
                p.baseColor.tint = c
                return p
            }
            e.components.set(model)
        }
        for child in e.children { dress(child, c) }
    }

    /// The licensed soldier (Resources/Licensed, from the private assets repo), three to a unit as on the web;
    /// nil when the app was built without it.
    private func licensedInfantry(owner: String) -> Unit? {
        if scans["soldier"] == nil {
            guard let url = Bundle.main.url(forResource: "soldier", withExtension: "usdz", subdirectory: "Licensed"),
                  let model = try? Entity.load(contentsOf: url) else { return nil }
            let root = Entity()
            let places: [(SIMD3<Float>, Float)] = [([-0.5, 0, 0], 0.1), ([1.5, 0, 1.9], -0.12), ([1.7, 0, -1.9], 0.05)]
            for (position, yaw) in places {
                let man = Entity()
                man.addChild(model.clone(recursive: true))
                man.position = position
                man.scale = .init(repeating: 2.6)
                man.orientation = simd_quatf(angle: yaw, axis: [0, 1, 0])
                root.addChild(man)
            }
            scans["soldier"] = root
        }
        // the lead soldier's rifle, where web's models_land.ts puts its muzzle
        let body = scans["soldier"]!.clone(recursive: true)
        if let c = Self.uniforms[owner] { dress(body, c) }
        return Unit(body: body, height: 2.7, radius: 3, muzzle: [2.9, 2.1, -0.5])
    }

    /// A scanned tank (already barrel along +X, standing on the ground), or nil if it is missing.
    private func scan(_ name: String) -> Unit? {
        if scans[name] == nil {
            guard let url = Bundle.main.url(forResource: name, withExtension: "usdz"),
                  let model = try? Entity.load(contentsOf: url) else { return nil }
            let root = Entity()
            root.addChild(model)
            scans[name] = root
        }
        let body = scans[name]!.clone(recursive: true)
        let bounds = body.visualBounds(relativeTo: body)
        return Unit(body: body, height: bounds.max.y, radius: 3.8, muzzle: [bounds.max.x, bounds.max.y * 0.62, 0])
    }

    /// A fresh, independently posable copy of a built model. Children named "turret" and "prop*" can be rotated.
    func make(_ type: String, owner: String, accent: UIColor, allies: Bool) -> Entity {
        let key = "\(type)|\(owner)"
        if let p = prototypes[key] { return p.clone(recursive: true) }
        let file = info(type, allies: allies)
        let root = Entity()
        for part in file.parts {
            let node = Entity()
            node.name = part.name
            node.position = SIMD3(part.pivot[0], part.pivot[1], part.pivot[2])
            for m in part.meshes {
                guard let mesh = mesh(m) else { continue }
                node.addChild(ModelEntity(mesh: mesh, materials: [material(m, owner: owner, accent: accent)]))
            }
            root.addChild(node)
        }
        prototypes[key] = root
        return root.clone(recursive: true)
    }

    private func array<T>(_ offset: Int, _ count: Int, of: T.Type) -> [T] {
        data.withUnsafeBytes { raw in
            (0..<count).map { raw.loadUnaligned(fromByteOffset: offset + $0 * MemoryLayout<T>.size, as: T.self) }
        }
    }

    private func mesh(_ m: ModelFile.Mesh) -> MeshResource? {
        let p = array(m.pos, m.vertices * 3, of: Float.self), n = array(m.nor, m.vertices * 3, of: Float.self)
        var d = MeshDescriptor()
        d.positions = MeshBuffer((0..<m.vertices).map { SIMD3<Float>(p[$0 * 3], p[$0 * 3 + 1], p[$0 * 3 + 2]) })
        d.normals = MeshBuffer((0..<m.vertices).map { SIMD3<Float>(n[$0 * 3], n[$0 * 3 + 1], n[$0 * 3 + 2]) })
        if let uv = m.uv {
            let t = array(uv, m.vertices * 2, of: Float.self)
            d.textureCoordinates = MeshBuffer((0..<m.vertices).map { SIMD2<Float>(t[$0 * 2], t[$0 * 2 + 1]) })
        }
        d.primitives = .triangles(array(m.idx, m.indices, of: UInt32.self))
        return try? MeshResource.generate(from: [d])
    }

    private func material(_ m: ModelFile.Mesh, owner: String, accent: UIColor) -> any RealityKit.Material {
        if m.color == "decal" {
            var mat = UnlitMaterial()
            if let t = emblem(owner, accent) {
                mat.color = .init(tint: .white, texture: .init(t))
                mat.blending = .transparent(opacity: 1.0)
                mat.opacityThreshold = 0.05
            }
            return mat
        }
        var color = accent
        if m.color != "accent" {
            // "#rrggbb" or "#rrggbb:camo:..." — paint is flattened to its base tone
            color = UIColor(hex: String(m.color.prefix(7)))
            var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            color.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
            color = UIColor(hue: h, saturation: s, brightness: min(1, b * 1.18 + 0.03), alpha: a)
        }
        return SimpleMaterial(color: color, roughness: .float(m.rough), isMetallic: m.metal > 0.5)
    }

    /// National emblem in the style of each power: star, cross, disc or roundel.
    private func emblem(_ owner: String, _ accent: UIColor) -> TextureResource? {
        if let t = decals[owner] { return t }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: CGSize(width: 128, height: 128), format: format).image { _ in
            let c = CGPoint(x: 64, y: 64)
            func circle(_ r: CGFloat) -> UIBezierPath { UIBezierPath(arcCenter: c, radius: r, startAngle: 0, endAngle: 2 * .pi, clockwise: true) }
            accent.setFill()
            switch owner {
            case "R":
                let p = UIBezierPath()
                for i in 0..<10 {
                    let r: CGFloat = i % 2 == 1 ? 22 : 54, a = CGFloat(i) * .pi / 5 - .pi / 2
                    let pt = CGPoint(x: 64 + cos(a) * r, y: 64 + sin(a) * r)
                    i == 0 ? p.move(to: pt) : p.addLine(to: pt)
                }
                p.close(); p.fill()
            case "G":
                UIRectFill(CGRect(x: 52, y: 10, width: 24, height: 108)); UIRectFill(CGRect(x: 10, y: 52, width: 108, height: 24))
            case "J":
                circle(54).fill()
            default:
                circle(54).fill(); UIColor(white: 0.95, alpha: 1).setFill(); circle(26).fill(); accent.setFill(); circle(11).fill()
            }
        }
        guard let cg = image.cgImage, let t = try? TextureResource(image: cg, options: .init(semantic: .color)) else { return nil }
        decals[owner] = t
        return t
    }
}
