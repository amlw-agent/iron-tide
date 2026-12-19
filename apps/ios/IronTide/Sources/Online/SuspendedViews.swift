// Shown when sign-in is refused because the account is suspended: the notice, what deleting the account does, and a
// confirmation that proves the identity again (a fresh Sign in with Apple, or a fresh emailed code) before
// POST /auth/delete-suspended. That route never signs anyone in. Web counterpart: apps/web/src/Suspended.tsx, with the
// same wording (apps/web/src/suspendedFlow.ts).
import AuthenticationServices
import SwiftUI

enum DeletionMethod: Equatable { case apple, email(String) }

/// The words, shared with the web app.
enum SuspendedCopy {
    static let title = "Account suspended"
    static let supportEmail = "support@irontide1942.com"
    static let body = "This account has been suspended for breaking the Iron Tide community rules. To ask about it, email support@irontide1942.com."
    static let deleteButton = "Delete my account"
    static let back = "Back to sign-in"
    static let explainTitle = "Deleting your account"
    static let deletedHeading = "What is deleted"
    static let deleted = [
        "Your account, name, handle, avatar and email address",
        "Your sign-ins and push tokens",
        "Your friends, invitations and blocks",
        "Your record of wars",
    ]
    static let keptHeading = "What we keep"
    static let kept = [
        "The suspension record, to enforce the suspension: its category, its dates and one-way hashes of your sign-in ids",
        "Your chat messages in past games, shown under your power",
        "Game results",
        "Chat reports about messages, without the link to your account",
        "Gameplay data, under its random id",
        "Backups, for up to 89 days until they expire",
    ]
    static let finality = "Deletion happens straight away and can't be undone."
    static let notLifted = "Deleting your account doesn't lift the suspension: the same Apple ID, Google account or email address still can't sign in."
    static let continueButton = "Continue"
    static let cancel = "Cancel"
    static let confirmTitle = "Delete permanently?"
    static let confirmApple = "Type DELETE, then confirm it's you with Apple."
    static let confirmEmail = "Type DELETE, then we'll email a code to confirm it's you."
    static let typeLabel = "Type DELETE to confirm"
    static let deletePermanently = "Delete permanently"
    static let sendCode = "Email me a code"
    static func codeSent(_ email: String) -> String { "We emailed a 6-digit code to \(email). It works for 10 minutes." }
    static let codeLabel = "6-digit code"
    static let doneTitle = "Your account was deleted"
    static let doneBody = "Your account and its data were deleted as described. The suspension still applies."
    static let done = "Done"
    static let retry = "Try again"
    static let working = "Deleting your account…"
}

struct SuspendedFailure: Equatable { let message: String; let retry: Bool }

/// The flow, apart from the views so it can be unit-tested. Proofs and the request are injected.
@MainActor @Observable
final class SuspendedDeletion {
    enum Step: Equatable { case notice, explain, confirm, working, deleted, failed(SuspendedFailure) }
    static let confirmWord = "DELETE"

    let method: DeletionMethod
    var step: Step = .notice
    var typed = ""
    var code = ""
    var codeSent = false
    var proofError: String?

    private let proveApple: () async throws -> (idToken: String, nonce: String)
    private let startEmail: (String) async throws -> Void
    private let send: ([String: Any]) async throws -> Void
    private let clearSession: () -> Void

    init(method: DeletionMethod,
         proveApple: @escaping () async throws -> (idToken: String, nonce: String),
         startEmail: @escaping (String) async throws -> Void,
         send: @escaping ([String: Any]) async throws -> Void,
         clearSession: @escaping () -> Void) {
        self.method = method; self.proveApple = proveApple; self.startEmail = startEmail; self.send = send; self.clearSession = clearSession
    }

    var typedOK: Bool { typed.trimmingCharacters(in: .whitespaces) == Self.confirmWord }
    var canDelete: Bool {
        guard typedOK, step == .confirm else { return false }
        if case .email = method { return codeSent && code.count == 6 }
        return true
    }

