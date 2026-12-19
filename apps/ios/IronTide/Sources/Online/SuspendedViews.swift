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
    static let checkStatus = "Check status"
    static let unknownTitle = "We couldn't confirm whether your account was deleted"
    static let unknownBody = "The request may have gone through before the connection dropped. Check status to find out; you'll confirm it's you again first."
    static let statusTitle = "Check whether your account was deleted"
    static let statusApple = "Confirm it's you with Apple to check."
    static let statusEmail = "We'll email a code to confirm it's you, then check."
    static let notDeleted = "Your account was not deleted. You can try again."
    /// Check status found no account and no suspension record: it never existed, or it was deleted and the record has
    /// since been removed. True in both cases, and says no more.
    static let noRecord = "We don't have an account for that sign-in. If you deleted it before, it has been deleted."
    static let checking = "Checking…"
}

struct SuspendedFailure: Equatable { let message: String; let retry: Bool }

/// The flow, apart from the views so it can be unit-tested. Proofs and the request are injected.
@MainActor @Observable
final class SuspendedDeletion {
    /// `unknown`: the request was sent but no answer came back (or a 5xx did), so it may have been deleted; `status`: proving
    /// the identity again to check, without deleting.
    enum Step: Equatable { case notice, explain, confirm, working, deleted, failed(SuspendedFailure), unknown, status }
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
    private let status: ([String: Any]) async throws -> String
    private let clearSession: () -> Void

    init(method: DeletionMethod,
         proveApple: @escaping () async throws -> (idToken: String, nonce: String),
         startEmail: @escaping (String) async throws -> Void,
         send: @escaping ([String: Any]) async throws -> Void,
         status: @escaping ([String: Any]) async throws -> String,
         clearSession: @escaping () -> Void) {
        self.method = method; self.proveApple = proveApple; self.startEmail = startEmail; self.send = send; self.status = status; self.clearSession = clearSession
    }

