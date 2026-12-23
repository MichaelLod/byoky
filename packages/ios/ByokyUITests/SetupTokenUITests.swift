import XCTest

/// The wallet list after the update of a wallet with a Claude setup token:
/// what is left of it, and the ways on (openspec drop-claude-subscription).
final class SetupTokenUITests: XCTestCase {
    private var app: XCUIApplication!
    private var addKey: XCUIElement { app.buttons["wallet.credential.retired.addKey"] }

    private static let plan = #"{"providerId": "anthropic", "label": "Plan", "apiKey": "not-a-real-token", "setupToken": true}"#
    private static let gpt = #"{"providerId": "openai", "label": "GPT", "apiKey": "sk-not-a-real-key"}"#

    /// Launch with `keys`; the token among them as 1.2.0 stored it.
    private func launch(_ keys: String...) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launchEnvironment["BYOKY_UITEST_CONFIG"] = #"{"password": "CorrectHorse12!", "keys": [\#(keys.joined(separator: ","))]}"#
        app.launch()
        XCTAssertTrue(addKey.waitForExistence(timeout: 15), "the token's entry isn't in the wallet")
    }

    /// By its label: a subscript takes no text this long.
    private func text(_ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private var why: XCUIElement {
        text("Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. The token has been deleted here. Add an Anthropic API key to go on.")
    }

    func testTheEntrySaysWhyAndAnAPIKeyTakesItsPlace() {
        launch(Self.plan, Self.gpt)
        XCTAssertTrue(app.staticTexts["No longer supported"].exists)
        XCTAssertTrue(why.exists)
        XCTAssertTrue(app.staticTexts["Unlocked · 1 key"].exists, "the entry is counted as a key")
        // GPT's: the entry has nothing to open or rename.
        XCTAssertEqual(app.buttons.matching(identifier: "wallet.credential.usage").count, 1)
        XCTAssertEqual(app.buttons.matching(identifier: "wallet.credential.rename").count, 1)

        let key = app.secureTextFields["credentialEntry.apiKey"]
        addKey.tap(toShow: key)
        XCTAssertTrue(app.navigationBars["Anthropic"].exists)
        key.tapAndType("sk-ant-oat01-not-a-real-token")
        let save = app.buttons["credentialEntry.save"]
        let refusal = text("This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Use an API key from platform.claude.com.")
        save.tap(toShow: refusal)
        key.tapAndType(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40) + "sk-ant-api03-not-a-real-key")
        save.tapAway()

        XCTAssertTrue(addKey.waitForNonExistence(timeout: 5), "the token's entry is still there")
        XCTAssertFalse(app.staticTexts["Plan"].exists)
        XCTAssertTrue(app.staticTexts["Unlocked · 2 keys"].waitForExistence(timeout: 5))
    }

    /// Swipe the entry away until it asks.
    private func swipeAway() -> XCUIElement {
        let alert = app.alerts["Remove Plan?"]
        for _ in 0..<3 where !alert.exists {
            // A swipe is as long as what it is on: the label is too short.
            why.swipeLeft()
            let delete = app.buttons["Delete"]
            if delete.waitForExistence(timeout: 3), delete.isHittable { delete.tap(toShow: alert) }
        }
        XCTAssertTrue(alert.waitForExistence(timeout: 5), "the entry went without a question")
        return alert
    }

    func testDeletingTheEntrySaysWhatItsAppsUseThen() {
        let warning = "Apps that used it will use the other keys in this wallet, which may cost money."
        launch(Self.plan, Self.gpt)
        let alert = swipeAway()
        XCTAssertTrue(alert.staticTexts[warning].exists)
        alert.buttons["Cancel"].tap(toHide: alert)
        XCTAssertTrue(addKey.exists)
        let again = swipeAway()
        again.buttons["Remove"].tap(toHide: again)
        XCTAssertTrue(addKey.waitForNonExistence(timeout: 5))

        // Without another key there is nothing they would use.
        launch(Self.plan)
        let alone = swipeAway()
        XCTAssertFalse(alone.staticTexts[warning].exists)
        alone.buttons["Remove"].tap(toHide: alone)
        XCTAssertTrue(app.buttons["wallet.addCredentialEmpty"].waitForExistence(timeout: 5))
    }
}
