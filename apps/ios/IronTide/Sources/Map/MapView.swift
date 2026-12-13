// The interactive atlas: an MTKView that owns the camera and gestures. It renders on demand, and at the
// display's full refresh rate (120 Hz on ProMotion) while a gesture or camera flight is running.
import MetalKit
import SwiftUI

struct MapView: UIViewRepresentable {
    let store: GameStore
    let vm: MapVM
    /// Parts of the view covered by floating chrome; framing and focusing keep clear of them.
    var covered: UIEdgeInsets
    var focus: (loc: String, n: Int)?
    /// The human player's biggest factory: a narrow window opens there instead of on the middle of the world.
    var home: String?

    func makeUIView(context: Context) -> AtlasView {
        let v = AtlasView(rules: store.rules)
        v.onTap = { [weak store] loc in store?.tap(loc) }
        return v
    }

    func updateUIView(_ v: AtlasView, context: Context) {
        v.covered = covered
        v.renderer?.update(vm)
        if let home { v.setHome(home) }
        if let focus, focus.n != v.focusSeen { v.focusSeen = focus.n; v.fly(to: focus.loc) }
        v.setNeedsDisplay()
    }
}

final class AtlasView: MTKView, UIGestureRecognizerDelegate {
    private(set) var renderer: MapRenderer?
    var onTap: ((String?) -> Void)?
    var covered: UIEdgeInsets = .zero
    var focusSeen = 0
    private var laidOut: CGSize = .zero
    private var userMoved = false
    private var home: String?
    private var link: CADisplayLink?
    private var velocity = CGPoint.zero
    private var flight: (from: Camera, to: Camera, start: CFTimeInterval)?

