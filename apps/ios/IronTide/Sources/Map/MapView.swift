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
    /// The human player who may draw move orders with Apple Pencil, during a movement phase.
    var orderOwner: String?

    func makeUIView(context: Context) -> AtlasView {
        let v = AtlasView(rules: store.rules)
        v.onTap = { [weak store] loc in store?.tap(loc) }
        v.onOrder = { [weak store] from, to in store?.send(["kind": "order", "from": from, "to": to]) }
        // read live by the accessibility getters below: SwiftUI's .accessibilityHidden on the game screen does not reach
        // this UIKit view, and updateUIView is not re-run when the battle board or a dialog opens
        v.underBattle = { [weak store] in
            store.map { RootView.battleCoversGame(battle: $0.game?.battle != nil, replay: $0.replay != nil)
                || GameView.dialogCoversGame($0.game, sharing: $0.online.sharing) } ?? false
        }
        return v
    }

    func updateUIView(_ v: AtlasView, context: Context) {
        v.covered = covered
        v.vm = vm
        v.orderOwner = orderOwner
        v.renderer?.update(vm)
        if let home { v.setHome(home) }
        if let focus, focus.n != v.focusSeen { v.focusSeen = focus.n; v.fly(to: focus.loc) }
        v.setNeedsDisplay()
    }
}