    func askToDelete() { if step == .notice { step = .explain } }
    func proceed() { if step == .explain { step = .confirm } }
    func cancel() {
        switch step {
        case .explain: step = .notice
        case .confirm: step = .explain; resetProof()
        case .failed: step = .notice; resetProof()
        default: break
        }
    }
    func retry() { if case .failed(let f) = step, f.retry { step = .confirm; resetProof() } }
    private func resetProof() { code = ""; codeSent = false; proofError = nil }

    func sendCode() async {
        guard case .email(let email) = method, typedOK else { return }
        proofError = nil
        do { try await startEmail(email); codeSent = true }
        catch { proofError = Self.failure(error).message }
    }

    /// Proves the identity again (never with the refused sign-in's token) and deletes.
    func deletePermanently() async {
        guard canDelete else { return }
        var body: [String: Any]
        switch method {
        case .apple:
            do { let p = try await proveApple(); body = ["provider": "apple", "idToken": p.idToken, "nonce": p.nonce] }
            catch { proofError = "Apple didn't confirm it was you. Try again."; return }
        case .email(let email):
            body = ["provider": "email", "email": email, "code": code]
        }
        step = .working
        do { try await send(body); clearSession(); step = .deleted }
        catch { step = .failed(Self.failure(error)) }
    }

    /// The copy for each way it can fail, and whether trying again is safe (a retry always proves again).
    static func failure(_ error: Error) -> SuspendedFailure {
        let e = error as? ServerError
        return failure(status: e?.status ?? 0, code: e?.code)
    }
    static func failure(status: Int, code: String?) -> SuspendedFailure {
        switch (status, code) {
        case (0, _): return .init(message: "Can't reach the Iron Tide server, so nothing was deleted. Check your connection and try again.", retry: true)
        case (404, _): return .init(message: "There's no account for that sign-in, so nothing was deleted. It may have been deleted already.", retry: false)
        case (409, "in_progress"): return .init(message: "A deletion for this account is already under way. Wait a moment, then try again.", retry: true)
        case (409, _): return .init(message: "This account isn't suspended. Sign in and use Account > Delete account instead.", retry: false)
        case (429, _): return .init(message: "Too many attempts. Wait a minute, then try again.", retry: true)
        case (400, _), (401, _): return .init(message: "We couldn't confirm it was you, so nothing was deleted. Try again.", retry: true)
        default: return .init(message: "Something went wrong on our side, and nothing was deleted. Try again in a moment.", retry: true)
        }
    }
}

/// Runs Sign in with Apple again with a fresh nonce, for the confirmation only.
@MainActor
final class AppleReauth: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var continuation: CheckedContinuation<(idToken: String, nonce: String), Error>?
    private var nonce = ""

    func run() async throws -> (idToken: String, nonce: String) {
        nonce = ServerClient.makeNonce()
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.nonce = ServerClient.sha256Hex(nonce)
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        return try await withCheckedThrowingContinuation { c in continuation = c; controller.performRequests() }
    }
    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        MainActor.assumeIsolated {
            if let cred = authorization.credential as? ASAuthorizationAppleIDCredential, let d = cred.identityToken, let t = String(data: d, encoding: .utf8) {
                continuation?.resume(returning: (t, nonce))
            } else { continuation?.resume(throwing: ServerError(status: 401, message: "Apple didn't return a token")) }
            continuation = nil
        }
    }
    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        MainActor.assumeIsolated { continuation?.resume(throwing: error); continuation = nil }
    }
    nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
        }
    }
}

struct SuspendedView: View {
    @State private var model: SuspendedDeletion
    private let done: () -> Void

    init(method: DeletionMethod, done: @escaping () -> Void) {
        let reauth = AppleReauth()
        _model = State(initialValue: SuspendedDeletion(
            method: method,
            proveApple: { try await reauth.run() },
            startEmail: { email in _ = try await ServerClient.shared.post("/auth/email/start", ["email": email]) },
            send: { body in _ = try await ServerClient.shared.post("/auth/delete-suspended", body) },
            clearSession: { ServerClient.shared.setTokens(access: nil, refresh: nil) }))
        self.done = done
    }

