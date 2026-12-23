import XCTest

/// The group editor's backup: what it offers, asks for and saves
/// (openspec key-fallback).
final class GroupBackupUITests: XCTestCase {
    private var app: XCUIApplication!
    private var backup: XCUIElement { app.buttons["groupEditor.backup"] }
    private var save: XCUIElement { app.buttons["groupEditor.save"] }

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launchEnvironment["BYOKY_UITEST_CONFIG"] = """
            {"password": "CorrectHorse12!",
             "keys": [
               {"providerId": "ollama", "label": "Mac", "baseUrl": "http://127.0.0.1:9"},
               {"providerId": "anthropic", "label": "Work", "apiKey": "sk-ant-api03-not-a-real-key"},
               {"providerId": "deepseek", "label": "DS", "apiKey": "sk-not-a-real-key"},
               {"providerId": "anthropic", "label": "Plan", "apiKey": "not-a-real-token", "setupToken": true}],
             "groups": [
               {"name": "Local", "providerId": "ollama", "model": "llama3.3"},
               {"name": "Claude", "providerId": "anthropic", "key": "Work"},
               {"name": "Subscription", "providerId": "anthropic", "key": "Plan"}]}
            """
        app.launch()
        let connected = app.tabBars.buttons["Connected"]
        XCTAssertTrue(connected.waitForExistence(timeout: 10), "the wallet was not set up at launch")
        connected.tap(toShow: app.buttons["groups.create"])
    }

    private func edit(_ group: String) {
        let options = app.buttons["Options for \(group)"]
        reach(options)
        let edit = app.buttons["Edit"]
        options.tap(toShow: edit)
        edit.tap(toShow: app.textFields["groupEditor.name"])
    }

    /// Scroll down until `element` can be tapped.
    private func reach(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(element.waitForExistence(timeout: 1) && element.isHittable) { app.swipeUp() }
        XCTAssertTrue(element.exists && element.isHittable, "\(element) can't be reached", file: file, line: line)
    }

    private func pick(_ key: String) {
        reach(backup)
        let option = app.buttons[key]
        backup.tap(toShow: option)
        option.tapAway()
    }

    func testACloudBackupForALocalGroupNeedsAYes() {
        edit("Local")
        pick("Work · Anthropic")
        let consent = app.switches["groupEditor.backup.leavesDevice"]
        reach(consent)
        XCTAssertTrue(consent.label.hasSuffix("prompts leave this device and go to Anthropic. I want that."), consent.label)
        XCTAssertEqual(consent.value as? String, "0")
        XCTAssertFalse(save.isEnabled, "saved without the user's yes")
        // The label takes a row's tap too on some versions: tap the switch itself.
        let knob = consent.switches.firstMatch.exists ? consent.switches.firstMatch : consent
        for _ in 0..<3 where !save.isEnabled {
            knob.tap()
            _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: save)], timeout: 3)
        }
        XCTAssertTrue(save.isEnabled)
        save.tapAway()
        XCTAssertTrue(app.staticTexts["Backup: Work (Anthropic)"].waitForExistence(timeout: 5))
    }

    func testAProviderWithoutARoutingModelNeedsOne() {
        edit("Claude")
        pick("DS · DeepSeek")
        let model = app.textFields["groupEditor.backup.model"]
        reach(model)
        XCTAssertFalse(save.isEnabled, "saved without a model")
        XCTAssertTrue(app.staticTexts["DeepSeek needs to know which model to use."].exists)
        model.tapAndType("deepseek-chat")
        save.tapAway()
        let line = app.staticTexts["Backup: DS (deepseek-chat)"]
        for _ in 0..<4 where !line.waitForExistence(timeout: 2) { app.swipeUp() }
        XCTAssertTrue(line.exists)
    }

    /// A group that was on a Claude setup token stays on what is left of it
    /// until the user picks something else; no other group is offered that.
    func testOnlyAGroupThatWasOnASetupTokenShowsIt() {
        let retired = "Plan · No longer supported"
        let credential = app.buttons["groupEditor.credential"]
        edit("Subscription")
        reach(credential)
        XCTAssertTrue("\(credential.label) \(credential.value ?? "")".contains(retired), credential.debugDescription)
        save.tapAway()
        let footer = app.staticTexts[retired]
        reach(footer)

        edit("Claude")
        reach(credential)
        let other = app.buttons["Any Anthropic credential"]
        credential.tap(toShow: other)
        XCTAssertFalse(app.buttons[retired].exists)
        other.tapAway()
        reach(backup)
        let none = app.buttons["No backup"]
        backup.tap(toShow: none)
        XCTAssertTrue(app.buttons["DS · DeepSeek"].exists)
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Plan'")).firstMatch.exists)
    }
}
