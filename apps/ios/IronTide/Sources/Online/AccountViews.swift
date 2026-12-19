// Signing in to the Iron Tide account (Sign in with Apple, or an emailed code) and the account screen.
// The same account works on the web, so a game can be started on the phone and finished in a browser.
// Web counterpart: apps/web/src/Account.tsx.
import AuthenticationServices
import SwiftUI
import UIKit

/// What sign-in methods the server offers (email codes need a mail provider).
private struct AuthConfig: Decodable { let email: Bool }

struct SignInView: View {
    let service: OnlineService
    @Environment(\.dismiss) private var dismiss
    @State private var nonce = ServerClient.makeNonce()
    @State private var email = ""
    @State private var code = ""
    @State private var codeSent = false
    @State private var emailOffered = false
    @State private var busy = false
    @State private var error: String?
    /// Set when the server refuses sign-in because the account is suspended.
    @State private var suspended: DeletionMethod?

    var body: some View {
        if let suspended {
            SuspendedView(method: suspended) { self.suspended = nil; codeSent = false; code = "" }
        } else {
            signInForm
        }
    }

    private var signInForm: some View {
        NavigationStack {
            Form {
                Section {
                    SignInWithAppleButton(.signIn) { req in
                        nonce = ServerClient.makeNonce()
                        req.requestedScopes = [.fullName, .email]
                        req.nonce = ServerClient.sha256Hex(nonce)
                    } onCompletion: { result in
                        switch result {
                        case .success(let auth): apple(auth)
                        case .failure(let e):
                            if (e as? ASAuthorizationError)?.code != .canceled { error = e.localizedDescription }
                        }
                    }
                    .signInWithAppleButtonStyle(.white)
                    .frame(height: 46)
                    .disabled(busy)
                } footer: {
                    Text("Your account keeps your games, friends and record, and works on iPhone, iPad and the web. Iron Tide never sees your Apple password, and you can hide your email from us.")
                }
                if emailOffered {
                    Section("Or use your email") {
                        if !codeSent {
                            TextField("Email", text: $email).keyboardType(.emailAddress).textContentType(.emailAddress)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            Button("Email me a code") { start() }.disabled(busy || !email.contains("@"))
                        } else {
                            TextField("6-digit code", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                            Button("Sign in") { verify() }.disabled(busy || code.count < 6)
                            Button("Use a different email") { codeSent = false; code = "" }.font(.caption)
                        }
                    }
                }
                if let error { Section { Text(error).foregroundStyle(.red).font(.footnote) } }
                if let community = service.store?.rules.community {
                    Section { SignInAgreement(community: community) }
                }
            }
            .navigationTitle("Sign in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Cancel") { dismiss() } }
            .task {
                if let c: AuthConfig = try? await ServerClient.shared.call("GET", "/auth/config") { emailOffered = c.email }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func apple(_ auth: ASAuthorization) {
        guard let cred = auth.credential as? ASAuthorizationAppleIDCredential, let tokenData = cred.identityToken,
              let token = String(data: tokenData, encoding: .utf8) else { error = "Apple didn't return a sign-in token. Try again."; return }
        // Apple shares the name only on the very first sign-in, so pass it on
        let name = [cred.fullName?.givenName, cred.fullName?.familyName].compactMap { $0 }.joined(separator: " ")
        var body: [String: Any] = ["idToken": token, "nonce": nonce, "name": name, "device": ServerClient.device]
        // The one-time authorization code lets the server revoke this sign-in if the account is deleted (Apple's rule).
        if let codeData = cred.authorizationCode, let code = String(data: codeData, encoding: .utf8) { body["authorizationCode"] = code }
        submit("/auth/apple", body, method: .apple)
    }

    private func start() {
        busy = true; error = nil
        Task {
            defer { busy = false }
            do { _ = try await ServerClient.shared.post("/auth/email/start", ["email": email]); codeSent = true }
            catch { self.error = error.localizedDescription }
        }
    }

    private func verify() {
        submit("/auth/email/verify", ["email": email, "code": code, "device": ServerClient.device],
               method: .email(email.trimmingCharacters(in: .whitespaces).lowercased()))
    }

    private func submit(_ path: String, _ body: [String: Any], method: DeletionMethod) {
        busy = true; error = nil
        Task {
            defer { busy = false }
            do {
                let r: SignInResult = try await ServerClient.shared.call("POST", path, body)
                service.completeSignIn(r)
                dismiss()
            } catch let e as ServerError where e.status == 403 && e.suspended {
                suspended = method
            } catch { self.error = error.localizedDescription }
        }
    }
}

struct AccountView: View {
    let service: OnlineService
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var handle = ""
    @State private var message: String?
    /// A name the server refused: the message is announced, focus goes back to the field, and a report link is offered.
    @State private var refused: (field: String, tried: String, report: String)?
    @FocusState private var focused: String?
    @State private var appealOpen = false
    @State private var appealNote: String?
    @Environment(\.openURL) private var openURL
    @State private var confirmDelete = false
    @State private var deleteText = ""
    @State private var showBlocked = false

    private static let avatars = ["anchor", "eagle", "star", "bear", "lion", "sun", "wings", "tank", "ship", "plane"]

    var body: some View {
        NavigationStack {
            Form {
                if let me = service.account {
                    if let shown = me.moderatedAs {
                        Section {
                            Label("A moderator changed how your name is shown", systemImage: "exclamationmark.shield").font(.subheadline.weight(.semibold))
                            Text("Other players see you as \(shown). Your own name and handle are kept. Choose a new \(me.shown_name != nil && me.shown_handle != nil ? "name and handle" : me.shown_name != nil ? "name" : "handle") below; once it passes the language filter, everyone sees it instead.")
                                .font(.footnote).foregroundStyle(Theme.dim)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    Section("Profile") {
                        TextField("Name", text: $name).focused($focused, equals: "name").onSubmit { save(["name": name]) }
                        HStack {
                            Text("@")
                            TextField("handle", text: $handle).textInputAutocapitalization(.never).autocorrectionDisabled().focused($focused, equals: "handle").onSubmit { save(["handle": handle]) }
                        }
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack {
                                ForEach(Self.avatars, id: \.self) { a in
                                    Button { save(["avatar": a]) } label: {
                                        Text(avatar(a)).font(.title2).frame(width: 40, height: 40)
                                            .background(me.avatar == a ? Theme.brass.opacity(0.35) : Theme.ink3, in: .rect(cornerRadius: 8))
                                    }.buttonStyle(.plain).accessibilityLabel(a)
                                }
                            }
                        }
                        if me.nameNeedsChange == true {
                            Text("Your name or handle isn't allowed, so other players see it starred out. Please choose another.").font(.caption).foregroundStyle(.red)
                        }
                        Button("Save name and handle") { save(["name": name, "handle": handle]) }
                        if let message { Text(message).font(.caption).foregroundStyle(refused == nil ? Theme.dim : .red) }
                        if let r = refused {
                            // An email the player sends themself. With no email app set up, opening it fails (or shows
                            // an empty setup screen), so the address and text are also here to copy.
                            DisclosureGroup("Think this is a mistake? Report it", isExpanded: $appealOpen) {
                                Text("This is an email you send from your own email account to \(r.report), so the moderator sees your email address. It includes the name you tried. A person reads it; we can't promise when you'll hear back.")
                                    .font(.caption)
                                Button("Open my email app") {
                                    guard let url = Self.reportURL(r) else { return }
                                    openURL(url) { opened in
                                        if !opened { note("No email app opened. Copy the address and the text below into any email.") }
                                    }
                                }
                                Text(r.report).font(.caption.monospaced()).textSelection(.enabled)
                                Button("Copy address") { UIPasteboard.general.string = r.report; note("Address copied.") }
                                Text(Self.appealText(r.tried)).font(.caption).textSelection(.enabled)
                                Button("Copy text") { UIPasteboard.general.string = Self.appealText(r.tried); note("Text copied.") }
                                if let appealNote { Text(appealNote).font(.caption).foregroundStyle(Theme.dim) }
                            }
                            .font(.caption)
                        }
                    }
                    Section {
                        Toggle("Team chat", isOn: Binding(get: { me.push_team_chat ?? true }, set: { v in save(["pushTeamChat": v]) })).tint(Theme.brass)
                        Toggle("Global chat", isOn: Binding(get: { me.push_global_chat ?? false }, set: { v in save(["pushGlobalChat": v]) })).tint(Theme.brass)
                    } header: {
                        Text("Notifications")
                    } footer: {
                        Text("A notification on your iPhone or iPad when someone writes in an online game: team chat is your alliance's channel, global chat is World at war. It shows the sender's power and the message.")
                    }
                    Section {
                        Toggle("Email me when it's my turn", isOn: Binding(get: { me.notify }, set: { v in save(["notify": v]) })).tint(Theme.brass)
                        Toggle("Share gameplay data", isOn: Binding(get: { me.share_analytics ?? true }, set: { v in save(["shareAnalytics": v]) })).tint(Theme.brass)
                    } footer: {
                        Text("Gameplay data is the moves played and the result, stored under a random id, not your name or email. It covers your online games. A local game (solo or hotseat) is shared only when this and \"Share finished local games\" below are both on, and it also sends the platform and app version. Turning this off also stops sharing from this device; turning it on never turns this device on. It is used to balance the game and improve the CPU. Chat is never included.")
                    }
                    Section {
                        SoloShareToggle(sharing: service.sharing)
                        if let clash = soloClash(account: me.share_analytics != false) {
                            Text(clash).font(.caption).foregroundStyle(Theme.dim).fixedSize(horizontal: false, vertical: true)
                        }
                    } header: {
                        Text("Local games on this device")
                    }
                    // The one Blocked players list (also opened from the chat's Safety menu): blocks made in chat, Open games
                    // or a lobby, on any device. "You can unblock them in Account." in every block dialog points here.
                    Section {
                        Button("Blocked players (\(service.blocked.count))") { showBlocked = true }
                            .accessibilityIdentifier("account.blockedPlayers")
                    } footer: {
                        Text("Players you blocked in chat, in Open games or in a lobby, on any of your devices. Unblock them here.")
                    }
                    Section {
                        Button("Sign out") { service.signOut(); dismiss() }
                        Button("Delete account", role: .destructive) { confirmDelete = true }
                    } footer: {
                        Text("Deleting removes your account, friends and online record. In games you're playing, the CPU takes over your side.")
                    }
                }
            }
            .navigationTitle("Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .onAppear { name = service.account?.name ?? ""; handle = service.account?.handle ?? "" }
            .sheet(isPresented: $showBlocked) { BlockedPlayersView(service: service) }
            .alert("Delete your account?", isPresented: $confirmDelete) {
                TextField("Type your handle to confirm", text: $deleteText).textInputAutocapitalization(.never)
                Button("Delete", role: .destructive) {
                    if deleteText.replacingOccurrences(of: "@", with: "") == service.account?.handle { service.deleteAccount(); dismiss() }
                    else { message = "The handle didn't match, so nothing was deleted." }
                    deleteText = ""
                }
                Button("Cancel", role: .cancel) { deleteText = "" }
            } message: { Text("This can't be undone. Type @\(service.account?.handle ?? "") to confirm.") }
        }
        .preferredColorScheme(.dark)
    }

    /// This device's solo sharing is kept apart from the account's switch; a solo game is shared only when both are on.
    private func soloClash(account on: Bool) -> String? {
        switch (on, service.sharing.choice) {
        case (true, .dont): "Sharing is off on this device, so local games played here aren't shared."
        case (true, nil): "Sharing isn't chosen on this device yet, so local games played here aren't shared."
        case (false, .share): "Gameplay sharing is off for your account, so local games aren't shared while you're signed in."
        default: nil
        }
    }

    private func save(_ fields: [String: Any]) {
        message = nil
        refused = nil
        appealOpen = false
        appealNote = nil
        Task {
            do { try await service.updateAccount(fields); message = "Saved." }
            catch let e as ServerError where e.nameNotAllowed {
                let field = e.field == "handle" ? "handle" : "name"
                message = e.message
                refused = (field, (fields[field] as? String) ?? "", e.report ?? "moderation@irontide1942.com")
                focused = field
                AccessibilityNotification.Announcement(e.message).post()
            }
            catch { message = error.localizedDescription }
        }
    }

    /// Shown and read out (VoiceOver), for the copy buttons and a mail app that didn't open.
    private func note(_ text: String) {
        appealNote = text
        AccessibilityNotification.Announcement(text).post()
    }

    /// The same text as the web (Account.tsx appealText): the refused name and room to say why it's fine.
    static func appealText(_ tried: String) -> String { "I think this name was refused by mistake: \(tried)\n\nWhy it's fine (for example, it's my real name):\n" }

    /// An email the player sends themself, like a chat report.
    private static func reportURL(_ r: (field: String, tried: String, report: String)) -> URL? {
        var c = URLComponents()
        c.scheme = "mailto"
        c.path = r.report
        c.queryItems = [URLQueryItem(name: "subject", value: "Iron Tide refused my name"), URLQueryItem(name: "body", value: appealText(r.tried))]
        return c.url
    }
}
