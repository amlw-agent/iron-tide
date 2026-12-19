import XCTest
@testable import IronTide

/// The suspended-account deletion flow (SuspendedViews.swift), with the proofs and the request faked. The server side is
/// tested in apps/server/src/suspended.test.ts and proposals.test.ts; the web screens in apps/web/src/suspended.test.tsx.
@MainActor
final class SuspendedDeletionTests: XCTestCase {
    private var proofs = 0
    private var sent: [[String: Any]] = []
    private var codesSent: [String] = []
    private var cleared = 0
    private var sendError: Error?
    /// A controllable transport: the server deletes ("commits"), then the answer can be dropped or replaced.
    private var committed = false
    private var lose: ServerError?
    private var usedTokens = Set<String>()
    private var statusCalls = 0

    private func model(_ method: DeletionMethod) -> SuspendedDeletion {
        SuspendedDeletion(method: method,
                          proveApple: { [unowned self] in proofs += 1; return ("synthetic-token-\(proofs)", "nonce-\(proofs)") },
                          startEmail: { [unowned self] in codesSent.append($0) },
                          send: { [unowned self] body in
                              sent.append(body)
                              if let e = sendError { throw e }
                              if let t = body["idToken"] as? String { if usedTokens.contains(t) { throw ServerError(status: 401, message: "used", code: "replayed") }; usedTokens.insert(t) }
                              if committed { throw ServerError(status: 404, message: "gone", code: "already_deleted") }
                              committed = true
                              if let l = lose { throw l }
                          },
                          status: { [unowned self] body in
                              statusCalls += 1
                              if let t = body["idToken"] as? String { if usedTokens.contains(t) { throw ServerError(status: 401, message: "used", code: "replayed") }; usedTokens.insert(t) }
                              return committed ? "deleted" : "exists"
                          },
                          clearSession: { [unowned self] in cleared += 1 })
    }

    func testAppleFlowExplainsThenNeedsDeleteTypedThenProvesFreshly() async {
        let m = model(.apple)
        XCTAssertEqual(m.step, .notice)
        await m.deletePermanently() // can't skip ahead
        XCTAssertTrue(sent.isEmpty)
        m.askToDelete(); XCTAssertEqual(m.step, .explain)
        m.proceed(); XCTAssertEqual(m.step, .confirm)
        m.typed = "delete"; XCTAssertFalse(m.canDelete)
        m.typed = "DELETE"; XCTAssertTrue(m.canDelete)
        await m.deletePermanently()
        XCTAssertEqual(m.step, .deleted)
        XCTAssertEqual(proofs, 1)
        XCTAssertEqual(sent.first?["provider"] as? String, "apple")
        XCTAssertEqual(sent.first?["idToken"] as? String, "synthetic-token-1")
        XCTAssertEqual(sent.first?["nonce"] as? String, "nonce-1")
        XCTAssertEqual(cleared, 1) // local session data cleared
    }

    func testRetryProvesAgainWithANewToken() async {
        let m = model(.apple)
        m.askToDelete(); m.proceed(); m.typed = "DELETE"
        sendError = ServerError(status: 503, message: "x")
        await m.deletePermanently()
        // a 5xx may come after the commit: the outcome is unknown, never "nothing was deleted"
        XCTAssertEqual(m.step, .unknown)
        XCTAssertEqual(cleared, 0)
        sendError = ServerError(status: 401, message: "x")
        m.askStatus(); XCTAssertEqual(m.step, .status)
        m.cancel(); XCTAssertEqual(m.step, .unknown)
        sendError = nil
        // a refusal before the transaction can retry, and the retry proves again
        let m2 = model(.apple)
        m2.askToDelete(); m2.proceed(); m2.typed = "DELETE"
        sendError = ServerError(status: 409, message: "x", code: "in_progress")
        await m2.deletePermanently()
        guard case .failed(let f) = m2.step else { return XCTFail("expected a failure") }
        XCTAssertTrue(f.retry)
        m2.retry(); XCTAssertEqual(m2.step, .confirm)
        sendError = nil
        await m2.deletePermanently()
        XCTAssertEqual(m2.step, .deleted)
        XCTAssertEqual(sent.map { $0["idToken"] as? String }, ["synthetic-token-1", "synthetic-token-2", "synthetic-token-3"]) // never reused
    }

    func testEmailFlowNeedsAFreshCode() async {
        let m = model(.email("synthetic@example.test"))
        m.askToDelete(); m.proceed()
        await m.sendCode(); XCTAssertTrue(codesSent.isEmpty) // DELETE first
        m.typed = "DELETE"
        XCTAssertFalse(m.canDelete) // no code yet
        await m.sendCode()
        XCTAssertEqual(codesSent, ["synthetic@example.test"])
        m.code = "12345"; XCTAssertFalse(m.canDelete)
        m.code = "123456"; XCTAssertTrue(m.canDelete)
        await m.deletePermanently()
        XCTAssertEqual(m.step, .deleted)
        XCTAssertEqual(sent.first?["provider"] as? String, "email")
        XCTAssertEqual(sent.first?["code"] as? String, "123456")
        XCTAssertEqual(proofs, 0)
    }

    func testCancelWalksBack() {
        let m = model(.apple)
        m.askToDelete(); m.proceed(); m.typed = "DELETE"
        m.cancel(); XCTAssertEqual(m.step, .explain)
        m.cancel(); XCTAssertEqual(m.step, .notice)
    }

