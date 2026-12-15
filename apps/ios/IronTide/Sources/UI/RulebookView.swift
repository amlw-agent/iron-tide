// The in-game rulebook. Content is Generated/rulebook.json, built from packages/rulebook (the same source the web renders),
// so the two apps cannot drift. Layout is native: a sidebar of chapters beside the page on iPad, the unfolded foldable and
// wide phones; a chapter list that pushes pages on a folded or narrow phone.
import SwiftUI

struct Rulebook: Decodable {
    struct Chapter: Decodable, Identifiable {
        let id: String
        let title: String
        let summary: String
        let blocks: [Block]
    }
    struct Block: Decodable, Identifiable {
        let k: String
        let text: String?
        let items: [String]?
        let head: [String]?
        let rows: [[String]]?
        let tone: String?
        var id = UUID()
        private enum CodingKeys: String, CodingKey { case k, text, items, head, rows, tone }
    }
    let chapters: [Chapter]

    static let shared: Rulebook = {
        guard let url = Bundle.main.url(forResource: "rulebook", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let book = try? JSONDecoder().decode(Rulebook.self, from: data) else { return Rulebook(chapters: []) }
        return book
    }()
}

/// Rulebook text allows **bold** only; LocalizedStringKey renders that as Markdown.
private func md(_ s: String) -> Text { Text(LocalizedStringKey(s)) }

struct RulebookView: View {
    let done: () -> Void
    private let book = Rulebook.shared
    @State private var selected: String?
    @State private var column: NavigationSplitViewVisibility = .all

    var body: some View {
        NavigationSplitView(columnVisibility: $column) {
            List(book.chapters, selection: $selected) { c in
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.title).font(.subheadline.weight(.semibold))
                    Text(c.summary).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                }
                .tag(c.id)
            }
            .navigationTitle("Rulebook")
            .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Done", action: done) } }
        } detail: {
            if let c = book.chapters.first(where: { $0.id == selected }) {
                ChapterPage(chapter: c)
            } else {
                Text("Choose a chapter").foregroundStyle(.secondary)
            }
        }
        .onAppear { if selected == nil { selected = UIDevice.current.userInterfaceIdiom == .pad ? book.chapters.first?.id : nil } }
    }
}

private struct ChapterPage: View {
    let chapter: Rulebook.Chapter
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(chapter.summary).font(.subheadline).italic().foregroundStyle(.secondary)
                ForEach(chapter.blocks) { b in BlockView(block: b) }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding()
        }
        .navigationTitle(chapter.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct BlockView: View {
    let block: Rulebook.Block
    var body: some View {
        switch block.k {
        case "p": md(block.text ?? "").font(.body)
        case "h": md(block.text ?? "").font(.title3.weight(.bold)).padding(.top, 14)
        case "list":
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array((block.items ?? []).enumerated()), id: \.offset) { _, t in
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•"); md(t) }
                }
            }
        case "note":
            md(block.text ?? "")
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background((block.tone == "warn" ? Theme.bad : Theme.brass).opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
        case "table":
            VStack(spacing: 6) {
                ForEach(Array((block.rows ?? []).enumerated()), id: \.offset) { _, row in
                    VStack(alignment: .leading, spacing: 2) {
                        if let first = row.first { Text(first).font(.subheadline.weight(.semibold)) }
                        ForEach(Array(row.dropFirst().enumerated()), id: \.offset) { i, cell in
                            if let h = block.head, i + 1 < h.count, row.count > 2 { md("**\(h[i + 1]):** \(cell)").font(.footnote) }
                            else { md(cell).font(.footnote) }
                        }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        default: EmptyView()
        }
    }
}
