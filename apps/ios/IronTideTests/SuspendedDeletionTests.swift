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

    private func model(_ method: DeletionMethod) -> SuspendedDeletion {
        SuspendedDeletion(method: method,
                          proveApple: { [unowned self] in proofs += 1; return ("synthetic-token-\(proofs)", "nonce-\(proofs)") },
                          startEmail: { [unowned self] in codesSent.append($0) },
                          send: { [unowned self] in sent.append($0); if let e = sendError { throw e } },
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
        guard case .failed(let f) = m.step else { return XCTFail("expected a failure") }
        XCTAssertTrue(f.retry)
        XCTAssertTrue(f.message.contains("nothing was deleted"))
        XCTAssertEqual(cleared, 0)
        m.retry(); XCTAssertEqual(m.step, .confirm)
        sendError = nil
        await m.deletePermanently()
        XCTAssertEqual(m.step, .deleted)
        XCTAssertEqual(sent.map { $0["idToken"] as? String }, ["synthetic-token-1", "synthetic-token-2"]) // never reused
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
        XCTAssertEqual(f(0, nil).retry, true)
        XCTAssertTrue(f(0, nil).message.contains("Can't reach"))
        XCTAssertEqual(f(404, "not_found").retry, false)
        XCTAssertEqual(f(409, "in_progress").retry, true)
        XCTAssertEqual(f(409, "not_suspended").retry, false)
        XCTAssertTrue(f(409, "not_suspended").message.contains("Account > Delete account"))
        XCTAssertEqual(f(429, nil).retry, true)
        XCTAssertEqual(f(401, "replayed").retry, true)
        XCTAssertEqual(f(500, nil).retry, true)
        XCTAssertEqual(f(502, nil), f(500, nil))
    }

    func testCopyMatchesTheWebAndExplainsWhatIsKept() {
        XCTAssertTrue(SuspendedCopy.body.contains(SuspendedCopy.supportEmail))
        XCTAssertTrue(SuspendedCopy.kept.first!.contains("to enforce the suspension"))
        XCTAssertTrue(SuspendedCopy.kept.contains { $0.contains("89 days") })
        XCTAssertTrue(SuspendedCopy.notLifted.contains("doesn't lift the suspension"))
        XCTAssertFalse((SuspendedCopy.kept + SuspendedCopy.deleted).joined().lowercased().contains("law"))
    }

    func testASuspendedRefusalIsRecognised() {
        let e = ServerError(status: 403, message: "suspended", suspended: true)
        XCTAssertTrue(e.suspended)
        XCTAssertNil(ServerError(status: 403, message: "x").code)
    }
}
