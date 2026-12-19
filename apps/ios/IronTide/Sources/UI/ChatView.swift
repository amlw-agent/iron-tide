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
    /// The message the player is about to report, awaiting a reason and their OK.
    @State private var reporting: ChatVM.Message?
    @State private var reason = ""
    @State private var showBlocked = false
    private var online: Bool { game.online != nil }
    /// A phone held sideways: with the keyboard up there is room for about a line, so the channel picker moves into
    /// the title bar and the helper text goes, leaving the rest of the height to the messages.
    @Environment(\.verticalSizeClass) private var vSize
    private var short: Bool { vSize == .compact }

    private var chat: ChatVM { game.chat }
    private var teamLabel: String { chat.team == "Allies" ? "Allies" : "Axis" }
    /// Messages from blocked players never arrive: the server leaves them out for every device of the blocker.
    private var shown: [ChatVM.Message] { chat.messages.filter { $0.channel == channel } }
    private var canSend: Bool { chat.canSend && chat.as != nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !short { channelPicker.padding(.horizontal, 12).padding(.vertical, 8) }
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
                                            if let who = m.player { Text("· \(m.own ? "\(who) (you)" : who)").font(.caption).foregroundStyle(Theme.brass) }
                                            Text("Round \(m.round)").font(.caption2).foregroundStyle(Theme.dim)
                                        }
                                        Text(m.text).font(.callout).foregroundStyle(m.own ? Theme.text : Color(hex: "#ddd2b8"))
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                .id(m.id)
                                .contextMenu { safetyMenu(for: m) }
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
                if online { ToolbarItem(placement: .topBarTrailing) { safetyButton } }
                ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) }
            }
        }
        .preferredColorScheme(.dark)
        .alert("Report this message?", isPresented: Binding(get: { reporting != nil }, set: { if !$0 { reporting = nil } }), presenting: reporting) { m in
            TextField("What happened (optional)", text: $reason)
            Button("Send report") { sendReport(m) }
            Button("Cancel", role: .cancel) { reason = "" }
        } message: { m in
            Text("The message from \(m.author ?? "this player"), the game and your reason go to the moderator. You can also block this player.")
        }
        .sheet(isPresented: $showBlocked) { BlockedPlayersView(service: store.online) }
        .onAppear(perform: markSeen)
        .onChange(of: chat.last) { markSeen() }
        .onChange(of: chat.sent) { text = "" }
    }

    // MARK: Report and block

    @ViewBuilder private func safetyMenu(for m: ChatVM.Message) -> some View {
        if online, !m.own, let alias = m.author {
            Button { reporting = m } label: { Label("Report message", systemImage: "exclamationmark.bubble") }
            Button(role: .destructive) { store.online.block(power: m.power) } label: { Label("Block \(alias)", systemImage: "hand.raised") }
        }
    }

    /// Block anyone in the game (even before they have said anything), and see who is blocked.
    private var safetyButton: some View {
        Menu {
            ForEach(chat.players) { p in
                Button(role: .destructive) { store.online.block(power: p.power) } label: { Label("Block \(p.alias)", systemImage: "hand.raised") }
            }
            Button { showBlocked = true } label: { Label("Blocked players (\(store.online.blocked.count))", systemImage: "list.bullet") }
        } label: { Label("Safety", systemImage: "shield") }
    }

    private func sendReport(_ m: ChatVM.Message) {
        let why = reason
        reason = ""
        Task { store.show(await store.online.report(messageId: m.id, reason: why)) }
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
            if let e = chat.error { Text(e).font(.caption).foregroundStyle(.red) }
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
        // The text stays until the engine has taken the message (see onChange of chat.sent); a refusal shows below the field.
        store.send(["kind": "chatSend", "channel": channel, "text": text])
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

/// Everyone this account has blocked, with a way to undo it.
struct BlockedPlayersView: View {
    let service: OnlineService
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if service.blocked.isEmpty {
                    Text("You have not blocked anyone.").foregroundStyle(Theme.dim)
                }
                ForEach(service.blocked) { p in
                    HStack {
                        VStack(alignment: .leading) { Text(p.name); Text("@\(p.handle)").font(.caption).foregroundStyle(Theme.dim) }
                        Spacer()
                        Button("Unblock") { service.unblock(p) }
                    }
                }
                Section {} footer: {
                    Text("Blocked players' chat is hidden on all your devices. They can't find you by handle or send you friend requests, and neither of you can join a game the other hosts, including through Find a game. You could still meet in a game someone else hosts.")
                }
            }
            .navigationTitle("Blocked players")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .preferredColorScheme(.dark)
    }
}
