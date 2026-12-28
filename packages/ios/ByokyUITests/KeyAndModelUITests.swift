import XCTest

/// Choosing a key and model for an app, in the sheet that moves it to a
/// group (openspec choose-key-on-approval).
final class KeyAndModelUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-byokyResetOnLaunch", "-byokyUITest"]
        app.launchEnvironment["BYOKY_UITEST_CONFIG"] = """
            {"password": "CorrectHorse12!",
             "keys": [
               {"providerId": "anthropic", "label": "Work", "apiKey": "sk-ant-api03-not-a-real-key"},
               {"providerId": "deepseek", "label": "DS", "apiKey": "sk-not-a-real-key"},
               {"providerId": "anthropic", "label": "Plan", "apiKey": "not-a-real-token", "setupToken": true}],
             "connectedApps": [{"origin": "https://chat.example.com", "providers": ["anthropic"]}]}
            """
        app.launch()
        let connected = app.tabBars.buttons["Connected"]
        XCTAssertTrue(connected.waitForExistence(timeout: 10), "the wallet was not set up at launch")
        connected.tap(toShow: app.buttons["groups.create"])
    }

    /// Scroll down until `element` can be tapped.
    private func reach(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(element.waitForExistence(timeout: 1) && element.isHittable) { app.swipeUp() }
        XCTAssertTrue(element.exists && element.isHittable, "\(element) can't be reached", file: file, line: line)
    }

    func testAnAppGetsAKeyAndModelOfItsOwn() {
        let row = app.buttons["session.move"]
        let entry = app.buttons["moveApp.keyAndModel"]
        let key = app.buttons["appAnswer.key"]
        let save = app.buttons["appAnswer.save"]
        reach(row)
        row.tap(toShow: app.staticTexts["moveApp.group.default"])
        reach(entry)
        entry.tap(toShow: key)
        XCTAssertTrue("\(key.label) \(key.value ?? "")".contains("Work · Anthropic"), key.debugDescription)
        XCTAssertTrue(save.isEnabled)

        // A setup token's entry isn't offered.
        let other = app.buttons["DS · DeepSeek"]
        key.tap(toShow: other)
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Plan'")).firstMatch.exists)
        other.tapAway()
        // The app speaks Anthropic's language, and routing has no model for DeepSeek.
        XCTAssertTrue(app.staticTexts["Choose a model: this provider has no default one."].waitForExistence(timeout: 5))
        XCTAssertFalse(save.isEnabled, "saved without a model")
        let model = app.textFields["appAnswer.model"]
        reach(model)
        model.tapAndType("deepseek-chat")
        save.tapAway()

        // In its new group, named after it.
        let group = app.buttons["Options for chat.example.com"]
        reach(group)
        XCTAssertEqual(app.buttons.matching(identifier: "session.move").count, 1)
        reach(row)
        XCTAssertGreaterThan(row.frame.minY, group.frame.minY, "the app isn't in its new group")

        // The form starts with what the app has now.
        row.tap(toShow: app.staticTexts["moveApp.group.default"])
        reach(entry)
        entry.tap(toShow: key)
        XCTAssertTrue("\(key.label) \(key.value ?? "")".contains("DS · DeepSeek"), key.debugDescription)
        XCTAssertEqual(model.value as? String, "deepseek-chat")
    }
}
