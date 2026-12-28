import XCTest
@testable import Byoky

/// The group editor's list of the models a key can use (`KeyModels`): which
/// key and address it asks, when it gives up, and what it offers.
@MainActor
final class KeyModelsTests: XCTestCase {
    private var wallet: WalletStore { WalletStore.shared }

    override func setUp() async throws {
        try XCTSkipUnless(wallet.status == .uninitialized, "needs a simulator without a wallet")
        try wallet.createPassword("models-\(UUID().uuidString)")
        StubUpstream.reset()
    }

    override func tearDown() async throws {
        await wallet.resetWallet().value
        StubUpstream.reset()
    }

    private func keyModels(wait: Duration = .seconds(5), now: @escaping () -> Date = Date.init) -> KeyModels {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubUpstream.self]
        return KeyModels(upstream: ProxyURLSession(configuration: configuration), wait: wait, now: now)
    }

    private func answer(_ json: String, status: Int = 200) {
        StubUpstream.script(.init(status: status, chunks: [Data(json.utf8)]))
    }

    private let list = #"{"data":[{"id":"gpt-9-nova"},{"id":"gpt-5.5"},{"id":"text-embedding-3-small"}]}"#

    func testAsksTheProviderWithTheKey() async throws {
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-first")
        answer(list)
        let models = await keyModels().list(providerId: "openai", pin: nil, wallet: wallet)

        XCTAssertEqual(models?.map(\.id), ["gpt-5.5", "gpt-9-nova"])
        let request = try XCTUnwrap(StubUpstream.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://api.openai.com/v1/models")
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer sk-first")
        XCTAssertTrue(wallet.requestLogs.isEmpty, "the wallet's own request was logged")
    }

    func testAsksForAllOfAnthropicsModels() async throws {
        try wallet.addCredential(providerId: "anthropic", label: "Claude", apiKey: "sk-ant-1")
        answer(#"{"data":[{"type":"model","id":"claude-nova-9","display_name":"Claude Nova 9"}]}"#)
        let models = await keyModels().list(providerId: "anthropic", pin: nil, wallet: wallet)
        XCTAssertEqual(models, [OfferedModel(id: "claude-nova-9", displayName: "Claude Nova 9")])
        let request = try XCTUnwrap(StubUpstream.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://api.anthropic.com/v1/models?limit=1000")
        XCTAssertEqual(request.value(forHTTPHeaderField: "x-api-key"), "sk-ant-1")
        XCTAssertNotNil(request.value(forHTTPHeaderField: "anthropic-version"))
    }

    func testAsksThePinnedKeyAndKeepsTheAnswerForTenMinutes() async throws {
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-first")
        try wallet.addCredential(providerId: "openai", label: "Home", apiKey: "sk-second")
        let home = try XCTUnwrap(wallet.credentials.first { $0.label == "Home" })
        answer(list)
        var time = Date()
        let models = keyModels(now: { time })

        _ = await models.list(providerId: "openai", pin: home.id, wallet: wallet)
        XCTAssertEqual(StubUpstream.requests.last?.value(forHTTPHeaderField: "Authorization"), "Bearer sk-second")
        _ = await models.list(providerId: "openai", pin: home.id, wallet: wallet)
        XCTAssertEqual(StubUpstream.requests.count, 1)
        time += 11 * 60
        _ = await models.list(providerId: "openai", pin: home.id, wallet: wallet)
        XCTAssertEqual(StubUpstream.requests.count, 2)
    }

    func testAsksALocalServerAtItsOwnAddress() async throws {
        try wallet.addCredential(providerId: "lm_studio", label: "Local", apiKey: "", baseUrl: "http://localhost:1300/v1")
        answer(list)
        _ = await keyModels().list(providerId: "lm_studio", pin: nil, wallet: wallet)
        XCTAssertEqual(StubUpstream.requests.first?.url?.absoluteString, "http://localhost:1300/v1/models")
    }

    func testHasNoListWhenTheProviderRefusesOrSendsNone() async throws {
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-first")
        let models = keyModels()
        for (body, status) in [(#"{"error":{"message":"no"}}"#, 401), (#"{"data":[]}"#, 200), ("<html>", 200)] {
            answer(body, status: status)
            let listed = await models.list(providerId: "openai", pin: nil, wallet: wallet)
            XCTAssertNil(listed, body)
        }
        // Nothing of that was kept.
        answer(list)
        let listed = await models.list(providerId: "openai", pin: nil, wallet: wallet)
        XCTAssertEqual(listed?.count, 2)
    }

    func testGivesUpOnASlowProvider() async throws {
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-first")
        StubUpstream.script(.init(hold: true))
        let started = Date()
        let listed = await keyModels(wait: .milliseconds(200)).list(providerId: "openai", pin: nil, wallet: wallet)
        XCTAssertNil(listed)
        XCTAssertLessThan(Date().timeIntervalSince(started), 3)
        try await StubUpstream.waitForStops(1)
    }

    func testAsksNobodyWithoutAKeyOrForAzure() async throws {
        try wallet.addCredential(providerId: "azure_openai", label: "Azure", apiKey: "az", baseUrl: "https://res.openai.azure.com")
        for provider in ["openai", "azure_openai", "nope"] {
            let listed = await keyModels().list(providerId: provider, pin: nil, wallet: wallet)
            XCTAssertNil(listed, provider)
        }
        XCTAssertTrue(StubUpstream.requests.isEmpty)
    }

    // MARK: - What the editor offers

    func testTypingNarrowsTheList() {
        let models = [OfferedModel(id: "gpt-5.5", displayName: "GPT-5.5"), OfferedModel(id: "claude-opus-5-6", displayName: "Claude Opus 5.6")]
        func ids(_ typed: String) -> [String] { OfferedModel.matching(typed, in: models).map(\.id) }
        XCTAssertEqual(ids(""), ["gpt-5.5", "claude-opus-5-6"])
        XCTAssertEqual(ids(" Opus 5"), ["claude-opus-5-6"])
        XCTAssertEqual(ids("gpt"), ["gpt-5.5"])
        // Picked, or nothing like it: the whole list stays.
        XCTAssertEqual(ids("gpt-5.5").count, 2)
        XCTAssertEqual(ids("my-own-model").count, 2)
    }

    // MARK: - Moving an app

    func testTheWarningSaysWhetherAGapIsKnown() throws {
        var used = CapabilitySet.empty
        XCTAssertNil(CapabilityWarning(host: "a.example", groupName: "New", model: "gpt-9-nova", used: used, capabilities: nil))
        used.tools = true
        XCTAssertNil(CapabilityWarning(host: "a.example", groupName: "New", model: "m", used: used, capabilities: ["tools": true]))

        let lacks = try XCTUnwrap(CapabilityWarning(host: "a.example", groupName: "New", model: "m", used: used, capabilities: ["tools": false]))
        XCTAssertEqual(lacks.title, "Capability mismatch")
        XCTAssertEqual(lacks.message, "a.example has used tool calling in past requests, but m in New does not support it. Requests using that feature will fail until you switch back.")

        let unknown = try XCTUnwrap(CapabilityWarning(host: "a.example", groupName: "New", model: "gpt-9-nova", used: used, capabilities: nil))
        XCTAssertTrue(unknown.isUnknownModel)
        XCTAssertEqual(unknown.title, "Unknown model")
        XCTAssertEqual(unknown.message, "a.example has used tool calling in past requests. Byoky doesn’t know gpt-9-nova in New yet, so it can’t tell whether the model supports that. If it doesn’t, those requests fail until you switch back.")
        used.vision = true
        XCTAssertTrue(CapabilityWarning(host: "a.example", groupName: "New", model: "x", used: used, capabilities: nil)!.message.contains("tool calling, image inputs"))
    }
}