final class AtlasView: MTKView, UIGestureRecognizerDelegate {
    /// True while the battle board, a battle scene or one of the game's dialogs (GameView.dialogCoversGame) covers the
    /// game: the map then leaves the accessibility tree
    /// (VoiceOver, XCUITest), like the SwiftUI game screen RootView hides. Read live: SwiftUI's host lists this view
    /// as a child whatever its flags say, and caches nothing here, so the label goes too (gate log for 309c21b).
    var underBattle: () -> Bool = { false }
    override var isAccessibilityElement: Bool { get { !underBattle() } set { } }
    override var accessibilityElementsHidden: Bool { get { underBattle() } set { } }
    override var accessibilityLabel: String? { get { underBattle() ? nil : "World map" } set { } }
    override var accessibilityHint: String? { get { underBattle() ? nil : "To choose territories and destinations, use Units to move in the panel." } set { } }
    override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get { underBattle() ? nil : [UIAccessibilityCustomAction(name: "Recentre map") { [weak self] _ in self?.recentre(); return true }] }
        set { }
    }
    private(set) var renderer: MapRenderer?
    var onTap: ((String?) -> Void)?
    var onOrder: ((String, String) -> Void)?
    var vm: MapVM?
    var orderOwner: String?
    var covered: UIEdgeInsets = .zero {
        // folding partly moves the chrome without changing the window's size
        didSet {
            guard covered != oldValue, laidOut != .zero else { return }
            if !userMoved { frameWholeFront() } else if let renderer { renderer.camera = clamp(renderer.camera).wrapped(world: world.x); renderer.rebuildOverlay(); setNeedsDisplay() } // re-apply the bounds to the new room
        }
    }
    private let rules: Rules
    private var drawing: String?
    private let drawnLine = CAShapeLayer()
    private let readout = PaddedLabel()
    var focusSeen = 0
    private var laidOut: CGSize = .zero
    private var userMoved = false
    private var home: String?
    private var link: CADisplayLink?
    private var velocity = CGPoint.zero
    private var flight: (from: Camera, to: Camera, start: CFTimeInterval)?

    init(rules: Rules) {
        self.rules = rules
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
        // Fingers move the map; the Pencil draws orders from your forces (and moves the map anywhere else).
        pan.allowedTouchTypes = [UITouch.TouchType.direct, .indirectPointer].map { NSNumber(value: $0.rawValue) }
        let pencil = UIPanGestureRecognizer(target: self, action: #selector(pencilled))
        pencil.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        let hover = UIHoverGestureRecognizer(target: self, action: #selector(hovered))
        for g in [pan, pencil, pinch, tap, hover] as [UIGestureRecognizer] { g.delegate = self; addGestureRecognizer(g) }

        drawnLine.fillColor = nil
        drawnLine.strokeColor = UIColor(hex: "#b9791a").cgColor
        drawnLine.lineWidth = 4
        drawnLine.lineCap = .round
        drawnLine.lineDashPattern = [10, 8]
        layer.addSublayer(drawnLine)
        readout.isHidden = true
        addSubview(readout)

        // accessibility: "World map", a hint to the move route and the "Recentre map" action (the web map's Recentre
        // button and 0 key) are the getters at the top of the class, so they leave while a battle covers the game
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

    /// Smallest zoom: one world width spans the whole view, so no territory ever shows twice at once.
    private var minScale: Float { max(fitScale, size.x / world.x) }

    private var visibleCenter: SIMD2<Float> {
        let w = Float(covered.left) + (size.x - Float(covered.left + covered.right)) / 2
        let h = Float(covered.top) + (size.y - Float(covered.top + covered.bottom)) / 2
        return [w, h]
    }

    private func clamp(_ c: Camera) -> Camera {
        var c = c
        c.scale = min(7, max(minScale, c.scale))
        // only north and south have edges: east and west the world goes round for ever
        let content = world.y * c.scale
        let top = Float(covered.top), bottom = Float(covered.bottom), room = size.y - top - bottom
        if content <= room { c.offset.y = top + (room - content) / 2 }
        else { c.offset.y = min(top, max(size.y - bottom - content, c.offset.y)) }
        return c
    }

    private func setCamera(_ c: Camera) {
        guard let renderer, size.x > 0 else { return }
        renderer.camera = clamp(c).wrapped(world: world.x)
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

    /// Back to the starting view, which then follows resizes again (the VoiceOver "Recentre map" action).
    @objc func recentre() { userMoved = false; frameWholeFront() }

    private func frameWholeFront() {
        guard let renderer else { return }
        // wide windows show the whole world; tall or narrow spaces (a phone, one page of a fold) fill the height
        let room = size.y - Float(covered.top + covered.bottom)
        let tall = size.x / max(1, room) < 1.3 || size.x - Float(covered.left + covered.right) < 640
        let scale = tall ? max(minScale, room / world.y) : minScale
        let x = home.flatMap { MapData.shared.anchor($0) }?.x ?? 1090
        let target: SIMD2<Float> = tall ? [x, world.y / 2] : world / 2
        let c = Camera(scale: scale, offset: visibleCenter - target * scale)
        renderer.camera = clamp(c).wrapped(world: world.x)
        renderer.rebuildOverlay()
        setNeedsDisplay()
    }

    private func zoom(_ factor: Float, around p: CGPoint) {
        guard let renderer else { return }
        var c = renderer.camera
        let at = SIMD2<Float>(Float(p.x), Float(p.y))
        let k = min(7, max(minScale, c.scale * factor)) / c.scale
        c.offset = at - (at - c.offset) * k
        c.scale *= k
        setCamera(c)
    }

    func fly(to loc: String) {
        guard let renderer, let a = MapData.shared.anchor(loc), renderer.camera.scale > 0 else { return }
        userMoved = true
        let scale = max(1.6, renderer.camera.scale)
        // fly the short way, which may be across the seam
        let from = (visibleCenter - renderer.camera.offset) / renderer.camera.scale
        let target = SIMD2<Float>(MapData.shared.nearest(a.x, to: from.x), a.y)
        let to = clamp(Camera(scale: scale, offset: visibleCenter - target * scale))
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
        if showCargo(at: g.location(in: self)) { return }
        onTap?(location(under: g.location(in: self)))
    }

    /// A tap on a transport-leg number badge opens a popover of the units that moved, with their icons and counts.
    private func showCargo(at p: CGPoint) -> Bool {
        guard let renderer else { return false }
        let c = renderer.camera, width = world.x * c.scale
        let hit = renderer.badges.first { b in
            let o = b.at * c.scale + c.offset
            let x = o.x + ((Float(p.x) - o.x) / width).rounded() * width   // whichever copy of the world is under the finger
            return hypot(Float(p.x) - x, Float(p.y) - o.y) <= 22
        }
        guard let hit, let top = window?.rootViewController else { return false }
        var presenter = top
        while let next = presenter.presentedViewController { presenter = next }
        let host = UIHostingController(rootView: CargoPopover(owner: hit.owner, from: (rules.regions[hit.from]?.name ?? rules.seaNames[hit.from] ?? hit.from), to: (rules.regions[hit.to]?.name ?? rules.seaNames[hit.to] ?? hit.to), cargo: hit.cargo, aboard: hit.aboard))
        host.modalPresentationStyle = .popover
        host.preferredContentSize = host.sizeThatFits(in: CGSize(width: 280, height: 400))
        if let pop = host.popoverPresentationController {
            pop.sourceView = self
            pop.sourceRect = CGRect(x: p.x - 1, y: p.y - 1, width: 2, height: 2)
            pop.delegate = PopoverStyle.shared
            pop.backgroundColor = UIColor(Theme.ink2)   // arrow and body match the dark in-game panels
        }
        presenter.present(host, animated: true)
        return true
    }

    private func location(under p: CGPoint) -> String? {
        guard let renderer, renderer.camera.scale > 0 else { return nil }
        let s = SIMD2<Float>(Float(p.x), Float(p.y))
        let c = renderer.camera
        // a tap on a stack of pieces means the territory they belong to
        let width = world.x * c.scale
        let onPieces = renderer.hits.first { h in
            let o = h.anchor * c.scale + c.offset
            // whichever copy of the stack is under the finger
            let x = s.x - ((s.x - o.x) / width).rounded() * width
            return x >= o.x + h.min.x && x <= o.x + h.max.x && s.y >= o.y + h.min.y && s.y <= o.y + h.max.y
        }
        let at = (s - c.offset) / c.scale
        return onPieces?.loc ?? MapData.shared.location(at: at, slop: 14 / c.scale)
    }

    // MARK: - Apple Pencil and pointer

    @objc private func pencilled(_ g: UIPanGestureRecognizer) {
        let end = g.location(in: self)
        if g.state == .began {
            let t = g.translation(in: self)
            let from = location(under: CGPoint(x: end.x - t.x, y: end.y - t.y))
            drawing = vm?.stacks.contains { $0.loc == from && $0.owner == orderOwner } == true ? from : nil
        }
        guard let from = drawing else { return panned(g) }
        guard let renderer, let anchor = MapData.shared.anchor(from) else { return }
        switch g.state {
        case .began, .changed:
            var a = anchor * renderer.camera.scale + renderer.camera.offset
            // start the line at the copy of your territory nearest the Pencil
            let width = world.x * renderer.camera.scale
            a.x += ((Float(end.x) - a.x) / width).rounded() * width
            let path = UIBezierPath()
            path.move(to: CGPoint(x: CGFloat(a.x), y: CGFloat(a.y)))
            path.addLine(to: end)
            drawnLine.path = path.cgPath
            describe(location(under: end), at: end)
        case .ended:
            if let to = location(under: end), to != from { onOrder?(from, to) }
            fallthrough
        default:
            drawing = nil
            drawnLine.path = nil
            readout.isHidden = true
        }
    }

    /// Hovering the Pencil (or a trackpad pointer) over the map names the place and its forces before you touch.
    @objc private func hovered(_ g: UIHoverGestureRecognizer) {
        let p = g.location(in: self)
        describe(g.state == .began || g.state == .changed ? location(under: p) : nil, at: p)
    }

    private func describe(_ loc: String?, at p: CGPoint) {
        guard let loc, let vm else { readout.isHidden = true; return }
        let name = rules.regions[loc]?.name ?? rules.seaNames[loc] ?? loc
        let forces = vm.stacks.filter { $0.loc == loc }.map { s in
            "\(s.n) \(s.type.replacingOccurrences(of: "_", with: " ")) · \(rules.powers.first { $0.id == s.owner }?.name ?? "Neutral")"
        }
        readout.text = ([name] + forces).joined(separator: "\n")
        let size = readout.sizeThatFits(CGSize(width: 260, height: 400))
        // above the tip so the hand doesn't cover it, and never off the window
        var origin = CGPoint(x: p.x - size.width / 2, y: p.y - size.height - 28)
        origin.x = min(max(8, origin.x), bounds.width - size.width - 8)
        if origin.y < covered.top + 8 { origin.y = p.y + 28 }
        readout.frame = CGRect(origin: origin, size: size)
        readout.isHidden = false
    }
}

private final class PaddedLabel: UILabel {
    private let inset = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
    override init(frame: CGRect) {
        super.init(frame: frame)
        numberOfLines = 0
        font = .preferredFont(forTextStyle: .footnote)
        textColor = UIColor(hex: "#f3e9cc")
        backgroundColor = UIColor(hex: "#211c14").withAlphaComponent(0.94)
        layer.cornerRadius = 10
        layer.masksToBounds = true
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: inset)) }
    override func sizeThatFits(_ size: CGSize) -> CGSize {
        let s = super.sizeThatFits(CGSize(width: size.width - inset.left - inset.right, height: size.height))
        return CGSize(width: s.width + inset.left + inset.right, height: s.height + inset.top + inset.bottom)
    }
}


/// Keeps the cargo list a popover on iPhone too, instead of a full-screen sheet.
final class PopoverStyle: NSObject, UIPopoverPresentationControllerDelegate {
    static let shared = PopoverStyle()
    func adaptivePresentationStyle(for controller: UIPresentationController) -> UIModalPresentationStyle { .none }
}

struct CargoPopover: View {
    let owner, from, to: String
    let cargo: [String: Int]
    var aboard: [String: Int] = [:]
    private func rows(_ units: [String: Int]) -> some View {
        ForEach(units.keys.sorted(), id: \.self) { t in
            HStack(spacing: 10) {
                PieceIcon(owner: owner, type: t, size: 26)
                Text("\(units[t] ?? 0)× \(t.replacingOccurrences(of: "_", with: " ").capitalized)")
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(from) → \(to)").font(.system(size: 17, weight: .bold, design: .serif))
            rows(cargo)
            if !aboard.isEmpty {
                Text("ABOARD").font(.caption2).kerning(1.2).foregroundStyle(Theme.dim).padding(.top, 4)
                rows(aboard)
            }
        }
        .foregroundStyle(Theme.text)
        .padding(14)
        .frame(minWidth: 200, alignment: .leading)
        .background(Theme.ink2)
        .preferredColorScheme(.dark)
    }
}
