// Isometric 2D battle board. The scene (backdrop name, unit paths, timed shots, all in picture pixels) is built by the shared TypeScript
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

/// Baked art for one battle: the terrain backdrop and one sprite per owner/type/facing, from the app bundle
/// (copied from apps/web/public/battle2d by `pnpm ios:assets`, flattened to b2d_* names).
struct Battle2DArt {
    struct Sprite { let image: UIImage; let w, h, ax, ay: Double }
    let bg: UIImage?
    let sprites: [String: Sprite]

    static func key(_ a: Scene2D.Actor, face: Int? = nil) -> String { "\(a.owner)_\(a.type == "mobile_aa_gun" ? "aa_gun" : a.type)_\((face ?? a.face) > 0 ? "r" : "l")" }

    static func load(for scene: Scene2D) -> Battle2DArt {
        func image(_ name: String, _ ext: String) -> UIImage? {
            guard let url = Bundle.main.url(forResource: name, withExtension: ext) else { return nil }
            return UIImage(contentsOfFile: url.path)
        }
        var meta: [String: [String: Double]] = [:]
        if let url = Bundle.main.url(forResource: "b2d_sprites", withExtension: "json"), let data = try? Data(contentsOf: url) {
            meta = (try? JSONDecoder().decode([String: [String: Double]].self, from: data)) ?? [:]
        }
        var sprites: [String: Sprite] = [:]
        for a in scene.actors {
            // aircraft turn as they circle, so both facings are needed
            for k in (a.air ? [key(a, face: 1), key(a, face: -1)] : [key(a)]) {
                if sprites[k] == nil, let m = meta[k], let img = image("b2d_\(k)", "webp"), let w = m["w"], let h = m["h"], let ax = m["ax"], let ay = m["ay"] {
                    sprites[k] = Sprite(image: img, w: w, h: h, ax: ax, ay: ay)
                }
            }
        }
        return Battle2DArt(bg: image("b2d_bg_\(scene.bg)", "jpg"), sprites: sprites)
    }
}

struct Battle2DSceneView: View {
    let scene: Scene2D
    let hud: BattleHUD
    @State private var clock = Battle2DClock()
    private let art: Battle2DArt

    init(scene: Scene2D, hud: BattleHUD) {
        self.scene = scene
        self.hud = hud
        art = Battle2DArt.load(for: scene)
    }

