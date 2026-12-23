import XCTest
@testable import Byoky

/// Estimated costs: core's prices through the bundle, the monthly total, and
/// how amounts are read and written. The texts are the extension's
/// (popup-cost.test.ts, popup-allowances.test.ts).
final class CostTests: XCTestCase {
    /// "costs" in packages/core/tests/vectors/cost.json, asked of the bundled core.
    func testSharedCostVectors() throws {
        let cases = try XCTUnwrap(try SharedVectors.load("cost")["costs"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 15)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let u = try XCTUnwrap(c["usage"] as? [String: Int], name)
            let usage = UsageParser.TokenUsage(
                inputTokens: u["inputTokens"] ?? 0, outputTokens: u["outputTokens"] ?? 0,
                cached: .init(read: u["cacheReadTokens"] ?? 0, write: u["cacheWriteTokens"] ?? 0, writeLong: u["cacheWriteLongTokens"] ?? 0)
            )
            let cost = TranslationEngine.shared.costOf(
                usage, providerId: try XCTUnwrap(c["providerId"] as? String), model: c["model"] as? String,
                authMethod: try XCTUnwrap(AuthMethod(rawValue: c["authMethod"] as? String ?? "")),
                at: try XCTUnwrap(ISO8601DateFormatter().date(from: c["at"] as? String ?? ""))
            )
            let expect = c["expect"] as? [String: Any]
            let expected: RequestCost? = expect.map { e in
                (e["covered"] as? String).flatMap(RequestCost.Coverage.init).map { .covered($0) } ?? .microDollars(e["microDollars"] as? Int ?? -1)
            }
            XCTAssertEqual(cost, expected, name)
        }
    }

    /// "pricing" in the same file: what a request's price depends on.
    func testSharedPricingVectors() throws {
        let cases = try XCTUnwrap(try SharedVectors.load("cost")["pricing"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 20)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let encoded = c["encoded"] as? Bool == true
            let pricing = TranslationEngine.shared.requestPricing(
                method: c["method"] as? String ?? "", url: c["url"] as? String ?? "", body: encoded ? nil : c["body"] as? String, encoded: encoded
            )
            let e = try XCTUnwrap(c["expect"] as? [String: Any], name)
            XCTAssertEqual(pricing, RequestPricing(model: e["model"] as? String, free: e["free"] as? Bool == true, unpriced: e["unpriced"] as? String), name)
        }
    }

    // MARK: - Texts

    private func entry(cost: Int? = nil, covered: RequestCost.Coverage? = nil, tokens: Int? = 10) -> RequestLog {
        var log = RequestLog(id: UUID().uuidString, appOrigin: "https://a.example", providerId: "openai", method: "POST", url: "u", statusCode: 200, timestamp: Date())
        log.inputTokens = tokens
        log.outputTokens = tokens
        log.cost = cost
        log.covered = covered
        return log
    }

    func testSumsSayWhenAPriceIsMissing() {
        XCTAssertEqual(CostSum([entry(cost: 1_000_000), entry(cost: 240_000)]).text, "≈ $1.24")
        XCTAssertEqual(CostSum([entry(cost: 1_000_000), entry()]).text, "≈ $1.00+")
        XCTAssertEqual(CostSum([entry(), entry()]).text, "no price")
        XCTAssertEqual(CostSum([entry(cost: 0)]).text, "≈ $0.00")
        XCTAssertEqual(CostSum([entry(cost: 3)]).text, "<$0.001")
        XCTAssertEqual(CostSum([entry(covered: .subscription)]).text, "subscription")
        XCTAssertEqual(CostSum([entry(covered: .local)]).text, "on your device")
        XCTAssertEqual(CostSum([entry(covered: .subscription), entry(cost: 10_000)]).text, "≈ $0.01")
        XCTAssertNil(CostSum([entry(tokens: nil)]).text)
        XCTAssertEqual(CostSum([entry(tokens: 0), entry(cost: 10_000)]).text, "≈ $0.01")
    }

