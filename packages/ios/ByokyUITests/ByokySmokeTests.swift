import XCTest

extension XCUIElement {
    /// Tap a text field, and type once it has the keyboard. On a busy
    /// simulator a tap gets lost now and then, and no waiting brings the
    /// focus: tap again. Use it instead of `tap()` and `typeText()`.
    func tapAndType(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<3 {
            tap()
            if waitForKeyboardFocus() {
                // A password field doesn't tell what is in it, and Return can
                // take the field away.
                let readable = elementType != .secureTextField && !text.hasSuffix("\n")
                typeText(text)
                if readable { waitForText(text, file: file, line: line) }
                return
            }
        }
        XCTFail("\(self) never got the keyboard", file: file, line: line)
    }

    /// typeText returns before a stalled simulator has put all of it in the
    /// field: a Save tapped then saved "Co" for "Coding".
    private func waitForText(_ text: String, file: StaticString, line: UInt) {
        let arrived = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value ENDSWITH %@", text), object: self)
        XCTAssertEqual(XCTWaiter().wait(for: [arrived], timeout: 15), .completed, "only \(value ?? "nothing") of \(text) arrived", file: file, line: line)
    }

    func waitForKeyboardFocus(timeout: TimeInterval = 5) -> Bool {
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: self)
        return XCTWaiter().wait(for: [focused], timeout: timeout) == .completed
    }

    /// Tap until `next` is there, for the same reason. Use it for every tap
    /// that leads somewhere. A tap that arrived takes this element away or
    /// covers it, so it isn't tapped twice.
    func tap(toShow next: XCUIElement, within timeout: TimeInterval = 5, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<3 {
            tap()
            if next.waitForExistence(timeout: timeout) { return }
            guard exists && isHittable else { break }
        }
        XCTAssertTrue(next.waitForExistence(timeout: timeout), "\(next) didn't show. \(message)", file: file, line: line)
    }

    /// Tap until this element is gone, as a sheet's Save is once it saved.
    func tapAway(within timeout: TimeInterval = 5, file: StaticString = #filePath, line: UInt = #line) {
        tap(toHide: self, within: timeout, file: file, line: line)
    }

    /// Tap until `leaving` is gone. Not for something in a list: a row that
    /// is only scrolled away counts as gone.
    func tap(toHide leaving: XCUIElement, within timeout: TimeInterval = 5, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<3 {
            tap()
            if leaving.waitForNonExistence(timeout: timeout) { return }
            guard exists && isHittable else { break }
        }
        XCTAssertTrue(leaving.waitForNonExistence(timeout: timeout), "\(leaving) didn't go. \(message)", file: file, line: line)
    }
}

extension XCUIApplication {
    /// Onboarding's two password fields, the way they're typed on a smaller
    /// phone, where the keyboard covers Confirm: Return in the first moves
    /// on to it. When the simulator stalls, the cursor is in Confirm and the
    /// keyboard has its Go key, but the field doesn't say it has the focus,
    /// and XCTest won't type: leave it and come back.
    func typeNewPassword(_ password: String, confirm: String, file: StaticString = #filePath, line: UInt = #line) {
        let first = secureTextFields["onboarding.password"]
        let second = secureTextFields["onboarding.confirmPassword"]
        first.tapAndType(password + "\n")
        for attempt in 0..<3 {
            if second.waitForKeyboardFocus() {
                second.typeText(confirm)
                return
            }
            if attempt == 0 {
                XCTAssertTrue(keyboards.buttons["Go"].exists, "Return did not move on to Confirm", file: file, line: line)
            }
            first.tap()
            second.tap()
        }
        XCTFail("Confirm never got the keyboard", file: file, line: line)
    }
}

/// Smoke test — proves the XCUITest target boots and the Byoky app launches
/// to a known entry screen. This is deliberately minimal; the screen walk
/// (wallet, apps, connected apps) lives in ByokyMarketingTests.
final class ByokySmokeTests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    /// Launch and assert the welcome screen renders. If this fails the whole
    /// UI test harness is broken — fix it before touching anything else.
    func testAppLaunchesToWelcome() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-byokyUITest", "1"]
        app.launch()

        // Give the app a moment to render its first frame, then dump the
        // accessibility tree so we can see what identifiers are actually
        // bubbling up. This makes identifier gaps obvious at test time.
        Thread.sleep(forTimeInterval: 2.0)
        print("=== ACCESSIBILITY TREE ===")
        print(app.debugDescription)
        print("=== END TREE ===")

        let getStarted = app.buttons["onboarding.getStarted"]
        let unlockPassword = app.secureTextFields["unlock.password"]
        let walletTab = app.buttons["tab.wallet"]

        let found = getStarted.waitForExistence(timeout: 5.0)
            || unlockPassword.waitForExistence(timeout: 1.0)
            || walletTab.waitForExistence(timeout: 1.0)

        XCTAssertTrue(
            found,
            "App did not reach a known entry screen (uninitialized / locked / unlocked)."
        )
    }
}