    var body: some View {
        ZStack {
            Color(hex: "#140e08")
            // The terrain never changes, so it sits in its own canvas that SwiftUI draws once.
            Canvas { ctx, size in
                var c = ctx
                c.scaleBy(x: size.width / scene.w, y: size.height / scene.h)
                if let bg = art.bg {
                    c.draw(Image(uiImage: bg), in: CGRect(x: 0, y: 0, width: scene.w, height: scene.h))
                } else {
                    c.fill(Path(CGRect(x: 0, y: 0, width: scene.w, height: scene.h)), with: .color(Color(hex: scene.sea ? "#2a4a5a" : "#9a8a60")))
                }
            }
            .aspectRatio(scene.w / scene.h, contentMode: .fit)
            .overlay {
                TimelineView(.animation) { tl in
                    let t = clock.time(at: tl.date, speed: hud.paused ? 0 : Double(hud.speed), dur: scene.dur)
                    Canvas { ctx, size in
                        var c = ctx
                        c.scaleBy(x: size.width / scene.w, y: size.height / scene.h)
                        Battle2DPainter.paint(&c, scene, t, art.sprites)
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
        var rollSig = ""
        var counts = (-1, -1)
        while !Task.isCancelled {
            let t = clock.t
            hud.time = t
            var bi = -1
            for (i, b) in scene.banners.enumerated() where b.t <= t { bi = i }
            if bi != bannerIndex {
                bannerIndex = bi
                let text = bi >= 0 ? scene.banners[bi].text : ""
                hud.banner = text == scene.name ? scene.name : text
            }
            let bt = bi >= 0 ? scene.banners[bi].t : 0
            // the dice on screen are the current round's; animated dice start tumbling `lead` seconds before they land
            let lead = hud.animatedDice ? scene.diceLead : 0
            var landed = 0, spinning = 0
            for r in scene.rolls { if r.t <= t { landed += 1 } else if r.t - lead <= t { spinning += 1 } else { break } }
            let tick = spinning > 0 ? Int(t * 14) : 0
            let sig = "\(landed)|\(spinning)|\(tick)|\(bi)|\(lead > 0)"
            if sig != rollSig {
                rollSig = sig
                let mine = scene.rolls.filter { $0.t - lead <= t && $0.t >= bt - 1e-6 }
                func tally(_ side: String) -> BattleHUD.Tally {
                    let all = mine.filter { $0.side == side }, done = all.filter { $0.t <= t }
                    let shown = all.suffix(8).map { BattleHUD.Chip(id: $0.id, shooter: $0.shooter, owner: $0.owner, side: $0.side, need: $0.need, roll: $0.roll, hit: $0.hit, spin: $0.t > t) }
                    return BattleHUD.Tally(shown: shown, total: done.count, hits: done.filter(\.hit).count)
                }
                hud.diceAtk = tally("atk"); hud.diceDef = tally("def")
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
            try? await Task.sleep(for: .milliseconds(70))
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

    /// Height (in picture pixels) an aircraft hovers above its shadow; matches ISO.lift in scene2d.ts.
    static let lift: Double = 96

    /// Where an aircraft is on its loop (picture pixels from its station); it keeps flying until it is shot down.
    static func flyOff(_ a: Scene2D.Actor, _ t: Double) -> CGPoint {
        guard let f = a.fly else { return .zero }
        let th = f.w * min(t, a.dieAt ?? t) + f.ph
        return CGPoint(x: f.rx * cos(th), y: f.ry * sin(th))
    }

    /// +1 faces right: an aircraft banks round the loop so its nose follows its motion; everything else keeps its facing.
    static func faceAt(_ a: Scene2D.Actor, _ t: Double) -> Int {
        guard let f = a.fly else { return a.face }
        return sin(f.w * min(t, a.dieAt ?? t) + f.ph) <= 0 ? 1 : -1
    }

    static func position(_ a: Scene2D.Actor, _ t: Double) -> CGPoint {
        let s = station(a, t), o = flyOff(a, t)
        return CGPoint(x: s.x + o.x, y: s.y + o.y)
    }

    private static func station(_ a: Scene2D.Actor, _ t: Double) -> CGPoint {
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

    static func paint(_ ctx: inout GraphicsContext, _ s: Scene2D, _ t: Double, _ sprites: [String: Battle2DArt.Sprite]) {
        // shell scars stay on the ground once the blast has gone
        for sh in s.shots where sh.hit && !sh.water && sh.kind != "flak" && t >= sh.t1 {
            let k = min(1, (t - sh.t1) / 0.4) * (sh.big ? 1 : 0.6)
            let m = sh.big ? 1.3 : 0.8
            var c = ctx; c.opacity = 0.3 * k
            c.fill(Path(ellipseIn: CGRect(x: sh.to[0] - 15 * m, y: sh.to[1] + 14 - 8 * m, width: 30 * m, height: 16 * m)), with: .color(Color(hex: "#17110a")))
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
        for a in order { actor(&ctx, a, t, sprites[Battle2DArt.key(a, face: faceAt(a, t))], recoil[a.id] ?? 0) }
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

    private static func actor(_ ctx: inout GraphicsContext, _ a: Scene2D.Actor, _ t: Double, _ sp: Battle2DArt.Sprite?, _ recoil: Double) {
        let dead = a.dieAt != nil && t >= a.dieAt!
        let since = dead ? t - a.dieAt! : 0
        let p = position(a, t)
        let u = max(0.15, min(1.1, a.sc)) * (a.sea ? 0.8 : 1)
        let idle = dead ? 0 : sin(t * 1.7 + hash(a.id) * 6.28) * (a.air ? 2.5 : a.sea ? 1.6 : 0)
        let lift: Double = a.air ? Battle2DPainter.lift * u : 0
        let x = p.x - Double(faceAt(a, t)) * recoil * 3, y = p.y + idle
        let w = sp.map { $0.w * 0.5 * u } ?? 60 * u, h = sp.map { $0.h * 0.5 * u } ?? 40 * u
        if dead && a.air && since > 0.7 { return }
        if dead && a.sea && since > 1.8 { return }
        let fade = dead ? (a.air ? 1 - ramp(since / 0.6) : a.sea ? 1 - ramp(since / 1.8) : 0.5) : 1
        let sink = dead && a.sea ? ramp(since / 1.8) * h * 0.35 : 0
        // scorch where it fell
        if dead && !a.air && !a.sea { oval(ctx, p.x, p.y, w * 0.34, w * 0.15, "#14100a", min(0.45, since * 1.2)) }
        // soft ground shadow (the light comes from the upper left) and, for ships, a ring of foam on the waterline
        do {
            var c = ctx; c.opacity = (a.air ? 0.22 : 0.3) * fade
            let sx = x + w * (a.air ? 0.1 : 0.12) + lift * 0.45, sy = y + w * 0.03 + lift * 0.1
            let rx = w * (a.air ? 0.34 : 0.4), ry = w * (a.air ? 0.12 : 0.15)
            var shadow = Path(ellipseIn: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
            shadow = shadow.applying(CGAffineTransform(rotationAngle: 0.15)).applying(CGAffineTransform(translationX: sx, y: sy))
            c.fill(shadow, with: .color(Color(hex: "#0a0804")))
        }
        // the owner's colour: a ring under every piece (under the shadow for aircraft) so the sides read at a glance
        if a.sea {
            var c = ctx; c.opacity = 0.22 * fade
            c.stroke(Path(ellipseIn: CGRect(x: x - w * 0.38, y: y + 2 - w * 0.13, width: w * 0.76, height: w * 0.26)), with: .color(Color(hex: "#eaf4f4")), lineWidth: 2)
        }
        do {
            var c = ctx
            let rw = a.air ? 0.34 : (a.sea ? 0.3 : 0.34), ry = a.air ? w * 0.12 : w * rw * 0.42
            let cx = a.air ? x + w * 0.1 + lift * 0.45 : x, cy = a.air ? y + w * 0.03 + lift * 0.1 : y
            let ring = Path(ellipseIn: CGRect(x: cx - w * rw, y: cy - ry, width: w * rw * 2, height: ry * 2))
            if !a.air { c.opacity = 0.3 * fade; c.fill(ring, with: .color(Color(hex: a.color))) }
            c.opacity = 0.9 * fade
            c.stroke(ring, with: .color(Color(hex: a.color)), lineWidth: 2.5)
        }
        if let sp {
            var c = ctx; c.opacity = fade
            c.translateBy(x: x, y: y - lift + sink)
            if dead && a.air { c.rotate(by: .radians(since * 1.6)); c.translateBy(x: 0, y: since * 90) }
            c.draw(Image(uiImage: sp.image), in: CGRect(x: -sp.ax * 0.5 * u, y: -sp.ay * 0.5 * u, width: w, height: h))
        } else {
            var c = ctx; c.opacity = fade
            c.fill(Path(CGRect(x: x - w / 2, y: y - h, width: w, height: h)), with: .color(Color(hex: a.color)))
        }
        // smoke: a lingering column from damaged and wrecked pieces
        let hurt = a.hurtAt != nil && t >= a.hurtAt!
        if hurt || (dead && !(a.sea && since > 1.2)) {
            let t0 = dead ? a.dieAt! : a.hurtAt!
            let age = t - t0
            for i in 0..<4 {
                let q = (age * 0.5 + Double(i) * 0.25).truncatingRemainder(dividingBy: 1)
                let k = hash(a.id + String(i))
                disc(ctx, p.x + (k - 0.5) * w * 0.3 + q * 12, p.y - lift - h * 0.35 - q * 46, 5 + q * 14, dead ? "#2b2824" : "#6c6860", (1 - q) * (dead ? 0.5 : 0.32))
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