    func testTheNoteSaysWhatTheEstimateLeavesOut() {
        let bill = "Worked out from list prices. The bill from OpenAI decides."
        XCTAssertEqual(CostSum([entry(cost: 5)]).note(provider: "OpenAI"), bill)
        XCTAssertEqual(CostSum([entry(cost: 5), entry()]).note(provider: "OpenAI"), "1 request has no known price and isn’t included. " + bill)
        XCTAssertEqual(CostSum([entry(), entry()]).note(provider: "OpenAI"), "2 requests have no known price and aren’t included. " + bill)
        XCTAssertEqual(CostSum([entry(covered: .subscription)]).note(provider: "Anthropic"), "Covered by the Claude subscription.")
        XCTAssertEqual(CostSum([entry(covered: .local)]).note(provider: "Ollama (local)"), "Runs on your own machine.")
    }

    func testCostsAreCountedForTheModelThatAnswered() {
        var routed = entry(cost: 5_000), own = entry(cost: 5_000)
        routed.model = "gpt-5.5"
        routed.actualModel = "claude-haiku-5-5"
        own.model = "claude-haiku-5-5"
        XCTAssertEqual(ModelUsage.from([routed, own]).map(\.cost.text), ["≈ $0.01"])
    }

    func testAmounts() {
        XCTAssertEqual([0, 1, 999, 1_000, 2_600, 9_999, 10_000, 1_240_000, 1_234_500_000, 1_000_000_000_000].map(Dollars.format),
                       ["$0.00", "<$0.001", "<$0.001", "$0.001", "$0.003", "$0.010", "$0.01", "$1.24", "$1,234.50", "$1,000,000.00"])
    }

    func testADollarFieldIsReadOrRefusedNeverGuessed() {
        for (field, amount) in ["5": 5_000_000, "2.50": 2_500_000, "2,5": 2_500_000, " $ 10 ": 10_000_000, "0": 0, "0.07": 70_000, "19.99": 19_990_000] {
            XCTAssertEqual(Dollars.parse(field), .amount(amount), field)
        }
        XCTAssertEqual(Dollars.parse("  "), .amount(nil))
        for field in ["1,000", "1.000", "1,000.50", "-5", "$", "five", "5.", ".5", "1e3", "12345678", "٥"] {
            XCTAssertEqual(Dollars.parse(field), .invalid, field)
        }
        XCTAssertEqual([nil, 5_000_000, 2_500_000, 0].map(Dollars.field), ["", "5", "2.50", "0"])
    }

    // MARK: - The month

    private func date(_ text: String) throws -> Date { try XCTUnwrap(ISO8601DateFormatter().date(from: text)) }

    func testAMonthIsTheDevicesOwn() throws {
        let vienna = try XCTUnwrap(TimeZone(identifier: "Europe/Vienna")), la = try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles"))
        let newYear = try date("2026-12-31T23:30:00Z")
        XCTAssertEqual(MonthlySpend.month(of: newYear, timeZone: vienna), "2027-01")
        XCTAssertEqual(MonthlySpend.month(of: newYear, timeZone: la), "2026-12")
        XCTAssertEqual(MonthlySpend.resetsOn(after: newYear, timeZone: la), "January 1")
        XCTAssertEqual(MonthlySpend.resetsOn(after: newYear, timeZone: vienna), "February 1")
    }

    func testOnlyTheCurrentMonthIsKept() throws {
        let december = try date("2026-12-23T12:00:00Z"), january = try date("2027-01-10T12:00:00Z")
        var ledger = TokenUsageLedger()
        XCTAssertNil(ledger.spend)
        ledger.addSpend(700, origin: "a", at: december)
        ledger.addSpend(300, origin: "a", at: december)
        ledger.addSpend(5, origin: "b", at: december)
        ledger.addSpend(0, origin: "c", at: december)
        XCTAssertEqual(["a", "b", "c"].map { ledger.spent(origin: $0, at: december) }, [1_000, 5, 0])
        XCTAssertEqual(ledger.spent(origin: "a", at: january), 0)
        let stored = try JSONDecoder().decode(TokenUsageLedger.self, from: JSONEncoder().encode(ledger))
        XCTAssertEqual(stored, ledger)
        ledger.addSpend(9, origin: "b", at: january)
        XCTAssertEqual(ledger.spent(origin: "b", at: january), 9)
        XCTAssertEqual(ledger.spent(origin: "a", at: december), 0)
    }