    init(rules: Rules) {
        super.init(frame: .zero, device: nil)
        renderer = MapRenderer(view: self, rules: rules)
        delegate = renderer
        isPaused = true
        enableSetNeedsDisplay = true
        backgroundColor = UIColor(hex: "#98b7bf")

        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned))
        pan.maximumNumberOfTouches = 2
        pan.allowedScrollTypesMask = .all
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched))
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        for g in [pan, pinch, tap] as [UIGestureRecognizer] { g.delegate = self; addGestureRecognizer(g) }

        isAccessibilityElement = true
        accessibilityLabel = "World map"
        registerForTraitChanges([UITraitDisplayScale.self]) { (v: AtlasView, _) in v.setNeedsLayout() }
    }

    required init(coder: NSCoder) { fatalError("not used") }

    func gestureRecognizer(_ a: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith b: UIGestureRecognizer) -> Bool {
        !(a is UITapGestureRecognizer || b is UITapGestureRecognizer)
    }

    // MARK: - Camera

    private var world: SIMD2<Float> { [MapData.shared.w, MapData.shared.h] }
    private var size: SIMD2<Float> { [Float(bounds.width), Float(bounds.height)] }
    // the whole world fits beside a side panel, not under it
    private var fitScale: Float { min((size.x - Float(covered.left + covered.right)) / world.x, size.y / world.y) }

    private var visibleCenter: SIMD2<Float> {
        let w = Float(covered.left) + (size.x - Float(covered.left + covered.right)) / 2
        let h = Float(covered.top) + (size.y - Float(covered.top + covered.bottom)) / 2
        return [w, h]
    }

    private func clamp(_ c: Camera) -> Camera {
        var c = c
        c.scale = min(7, max(fitScale, c.scale))
        let content = world * c.scale
        let pad: [Float] = [Float(covered.left), Float(covered.right), Float(covered.top), Float(covered.bottom)]
        for axis in 0..<2 {
            let lead = axis == 0 ? pad[0] : pad[2], trail = axis == 0 ? pad[1] : pad[3]
            let room = size[axis] - lead - trail
            if content[axis] <= room { c.offset[axis] = lead + (room - content[axis]) / 2 }
            else { c.offset[axis] = min(lead, max(size[axis] - trail - content[axis], c.offset[axis])) }
        }
        return c
    }

    private func setCamera(_ c: Camera) {
        guard let renderer, size.x > 0 else { return }
        renderer.camera = clamp(c)
        renderer.rebuildIfZoomed()
        setNeedsDisplay()
    }

    /// Called on every size change: rotation, split view, fold and unfold. The point in the middle of the
    /// map stays in the middle and the zoom keeps its proportion to the new window.
    override func layoutSubviews() {
        super.layoutSubviews()
        guard let renderer, bounds.width > 1, bounds.height > 1 else { return }
        let old = laidOut
        laidOut = bounds.size
        renderer.viewSize = size
        renderer.setDisplayScale(traitCollection.displayScale)
        if old == bounds.size { return }
        if renderer.camera.scale == 0 || !userMoved {
            frameWholeFront()
        } else {
            var c = renderer.camera
            let oldSize = SIMD2<Float>(Float(old.width), Float(old.height))
            let center = (oldSize / 2 - c.offset) / c.scale
            let oldFit = min(oldSize.x / world.x, oldSize.y / world.y)
            c.scale *= min(1.6, max(0.6, fitScale / oldFit))
            c.offset = size / 2 - center * c.scale
            setCamera(c)
        }
    }

    func setHome(_ loc: String) {
        guard loc != home else { return }
        home = loc
        if !userMoved, laidOut != .zero { frameWholeFront() }
    }

    private func frameWholeFront() {
        guard let renderer else { return }
        // wide windows show the whole world; tall ones (a phone held upright) fill the height on Europe
        let room = size.y - Float(covered.top + covered.bottom)
        let tall = size.x / max(1, room) < 1.3
        let scale = tall ? max(fitScale, room / world.y) : fitScale
        let x = home.flatMap { MapData.shared.anchor($0) }?.x ?? 1090
        let target: SIMD2<Float> = tall ? [x, world.y / 2] : world / 2
        let c = Camera(scale: scale, offset: visibleCenter - target * scale)
        renderer.camera = clamp(c)
        renderer.rebuildOverlay()
        setNeedsDisplay()
    }

    private func zoom(_ factor: Float, around p: CGPoint) {
        guard let renderer else { return }
        var c = renderer.camera
        let at = SIMD2<Float>(Float(p.x), Float(p.y))
        let k = min(7, max(fitScale, c.scale * factor)) / c.scale
        c.offset = at - (at - c.offset) * k
        c.scale *= k
        setCamera(c)
    }

    func fly(to loc: String) {
        guard let renderer, let a = MapData.shared.anchor(loc), renderer.camera.scale > 0 else { return }
        userMoved = true
        let scale = max(1.6, renderer.camera.scale)
        let to = clamp(Camera(scale: scale, offset: visibleCenter - a * scale))
        velocity = .zero
        flight = (renderer.camera, to, CACurrentMediaTime())
        startLink()
    }

    // MARK: - Animation

    private func startLink() {
        guard link == nil else { return }
        let l = CADisplayLink(target: self, selector: #selector(step))
        l.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        l.add(to: .main, forMode: .common)
        link = l
    }
    private func stopLink() { link?.invalidate(); link = nil; flight = nil; velocity = .zero }

    @objc private func step(_ l: CADisplayLink) {
        guard let renderer else { return stopLink() }
        if let f = flight {
            let t = Float(min(1, (CACurrentMediaTime() - f.start) / 0.5))
            let e = t * t * (3 - 2 * t)
            let scale = exp(log(f.from.scale) * (1 - e) + log(f.to.scale) * e)
            let fromC = (visibleCenter - f.from.offset) / f.from.scale, toC = (visibleCenter - f.to.offset) / f.to.scale
            let center = fromC + (toC - fromC) * e
            setCamera(Camera(scale: scale, offset: visibleCenter - center * scale))
            if t >= 1 { stopLink() }
        } else {
            let dt = Float(l.targetTimestamp - l.timestamp)
            var c = renderer.camera
            c.offset += SIMD2<Float>(Float(velocity.x), Float(velocity.y)) * dt
            setCamera(c)
            let decay = pow(0.05, CGFloat(dt))
            velocity.x *= decay; velocity.y *= decay
            if hypot(velocity.x, velocity.y) < 12 { stopLink() }
        }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        stopLink()
        super.touchesBegan(touches, with: event)
    }

    // MARK: - Gestures

    @objc private func panned(_ g: UIPanGestureRecognizer) {
        guard let renderer else { return }
        userMoved = true
        let d = g.translation(in: self)
        g.setTranslation(.zero, in: self)
        var c = renderer.camera
        c.offset += [Float(d.x), Float(d.y)]
        setCamera(c)
        if g.state == .ended {
            velocity = g.velocity(in: self)
            if hypot(velocity.x, velocity.y) > 120 { startLink() }
        }
    }

    @objc private func pinched(_ g: UIPinchGestureRecognizer) {
        userMoved = true
        zoom(Float(g.scale), around: g.location(in: self))
        g.scale = 1
        if g.state == .ended { renderer?.rebuildIfZoomed(tolerance: 1.01); setNeedsDisplay() }
    }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        guard let renderer, renderer.camera.scale > 0 else { return }
        let p = g.location(in: self)
        let s = SIMD2<Float>(Float(p.x), Float(p.y))
        let c = renderer.camera
        // a tap on a stack of pieces means the territory they belong to
        let onPieces = renderer.hits.first { h in
            let o = h.anchor * c.scale + c.offset
            return s.x >= o.x + h.min.x && s.x <= o.x + h.max.x && s.y >= o.y + h.min.y && s.y <= o.y + h.max.y
        }
        let at = (s - c.offset) / c.scale
        onTap?(onPieces?.loc ?? MapData.shared.location(at: at, slop: 14 / c.scale))
    }
}
