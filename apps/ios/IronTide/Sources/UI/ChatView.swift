// Chat: the world channel and the alliance channel, same messages and visibility rules as the web's Chat drawer.
// The engine decides who may read what (`visibleChat`); this only draws the list the bridge returns.
import SwiftUI

struct ChatView: View {
    let store: GameStore
    let game: GameVM
    let done: () -> Void

    @State private var channel = "all"
    @State private var text = ""
    @FocusState private var typing: Bool
    /// A phone held sideways: with the keyboard up there is room for about a line, so the channel picker moves into
    /// the title bar and the helper text goes, leaving the rest of the height to the messages.
    @Environment(\.verticalSizeClass) private var vSize
    private var short: Bool { vSize == .compact }

    private var chat: ChatVM { game.chat }
    private var teamLabel: String { chat.team == "Allies" ? "Allies" : "Axis" }
    private var shown: [ChatVM.Message] { chat.messages.filter { $0.channel == channel } }
    private var canSend: Bool { chat.canSend && chat.as != nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !short { channelPicker.padding(.horizontal, 12).padding(.vertical, 8) }
                // Online beta: KNOWN-ISSUE(GA), chat only moves when a turn ends
                if let note = chat.note {
                    Text(note).font(.caption).foregroundStyle(Theme.brass).padding(.horizontal, 14).padding(.vertical, 6)
                        .frame(maxWidth: .infinity, alignment: .leading).background(Theme.ink3)
                }

                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) {
                            if shown.isEmpty {
                                Text(channel == "all" ? "Nothing said yet. Everyone at the table can read this channel." : "Only the \(teamLabel) can read this channel.")
                                    .font(.footnote).foregroundStyle(Theme.dim).padding(.vertical, 12)
                            }
                            ForEach(shown) { m in
                                HStack(alignment: .top, spacing: 10) {
                                    Circle().fill(store.color(m.power)).frame(width: 10, height: 10).padding(.top, 5)
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack(spacing: 8) {
                                            Text(store.powerName(m.power)).font(.caption.weight(.bold))
                                            Text("Round \(m.round)").font(.caption2).foregroundStyle(Theme.dim)
                                        }
                                        Text(m.text).font(.callout).foregroundStyle(m.own ? Theme.text : Color(hex: "#ddd2b8"))
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                .id(m.id)
                            }
                        }
                        .padding(.horizontal, 14).padding(.bottom, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .defaultScrollAnchor(.bottom)
                    .onChange(of: shown.last?.id) { _, id in if let id { withAnimation { proxy.scrollTo(id, anchor: .bottom) } } }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { composer }
            .background(Theme.ink2)
            .foregroundStyle(Theme.text)
            .navigationTitle(short ? "" : "Chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if short { ToolbarItem(placement: .principal) { channelPicker.frame(maxWidth: 320) } }
                ToolbarItem(placement: .topBarLeading) {
                    if chat.speakers.count > 1 {
                        Menu {
                            ForEach(chat.speakers) { p in
                                Button(p.name) { store.send(["kind": "chatAs", "power": p.id]) }
                            }
                        } label: { Label("Speaking as \(chat.as.map(store.powerName) ?? "…")", systemImage: "person.wave.2") }
                    }
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
            }
        }
        .preferredColorScheme(.dark)
        .onAppear(perform: markSeen)
        .onChange(of: chat.last) { markSeen() }
    }

    private var channelPicker: some View {
        Picker("Channel", selection: $channel) {
            Text("World at war").tag("all")
            Text("\(teamLabel) only").tag("team")
        }
        .pickerStyle(.segmented)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                TextField(channel == "all" ? "Message the world…" : "Message the \(teamLabel)…", text: $text)
                    .focused($typing)
                    .disabled(!chat.canSend)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .onChange(of: text) { _, t in if t.count > chat.max { text = String(t.prefix(chat.max)) } }
                    .padding(.horizontal, 12).frame(minHeight: 40)
                    .background(Theme.ink3, in: .rect(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.line))
                Button("Send", action: send).buttonStyle(.brassProminent).disabled(!canSend)
            }
            if short && typing {
                EmptyView()
            } else if chat.speakers.count > 1 {
                Text("Hotseat: pick who is speaking. Alliance messages are hidden from the other side while they play.")
                    .font(.caption2).foregroundStyle(Theme.dim)
            } else if chat.as == nil {
                Text("Nobody on this device is a human player, so there is no one to speak for.").font(.caption2).foregroundStyle(Theme.dim)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, short ? 4 : 8)
        .background(Theme.ink2)
    }

    private func send() {
        guard canSend else { return }
        store.send(["kind": "chatSend", "channel": channel, "text": text])
        text = ""
    }

    private func markSeen() {
        if chat.unread > 0 { store.send(["kind": "chatSeen", "id": chat.last]) }
    }
}

/// Chat button label with the web's unread badge.
struct ChatBadge: View {
    let unread: Int
    var body: some View {
        if unread > 0 {
            Text("\(min(unread, 99))").font(.system(size: 10.5, weight: .bold)).foregroundStyle(Color(hex: "#1b140a"))
                .padding(.horizontal, 5).frame(minWidth: 16, minHeight: 16)
                .background(Theme.brass, in: .capsule)
                .accessibilityLabel("\(unread) unread")
        }
    }
}