/// Wallet, Apps and Connected screens: what VoiceOver reads, tap targets,
/// confirmations and the in-wallet browser's error state. Each test starts
/// from a fresh wallet (reset on launch, onboarding through the UI).
final class ByokyWalletUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launch()
        createWallet()
    }

    private func createWallet() {
        let getStarted = app.buttons["onboarding.getStarted"]
        XCTAssertTrue(getStarted.waitForExistence(timeout: 10), "a reset wallet starts at onboarding")
        let password = app.secureTextFields["onboarding.password"]
        getStarted.tap(toShow: password)
        // Return in Confirm creates the wallet; the keyboard may cover the button.
        app.typeNewPassword("CorrectHorse12!", confirm: "CorrectHorse12!\n")
        XCTAssertTrue(app.buttons["wallet.settings"].waitForExistence(timeout: 30))
    }

    private func addOpenAIKey() {
        let addCredential = app.buttons["fab.menu.addCredential"]
        app.buttons["fab.button"].tap(toShow: addCredential)
        let openai = app.buttons["addCredential.provider.openai"]
        addCredential.tap(toShow: openai)
        let key = app.secureTextFields["credentialEntry.apiKey"]
        openai.tap(toShow: key)
        key.tapAndType("sk-test-not-a-real-key")
        app.buttons["credentialEntry.save"].tap(toShow: app.buttons["wallet.credential.rename"], within: 10)
    }

    private func addApp(_ address: String, name: String) {
        // The wallet these tests start from has no apps.
        let empty = app.buttons["apps.addAppEmpty"]
        app.tabBars.buttons["Apps"].tap(toShow: empty)
        let url = app.textFields["addApp.url"]
        empty.tap(toShow: url)
        url.tapAndType(address)
        app.textFields["addApp.name"].tapAndType(name)
        app.buttons["addApp.submit"].tapAway()
    }

    /// Controls read their purpose, not SF Symbol or asset names.
    func testVoiceOverLabels() {
        XCTAssertEqual(app.buttons["wallet.settings"].label, "Settings")

        let addApp = app.buttons["fab.menu.addApp"]
        app.buttons["fab.button"].tap(toShow: addApp)
        XCTAssertEqual(addApp.label, "Add app")
        let openai = app.buttons["addCredential.provider.openai"]
        app.buttons["fab.menu.addCredential"].tap(toShow: openai)
        XCTAssertFalse(app.images["provider-openai"].exists, "provider mark exposed by its asset name")
        let key = app.secureTextFields["credentialEntry.apiKey"]
        openai.tap(toShow: key)
        key.tapAndType("sk-test-not-a-real-key")
        let usage = app.buttons["wallet.credential.usage"]
        app.buttons["credentialEntry.save"].tap(toShow: usage, within: 10)
        XCTAssertTrue(usage.label.contains("0 requests"), usage.label)
        XCTAssertTrue(usage.label.contains("0 input tokens"), usage.label)
        let week = app.buttons["walletStats.range.7d"]
        usage.tap(toShow: week)
        XCTAssertEqual(week.label, "Last 7 days")
        XCTAssertTrue(week.isSelected)
        let day = app.buttons["walletStats.range.24h"]
        XCTAssertFalse(day.isSelected)
        day.tap(toShow: app.buttons.matching(NSPredicate(format: "identifier == 'walletStats.range.24h' AND selected == true")).firstMatch)
    }

    /// A blank label can't be saved.
    func testRenameToBlankCannotBeSaved() {
        addOpenAIKey()
        // Alert text fields don't carry SwiftUI identifiers.
        let field = app.alerts.textFields.firstMatch
        app.buttons["wallet.credential.rename"].tap(toShow: field)
        let current = field.value as? String ?? ""
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count + 2))
        let save = app.alerts.buttons["wallet.renameCredential.save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        XCTAssertFalse(save.isEnabled)
        field.typeText("Work key")
        XCTAssertTrue(save.isEnabled)
        save.tap(toHide: field)
        XCTAssertTrue(app.staticTexts["Work key"].waitForExistence(timeout: 5))
    }

    /// Long-press an app's tile until its menu shows `item`. When the
    /// simulator stalls, touch down and up reach the app together, a tap,
    /// which opens the app: close it and press again.
    private func longPress(_ tile: XCUIElement, until item: XCUIElement) -> Bool {
        for _ in 0..<3 {
            tile.press(forDuration: 1.2)
            if item.waitForExistence(timeout: 5) { return true }
            let close = app.buttons["appRuntime.close"]
            if close.exists { close.tapAway() }
        }
        return false
    }

    /// A disabled app says it's disabled and offers to enable it.
    func testTappingADisabledAppOffersToEnableIt() {
        addApp("disabled-app.invalid", name: "Sleepy")
        let close = app.buttons["appRuntime.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10))
        let tile = app.buttons["Sleepy"]
        close.tapAway()
        XCTAssertTrue(tile.waitForExistence(timeout: 5))
        let disable = app.buttons["Disable"]
        XCTAssertTrue(longPress(tile, until: disable), "a long press showed no menu")
        disable.tapAway()

        XCTAssertTrue(tile.waitForExistence(timeout: 5))
        XCTAssertEqual(tile.value as? String, "Disabled")
        let enable = app.buttons["Enable"]
        tile.tap(toShow: enable, "disabled app tap showed no options")
        XCTAssertTrue(app.buttons["Enable and Open"].exists)
        enable.tapAway()
        XCTAssertTrue(tile.waitForExistence(timeout: 5))
        XCTAssertNotEqual(tile.value as? String, "Disabled")
    }

    /// Deleting a group asks first.
    func testDeletingAGroupAsksFirst() {
        let create = app.buttons["groups.create"]
        app.tabBars.buttons["Connected"].tap(toShow: create)
        let name = app.textFields["groupEditor.name"]
        create.tap(toShow: name)
        name.tapAndType("Coding")
        app.buttons["groupEditor.save"].tapAway()

        let options = app.buttons["Options for Coding"]
        XCTAssertTrue(options.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(options.frame.width, 44)
        XCTAssertGreaterThanOrEqual(options.frame.height, 44)
        let delete = app.buttons["Delete"]
        let alert = app.alerts["Delete group \"Coding\"?"]
        options.tap(toShow: delete)
        delete.tap(toShow: alert, "group deleted without asking")
        alert.buttons["Cancel"].tap(toHide: alert)
        XCTAssertTrue(options.waitForExistence(timeout: 5))

        options.tap(toShow: delete)
        delete.tap(toShow: alert)
        alert.buttons["Delete"].tap(toHide: alert)
        XCTAssertTrue(options.waitForNonExistence(timeout: 5))
    }

    /// Small icon buttons have a 44pt hit area.
    func testIconButtonsAreAtLeast44Points() {
        addOpenAIKey()
        let rename = app.buttons["wallet.credential.rename"]
        XCTAssertGreaterThanOrEqual(rename.frame.width, 44)
        XCTAssertGreaterThanOrEqual(rename.frame.height, 44)

        let lock = app.buttons["settings.lock"]
        app.buttons["wallet.settings"].tap(toShow: lock)
        let eye = app.buttons["Show password"]
        lock.tap(toShow: eye, within: 10)
        XCTAssertGreaterThanOrEqual(eye.frame.width, 44)
        XCTAssertGreaterThanOrEqual(eye.frame.height, 44)
    }

    /// No http://localhost prefill for a server that can't run on the
    /// phone, and a setup token is badged "Setup Token".
    func testCredentialForms() {
        let addCredential = app.buttons["fab.menu.addCredential"]
        app.buttons["fab.button"].tap(toShow: addCredential)
        let anthropic = app.buttons["addCredential.provider.anthropic"]
        addCredential.tap(toShow: anthropic)
        let ollama = app.buttons["addCredential.provider.ollama"]
        // Ollama sits near the end of the provider list: on a small phone
        // (iPhone SE) it is several screens down, and a lazy list only
        // creates it once it is scrolled into view.
        var swipes = 0
        while !(ollama.exists && ollama.isHittable) && swipes < 8 {
            if ollama.waitForExistence(timeout: swipes == 0 ? 5 : 1) && ollama.isHittable { break }
            app.swipeUp()
            swipes += 1
        }
        XCTAssertTrue(ollama.exists && ollama.isHittable, "Ollama not reachable after \(swipes) swipes")
        let server = app.textFields["credentialEntry.baseUrl"]
        ollama.tap(toShow: server)
        let shown = server.value as? String ?? ""
        XCTAssertFalse(shown.contains("localhost"), "server URL prefilled with \(shown)")
        XCTAssertTrue(shown.hasPrefix("https://"), "placeholder \(shown)")
        app.navigationBars.buttons.element(boundBy: 0).tap(toHide: server)

        if !anthropic.isHittable { app.swipeDown() }
        XCTAssertTrue(anthropic.waitForExistence(timeout: 5))
        let setupToken = app.buttons["credentialEntry.authMethod.setupToken"]
        anthropic.tap(toShow: setupToken)
        setupToken.tap(toShow: app.buttons.matching(NSPredicate(format: "identifier == 'credentialEntry.authMethod.setupToken' AND selected == true")).firstMatch)
        let key = app.secureTextFields["credentialEntry.apiKey"]
        key.tapAndType("sk-ant-oat01-not-a-real-token")
        app.buttons["credentialEntry.save"].tap(toShow: app.buttons["wallet.credential.rename"], within: 10)
        XCTAssertTrue(app.staticTexts["Setup Token"].exists)
        XCTAssertFalse(app.staticTexts["OAuth"].exists)
    }

    /// Settings explains the Safari extension.
    func testSettingsExplainsTheSafariExtension() {
        app.buttons["wallet.settings"].tap(toShow: app.buttons["settings.done"])
        let section = app.descendants(matching: .any)["settings.safariExtension"]
        if !section.waitForExistence(timeout: 3) { app.swipeUp() }
        XCTAssertTrue(section.waitForExistence(timeout: 5))
        XCTAssertTrue(section.label.contains("Safari"), section.label)
    }

    /// An app that can't load says so and offers Reload.
    func testAnUnreachableAppShowsTheErrorAndReload() {
        addApp("unreachable-byoky-ui-test.invalid", name: "Down")
        let reload = app.buttons["appRuntime.notice.reload"]
        XCTAssertTrue(reload.waitForExistence(timeout: 20), "blank screen instead of an error")
        XCTAssertTrue(app.staticTexts["unreachable-byoky-ui-test.invalid"].exists)
        reload.tap()
        XCTAssertTrue(reload.waitForExistence(timeout: 20))
        let close = app.buttons["appRuntime.close"]
        close.tapAway()
    }
}

/// The Connected tab: tapping an app moves it, and its token limit and
/// Disconnect are buttons on the row, not only behind a long-press or a
/// swipe. Each test starts from a fresh wallet with one key and one
/// connected app, set up at launch.
final class ConnectedAppsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launchEnvironment["BYOKY_UITEST_CONFIG"] = """
            {"password": "CorrectHorse12!", "openaiKey": "sk-test-not-a-real-key",
             "connectedApps": ["https://chat.example.com"]}
            """
        app.launch()
        let connected = app.tabBars.buttons["Connected"]
        XCTAssertTrue(connected.waitForExistence(timeout: 10), "the wallet was not set up at launch")
        connected.tap(toShow: app.buttons["groups.create"])
    }

    private func assertTapTarget(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertGreaterThanOrEqual(element.frame.width, 44, file: file, line: line)
        XCTAssertGreaterThanOrEqual(element.frame.height, 44, file: file, line: line)
    }

    func testTappingAnAppMovesItAndItsButtonsSetALimitAndDisconnect() {
        let row = app.buttons["session.move"]
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the app's row is not a button")
        XCTAssertTrue(row.label.contains("chat.example.com"), row.label)
        let defaultGroup = app.staticTexts["moveApp.group.default"]
        row.tap(toShow: defaultGroup, "tapping the app did not open Move to group")
        app.navigationBars.buttons["Cancel"].tap(toHide: defaultGroup)

        let setLimit = app.buttons["session.setLimit"]
        XCTAssertTrue(setLimit.waitForExistence(timeout: 5))
        XCTAssertEqual(setLimit.label, "Set limits for chat.example.com")
        assertTapTarget(setLimit)
        let limitForm = app.staticTexts["Total token limit"]
        setLimit.tap(toShow: limitForm, "Set limit did not open the token limit form")
        app.navigationBars.buttons["Cancel"].tap(toHide: limitForm)

        let disconnect = app.buttons["session.disconnect"]
        XCTAssertEqual(disconnect.label, "Disconnect chat.example.com")
        assertTapTarget(disconnect)
        let alert = app.alerts["Disconnect chat.example.com?"]
        disconnect.tap(toShow: alert, "disconnected without asking")
        alert.buttons["Cancel"].tap(toHide: alert)
        XCTAssertTrue(row.waitForExistence(timeout: 5), "Cancel disconnected the app")

        disconnect.tap(toShow: alert)
        alert.buttons["Disconnect"].tap(toHide: alert)
        XCTAssertTrue(row.waitForNonExistence(timeout: 5), "the app is still connected")
    }

    /// The monthly dollar cap: "1,000" is refused rather than guessed, and
    /// the app shows its cap and what it has spent.
    func testADollarCapIsSetAndShown() {
        let field = app.textFields["allowance.monthly"]
        let setLimit = app.buttons["session.setLimit"]
        XCTAssertTrue(setLimit.waitForExistence(timeout: 10))
        setLimit.tap(toShow: field)
        field.tapAndType("1,000")
        let error = app.staticTexts["allowance.monthly.error"]
        XCTAssertTrue(error.waitForExistence(timeout: 5), "a thousands separator was accepted")
        let save = app.buttons["allowance.save"]
        XCTAssertFalse(save.isEnabled)
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5) + "2.50")
        XCTAssertTrue(error.waitForNonExistence(timeout: 5))
        save.tapAway()

        let row = app.buttons["session.move"]
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "≈ $0.00 this month / $2.50"), object: row)
        XCTAssertEqual(XCTWaiter().wait(for: [shown], timeout: 5), .completed, row.label)
        setLimit.tap(toShow: field)
        XCTAssertEqual(field.value as? String, "2.50")
    }

    /// A pinned dated model id stays on one line instead of breaking
    /// mid-token ("claude-" / "haiku-4-5-2025100" / "1").
    func testAGroupHeaderKeepsItsModelIdOnOneLine() {
        let name = app.textFields["groupEditor.name"]
        app.buttons["groups.create"].tap(toShow: name)
        name.tapAndType("Coding assistants for work")
        let model = app.textFields["groupEditor.model"]
        model.tapAndType("claude-haiku-4-5-20251001")
        app.buttons["groupEditor.save"].tapAway()

        let modelPill = app.staticTexts["claude-haiku-4-5-20251001"]
        let providerPill = app.staticTexts["Anthropic"]
        XCTAssertTrue(modelPill.waitForExistence(timeout: 5))
        XCTAssertTrue(providerPill.exists)
        // One line each: the pills are the same text style.
        XCTAssertLessThan(modelPill.frame.height, providerPill.frame.height * 1.5,
                          "model id wrapped: \(modelPill.frame) vs \(providerPill.frame)")
        let groupName = app.staticTexts["Coding assistants for work"]
        XCTAssertTrue(groupName.exists)
        XCTAssertLessThan(groupName.frame.height, providerPill.frame.height * 2,
                          "group name wrapped: \(groupName.frame)")
    }
}

/// At the largest accessibility text size the welcome header stacks: the
/// wordmark stays on one line ("BYOKY", not "BYOK" / "Y") and the status
/// goes under it.
final class OnboardingDynamicTypeUITests: XCTestCase {
    func testTheWelcomeHeaderStacksAtTheLargestTextSize() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [
            "-byokyResetOnLaunch",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()

        let wordmark = app.staticTexts["Byoky"].firstMatch
        let status = app.staticTexts["Local only"]
        XCTAssertTrue(wordmark.waitForExistence(timeout: 10))
        XCTAssertTrue(status.exists)
        XCTAssertGreaterThan(wordmark.frame.width, wordmark.frame.height * 2,
                             "wordmark broke over lines: \(wordmark.frame)")
        XCTAssertGreaterThanOrEqual(status.frame.minY, wordmark.frame.maxY,
                                    "status squeezed beside the wordmark: \(status.frame) vs \(wordmark.frame)")
    }
}
