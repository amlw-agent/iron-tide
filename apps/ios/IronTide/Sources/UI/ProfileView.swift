// The profile card on the home screen (record, per-faction record, last five wars) and the war report document viewer.
// Web counterpart: apps/web/src/Profile.tsx. The document is the same HTML on both platforms (packages/warbook); here it is
// shown in a web view and turned into a PDF for the share sheet. Nothing leaves the device unless the player shares it.
import SwiftUI
import UIKit
import WebKit

struct ProfileCard: View {
    let store: GameStore
    @State private var open: FinishedWar?

    var body: some View {
        let p = store.profile
        VStack(alignment: .leading, spacing: 12) {
            Text("YOUR PROFILE").font(.system(size: 11, weight: .semibold, design: .serif)).kerning(2).foregroundStyle(Theme.dim)
            Card {
                if p.total.played == 0 {
                    Text("Finish a war and your record and its war report appear here. Everything stays on this device.").font(.caption).foregroundStyle(Theme.dim)
                } else {
                    HStack(spacing: 8) {
                        stat("\(p.total.wins)", "Wins"); stat("\(p.total.losses)", "Losses")
                        stat(p.record(team: "Allies").text, "As Allies"); stat(p.record(team: "Axis").text, "As Axis")
                    }
                    FlowChips(items: store.rules.powers.filter { p.record(power: $0.id).played > 0 }.map { ($0.name, p.record(power: $0.id).text, store.color($0.id)) })
                    Text("LAST \(p.recent.count == 1 ? "GAME" : "\(p.recent.count) GAMES")").font(.system(size: 10, weight: .semibold, design: .serif)).kerning(1.5).foregroundStyle(Theme.dim)
                    ForEach(p.recent) { w in
                        HStack(spacing: 8) {
                            Circle().fill(store.color(w.power)).frame(width: 9, height: 9)
                            VStack(alignment: .leading, spacing: 1) {
                                (Text(label(w.result)).fontWeight(.bold).foregroundColor(w.result == "win" ? Theme.good : w.result == "loss" ? Theme.bad : Theme.text)
                                 + Text(" as \(store.powerName(w.power))"))
                                    .font(.subheadline)
                                Text("\(w.team) · \(w.rounds) rounds · \(w.date.formatted(date: .abbreviated, time: .omitted))").font(.caption2).foregroundStyle(Theme.dim)
                            }
                            Spacer()
                            if w.html != nil { Button("War report") { open = w }.buttonStyle(.brass).font(.caption.weight(.semibold)) }
                            else { Text("report not kept").font(.caption2).foregroundStyle(Theme.dim) }
                        }
                    }
                }
            }
        }
        .fullScreenCover(item: $open) { w in ReportDocumentView(title: "\(store.powerName(w.power)) war report", html: w.html ?? "") { open = nil } }
    }

    private func label(_ r: String) -> String { r == "win" ? "Won" : r == "loss" ? "Lost" : "Draw" }
    private func stat(_ v: String, _ t: String) -> some View {
        VStack(spacing: 2) {
            Text(v).font(.system(.title3, design: .serif).bold())
            Text(t.uppercased()).font(.system(size: 9, weight: .semibold)).kerning(0.8).foregroundStyle(Theme.dim)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 8)
        .background(Theme.ink2, in: .rect(cornerRadius: 8))
    }
}

/// Little wrapping row of "Power 3–1" chips.
private struct FlowChips: View {
    let items: [(String, String, Color)]
    var body: some View {
        FlowLayout(spacing: 8) {
            ForEach(items.indices, id: \.self) { i in
                HStack(spacing: 5) {
                    Circle().fill(items[i].2).frame(width: 8, height: 8)
                    Text("\(items[i].0) \(items[i].1)").font(.caption2).foregroundStyle(Theme.dim)
                }
            }
        }
    }
}

private struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 320
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > w, x > 0 { y += row + spacing; x = 0; row = 0 }
            x += s.width + spacing; row = max(row, s.height)
        }
        return CGSize(width: w, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > bounds.maxX, x > bounds.minX { y += row + spacing; x = bounds.minX; row = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: .unspecified)
            x += s.width + spacing; row = max(row, s.height)
        }
    }
}

// MARK: - The document

/// Holds the web view so the page can be turned into a PDF.
@MainActor final class ReportWebHolder {
    weak var web: WKWebView?
    /// A multi-page A4 PDF of the document, written to a temporary file for the share sheet.
    func makePDF(name: String) -> URL? {
        guard let web else { return nil }
        let page = CGRect(x: 0, y: 0, width: 595.2, height: 841.8)
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(web.viewPrintFormatter(), startingAtPageAt: 0)
        renderer.setValue(NSValue(cgRect: page), forKey: "paperRect")
        renderer.setValue(NSValue(cgRect: page), forKey: "printableRect")
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, page, nil)
        for i in 0..<max(1, renderer.numberOfPages) {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()
        let url = FileManager.default.temporaryDirectory.appending(path: "\(name).pdf")
        do { try (data as Data).write(to: url, options: .atomic); return url } catch { return nil }
    }
}

private struct ReportWebView: UIViewRepresentable {
    let html: String
    let holder: ReportWebHolder
    func makeUIView(context: Context) -> WKWebView {
        let w = WKWebView(frame: .zero)
        w.isOpaque = false
        w.backgroundColor = UIColor(Theme.ink)
        w.scrollView.backgroundColor = UIColor(Theme.ink)
        w.loadHTMLString(html, baseURL: nil)
        holder.web = w
        return w
    }
    func updateUIView(_ uiView: WKWebView, context: Context) { holder.web = uiView }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// A finished war's report, full screen, with Share / Save as PDF through the system share sheet.
struct ReportDocumentView: View {
    let title: String
    let html: String
    let onClose: () -> Void
    @State private var holder = ReportWebHolder()
    @State private var pdf: URL?
    @State private var sharing = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.system(.headline, design: .serif))
                Spacer()
                Button { share() } label: { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(.brassProminent)
                Button("Close", systemImage: "xmark", action: onClose).labelStyle(.iconOnly).buttonStyle(.brass)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(Theme.ink2)
            ReportWebView(html: html, holder: holder)
        }
        .foregroundStyle(Theme.text)
        .background(Theme.ink.ignoresSafeArea())
        .sheet(isPresented: $sharing) { if let pdf { ShareSheet(url: pdf) } }
    }

    /// Renders the document to a PDF and opens the system share sheet (Save to Files, AirDrop, Mail, Messages...).
    private func share() {
        pdf = holder.makePDF(name: title.replacingOccurrences(of: " ", with: "-").lowercased())
        sharing = pdf != nil
    }
}
