import notify
import XCTest

/// The simulator's Face ID or Touch ID (iPhone SE), driven the way
/// Simulator's Features menu does it: with notifications.
private enum SimulatedBiometrics {
    private static let enrollment = "com.apple.BiometricKit.enrollmentChanged"

    static func enroll(_ enrolled: Bool) {
        var token: Int32 = 0
        notify_register_check(enrollment, &token)
        notify_set_state(token, enrolled ? 1 : 0)
        notify_post(enrollment)
        notify_cancel(token)
    }

    /// Lost while no prompt is up.
    static func show(enrolled: Bool) {
        let result = enrolled ? "match" : "nomatch"
        notify_post("com.apple.BiometricKit_Sim.pearl.\(result)")
        notify_post("com.apple.BiometricKit_Sim.fingerTouch.\(result)")
    }
}

/// Settings' Face ID switch and the lock screen, with the system's own
/// prompt: a face that matches, one that doesn't, and none set up. Each test
/// starts from a fresh wallet set up at launch.
final class BiometricUnlockUITests: XCTestCase {
    private var app: XCUIApplication!
    /// Shows the prompt.
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private let password = "CorrectHorse12!"
    /// A simulator that has just started, on a busy machine, can need most
    /// of a minute for its first prompt.
    private let promptTimeout: TimeInterval = 90

    private var settings: XCUIElement { app.buttons["wallet.settings"] }
    private var toggle: XCUIElement { app.switches["settings.biometrics"] }
    private var passwordField: XCUIElement { app.secureTextFields["confirmPassword.password"] }
    private var unlockButton: XCUIElement { app.buttons["unlock.biometrics"] }

    override func setUpWithError() throws {
        continueAfterFailure = false
        SimulatedBiometrics.enroll(true)
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launchEnvironment["BYOKY_UITEST_CONFIG"] = """
            {"password": "\(password)", "openaiKey": "sk-test-not-a-real-key"}
            """
        app.launch()
        XCTAssertTrue(settings.waitForExistence(timeout: 20), "the wallet was not set up at launch")
    }

    override func tearDownWithError() throws {
        app.terminate()
        SimulatedBiometrics.enroll(false)
    }

    /// Present a face until the app has moved on: the prompt takes a moment
    /// to come up, and what comes earlier is lost.
    private func showFace(enrolled: Bool, until next: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(promptTimeout)
        repeat {
            SimulatedBiometrics.show(enrolled: enrolled)
            if next.waitForExistence(timeout: 1.5) { return }
        } while Date() < deadline
        XCTFail("\(next) didn't show after the prompt", file: file, line: line)
    }

    private func waitForValue(_ element: XCUIElement, _ value: String, timeout: TimeInterval) -> Bool {
        let matches = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", value), object: element)
        return XCTWaiter().wait(for: [matches], timeout: timeout) == .completed
    }

    /// The row's own switch; a tap on the middle of the row does nothing.
    private func openPasswordSheet() {
        settings.tap(toShow: toggle)
        toggle.switches.firstMatch.tap(toShow: passwordField)
    }

    private func turnOnAndLock() {
        openPasswordSheet()
        passwordField.tapAndType(password)
        app.buttons["confirmPassword.submit"].tap()
        // Until the switch is on, not until the sheet is gone: XCTest can
        // lose sight of the sheet while the system's prompt is over it.
        let deadline = Date().addingTimeInterval(promptTimeout)
        repeat {
            SimulatedBiometrics.show(enrolled: true)
            if waitForValue(toggle, "1", timeout: 1.5) { break }
        } while Date() < deadline
        XCTAssertTrue(waitForValue(toggle, "1", timeout: 10), """
            the switch is \(String(describing: toggle.value)); \
            password sheet up: \(passwordField.exists), \
            Face ID prompt up: \(system.staticTexts["Face ID"].exists)
            """)
        app.buttons["settings.lock"].tap(toShow: unlockButton)
    }

