// The foldable iPhone held partly open. Nothing here depends on the device model: the system reports a
// "division" region only while there is a fold to keep clear of.
import SwiftUI

extension GeometryProxy {
    /// The fold's strip in this view's coordinates, or nil when the screen is flat (or has no fold).
    var fold: CGRect? {
        // The compile-time check keeps the app building with SDKs older than 27.1 (CI uses Xcode 16).
        #if canImport(SwiftUI, _version: 8.1)
        if #available(iOS 27.1, *) { return reservedRegions(kind: .division).first(where: \.isActive)?.frame }
        #endif
        return nil
    }
}

extension View {
    /// True while a foldable is closed, so the app is on its small outer screen. Always false elsewhere.
    @ViewBuilder func foldedState(_ folded: Binding<Bool>) -> some View {
        #if canImport(SwiftUI, _version: 8.1)
        if #available(iOS 27.1, *) {
            onHingeChange { _, context in folded.wrappedValue = context.hinge?.status == .closed }
        } else {
            self
        }
        #else
        self
        #endif
    }
}