    func testEachFailureHasCopyAndASafeRetry() {
        let f = SuspendedDeletion.failure(status:code:)
        XCTAssertEqual(f(-1, nil).retry, true) // never sent
        XCTAssertTrue(f(-1, nil).message.contains("nothing was sent"))
        XCTAssertFalse(f(0, nil).message.contains("nothing was deleted")) // an answer lost after sending
        XCTAssertEqual(f(500, nil).message, SuspendedCopy.unknownTitle)
        XCTAssertEqual(f(404, "not_found").retry, false)
        XCTAssertEqual(f(409, "in_progress").retry, true)
        XCTAssertEqual(f(409, "not_suspended").retry, false)
        XCTAssertTrue(f(409, "not_suspended").message.contains("Account > Delete account"))
        XCTAssertEqual(f(429, nil).retry, true)
        XCTAssertEqual(f(401, "replayed").retry, true)
        XCTAssertEqual(f(502, nil), f(500, nil))
    }

    func testCopyMatchesTheWebAndExplainsWhatIsKept() {
        XCTAssertTrue(SuspendedCopy.body.contains(SuspendedCopy.supportEmail))
        XCTAssertTrue(SuspendedCopy.kept.first!.contains("to enforce the suspension"))
        XCTAssertTrue(SuspendedCopy.kept.contains { $0.contains("89 days") })
        XCTAssertTrue(SuspendedCopy.notLifted.contains("doesn't lift the suspension"))
        XCTAssertFalse((SuspendedCopy.kept + SuspendedCopy.deleted).joined().lowercased().contains("law"))
    }

    /// The server deletes and commits, then the answer is lost (no connection) or replaced by a 5xx.
    func testAnAnswerLostAfterCommitIsUnknownAndCheckStatusFindsItDeleted() async {
        for loss in [ServerError(status: 0, message: "lost"), ServerError(status: 502, message: "bad gateway")] {
            committed = false; lose = loss; sent = []; usedTokens = []; statusCalls = 0; cleared = 0
            let m = model(.apple)
            m.askToDelete(); m.proceed(); m.typed = "DELETE"
            await m.deletePermanently()
            XCTAssertTrue(committed)
            XCTAssertEqual(m.step, .unknown)
            m.retry(); XCTAssertEqual(m.step, .unknown) // no blind retry from here
            m.askStatus(); XCTAssertEqual(m.step, .status)
            XCTAssertTrue(m.canDelete) // checking needs the proof, not DELETE
            await m.deletePermanently()
            XCTAssertEqual(m.step, .deleted)
            XCTAssertEqual(statusCalls, 1)
            XCTAssertEqual(sent.count, 1) // checking never sent another deletion
            XCTAssertEqual(cleared, 1)
        }
    }

    func testCheckStatusWhenNotDeletedOffersARetry() async {
        sendError = ServerError(status: 503, message: "x") // failed before committing, but the app can't know
        let m = model(.apple)
        m.askToDelete(); m.proceed(); m.typed = "DELETE"
        await m.deletePermanently()
        XCTAssertEqual(m.step, .unknown)
        m.askStatus(); await m.deletePermanently()
        XCTAssertEqual(m.step, .failed(.init(message: SuspendedCopy.notDeleted, retry: true)))
        sendError = nil
        m.retry(); await m.deletePermanently()
        XCTAssertEqual(m.step, .deleted)
    }

    /// Check status answers "none" both for an account that never existed and for one deleted whose ban was since purged.
    func testCheckStatusWithNoRecordSaysSoAndNeverNotDeleted() async {
        for _ in ["deleted then purged", "never existed"] {
            let m = SuspendedDeletion(method: .apple,
                                      proveApple: { ("synthetic-fresh", "n") },
                                      startEmail: { _ in },
                                      send: { _ in throw ServerError(status: 0, message: "lost") },
                                      status: { _ in "none" },
                                      clearSession: {})
            m.askToDelete(); m.proceed(); m.typed = "DELETE"
            await m.deletePermanently()
            XCTAssertEqual(m.step, .unknown)
            m.askStatus(); await m.deletePermanently()
            XCTAssertEqual(m.step, .failed(.init(message: SuspendedCopy.noRecord, retry: false)))
            guard case .failed(let f) = m.step else { return XCTFail("expected the no-record message") }
            XCTAssertNotEqual(f.message, SuspendedCopy.notDeleted)
            XCTAssertNotEqual(f.message, SuspendedDeletion.failure(status: 404, code: "not_found").message)
        }
        XCTAssertEqual(SuspendedCopy.noRecord, "We don't have an account for that sign-in. If you deleted it before, it has been deleted.")
    }

    func testARetryAfterCommitEndsOnDeleted() async {
        committed = true // an earlier request already deleted it
        let m = model(.apple)
        m.askToDelete(); m.proceed(); m.typed = "DELETE"
        await m.deletePermanently()
        XCTAssertEqual(m.step, .deleted) // 404 already_deleted
    }

    func testOfflineBeforeSendingSaysNothingWasSent() async {
        sendError = ServerError(status: -1, message: "offline")
        let m = model(.apple)
        m.askToDelete(); m.proceed(); m.typed = "DELETE"
        await m.deletePermanently()
        guard case .failed(let f) = m.step else { return XCTFail("expected a failure") }
        XCTAssertTrue(f.retry)
        XCTAssertTrue(f.message.contains("nothing was sent"))
    }

    func testASuspendedRefusalIsRecognised() {
        let e = ServerError(status: 403, message: "suspended", suspended: true)
        XCTAssertTrue(e.suspended)
        XCTAssertNil(ServerError(status: 403, message: "x").code)
    }
}
