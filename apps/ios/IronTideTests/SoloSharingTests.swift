import SwiftUI
import XCTest
@testable import IronTide

/// Gameplay sharing asks first: nothing is uploaded until this device says Share, and the account's switch must agree.
/// The same cases as apps/web/src/telemetry.test.ts.
@MainActor final class SoloSharingTests: XCTestCase {
    private var defaults: UserDefaults!
    private var suite: String!
    private var folder: URL!
    private var sent: [[String: Any]] = []
    private var gate: SoloSharing.AccountGate = .signedOut
    private var failing = false
    private var clock = Date(timeIntervalSince1970: 1_800_000_000)

    override func setUp() async throws {
        suite = "SoloSharingTests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(suite, isDirectory: true)
        sent = []; gate = .signedOut; failing = false
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: folder)
    }

    private func make() -> SoloSharing {
        let s = SoloSharing(defaults: defaults, folder: folder)
        s.appVersion = "9.9"
        s.send = { [unowned self] body in if self.failing { return false }; self.sent.append(body); return true }
        s.account = { [unowned self] in self.gate }
        s.now = { [unowned self] in self.clock }
        return s
    }
    private func record(_ id: String) -> String {
        #"{"id":"\#(id)","seed":5,"toggles":{},"controllers":{"G":"human"},"actions":[],"finalDigest":"abc","finished":true}"#
    }
    private func finish(_ s: SoloSharing, _ id: String) async { s.finished(record(id)); await s.settle() }
    private func choose(_ s: SoloSharing, _ c: SoloSharing.Choice) async { s.set(c); await s.settle() }

    func testFreshInstallUploadsNothingBeforeAChoice() async {
        let s = make()
        XCTAssertNil(s.choice)
        await finish(s, "w1")
        XCTAssertEqual(s.state(of: "w1"), .ask)
        XCTAssertTrue(s.awaitingAnswer)
        XCTAssertEqual(s.waitingWar, "w1")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertNil(s.installId)
    }

    func testShareSendsTheWaitingWarWithPlatformVersionAndInstallId() async throws {
        let s = make()
        await finish(s, "w1")
        await choose(s, .share)
        XCTAssertFalse(s.awaitingAnswer)
        XCTAssertEqual(sent.count, 1)
        let body = try XCTUnwrap(sent.first)
        XCTAssertEqual(body["platform"] as? String, "ios")
        XCTAssertEqual(body["appVersion"] as? String, "9.9")
        XCTAssertEqual(body["installId"] as? String, s.installId)
        XCTAssertEqual(Set(body.keys), ["id", "seed", "toggles", "controllers", "actions", "finalDigest", "finished", "platform", "appVersion", "installId"])
        XCTAssertEqual(s.state(of: "w1"), .done)
        await finish(s, "w1") // the bridge hands the same war over again when its save is opened: sent once only
        XCTAssertEqual(sent.count, 1)
    }

    func testDontShareSendsNothing() async {
        let s = make()
        await choose(s, .dont)
        await finish(s, "w1")
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertFalse(s.awaitingAnswer)
        XCTAssertTrue(sent.isEmpty)
    }

    func testOldInstallWithTheOldOnValueOrNothingIsNotChosen() async {
        defaults.set(true, forKey: "shareGameplay")
        let s = make()
        XCTAssertNil(s.choice)
        XCTAssertNil(defaults.object(forKey: "shareGameplay"))
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
        defaults.removePersistentDomain(forName: suite)
        XCTAssertNil(make().choice) // nothing stored at all
    }

    func testOldExplicitOffStaysOffAndLosesItsInstallId() {
        defaults.set(false, forKey: "shareGameplay")
        defaults.set("6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11", forKey: "installId")
        let s = make()
        XCTAssertEqual(s.choice, .dont)
        XCTAssertNil(s.installId)
    }

    func testSignedInWithTheAccountOffAndThisDeviceOnUploadsNothing() async {
        let s = make()
        await choose(s, .share)
        gate = .off
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(s.state(of: "w1"), .never) // finished while the account was off: never later either
        gate = .on
        s.flush(); await s.settle()
        XCTAssertTrue(sent.isEmpty)
    }

    func testSignedInWithTheAccountOnAndThisDeviceNotChosenUploadsNothing() async {
        let s = make()
        gate = .on
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertNil(s.choice)
    }

    func testSignedInWithBothOnUploadsWithoutAnInstallId() async {
        let s = make()
        gate = .on
        await choose(s, .share)
        await finish(s, "w1")
        XCTAssertEqual(sent.count, 1)
        XCTAssertNil(sent.first?["installId"])
        XCTAssertNil(s.installId)
    }

    func testWaitsWhileTheAccountIsLoading() async {
        let s = make()
        await choose(s, .share)
        gate = .loading
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(s.state(of: "w1"), .pending)
        gate = .on // signed in: OnlineService.didSignIn flushes
        s.flush(); await s.settle()
        XCTAssertEqual(sent.count, 1)
    }

    func testSigningInAfterDontShareUploadsNothingAndKeepsTheChoice() async {
        let s = make()
        await choose(s, .dont)
        gate = .on
        s.flush(); await s.settle() // what didSignIn does
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(s.choice, .dont)
        s.accountChanged(on: true); await s.settle() // the account's switch on never turns this device on
        XCTAssertEqual(s.choice, .dont)
        XCTAssertEqual(defaults.string(forKey: "soloSharing"), "dont")
    }

    func testSigningOutKeepsThisDevicesChoice() async {
        let s = make()
        gate = .on
        await choose(s, .share)
        gate = .signedOut
        s.flush(); await s.settle() // what signedOut does
        XCTAssertEqual(s.choice, .share)
        XCTAssertEqual(make().choice, .share)
    }

    func testTurningTheAccountOffTurnsThisDeviceOff() async {
        let s = make()
        await choose(s, .share)
        await finish(s, "w1")
        XCTAssertNotNil(s.installId)
        s.accountChanged(on: false); await s.settle()
        XCTAssertEqual(s.choice, .dont)
        XCTAssertNil(s.installId)
    }

    func testAWarFinishedWhileOffIsNotSentAfterTurningOn() async {
        let s = make()
        await choose(s, .dont)
        await finish(s, "w1")
        await choose(s, .share)
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertTrue(sent.isEmpty)
    }

    func testTurningOffDeletesTheInstallIdAndClearsWaitingUploads() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1")
        XCTAssertEqual(s.state(of: "w1"), .pending)
        XCTAssertNotNil(s.installId)
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.appendingPathComponent("w1.json").path))
        await choose(s, .dont)
        XCTAssertNil(s.installId)
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
        failing = false
        await choose(s, .share)
        XCTAssertTrue(sent.isEmpty)
    }

    func testTurningSharingBackOnMakesANewInstallId() async throws {
        let s = make()
        await choose(s, .share)
        await finish(s, "w1")
        let first = try XCTUnwrap(sent.first?["installId"] as? String)
        await choose(s, .dont)
        await choose(s, .share)
        await finish(s, "w2")
        let second = try XCTUnwrap(sent.last?["installId"] as? String)
        XCTAssertEqual(sent.count, 2)
        XCTAssertNotEqual(first, second)
    }

    func testAFailedUploadIsTriedAgainOnlyWhileShareStaysOn() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1")
        XCTAssertEqual(s.state(of: "w1"), .pending)
        failing = false
        await finish(s, "w1") // opened again at once: still backing off
        XCTAssertTrue(sent.isEmpty)
        clock += 31
        await finish(s, "w1") // opened again (or the next launch) after the wait: tried again
        XCTAssertEqual(sent.count, 1)

        failing = true
        await finish(s, "w2")
        await choose(s, .dont)
        failing = false
        s.flush(); await s.settle()
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(s.state(of: "w2"), .never)
    }

    func testPendingUploadsSurviveARelaunch() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1")
        failing = false
        clock += 31
        let again = make()
        again.flush(); await again.settle()
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(again.state(of: "w1"), .done)
    }

    // MARK: - The war that asked the question

    func testShareFromThePromptSendsTheWarSignedOut() async {
        let s = make()
        await finish(s, "w1")
        await choose(s, .share)
        XCTAssertEqual(sent.count, 1)
        XCTAssertNotNil(sent.first?["installId"])
    }

    func testShareFromThePromptSignedInWithTheAccountOnSendsItUnderTheAccount() async {
        let s = make()
        gate = .on
        await finish(s, "w1")
        await choose(s, .share)
        XCTAssertEqual(sent.count, 1)
        XCTAssertNil(sent.first?["installId"])
    }

    func testShareFromThePromptSignedInWithTheAccountOffSendsNothing() async {
        let s = make()
        gate = .off
        await finish(s, "w1")
        await choose(s, .share)
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(s.state(of: "w1"), .never)
    }

    func testPuttingTheQuestionOffSendsNothing() async {
        let s = make()
        await finish(s, "w1")
        s.notNow(); s.flush(); await s.settle()
        XCTAssertTrue(sent.isEmpty)
        XCTAssertNil(s.choice)
        XCTAssertEqual(s.state(of: "w1"), .ask)
    }

    func testDontShareFromThePromptNeverSendsTheWar() async {
        let s = make()
        await finish(s, "w1")
        await choose(s, .dont)
        await choose(s, .share)
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(s.state(of: "w1"), .never)
    }

    /// Escape, then later Share in Settings: the war is still waiting, so this explicit Share sends it.
    func testPutOffThenShareInSettingsSendsTheWaitingWar() async {
        let s = make()
        await finish(s, "w1")
        s.notNow()
        let later = make() // another launch
        await choose(later, .share)
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(later.state(of: "w1"), .done)
    }

    func testPutOffThenShareDoesNotSendAWarThatIsNoLongerWaiting() async {
        let s = make()
        await finish(s, "w1")
        s.notNow()
        clock += 1
        await finish(s, "w2") // a newer war asks: w1 no longer waits
        await choose(s, .share)
        XCTAssertEqual(sent.map { $0["id"] as? String }, ["w2"])
        XCTAssertEqual(s.state(of: "w1"), .never)
    }

    func testTheAccountSwitchOnNeverTurnsANotChosenDeviceOn() async {
        let s = make()
        s.accountChanged(on: true); await s.settle()
        XCTAssertNil(s.choice)
        await finish(s, "w1")
        XCTAssertTrue(sent.isEmpty)
    }

    // MARK: - The queue

    func testTheQueueKeepsAtMostFiveWars() async {
        let s = make()
        await choose(s, .share)
        failing = true
        for i in 1...7 { clock += 1; await finish(s, "w\(i)") }
        XCTAssertEqual(s.queued, ["w3", "w4", "w5", "w6", "w7"])
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertEqual(s.state(of: "w2"), .never)
    }

    func testAFailingWarIsGivenUpAfterEightTries() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1")
        for _ in 1..<8 { clock += 7 * 3600; s.flush(); await s.settle() }
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertTrue(s.queued.isEmpty)
        failing = false
        clock += 7 * 3600; s.flush(); await s.settle()
        XCTAssertTrue(sent.isEmpty)
    }

    func testARetryAfterAFailureSendsTheWarOnce() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1")
        failing = false
        clock += 31
        s.flush(); s.flush(); s.finished(record("w1")); await s.settle()
        XCTAssertEqual(sent.count, 1)
        clock += 3600
        s.flush(); await s.settle()
        XCTAssertEqual(sent.count, 1)
    }

    func testTurningOffEmptiesTheQueue() async {
        let s = make()
        await choose(s, .share)
        failing = true
        await finish(s, "w1"); await finish(s, "w2")
        XCTAssertEqual(s.queued.count, 2)
        await choose(s, .dont)
        XCTAssertTrue(s.queued.isEmpty)
        XCTAssertEqual(s.state(of: "w1"), .never)
    }

    /// The prompt and the switch (in a form) draw at phone, folded and iPad sizes, at the default and the largest Dynamic
    /// Type size, inside the simulator build's 1 MB stack.
    func testPromptAndSwitchDrawAtEveryTextSize() {
        let s = make()
        for size in [CGSize(width: 852, height: 393), CGSize(width: 523, height: 361), CGSize(width: 1210, height: 834)] {
            for type in [DynamicTypeSize.large, .accessibility5] {
                let view = ZStack {
                    Form { SoloShareToggle(sharing: s) }
                    SoloShareDialog(sharing: s)
                }.environment(\.dynamicTypeSize, type).preferredColorScheme(.dark)
                let window = UIWindow(frame: CGRect(origin: .zero, size: size))
                window.rootViewController = UIHostingController(rootView: view)
                window.isHidden = false
                window.layoutIfNeeded()
                RunLoop.main.run(until: Date().addingTimeInterval(0.4))
                window.isHidden = true
            }
        }
    }

    func testOnlyTheLatestUnansweredWarWaitsAndNotNowKeepsItWaiting() async {
        let s = make()
        await finish(s, "w1")
        s.notNow()
        XCTAssertFalse(s.awaitingAnswer)
        XCTAssertEqual(s.waitingWar, "w1")
        await finish(s, "w2")
        XCTAssertEqual(s.state(of: "w1"), .never)
        XCTAssertEqual(s.waitingWar, "w2")
        XCTAssertTrue(s.awaitingAnswer)
        s.notNow(); s.remind()
        XCTAssertTrue(s.awaitingAnswer)
        XCTAssertTrue(make().awaitingAnswer) // asks again after a relaunch, when the finished war is on screen
        XCTAssertTrue(sent.isEmpty)
    }
}