    /// A ledger from before costs were counted keeps its tokens.
    func testAnOlderLedgerLoads() throws {
        let ledger = try JSONDecoder().decode(TokenUsageLedger.self, from: Data(#"{"tokens":{"a":{"openai":12}}}"#.utf8))
        XCTAssertEqual(ledger.total(origin: "a"), 12)
        XCTAssertNil(ledger.spend)
    }
}

/// What the proxy records of a request's cost.
@MainActor
final class CostProxyTests: XCTestCase {
    private static let chat = "https://api.openai.com/v1/chat/completions"

    private func reply(_ usage: String) { StubUpstream.script(.init(chunks: [Data(#"{"choices":[],"usage":\#(usage)}"#.utf8)])) }

    func testARequestIsPricedLoggedAndAddedToTheMonth() async throws {
        let h = try await BridgeHarness.make(self)
        var now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-23T12:00:00Z"))
        h.wallet.autoLockClock.now = { now }
        addTeardownBlock { @MainActor in WalletStore.shared.autoLockClock = .system }
        reply(#"{"prompt_tokens":9813,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":9810}}"#)
        _ = try await h.proxy(body: #"{"model":"gpt-6.1-terra","messages":[]}"#)
        XCTAssertEqual(h.wallet.requestLogs.first?.cost, 519)
        XCTAssertEqual(h.wallet.spentThisMonth(origin: BridgeHarness.origin), 519)
        XCTAssertEqual(h.wallet.tokenUsage(for: BridgeHarness.origin), 9_818, "cached tokens still count")

        reply(#"{"prompt_tokens":1000,"completion_tokens":0}"#)
        _ = try await h.proxy(body: #"{"model":"gpt-99","messages":[]}"#)
        XCTAssertNil(h.wallet.requestLogs.first?.cost)
        XCTAssertEqual(h.wallet.spentThisMonth(origin: BridgeHarness.origin), 519)

        now = now.addingTimeInterval(20 * 86_400)
        XCTAssertEqual(h.wallet.spentThisMonth(origin: BridgeHarness.origin), 0)
    }

    /// A routed request costs what the model that answered costs.
    func testARoutedRequestIsPricedAsWhatAnswered() async throws {
        let h = try await BridgeHarness.make(self, pinnedModel: "gpt-6.1-terra")
        reply(#"{"prompt_tokens":1000,"completion_tokens":0}"#)
        _ = try await h.proxy(body: #"{"model":"gpt-99","messages":[]}"#)
        XCTAssertEqual(h.wallet.requestLogs.first?.cost, 1_000)
    }

    func testALocalServerCostsNothingExtra() async throws {
        let h = try await BridgeHarness.make(self, provider: "ollama", baseUrl: "http://127.0.0.1:11434")
        reply(#"{"prompt_tokens":1000,"completion_tokens":0}"#)
        _ = try await h.proxy(providerId: "ollama", url: "http://localhost:11434/v1/chat/completions", body: #"{"model":"llama3.3","messages":[]}"#)
        XCTAssertEqual(h.wallet.requestLogs.first?.covered, .local)
        XCTAssertNil(h.wallet.requestLogs.first?.cost)
        XCTAssertEqual(h.wallet.spentThisMonth(origin: BridgeHarness.origin), 0)
    }
}

/// The monthly dollar cap in the proxy. The same scenarios as the
/// extension's background-spend.test.ts.
@MainActor
final class CapProxyTests: XCTestCase {
    private var h: BridgeHarness!
    private var wallet: WalletStore { h.wallet }
    private let origin = BridgeHarness.origin
    private static let chat = "https://api.openai.com/v1/chat/completions"
    /// 1,000 input tokens of this model cost a tenth of a cent.
    private static let ask = #"{"model":"gpt-6.1-terra","messages":[{"role":"user","content":"hi"}]}"#

    private func cap(_ microDollars: Int?) {
        wallet.setAllowance(TokenAllowance(origin: origin, monthlyLimit: microDollars))
    }

    private static func answer(_ input: Int) -> StubUpstream.Reply {
        .init(chunks: [Data(#"{"choices":[],"usage":{"prompt_tokens":\#(input),"completion_tokens":0}}"#.utf8)])
    }

    private func refusal(_ replies: [[String: Any]]) -> String? {
        guard let last = replies.last, last["status"] as? Int == 429, let error = last["error"] as? [String: Any],
              error["code"] as? String == "QUOTA_EXCEEDED" else { return nil }
        return error["message"] as? String
    }

    func testAReachedCapRefusesUntilTheNextMonth() async throws {
        h = try await BridgeHarness.make(self)
        var now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-23T12:00:00Z"))
        wallet.autoLockClock.now = { now }
        addTeardownBlock { @MainActor in WalletStore.shared.autoLockClock = .system }
        cap(20_000)
        StubUpstream.script(Self.answer(20_000))
        let first = try await h.proxy(body: Self.ask)
        XCTAssertNil(refusal(first))
        XCTAssertEqual(wallet.spentThisMonth(origin: origin), 20_000)
        StubUpstream.forget()
        let second = try await h.proxy(body: Self.ask)
        XCTAssertEqual(refusal(second), "\(origin) has reached its cap of $0.02 for this month (estimated). It starts again on January 1.")
        XCTAssertTrue(StubUpstream.requests.isEmpty, "a provider was contacted")
        // A higher cap lets it on, and so does the next month.
        cap(20_010)
        let raised = try await h.proxy(body: Self.ask)
        XCTAssertNil(refusal(raised))
        cap(20_000)
        now = now.addingTimeInterval(15 * 86_400)
        let january = try await h.proxy(body: Self.ask)
        XCTAssertNil(refusal(january))
    }

    func testRunningRequestsCountWithTheirEstimate() async throws {
        h = try await BridgeHarness.make(self)
        cap(10_000)
        StubUpstream.script(.init(hold: true))
        // 2,000 output tokens at this model's price are more than a cent.
        try await h.start(#"{"model":"gpt-6.1-terra","max_tokens":2000,"messages":[]}"#)
        try await StubUpstream.waitForRequests(1)
        let second = try await h.proxy(body: Self.ask)
        XCTAssertNotNil(refusal(second))
        XCTAssertEqual(StubUpstream.requests.count, 1)
        h.handler.pageDidChange()
    }

    func testWhatHasNoPriceIsRefusedUnderACapOnly() async throws {
        h = try await BridgeHarness.make(self)
        StubUpstream.script(Self.answer(10))
        let encoded = Data(Self.ask.utf8).base64EncodedString()
        let cases: [(url: String, body: String, encoding: String?, what: String)] = [
            (Self.chat, #"{"model":"gpt-99","messages":[]}"#, nil, "gpt-99"),
            (Self.chat, #"{"messages":[]}"#, nil, "a request that names no model"),
            (Self.chat, encoded, "base64", "a request it can't read"),
            (Self.chat, #"{"model":"gpt-6.1-terra","service_tier":"priority","messages":[]}"#, nil, "the \"priority\" service tier"),
            ("https://api.openai.com/v1/responses", #"{"model":"gpt-6.1-terra","input":"hi","background":true}"#, nil, "replies made in the background"),
            ("https://api.openai.com/v1/embeddings", #"{"model":"text-embedding-3-small","input":"hi"}"#, nil, "this kind of request"),
        ]
        for c in cases {
            cap(1_000_000)
            StubUpstream.forget()
            let replies = try await h.proxy(url: c.url, body: c.body, encoding: c.encoding)
            XCTAssertEqual(refusal(replies), "\(origin) has a monthly dollar cap, and Byoky doesn't know the price of \(c.what). Set a token limit instead to allow it.", c.what)
            XCTAssertTrue(StubUpstream.requests.isEmpty, c.what)
            wallet.removeAllowance(origin: origin)
            let open = try await h.proxy(url: c.url, body: c.body, encoding: c.encoding)
            XCTAssertEqual(open.last?["type"] as? String, "BYOKY_PROXY_RESPONSE_DONE", c.what)
            XCTAssertNil(wallet.requestLogs.first?.cost, c.what)
        }
        XCTAssertEqual(wallet.spentThisMonth(origin: origin), 0)
    }

    func testAModelListPassesUnderACap() async throws {
        h = try await BridgeHarness.make(self)
        cap(1_000_000)
        StubUpstream.script(.init(chunks: [Data(#"{"data":[]}"#.utf8)]))
        let replies = try await h.proxy(url: "https://api.openai.com/v1/models", body: "", method: "GET")
        XCTAssertEqual(replies.last?["type"] as? String, "BYOKY_PROXY_RESPONSE_DONE")
    }

    // MARK: - Backups

    /// A free local server first, and OpenAI as its backup.
    private func startLocalWithBackup(model: String) async throws {
        h = try await BridgeHarness.make(self, provider: "openai")
        try wallet.addCredential(providerId: "ollama", label: "Mac", apiKey: "sk-FIRST", baseUrl: "http://127.0.0.1:11434")
        let group = try wallet.createGroup(name: "Local", providerId: "ollama", model: "llama3.3", backup: GroupBackup(providerId: "openai", model: model))
        try wallet.setAppGroup(origin: origin, groupId: group.id)
        StubUpstream.script(["FIRST": .init(status: 500, chunks: [Data(#"{"error":{"message":"failed"}}"#.utf8)]), "OPENAI": Self.answer(1_000)])
    }

    private func askLocal(_ body: String = CapProxyTests.ask) async throws -> Int? {
        let replies = try await h.proxy(providerId: "ollama", url: "http://localhost:11434/v1/chat/completions", body: body)
        return replies.first?["status"] as? Int
    }

    private var called: [String] { StubUpstream.requests.map(StubUpstream.key(of:)) }

    func testABackupIsPricedAsItself() async throws {
        try await startLocalWithBackup(model: "gpt-6.1-terra")
        cap(1_000_000)
        let status = try await askLocal()
        XCTAssertEqual(status, 200)
        XCTAssertEqual(wallet.requestLogs.first?.cost, 1_000)
        XCTAssertEqual(wallet.spentThisMonth(origin: origin), 1_000)
    }

    func testABackupWithoutAPriceIsNotUsedUnderACap() async throws {
        try await startLocalWithBackup(model: "gpt-99")
        cap(1_000_000)
        let capped = try await askLocal()
        XCTAssertEqual(capped, 500)
        XCTAssertEqual(called, ["FIRST"])
        wallet.removeAllowance(origin: origin)
        let open = try await askLocal()
        XCTAssertEqual(open, 200)
    }

    /// The local server costs nothing, but its backup does: what running
    /// backups may cost counts before the next one is called.
    func testABackupIsHeldBeforeItIsCalled() async throws {
        try await startLocalWithBackup(model: "gpt-6.1-terra")
        cap(10_000)
        StubUpstream.script(["OPENAI": .init(hold: true)])
        let long = #"{"model":"llama3.3","max_tokens":2000,"messages":[]}"#
        try await h.start(long, providerId: "ollama", url: "http://localhost:11434/v1/chat/completions")
        try await StubUpstream.waitForRequests(2)
        // Its own server is free, so another request may start; no room for its backup.
        wallet.limitedKeys.clear()
        let refused = try await h.proxy(providerId: "ollama", url: "http://localhost:11434/v1/chat/completions", body: long)
        XCTAssertNotNil(refusal(refused), "the running backup's hold fills the cap")
        XCTAssertEqual(called, ["FIRST", "OPENAI"])

        h.handler.pageDidChange()
        try await StubUpstream.waitForStops(2)
        try await Task.sleep(for: .milliseconds(200))
        // Charged as the backup's call, which was the one running.
        XCTAssertEqual(wallet.requestLogs.first?.statusCode, 499)
        XCTAssertEqual(wallet.requestLogs.first?.actualProviderId, "openai")
        XCTAssertGreaterThan(wallet.requestLogs.first?.cost ?? 0, 10_000)
        XCTAssertGreaterThan(wallet.spentThisMonth(origin: origin), 10_000)
    }

    func testTheCheckAndTheHoldOfABackupAreOneStep() async throws {
        h = try await BridgeHarness.make(self)
        cap(1_000)
        let free = RequestPrice(cost: .covered(.local)), dear = RequestPrice(cost: .microDollars(900))
        func reserve(_ price: RequestPrice) throws -> TokenReservation {
            try wallet.reserveTokens(origin: origin, providerId: "ollama", estimatedTokens: 1, price: price).get()
        }
        let first = try reserve(free), second = try reserve(free), third = try reserve(free)
        XCTAssertTrue(wallet.coverBackup(first, price: dear))
        XCTAssertTrue(wallet.coverBackup(second, price: dear), "900 of 1,000 are held: there is room to start")
        XCTAssertFalse(wallet.coverBackup(third, price: dear), "1,800 are held")
        XCTAssertFalse(wallet.coverBackup(third, price: RequestPrice(cost: nil)))
        wallet.settleReservation(first, usedTokens: 0)
        XCTAssertTrue(wallet.coverBackup(third, price: dear), "one of them ended")
    }
}
