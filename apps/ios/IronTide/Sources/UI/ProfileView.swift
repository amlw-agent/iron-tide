// The profile card on the home screen (record, per-faction record, last five wars) and the war report document viewer.
// Web counterpart: apps/web/src/Profile.tsx. The document is the same HTML on both platforms (packages/warbook); here it is
// shown in a web view and turned into a PDF for the share sheet. Report documents never leave the device unless the player
// shares them; signed in, the record (without the documents) is also kept with the account.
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
                    Text("Finish a war and your record and its war report appear here. \(Self.whereKept(signedIn: store.online.signedIn))").font(.caption).foregroundStyle(Theme.dim)
                } else {
                    HStack(spacing: 8) {
                        stat("\(p.total.wins)", "Wins"); stat("\(p.total.losses)", "Losses")
                        stat(p.record(team: "Allies").text, "As Allies"); stat(p.record(team: "Axis").text, "As Axis")
                    }
                    FlowChips(items: store.rules.powers.filter { p.record(power: $0.id).played > 0 }.map { ($0.name, p.record(power: $0.id).text, store.color($0.id)) })
                    Text("LAST \(p.recent.count == 1 ? "GAME" : "\(p.recent.count) GAMES")").font(.system(size: 10, weight: .semibold, design: .serif)).kerning(1.5).foregroundStyle(Theme.dim)
                    Text(Self.whereKept(signedIn: store.online.signedIn)).font(.caption2).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true)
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

    /// Where the record is kept (web: `profileWhere` in Profile.tsx). Signed in, the server keeps the record too (POST /me/profile/wars).
    static func whereKept(signedIn: Bool) -> String {
        signedIn ? "Your record is also saved to your account on the Iron Tide server, and finished online games are added to it. War report documents stay on this device."
                 : "Your record and war reports stay on this device."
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

/// Turns the report into a PDF: one A4 page per `.sheet` of the document, in the desktop layout.
/// It lays the document out in its own off-screen web view, wider than the document's phone breakpoint, and captures each
/// sheet as it appears on screen. (The system print formatter drops background colours and lays out at phone width.)
@MainActor enum ReportPDF {
    static let page = CGRect(x: 0, y: 0, width: 595.2, height: 841.8)
    private struct Timeout: Error {}

    static func data(html: String) async throws -> Data {
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1000, height: 1400))
        web.loadHTMLString(html, baseURL: nil)
        let measure = """
            document.readyState === 'complete' ? Array.from(document.querySelectorAll('.sheet')).map(e => {
              e.style.boxShadow = 'none';
              const r = e.getBoundingClientRect();
              return [r.left + scrollX, r.top + scrollY, r.width, r.height];
            }) : []
            """
        var sheets: [[Double]] = []
        for _ in 0..<100 where sheets.isEmpty {
            try await Task.sleep(for: .milliseconds(50))
            sheets = ((try? await web.evaluateJavaScript(measure)) as? [[Double]]) ?? []
        }
        guard let last = sheets.last else { throw Timeout() }
        web.frame.size.height = last[1] + last[3] + 20
        try await Task.sleep(for: .milliseconds(100))
        var captures: [CGPDFPage] = []
        var documents: [CGPDFDocument] = []   // a CGPDFPage is only valid while its document is alive
        for r in sheets {
            let config = WKPDFConfiguration()
            config.__rect = CGRect(x: r[0], y: r[1], width: r[2], height: r[3])
            let pdf = try await capture(web, config)
            guard let provider = CGDataProvider(data: pdf as CFData), let doc = CGPDFDocument(provider), let p = doc.page(at: 1) else { throw Timeout() }
            documents.append(doc); captures.append(p)
        }
        return withExtendedLifetime(documents) {
            UIGraphicsPDFRenderer(bounds: page).pdfData { out in
                for p in captures {
                    out.beginPage()
                    // fit the sheet on the page; one that ran longer than A4 is scaled down, not cut
                    let box = p.getBoxRect(.mediaBox)
                    let scale = min(page.width / box.width, page.height / box.height)
                    let c = out.cgContext
                    // margins of a scaled-down sheet are paper colour, and nothing outside the sheet is drawn
                    c.setFillColor(red: 0xf3 / 255, green: 0xea / 255, blue: 0xd0 / 255, alpha: 1)
                    c.fill(page)
                    c.saveGState()
                    c.translateBy(x: (page.width - box.width * scale) / 2, y: box.height * scale)
                    c.scaleBy(x: scale, y: -scale)
                    c.translateBy(x: -box.minX, y: -box.minY)
                    c.clip(to: box)
                    c.drawPDFPage(p)
                    c.restoreGState()
                }
            }
        }
    }

    /// The Objective-C call (and `__rect` above), on purpose: WebKit's Swift versions live in libswiftWebKit.dylib, which
    /// older iOS 18 runtimes don't have, so using them stops the app from launching there.
    private static func capture(_ web: WKWebView, _ config: WKPDFConfiguration) async throws -> Data {
        try await withCheckedThrowingContinuation { done in
            web.__createPDF(with: config) { data, error in
                if let data { done.resume(returning: data) } else { done.resume(throwing: error ?? Timeout()) }
            }
        }
    }

    /// Written to a temporary file for the share sheet.
    static func file(html: String, name: String) async -> URL? {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(name).pdf")
        do { try await data(html: html).write(to: url, options: .atomic); return url } catch { return nil }
    }
}

private struct ReportWebView: UIViewRepresentable {
    let html: String
    func makeUIView(context: Context) -> WKWebView {
        let w = WKWebView(frame: .zero)
        w.isOpaque = false
        w.backgroundColor = UIColor(Theme.ink)
        w.scrollView.backgroundColor = UIColor(Theme.ink)
        w.loadHTMLString(html, baseURL: nil)
        return w
    }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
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
    /// Set when the PDF is ready. The sheet is driven by the file itself, so it can't open before there is one.
    @State private var pdf: SharedFile?
    @State private var rendering = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.system(.headline, design: .serif))
                Spacer()
                Button { share() } label: { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(.brassProminent).disabled(rendering)
                Button("Close", systemImage: "xmark", action: onClose).labelStyle(.iconOnly).buttonStyle(.brass)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(Theme.ink2)
            ReportWebView(html: html)
        }
        .foregroundStyle(Theme.text)
        .background(Theme.ink.ignoresSafeArea())
        .sheet(item: $pdf) { ShareSheet(url: $0.url) }
    }

    /// Renders the document to a PDF and opens the system share sheet (Save to Files, AirDrop, Mail, Messages...).
    private func share() {
        rendering = true
        Task {
            pdf = await ReportPDF.file(html: html, name: title.replacingOccurrences(of: " ", with: "-").lowercased()).map(SharedFile.init)
            rendering = false
        }
    }
}
