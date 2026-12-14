// Top-down 2D battle board. The scene (terrain primitives, unit paths, timed shots) is built by the shared TypeScript
// scene builder (apps/web/src/battle2d/scene2d.ts), so web and iOS show the same battle; this file only paints it,
// mirroring apps/web/src/battle2d/draw2d.ts, and feeds the shared HUD (dice, counts, round banner).
import SwiftUI

/// Playback clock: advances by real time scaled by the speed button; stops at the end of the scene.
@MainActor
final class Battle2DClock {
    private(set) var t: Double = 0
    private var last: Date?
    func time(at now: Date, speed: Double, dur: Double) -> Double {
        defer { last = now }
        guard let last else { return t }
        t = min(dur, t + min(0.1, now.timeIntervalSince(last)) * speed)
        return t
    }
}

struct Battle2DSceneView: View {
    let scene: Scene2D
    let hud: BattleHUD
    @State private var clock = Battle2DClock()
    private let sprites: [String: UIImage]

    init(scene: Scene2D, hud: BattleHUD) {
        self.scene = scene
        self.hud = hud
        var loaded: [String: UIImage] = [:]
        for a in scene.actors {
            let key = "\(a.owner)_\(a.type)"
            if loaded[key] == nil, let url = Bundle.main.url(forResource: "piece_\(key)", withExtension: "png"), let image = UIImage(contentsOfFile: url.path) { loaded[key] = image }
        }
        sprites = loaded
    }

    var body: some View {
        ZStack {
            Color(hex: "#140e08")
            // The terrain never changes, so it sits in its own canvas that SwiftUI draws once.
            Canvas { ctx, size in
                var c = ctx
                c.scaleBy(x: size.width / scene.w, y: size.height / scene.h)
                Battle2DPainter.ops(&c, scene.ground)
            }
            .aspectRatio(scene.w / scene.h, contentMode: .fit)
            .overlay {
                TimelineView(.animation) { tl in
                    let t = clock.time(at: tl.date, speed: Double(hud.speed), dur: scene.dur)
                    Canvas { ctx, size in
                        var c = ctx
                        c.scaleBy(x: size.width / scene.w, y: size.height / scene.h)
                        Battle2DPainter.paint(&c, scene, t, sprites)
                    }
                }
            }
        }
        .task { await syncHUD() }
        .accessibilityHidden(true)
    }

    /// Pushes what is on the board into the shared HUD a dozen times a second.
    private func syncHUD() async {
        var bannerIndex = -2
        var rollCount = -1
        var counts = (-1, -1)
        while !Task.isCancelled {
            let t = clock.t
            var bi = -1
            for (i, b) in scene.banners.enumerated() where b.t <= t { bi = i }
            if bi != bannerIndex {
                bannerIndex = bi
                let text = bi >= 0 ? scene.banners[bi].text : ""
                hud.banner = text == scene.name ? scene.name : text
            }
            let bt = bi >= 0 ? scene.banners[bi].t : 0
            let shown = scene.rolls.filter { $0.t <= t && $0.t >= bt }
            if shown.count != rollCount {
                rollCount = shown.count
                var rows: [BattleHUD.Roll] = []
                for side in ["atk", "def"] {
                    for r in shown.filter({ $0.side == side }).suffix(8) {
                        rows.append(.init(id: r.id, shooter: r.shooter, owner: r.owner, side: r.side, need: r.need, roll: r.roll, hit: r.hit))
                    }
                }
                hud.rolls = rows
            }
            var atk = 0, def = 0
            var ap = (atk: 0, def: 0), dp = (atk: 0, def: 0)
            for a in scene.actors where a.counts && (a.dieAt == nil || t < a.dieAt!) {
                if a.side == "atk" { atk += 1; ap.atk += a.atk; ap.def += a.def } else { def += 1; dp.atk += a.atk; dp.def += a.def }
            }
            if counts != (atk, def) {
                counts = (atk, def)
                hud.attackers = atk; hud.defenders = def
                hud.attackerPower = ap; hud.defenderPower = dp
            }
            if t >= scene.dur, !hud.finished { hud.banner = ""; hud.finished = true }
            try? await Task.sleep(for: .milliseconds(80))
        }
    }
}