    var typedOK: Bool { typed.trimmingCharacters(in: .whitespaces) == Self.confirmWord }
    var checking: Bool { step == .status }
    var canDelete: Bool {
        guard step == .status || (typedOK && step == .confirm) else { return false }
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
        case .status: step = .unknown; resetProof()
        case .unknown: step = .notice
        default: break
        }
    }
    func retry() { if case .failed(let f) = step, f.retry { step = .confirm; resetProof() } }
    /// From `unknown`: prove the identity again and ask whether the deletion went through. Never a blind retry.
    func askStatus() { if step == .unknown { step = .status; resetProof() } }
    private func resetProof() { code = ""; codeSent = false; proofError = nil }

    func sendCode() async {
        guard case .email(let email) = method, typedOK || step == .status else { return }
        proofError = nil
        do { try await startEmail(email); codeSent = true }
        catch { proofError = (error as? ServerError)?.status == 429 ? Self.failure(status: 429, code: nil).message : "We couldn't send the code. Check your connection and try again." }
    }

    /// Proves the identity again (never with the refused sign-in's token) and deletes, or, from `status`, only checks.
    func deletePermanently() async {
        guard canDelete else { return }
        let checkOnly = step == .status
        var body: [String: Any]
        switch method {
        case .apple:
            do { let p = try await proveApple(); body = ["provider": "apple", "idToken": p.idToken, "nonce": p.nonce] }
            catch { proofError = "Apple didn't confirm it was you. Try again."; return }
        case .email(let email):
            body = ["provider": "email", "email": email, "code": code]
        }
        step = .working
        if checkOnly {
            do {
                switch try await status(body) {
                case "deleted": clearSession(); step = .deleted
                case "exists": step = .failed(.init(message: SuspendedCopy.notDeleted, retry: true))
                default: step = .failed(.init(message: SuspendedCopy.noRecord, retry: false))
                }
            } catch { step = .unknown } // the check itself failed: still unknown
            return
        }
        do { try await send(body); clearSession(); step = .deleted }
        catch {
            let e = error as? ServerError
            // the answer was lost after sending, or a 5xx: it may have committed, so the outcome is unknown
            if e == nil || e!.status == 0 || e!.status >= 500 { step = .unknown }
            else if e!.status == 404 && e!.code == "already_deleted" { clearSession(); step = .deleted }
            else { step = .failed(Self.failure(error)) }
        }
    }

    /// The copy for each way it can fail, and whether trying again is safe (a retry always proves again).
    static func failure(_ error: Error) -> SuspendedFailure {
        let e = error as? ServerError
        return failure(status: e?.status ?? 0, code: e?.code)
    }
    static func failure(status: Int, code: String?) -> SuspendedFailure {
        switch (status, code) {
        // Only refusals before the deletion transaction, or a request never sent, may say nothing was deleted.
        case (-1, _): return .init(message: "You're offline, so nothing was sent and nothing was deleted. Check your connection and try again.", retry: true)
        case (404, _): return .init(message: "There's no account for that sign-in, so there's nothing to delete.", retry: false)
        case (409, "in_progress"): return .init(message: "A deletion for this account is already under way. Wait a moment, then check again.", retry: true)
        case (409, _): return .init(message: "This account isn't suspended. Sign in and use Account > Delete account instead.", retry: false)
        case (429, _): return .init(message: "Too many attempts, so nothing was sent. Wait a minute, then try again.", retry: true)
        case (400, _), (401, _): return .init(message: "We couldn't confirm it was you, so nothing was deleted. Try again.", retry: true)
        default: return .init(message: SuspendedCopy.unknownTitle, retry: false)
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
            status: { body in
                let d = try await ServerClient.shared.post("/auth/delete-suspended/status", body)
                return ((try? JSONSerialization.jsonObject(with: d)) as? [String: Any])?["status"] as? String ?? "none"
            },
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
                    if model.step == .unknown {
                        Section {
                            Label(SuspendedCopy.unknownTitle, systemImage: "questionmark.circle").font(.headline)
                            Text(SuspendedCopy.unknownBody)
                            Button(SuspendedCopy.checkStatus) { model.askStatus() }
                                .accessibilityHint("Confirm it's you again to find out whether your account was deleted")
                            Button(SuspendedCopy.cancel) { model.cancel() }
                        }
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
            .sheet(isPresented: Binding(get: { model.step == .confirm || model.step == .status },
                                        set: { if !$0, model.step == .confirm || model.step == .status { model.cancel() } })) {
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
                    if model.checking {
                        Text(isEmail ? SuspendedCopy.statusEmail : SuspendedCopy.statusApple)
                    } else {
                        Text(isEmail ? SuspendedCopy.confirmEmail : SuspendedCopy.confirmApple)
                        Text("\(SuspendedCopy.finality) \(SuspendedCopy.notLifted)").font(.footnote)
                        TextField(SuspendedCopy.typeLabel, text: $model.typed)
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                            .focused($typing)
                            .accessibilityLabel(SuspendedCopy.typeLabel)
                    }
                }
                if case .email(let email) = model.method {
                    Section {
                        if !model.codeSent {
                            Button(SuspendedCopy.sendCode) { Task { await model.sendCode() } }.disabled(!model.typedOK && !model.checking)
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
                    if model.checking {
                        Button(SuspendedCopy.checkStatus) { Task { await model.deletePermanently() } }
                            .disabled(!model.canDelete)
                            .accessibilityHint("Confirms it's you and checks whether your account was deleted. It doesn't delete anything.")
                    } else {
                        Button(SuspendedCopy.deletePermanently, role: .destructive) { Task { await model.deletePermanently() } }
                            .disabled(!model.canDelete)
                            .accessibilityHint(model.canDelete ? "Deletes your account. This can't be undone." : "Type DELETE first")
                    }
                    Button(SuspendedCopy.cancel) { model.cancel() }
                }
            }
            .navigationTitle(model.checking ? SuspendedCopy.statusTitle : SuspendedCopy.confirmTitle)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { typing = true }
        }
        .interactiveDismissDisabled(model.step == .working)
        .preferredColorScheme(.dark)
    }
    private var isEmail: Bool { if case .email = model.method { return true }; return false }
}