    /// Off at first; once on, the enrolled face opens the wallet without
    /// the password.
    func testAnEnrolledFaceUnlocks() {
        settings.tap(toShow: toggle)
        XCTAssertEqual(toggle.value as? String, "0", "on without the user asking")
        app.buttons["settings.done"].tapAway()

        turnOnAndLock()

        // Locked by hand: no prompt by itself, and the password is there too.
        XCTAssertTrue(app.secureTextFields["unlock.password"].exists)
        XCTAssertFalse(system.staticTexts["Face ID"].exists)
        unlockButton.tap()
        showFace(enrolled: true, until: settings)
    }

    /// Another face opens nothing, and the password still does.
    func testAnotherFaceLeavesThePassword() {
        turnOnAndLock()
        unlockButton.tap()
        // Face ID asks whether to try again; Touch ID takes a few fingers
        // and gives up.
        let cancel = system.buttons["Cancel"].firstMatch
        let notice = app.staticTexts["unlock.biometricNotice"]
        for _ in 0..<15 {
            SimulatedBiometrics.show(enrolled: false)
            if notice.waitForExistence(timeout: 1.5) || cancel.exists { break }
        }
        if cancel.exists { cancel.tapAway() } else { XCTAssertTrue(notice.exists, "the prompt never answered") }
        XCTAssertFalse(settings.exists)

        let field = app.secureTextFields["unlock.password"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tapAndType(password + "\n")
        XCTAssertTrue(settings.waitForExistence(timeout: 20))
    }

    /// Back from another app, the lock screen prompts by itself.
    func testTheLockScreenPromptsAfterALaunch() {
        turnOnAndLock()
        app.terminate()
        app.launchArguments = []
        app.launchEnvironment = [:]
        app.launch()
        showFace(enrolled: true, until: settings)
    }

    func testAWrongPasswordLeavesItOff() {
        openPasswordSheet()
        passwordField.tapAndType("not the password\n")
        XCTAssertTrue(app.staticTexts["Wrong wallet password"].waitForExistence(timeout: 10))
        app.navigationBars.buttons["Cancel"].tap(toHide: passwordField)
        XCTAssertEqual(toggle.value as? String, "0")
        app.buttons["settings.lock"].tap(toShow: app.secureTextFields["unlock.password"])
        XCTAssertFalse(unlockButton.exists)
    }

    /// Nothing set up on the phone: the switch is unavailable and says why.
    func testWithoutAnEnrolledFaceTheSettingSaysWhy() {
        SimulatedBiometrics.enroll(false)
        settings.tap(toShow: toggle)
        XCTAssertFalse(toggle.isEnabled)
        let note = app.staticTexts["settings.biometricsNote"]
        XCTAssertTrue(note.exists)
        XCTAssertTrue(note.label.contains("set it up in this device's settings"), note.label)
    }

    /// A shorter time applies right away, a longer one takes the password.
    func testAutoLockTime() {
        let picker = app.buttons["settings.autoLock"]
        settings.tap(toShow: picker)
        func choose(_ time: String, toShow next: XCUIElement) {
            let option = app.buttons[time]
            picker.tap(toShow: option)
            option.tap(toShow: next)
        }
        func row(_ time: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "identifier == 'settings.autoLock' AND label CONTAINS %@", time)).firstMatch
        }
        XCTAssertTrue(row("15 minutes").exists, picker.label)

        choose("1 hour", toShow: passwordField)
        app.navigationBars.buttons["Cancel"].tap(toHide: passwordField)
        XCTAssertTrue(row("15 minutes").waitForExistence(timeout: 5), "changed without the password")

        choose("5 minutes", toShow: row("5 minutes"))
        XCTAssertFalse(passwordField.exists)

        choose("1 hour", toShow: passwordField)
        passwordField.tapAndType(password + "\n")
        XCTAssertTrue(row("1 hour").waitForExistence(timeout: 10))
    }
}