/// Pure painting rules for the 2D board, a line-for-line twin of apps/web/src/battle2d/draw2d.ts.
enum Battle2DPainter {
    static func ops(_ ctx: inout GraphicsContext, _ list: [Scene2D.Op]) {
        for o in list {
            var c = ctx
            c.opacity = o.a ?? 1
            switch o.k {
            case "rect":
                guard let x = o.x, let y = o.y, let w = o.w, let h = o.h, let f = o.f else { continue }
                c.fill(Path(CGRect(x: x, y: y, width: w, height: h)), with: .color(Color(hex: f)))
            case "circ":
                guard let x = o.x, let y = o.y, let r = o.r else { continue }
                paint(&c, Path(ellipseIn: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)), o)
            case "ell":
                guard let x = o.x, let y = o.y, let rx = o.rx, let ry = o.ry else { continue }
                var p = Path(ellipseIn: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
                p = p.applying(CGAffineTransform(rotationAngle: o.rot ?? 0)).applying(CGAffineTransform(translationX: x, y: y))
                paint(&c, p, o)
            case "poly":
                guard let pts = o.p, pts.count >= 4 else { continue }
                var p = Path()
                p.move(to: CGPoint(x: pts[0], y: pts[1]))
                var i = 2
                while i + 1 < pts.count { p.addLine(to: CGPoint(x: pts[i], y: pts[i + 1])); i += 2 }
                if o.c == true { p.closeSubpath() }
                paint(&c, p, o)
            case "rg":
                guard let x = o.x, let y = o.y, let r = o.r, let c0 = o.c0, let c1 = o.c1 else { continue }
                c.opacity = 1
                let g = Gradient(stops: [.init(color: Color(hex: c0).opacity(o.a0 ?? 0), location: 0.45), .init(color: Color(hex: c1).opacity(o.a1 ?? 0), location: 1)])
                c.fill(Path(CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)), with: .radialGradient(g, center: CGPoint(x: x, y: y), startRadius: 0, endRadius: r))
            case "lg":
                guard let x = o.x, let y = o.y, let w = o.w, let h = o.h, let c0 = o.c0, let c1 = o.c1 else { continue }
                c.opacity = 1
                let g = Gradient(colors: [Color(hex: c0).opacity(o.a0 ?? 0), Color(hex: c1).opacity(o.a1 ?? 0)])
                let vertical = o.vertical == true
                c.fill(Path(CGRect(x: x, y: y, width: w, height: h)), with: .linearGradient(g, startPoint: vertical ? CGPoint(x: 0, y: y) : CGPoint(x: x, y: 0), endPoint: vertical ? CGPoint(x: 0, y: y + h) : CGPoint(x: x + w, y: 0)))
            default: break
            }
        }
    }

    private static func paint(_ c: inout GraphicsContext, _ path: Path, _ o: Scene2D.Op) {
        if let f = o.f { c.fill(path, with: .color(Color(hex: f))) }
        if let s = o.s { c.stroke(path, with: .color(Color(hex: s)), style: StrokeStyle(lineWidth: o.sw ?? 1, lineCap: .round, lineJoin: .round)) }
    }

    static func hash(_ s: String) -> Double {
        var h: UInt32 = 2166136261
        for u in s.utf16 { h = (h ^ UInt32(u)) &* 16777619 }
        return Double(h) / 4294967296
    }

    static func ramp(_ x: Double) -> Double { max(0, min(1, x)) }
    static func ease(_ x: Double) -> Double { let c = ramp(x); return c * c * (3 - 2 * c) }

    static func size(_ a: Scene2D.Actor) -> Double {
        let base: [String: Double] = ["infantry": 70, "artillery": 118, "tank": 130, "aa_gun": 96, "fighter": 118, "bomber": 150, "submarine": 128, "destroyer": 150, "cruiser": 168, "carrier": 190, "battleship": 190, "transport": 160]
        return (base[a.type] ?? 100) * a.sc
    }

    static func position(_ a: Scene2D.Actor, _ t: Double) -> CGPoint {
        let p = a.path
        guard let first = p.first else { return .zero }
        if t <= first.t { return CGPoint(x: first.x, y: first.y) }
        for i in 1..<max(p.count, 1) where t < p[i].t {
            let q = p[i - 1], n = p[i]
            let f = ease((t - q.t) / max(n.t - q.t, 1e-6))
            return CGPoint(x: q.x + (n.x - q.x) * f, y: q.y + (n.y - q.y) * f)
        }
        return CGPoint(x: p[p.count - 1].x, y: p[p.count - 1].y)
    }

    static func paint(_ ctx: inout GraphicsContext, _ s: Scene2D, _ t: Double, _ sprites: [String: UIImage]) {
        // shell scars stay on the ground once the blast has gone
        for sh in s.shots where sh.hit && !sh.water && sh.kind != "flak" && t >= sh.t1 {
            let k = min(1, (t - sh.t1) / 0.4) * (sh.big ? 1 : 0.6)
            let m = sh.big ? 1.3 : 0.8
            var c = ctx; c.opacity = 0.3 * k
            c.fill(Path(ellipseIn: CGRect(x: sh.to[0] - 15 * m, y: sh.to[1] + 3 - 8 * m, width: 30 * m, height: 16 * m)), with: .color(Color(hex: "#17110a")))
        }
        var recoil: [String: Double] = [:]
        for sh in s.shots {
            let q = (t - sh.t0) / 0.18
            if q >= 0 && q < 1 { recoil[sh.shooter] = max(recoil[sh.shooter] ?? 0, sin(q * Double.pi)) }
        }
        let order = s.actors.sorted { a, b in
            if a.air != b.air { return !a.air }
            return position(a, t).y < position(b, t).y
        }
        for a in order { actor(&ctx, a, t, sprites["\(a.owner)_\(a.type)"], recoil[a.id] ?? 0) }
        for sh in s.shots where t >= sh.t0 - 0.01 && t < sh.t1 + 1.5 { shot(&ctx, sh, t) }
        ops(&ctx, s.overlay)
    }

    private static func disc(_ ctx: GraphicsContext, _ x: Double, _ y: Double, _ r: Double, _ color: String, _ a: Double) {
        var c = ctx; c.opacity = a
        c.fill(Path(ellipseIn: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)), with: .color(Color(hex: color)))
    }

    private static func oval(_ ctx: GraphicsContext, _ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ color: String, _ a: Double) {
        var c = ctx; c.opacity = a
        c.fill(Path(ellipseIn: CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2)), with: .color(Color(hex: color)))
    }

    private static func actor(_ ctx: inout GraphicsContext, _ a: Scene2D.Actor, _ t: Double, _ image: UIImage?, _ recoil: Double) {
        let dead = a.dieAt != nil && t >= a.dieAt!
        let since = dead ? t - a.dieAt! : 0
        let p = position(a, t), w = size(a)
        let idle = dead ? 0 : sin(t * 1.7 + hash(a.id) * 6.28) * (a.air ? 3 : a.sea ? 2.4 : 0.8)
        let lift: Double = a.air ? 20 : 0
        let x = p.x - Double(a.face) * recoil * 7, y = p.y + idle
        if dead { oval(ctx, p.x, p.y + 4, w * 0.3, w * 0.14, "#14100a", min(0.4, since * 1.2)) }
        if dead && a.air && since > 0.6 { return }
        let fade = dead ? (a.air ? 1 - ramp(since / 0.5) : 0.38) : 1
        oval(ctx, x + 4 + lift * 0.5, y + w * 0.16 + lift, w * 0.42, w * 0.17, "#0a0804", 0.28 * fade)
        if !a.air {
            let ring = Path(ellipseIn: CGRect(x: x - w * 0.46, y: y + w * 0.12 - w * 0.2, width: w * 0.92, height: w * 0.4))
            var c = ctx; c.opacity = 0.9 * fade
            c.stroke(ring, with: .color(Color(hex: a.color)), lineWidth: 3)
            c.opacity = 0.18 * fade
            c.fill(ring, with: .color(Color(hex: a.color)))
        }
        if let image {
            let h = w * Double(image.size.height / image.size.width)
            var c = ctx; c.opacity = fade
            c.translateBy(x: x, y: y - lift)
            if a.face < 0 { c.scaleBy(x: -1, y: 1) }
            if dead && a.air { c.rotate(by: .radians(since * 2.2)); c.scaleBy(x: 1 + since * 0.3, y: 1 + since * 0.3) }
            c.draw(Image(uiImage: image), in: CGRect(x: -w / 2, y: -h * 0.62, width: w, height: h))
        } else {
            var c = ctx; c.opacity = fade
            c.fill(Path(CGRect(x: x - w / 2, y: y - w * 0.3, width: w, height: w * 0.6)), with: .color(Color(hex: a.color)))
        }
        // smoke: a lingering column from damaged and wrecked pieces
        let hurt = a.hurtAt != nil && t >= a.hurtAt!
        if hurt || dead {
            let t0 = dead ? a.dieAt! : a.hurtAt!
            let age = t - t0
            for i in 0..<4 {
                let q = (age * 0.5 + Double(i) * 0.25).truncatingRemainder(dividingBy: 1)
                let k = hash(a.id + String(i))
                disc(ctx, p.x + (k - 0.5) * w * 0.4 + q * 14, p.y - lift - q * 46, 5 + q * 15, dead ? "#2b2824" : "#6c6860", (1 - q) * (dead ? 0.5 : 0.32))
            }
        }
    }

    private static func shot(_ ctx: inout GraphicsContext, _ sh: Scene2D.Shot, _ t: Double) {
        let fx = sh.from[0], fy = sh.from[1], tx = sh.to[0], ty = sh.to[1]
        let dur = sh.t1 - sh.t0
        let f = (t - sh.t0) / dur
        if t >= sh.t0 && t < sh.t0 + 0.14 {
            let q = (t - sh.t0) / 0.14
            disc(ctx, fx, fy, (sh.big ? 13 : 8) * (0.6 + q), "#ffe9a8", 1 - q)
            disc(ctx, fx, fy, (sh.big ? 7 : 4) * (0.6 + q), "#ff9a3a", 1 - q)
        }
        if f >= 0 && f <= 1 {
            let hx = fx + (tx - fx) * f, hy = fy + (ty - fy) * f
            let ang = atan2(ty - fy, tx - fx)
            switch sh.kind {
            case "tracer":
                let tail = max(0, f - 0.35)
                var line = Path()
                line.move(to: CGPoint(x: fx + (tx - fx) * tail, y: fy + (ty - fy) * tail))
                line.addLine(to: CGPoint(x: hx, y: hy))
                var c = ctx; c.opacity = 0.45
                c.stroke(line, with: .color(Color(hex: "#ffcf6a")), style: StrokeStyle(lineWidth: sh.big ? 6 : 4, lineCap: .round))
                c.opacity = 1
                c.stroke(line, with: .color(Color(hex: "#fff6d6")), style: StrokeStyle(lineWidth: sh.big ? 2.6 : 1.6, lineCap: .round))
            case "shell", "bomb":
                let lift = sin(f * Double.pi) * sh.arc
                oval(ctx, hx, hy + 3, 6, 3, "#000000", 0.25)
                for i in 1...5 {
                    let g = max(0, f - Double(i) * 0.03), gl = sin(g * Double.pi) * sh.arc
                    disc(ctx, fx + (tx - fx) * g, fy + (ty - fy) * g - gl, 3.4 - Double(i) * 0.4, "#e8e2d0", 0.5 - Double(i) * 0.08)
                }
                disc(ctx, hx, hy - lift, sh.kind == "bomb" ? 4.5 : 3.6, sh.kind == "bomb" ? "#232323" : "#ffe9b0", 1)
            case "torpedo":
                var line = Path()
                line.move(to: CGPoint(x: fx, y: fy)); line.addLine(to: CGPoint(x: hx, y: hy))
                var c = ctx; c.opacity = 0.8
                c.stroke(line, with: .color(Color(hex: "#eaf4f6")), style: StrokeStyle(lineWidth: 3, dash: [9, 7]))
                var b = ctx
                b.translateBy(x: hx, y: hy); b.rotate(by: .radians(ang))
                b.fill(Path(CGRect(x: -9, y: -2.4, width: 18, height: 4.8)), with: .color(Color(hex: "#2c3338")))
            case "flak":
                var line = Path()
                line.move(to: CGPoint(x: fx, y: fy)); line.addLine(to: CGPoint(x: hx, y: hy))
                var c = ctx; c.opacity = 0.35
                c.stroke(line, with: .color(Color(hex: "#ffe9a8")), lineWidth: 1.2)
            default: break
            }
        }
        let age = t - sh.t1
        guard age >= 0 && age < 1.4 else { return }
        if sh.kind == "flak" {
            let q = ramp(age / 0.9)
            disc(ctx, tx, ty - 16, 8 + q * 20, sh.hit ? "#2a2724" : "#58534c", (1 - q) * 0.8)
            if age < 0.12 { disc(ctx, tx, ty - 16, 12, "#ffd36a", 1 - age / 0.12) }
            return
        }
        let R: Double = sh.big ? 1.5 : 1
        if sh.hit {
            let q = ramp(age / 0.5)
            if age < 0.5 {
                disc(ctx, tx, ty, (10 + q * 30) * R, "#fff1b8", 1 - q)
                disc(ctx, tx, ty, (6 + q * 20) * R, "#ff8a2a", 1 - q)
                var c = ctx; c.opacity = 1 - q
                for i in 0..<9 {
                    let a = Double(i) / 9 * 6.28 + sh.t0, d0 = 12 * R + q * 20, d1 = d0 + 16 + q * 26
                    var spark = Path()
                    spark.move(to: CGPoint(x: tx + cos(a) * d0, y: ty + sin(a) * d0)); spark.addLine(to: CGPoint(x: tx + cos(a) * d1, y: ty + sin(a) * d1))
                    c.stroke(spark, with: .color(Color(hex: "#ffd890")), lineWidth: 2)
                }
            }
            let sm = ramp(age / 1.4)
            disc(ctx, tx, ty - sm * 26, (12 + sm * 26) * R, "#34302a", (1 - sm) * 0.5)
        } else {
            let q = ramp(age / 0.9)
            if sh.water {
                var c = ctx; c.opacity = (1 - q) * 0.7
                c.stroke(Path(ellipseIn: CGRect(x: tx - (8 + q * 32) * R, y: ty - (4 + q * 15) * R, width: (8 + q * 32) * R * 2, height: (4 + q * 15) * R * 2)), with: .color(Color(hex: "#e8f1f2")), lineWidth: 3)
                disc(ctx, tx, ty - q * 14, 7 * (1 - q) * R, "#e8f1f2", (1 - q) * 0.7)
            } else {
                disc(ctx, tx, ty - q * 10, (8 + q * 18) * R, "#b8a37a", (1 - q) * 0.7)
            }
        }
    }
}