    var body: some View {
        NavigationStack {
            Form {
                if model.step == .deleted {
                    Section {
                        Label(SuspendedCopy.doneTitle, systemImage: "checkmark.circle").font(.headline)
                        Text(SuspendedCopy.doneBody)
                        Button(SuspendedCopy.done, action: done)
                    }
                } else {
                    Section {
                        Label(SuspendedCopy.title, systemImage: "exclamationmark.octagon").font(.headline)
                        Text(SuspendedCopy.body)
                        if let url = URL(string: "mailto:\(SuspendedCopy.supportEmail)") {
                            Link(SuspendedCopy.supportEmail, destination: url).accessibilityHint("Writes an email to Iron Tide support")
                        }
                    }
                    if model.step == .notice {
                        Section {
                            Button(SuspendedCopy.deleteButton, role: .destructive) { model.askToDelete() }
                            Button(SuspendedCopy.back, action: done)
                        }
                    } else {
                        explanation
                    }
                    if model.step == .explain {
                        Section {
                            Button(SuspendedCopy.continueButton, role: .destructive) { model.proceed() }
                            Button(SuspendedCopy.cancel) { model.cancel() }
                        }
                    }
                    if model.step == .working {
                        Section { ProgressView(SuspendedCopy.working) }
                    }
                    if case .failed(let f) = model.step {
                        Section {
                            Label(f.message, systemImage: "xmark.octagon").accessibilityLabel("Not deleted. \(f.message)")
                            if f.retry { Button(SuspendedCopy.retry) { model.retry() } }
                            Button(SuspendedCopy.cancel) { model.cancel() }
                        }
                    }
                }
            }
            .navigationTitle(model.step == .deleted ? SuspendedCopy.doneTitle : SuspendedCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: Binding(get: { model.step == .confirm }, set: { if !$0, model.step == .confirm { model.cancel() } })) {
                ConfirmDeletionSheet(model: model)
            }
        }
        .preferredColorScheme(.dark)
    }

    private var explanation: some View {
        Group {
            Section(SuspendedCopy.deletedHeading) {
                ForEach(SuspendedCopy.deleted, id: \.self) { Label($0, systemImage: "trash") }
            }
            Section(SuspendedCopy.keptHeading) {
                ForEach(SuspendedCopy.kept, id: \.self) { Label($0, systemImage: "archivebox") }
            }
            Section {
                Text(SuspendedCopy.finality).bold()
                Text(SuspendedCopy.notLifted).bold()
            } header: { Text(SuspendedCopy.explainTitle) }
        }
    }
}

/// The final confirmation: type DELETE, prove the identity again, then delete. Cancel or swiping it away goes back.
private struct ConfirmDeletionSheet: View {
    @Bindable var model: SuspendedDeletion
    @FocusState private var typing: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(isEmail ? SuspendedCopy.confirmEmail : SuspendedCopy.confirmApple)
                    Text("\(SuspendedCopy.finality) \(SuspendedCopy.notLifted)").font(.footnote)
                    TextField(SuspendedCopy.typeLabel, text: $model.typed)
                        .textInputAutocapitalization(.characters).autocorrectionDisabled()
                        .focused($typing)
                        .accessibilityLabel(SuspendedCopy.typeLabel)
                }
                if case .email(let email) = model.method {
                    Section {
                        if !model.codeSent {
                            Button(SuspendedCopy.sendCode) { Task { await model.sendCode() } }.disabled(!model.typedOK)
                        } else {
                            Text(SuspendedCopy.codeSent(email)).font(.footnote)
                            TextField(SuspendedCopy.codeLabel, text: $model.code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                                .accessibilityLabel(SuspendedCopy.codeLabel)
                        }
                    }
                }
                if let e = model.proofError {
                    Section { Label(e, systemImage: "exclamationmark.triangle").accessibilityLabel("Not deleted. \(e)") }
                }
                Section {
                    Button(SuspendedCopy.deletePermanently, role: .destructive) { Task { await model.deletePermanently() } }
                        .disabled(!model.canDelete)
                        .accessibilityHint(model.canDelete ? "Deletes your account. This can't be undone." : "Type DELETE first")
                    Button(SuspendedCopy.cancel) { model.cancel() }
                }
            }
            .navigationTitle(SuspendedCopy.confirmTitle)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { typing = true }
        }
        .interactiveDismissDisabled(model.step == .working)
        .preferredColorScheme(.dark)
    }
    private var isEmail: Bool { if case .email = model.method { return true }; return false }
}
