import XCTest
@testable import Byoky

/// A group's backup: the rules shared with core and Android, and what the
/// proxy does with them. The same cases as the extension's
/// background-backup.test.ts and popup-groups.test.ts.
final class BackupRuleTests: XCTestCase {
    /// "backups" in packages/core/tests/vectors/routing.json.
    func testSharedBackupVectors() throws {
        let cases = try XCTUnwrap(try SharedVectors.load("routing")["backups"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 12)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let requested = try XCTUnwrap(c["requested"] as? String, name)
            let g = try XCTUnwrap(c["group"] as? [String: Any], name)
            let b = g["backup"] as? [String: Any]
            let group = Group(
                id: "g", name: "Group", providerId: g["providerId"] as? String ?? "",
                credentialId: g["credentialId"] as? String, model: g["model"] as? String,
                backup: b.map { GroupBackup(providerId: $0["providerId"] as? String ?? "", credentialId: $0["credentialId"] as? String, model: $0["model"] as? String) },
                createdAt: Date(timeIntervalSince1970: 0)
            )
            let credentials = try XCTUnwrap(c["credentials"] as? [[String: Any]], name).map { k in
                Credential(id: k["id"] as? String ?? "", providerId: k["providerId"] as? String ?? "", label: "key", authMethod: .apiKey,
                           createdAt: Date(timeIntervalSince1970: ((k["createdAt"] as? NSNumber)?.doubleValue ?? 0) / 1000), baseUrl: nil)
            }
            let decision = RoutingResolver.resolveBackup(requestedProviderId: requested, requestedModel: "m", group: group, credentials: credentials)
            guard let expect = c["expect"] as? [String: Any] else {
                XCTAssertNil(decision, name)
                continue
            }
            let d = try XCTUnwrap(decision, name)
            XCTAssertEqual(d.credential.id, expect["credential"] as? String, name)
            let translation = expect["translation"] as? [String: Any]
            XCTAssertEqual(d.translation?.dstProviderId, translation?["dstProviderId"] as? String, name)
            XCTAssertEqual(d.translation?.dstModel, translation?["dstModel"] as? String, name)
            let swap = expect["swap"] as? [String: Any]
            XCTAssertEqual(d.swapToProviderId, swap?["dstProviderId"] as? String, name)
            XCTAssertEqual(d.swapDstModel, swap?["dstModel"] as? String, name)
            XCTAssertEqual(d.modelOverride, expect["modelOverride"] as? String, name)
        }
    }

    func testSharedBackupStatuses() throws {
        let statuses = try XCTUnwrap(try SharedVectors.load("routing")["backupStatuses"] as? [String: Bool])
        XCTAssertGreaterThan(statuses.count, 20)
        for (status, expected) in statuses {
            XCTAssertEqual(RoutingResolver.isBackupStatus(try XCTUnwrap(Int(status))), expected, status)
        }
    }

    func testSharedLimitWaits() throws {
        let waits = try XCTUnwrap(try SharedVectors.load("routing")["limitWaits"] as? [String: Any])
        let now = Date(timeIntervalSince1970: try XCTUnwrap(waits["now"] as? NSNumber).doubleValue / 1000)
        let cases = try XCTUnwrap(waits["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 10)
        for c in cases {
            let header = c["retryAfter"] as? String
            XCTAssertEqual(RoutingResolver.limitWaitMs(retryAfter: header, now: now), c["waitMs"] as? Int, header ?? "none")
        }
    }

    /// Groups stored before backups existed load as before.
    func testAStoredGroupWithoutABackupStillLoads() throws {
        let stored = #"[{"id":"g","name":"Old","providerId":"openai","credentialId":"o1","createdAt":700000000}]"#
        let group = try XCTUnwrap(try JSONDecoder().decode([Group].self, from: Data(stored.utf8)).first)
        XCTAssertEqual(group.credentialId, "o1")
        XCTAssertNil(group.backup)
    }

    // MARK: - The editor

    private let claude = Credential(id: "a1", providerId: "anthropic", label: "Work", authMethod: .apiKey, createdAt: Date(), baseUrl: nil)
    private let claude2 = Credential(id: "a2", providerId: "anthropic", label: "Home", authMethod: .apiKey, createdAt: Date(), baseUrl: nil)
    private let token = Credential(id: "oat", providerId: "anthropic", label: "Plan", authMethod: .oauth, createdAt: Date(), baseUrl: nil)
    private let gpt = Credential(id: "o1", providerId: "openai", label: "GPT", authMethod: .apiKey, createdAt: Date(), baseUrl: nil)
    private let deepseek = Credential(id: "d1", providerId: "deepseek", label: "DS", authMethod: .apiKey, createdAt: Date(), baseUrl: nil)
    private let local = Credential(id: "l1", providerId: "ollama", label: "Mac", authMethod: .apiKey, createdAt: Date(), baseUrl: nil)
    private var all: [Credential] { [gpt, claude, deepseek, token, claude2, local] }

    private func read(_ draft: BackupDraft, on providerId: String, group: Group? = nil) -> BackupDraft.Result {
        draft.read(providerId: providerId, group: group, credentials: all) { $0 == "openai" ? "gpt-default" : nil }
    }

    private func draft(_ credentialId: String, model: String = "", leavesDevice: Bool = false) -> BackupDraft {
        var draft = BackupDraft()
        draft.credentialId = credentialId
        draft.model = model
        draft.leavesDevice = leavesDevice
        return draft
    }

    func testChoicesAreAPIKeysWithTheGroupsProviderFirst() {
        XCTAssertEqual(BackupDraft.choices(providerId: "anthropic", own: "a1", credentials: all).map(\.id), ["a2", "o1", "d1", "l1"])
    }

    func testASetupTokenTakesNoBackup() {
        XCTAssertTrue(BackupDraft.isOnSetupToken(providerId: "anthropic", own: "oat", credentials: all))
        XCTAssertFalse(BackupDraft.isOnSetupToken(providerId: "anthropic", own: "", credentials: all))
        XCTAssertTrue(BackupDraft.isOnSetupToken(providerId: "anthropic", own: "", credentials: [token, claude]))
        XCTAssertFalse(BackupDraft.isOnSetupToken(providerId: "openai", own: "", credentials: all))
    }

    func testAnotherProviderNeedsAModelUnlessRoutingHasOne() {
        XCTAssertEqual(read(draft("d1"), on: "anthropic"), .missingModel)
        XCTAssertEqual(read(draft("d1", model: " deepseek-chat "), on: "anthropic"),
                       .backup(GroupBackup(providerId: "deepseek", credentialId: "d1", model: "deepseek-chat")))
        XCTAssertEqual(read(draft("o1"), on: "anthropic"), .backup(GroupBackup(providerId: "openai", credentialId: "o1", model: nil)))
        XCTAssertEqual(read(draft("a2"), on: "anthropic"), .backup(GroupBackup(providerId: "anthropic", credentialId: "a2", model: nil)))
        XCTAssertEqual(read(BackupDraft(), on: "anthropic"), .backup(nil))
    }

    func testALocalGroupsPromptsLeaveTheDeviceOnlyWithAYes() {
        XCTAssertEqual(read(draft("o1"), on: "ollama"), .missingConfirmation)
        XCTAssertEqual(read(draft("o1", leavesDevice: true), on: "ollama"), .backup(GroupBackup(providerId: "openai", credentialId: "o1", model: nil)))
        XCTAssertEqual(read(draft("l1", model: "llama3.3"), on: "lm_studio"), .backup(GroupBackup(providerId: "ollama", credentialId: "l1", model: "llama3.3")))
    }

    /// A backup saved for a cloud group was never confirmed for a local one.
    func testMovingAGroupToALocalServerAsksAgain() {
        var group = Group(id: "g", name: "G", providerId: "anthropic", backup: GroupBackup(providerId: "openai", credentialId: "o1"), createdAt: Date())
        XCTAssertEqual(read(BackupDraft(group: group, credentials: all), on: "ollama", group: group), .missingConfirmation)
        group.providerId = "ollama"
        XCTAssertEqual(read(BackupDraft(group: group, credentials: all), on: "ollama", group: group), .backup(group.backup))
    }

    func testADeletedBackupKeyIsKeptAndNamed() {
        let backup = GroupBackup(providerId: "openai", credentialId: "gone", model: "gpt-5.5")
        let group = Group(id: "g", name: "G", providerId: "anthropic", backup: backup, createdAt: Date())
        XCTAssertEqual(read(BackupDraft(group: group, credentials: all), on: "anthropic", group: group), .backup(backup))
        XCTAssertEqual(BackupDraft.line(backup, credentials: all), "Backup: its key is no longer in your wallet")
        XCTAssertEqual(BackupDraft.line(GroupBackup(providerId: "openai", credentialId: "o1", model: "gpt-5.5"), credentials: all), "Backup: GPT (gpt-5.5)")
        XCTAssertEqual(BackupDraft.line(GroupBackup(providerId: "openai"), credentials: all), "Backup: GPT (OpenAI)")
    }

    // MARK: - Statistics

    func testWhyABackupAnsweredInWords() {
        let text = { (status: Int) in BackupReason(credentialId: "a1", status: status).text(credentials: self.all) }
        XCTAssertEqual(text(0), "Work couldn’t be reached")
        XCTAssertEqual(text(429), "Work was over its limit")
        XCTAssertEqual(text(402), "Work was out of credit")
        XCTAssertEqual(text(401), "Work was refused (401)")
        XCTAssertEqual(text(503), "Work’s provider had a problem (503)")
        XCTAssertEqual(BackupReason(credentialId: "gone", status: 429).text(credentials: all), "A deleted key was over its limit")
    }

    func testBackupUsesShowOnBothKeys() {
        func entry(_ served: String, _ provider: String, for status: Int?) -> RequestLog {
            var log = RequestLog(id: UUID().uuidString, appOrigin: "https://a.example", providerId: "anthropic", method: "POST", url: "u", statusCode: 200, timestamp: Date())
            log.actualProviderId = provider == "anthropic" ? nil : provider
            log.credentialId = served
            log.backupFor = status.map { BackupReason(credentialId: "a1", status: $0) }
            return log
        }
        let logs = [entry("o1", "openai", for: 429), entry("a1", "anthropic", for: nil), entry("o1", "openai", for: 429), entry("o1", "openai", for: 0)]
        let expected = [("Answered by the backup (GPT): Work was over its limit", 2), ("Answered by the backup (GPT): Work couldn’t be reached", 1)]
        for key in [claude, gpt] {
            let uses = BackupUse.from(logs, for: key, credentials: all)
            XCTAssertEqual(uses.map(\.text), expected.map(\.0), key.label)
            XCTAssertEqual(uses.map(\.requests), expected.map(\.1), key.label)
        }
        XCTAssertTrue(BackupUse.from(logs, for: deepseek, credentials: all).isEmpty)
    }
}

/// The proxy with a group whose key has a backup, over a scripted upstream.
@MainActor
final class BackupProxyTests: XCTestCase {
    private static let messages = "https://api.anthropic.com/v1/messages"
    private static let ask = #"{"model":"claude-sonnet-4-6","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}"#
    private static func claude(_ text: String, input: Int = 5, output: Int = 3) -> StubUpstream.Reply {
        .init(chunks: [Data(#"{"id":"m","type":"message","role":"assistant","model":"claude-sonnet-4-6","content":[{"type":"text","text":"\#(text)"}],"stop_reason":"end_turn","usage":{"input_tokens":\#(input),"output_tokens":\#(output)}}"#.utf8)])
    }
    private static func refusal(_ status: Int, _ headers: [String: String] = [:]) -> StubUpstream.Reply {
        .init(status: status, headers: headers.merging(["Content-Type": "application/json"]) { a, _ in a },
              chunks: [Data(#"{"type":"error","error":{"type":"api_error","message":"failed \#(status)"}}"#.utf8)])
    }

    private var harness: BridgeHarness!
    private var wallet: WalletStore { harness.wallet }
    private var first: Credential!
    private var group: Group!

    /// A group on the key `sk-ant-FIRST`, with `sk-ant-SECOND`, `sk-OPENAI`
    /// and a setup token in the wallet too.
    private func start(backup: (([String: Credential]) -> GroupBackup)?, own: String = "FIRST", model: String? = nil) async throws {
        harness = try await BridgeHarness.make(self, provider: "openai")
        let wallet = harness.wallet
        try wallet.addCredential(providerId: "anthropic", label: "FIRST", apiKey: "sk-ant-api03-FIRST")
        try wallet.addCredential(providerId: "anthropic", label: "SECOND", apiKey: "sk-ant-api03-SECOND")
        try wallet.addCredential(providerId: "anthropic", label: "TOKEN", apiKey: "sk-ant-oat01-TOKEN", authMethod: .oauth)
        let keys = Dictionary(uniqueKeysWithValues: wallet.credentials.map { ($0.label, $0) })
        first = keys[own]
        group = try wallet.createGroup(name: "G", providerId: "anthropic", credentialId: first.id, model: model, backup: backup?(keys))
        try wallet.setAppGroup(origin: BridgeHarness.origin, groupId: group.id)
    }

    private let second = { (keys: [String: Credential]) in GroupBackup(providerId: "anthropic", credentialId: keys["SECOND"]!.id) }
    private let openAI = { (keys: [String: Credential]) in GroupBackup(providerId: "openai", credentialId: keys["Test"]!.id, model: "gpt-5.5") }

    private func send(_ body: String = BackupProxyTests.ask, url: String = BackupProxyTests.messages) async throws -> (status: Int?, text: String, error: [String: Any]?) {
        let replies = try await harness.proxy(providerId: "anthropic", url: url, body: body)
        let meta = replies.first { $0["type"] as? String == "BYOKY_PROXY_RESPONSE_META" }
        let failure = replies.first { $0["type"] as? String == "BYOKY_PROXY_RESPONSE_ERROR" }
        return (meta?["status"] as? Int ?? failure?["status"] as? Int, BridgeHarness.text(of: replies), failure?["error"] as? [String: Any])
    }

    /// The keys called, in order.
    private var called: [String] { StubUpstream.requests.map(StubUpstream.key(of:)) }

    func testItAnswersWhenTheGroupsKeyCannot() async throws {
        try await start(backup: second)
        StubUpstream.script(["SECOND": Self.claude("from the backup")])
        for status in [401, 402, 403, 429, 500, 503, 529] {
            wallet.limitedKeys.clear()
            StubUpstream.script(["FIRST": Self.refusal(status)])
            let count = wallet.requestLogs.count
            let reply = try await send()
            XCTAssertEqual(reply.status, 200, "\(status)")
            XCTAssertTrue(reply.text.contains("from the backup"), "\(status)")
            XCTAssertEqual(called.suffix(2), ["FIRST", "SECOND"], "\(status)")
            XCTAssertEqual(wallet.requestLogs.count, count + 1)
            let entry = try XCTUnwrap(wallet.requestLogs.first)
            XCTAssertEqual(entry.statusCode, 200)
            XCTAssertEqual(entry.backupFor, BackupReason(credentialId: first.id, status: status))
            XCTAssertEqual(entry.credentialId, wallet.credentials.first { $0.label == "SECOND" }?.id)
            XCTAssertEqual([entry.inputTokens, entry.outputTokens], [5, 3])
        }
    }

    func testItAnswersWhenTheProviderCannotBeReached() async throws {
        try await start(backup: second)
        StubUpstream.script(["FIRST": .init(unreachable: true), "SECOND": Self.claude("ok")])
        let reply = try await send()
        XCTAssertEqual(reply.status, 200)
        XCTAssertEqual(wallet.requestLogs.first?.backupFor, BackupReason(credentialId: first.id, status: 0))
    }

    func testOtherErrorsArePassedOn() async throws {
        try await start(backup: second)
        for status in [400, 404, 413, 422] {
            StubUpstream.script(["FIRST": Self.refusal(status), "SECOND": Self.claude("unwanted")])
            let reply = try await send()
            XCTAssertEqual(reply.status, status)
        }
        XCTAssertEqual(called, ["FIRST", "FIRST", "FIRST", "FIRST"])
    }

    func testBothFailingGivesTheFirstError() async throws {
        try await start(backup: second)
        for backup in [Self.refusal(500), Self.refusal(400), .init(unreachable: true)] {
            StubUpstream.script(["FIRST": Self.refusal(503), "SECOND": backup])
            let reply = try await send()
            XCTAssertEqual(reply.status, 503)
            XCTAssertTrue(reply.text.contains("failed 503"))
            let entry = try XCTUnwrap(wallet.requestLogs.first)
            XCTAssertEqual([entry.statusCode, entry.backupFor?.status], [503, nil])
            XCTAssertEqual(entry.credentialId, first.id)
        }
        StubUpstream.script(["FIRST": .init(unreachable: true), "SECOND": Self.refusal(500)])
        let reply = try await send()
        XCTAssertEqual(reply.error?["message"] as? String, NativeBridgeHandler.unreachableMessage)
    }

    func testWithoutOneNothingChanges() async throws {
        try await start(backup: nil)
        StubUpstream.script(["FIRST": Self.refusal(429, ["Retry-After": "600"])])
        for _ in 0..<2 {
            let reply = try await send()
            XCTAssertEqual(reply.status, 429)
        }
        XCTAssertEqual(called, ["FIRST", "FIRST"])
    }

    func testItNeverTakesOverAnAnswerThatHasBegun() async throws {
        try await start(backup: second)
        let start = Data("event: message_start\ndata: {\"type\":\"message_start\"}\n\n".utf8)
        StubUpstream.script(["FIRST": .init(headers: ["Content-Type": "text/event-stream"], chunks: [start], failure: .networkConnectionLost)])
        let reply = try await send()
        XCTAssertEqual(reply.error?["code"] as? String, "PROXY_ERROR")
        XCTAssertEqual(called, ["FIRST"])
    }

    func testACancelledRequestDoesNotUseIt() async throws {
        try await start(backup: second)
        StubUpstream.script(["FIRST": .init(hold: true), "SECOND": Self.claude("unwanted")])
        try await harness.start(Self.ask, providerId: "anthropic", url: Self.messages)
        try await StubUpstream.waitForRequests(1)
        harness.handler.pageDidChange()
        try await StubUpstream.waitForStops(1)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(called, ["FIRST"])
        XCTAssertEqual(wallet.requestLogs.first?.statusCode, 499)
        XCTAssertEqual(wallet.requestLogs.first?.credentialId, first.id)
    }

    /// Cancelled while the backup works: that is the call the provider bills.
    func testARequestCancelledInTheBackupIsLoggedAsTheBackups() async throws {
        try await start(backup: openAI)
        StubUpstream.script(["FIRST": Self.refusal(500), "OPENAI": .init(hold: true)])
        try await harness.start(Self.ask, providerId: "anthropic", url: Self.messages)
        try await StubUpstream.waitForRequests(2)
        harness.handler.pageDidChange()
        try await StubUpstream.waitForStops(2)
        try await Task.sleep(for: .milliseconds(200))
        let entry = try XCTUnwrap(wallet.requestLogs.first)
        XCTAssertEqual(entry.statusCode, 499)
        XCTAssertEqual(entry.actualProviderId, "openai")
        XCTAssertEqual(wallet.requestLogs.count, 1)
    }

    func testADeletedKeyIsLeftOut() async throws {
        try await start(backup: second)
        try wallet.removeCredential(try XCTUnwrap(wallet.credentials.first { $0.label == "SECOND" }))
        XCTAssertNotNil(wallet.groups.first { $0.id == group.id }?.backup, "kept, so the group can show that it is gone")
        StubUpstream.script(["FIRST": Self.refusal(429)])
        let reply = try await send()
        XCTAssertEqual(reply.status, 429)
        XCTAssertEqual(called, ["FIRST"])
    }

    func testASetupTokenNeverHasOne() async throws {
        try await start(backup: second, own: "TOKEN")
        StubUpstream.script(["TOKEN": Self.refusal(429), "SECOND": Self.claude("unwanted")])
        let reply = try await send()
        XCTAssertEqual(reply.status, 429)
        XCTAssertEqual(called, ["TOKEN"])
    }

    func testTheStoreRefusesWhatCannotWork() async throws {
        try await start(backup: nil)
        let keys = Dictionary(uniqueKeysWithValues: wallet.credentials.map { ($0.label, $0) })
        func refusal(_ backup: GroupBackup, id: String? = nil) -> String? {
            do { try wallet.updateGroup(id: id ?? group.id, backup: .some(backup)); return nil } catch { return error.localizedDescription }
        }
        XCTAssertEqual(refusal(.init(providerId: "anthropic", credentialId: keys["TOKEN"]!.id)), "A backup has to be an API key")
        XCTAssertEqual(refusal(.init(providerId: "openai", credentialId: keys["SECOND"]!.id)), "Backup key does not match its provider")
        XCTAssertEqual(refusal(.init(providerId: "openai", credentialId: "gone")), "Backup key not found")
        XCTAssertEqual(refusal(.init(providerId: "nope")), "Invalid backup provider")
        XCTAssertEqual(refusal(.init(providerId: "openai"), id: defaultGroupId), "The default group has no key of its own, so it can't have a backup")
        XCTAssertNil(refusal(.init(providerId: "openai", model: " gpt-5.5 ")))
        XCTAssertEqual(wallet.groups.first { $0.id == group.id }?.backup, GroupBackup(providerId: "openai", model: "gpt-5.5"))
        // Another edit keeps it; nil removes it.
        XCTAssertNotNil(try wallet.updateGroup(id: group.id, name: "Renamed").backup)
        XCTAssertNil(try wallet.updateGroup(id: group.id, backup: .some(nil)).backup)
    }

    // MARK: - Another provider

    func testAnotherProviderGetsTheAppsOwnRequestTranslated() async throws {
        try await start(backup: openAI, model: "claude-opus-4-1")
        StubUpstream.script([
            "FIRST": Self.refusal(529),
            "OPENAI": .init(chunks: [Data(#"{"id":"c","object":"chat.completion","model":"gpt-5.5","choices":[{"index":0,"message":{"role":"assistant","content":"from GPT"},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2}}"#.utf8)]),
        ])
        let reply = try await send()
        XCTAssertEqual(reply.status, 200)
        XCTAssertTrue(reply.text.contains(#""type":"message""#) && reply.text.contains("from GPT"), reply.text)
        let sent = try XCTUnwrap(StubUpstream.requests.last)
        XCTAssertEqual(sent.url?.absoluteString, "https://api.openai.com/v1/chat/completions")
        XCTAssertFalse("\(sent.allHTTPHeaderFields ?? [:])".contains("sk-ant"))
        XCTAssertNil(sent.value(forHTTPHeaderField: "anthropic-version"))
        let body = try XCTUnwrap(try JSONSerialization.jsonObject(with: try XCTUnwrap(StubUpstream.bodies.last)) as? [String: Any])
        XCTAssertEqual(body["model"] as? String, "gpt-5.5")
        let entry = try XCTUnwrap(wallet.requestLogs.first)
        XCTAssertEqual([entry.providerId, entry.actualProviderId, entry.model, entry.actualModel], ["anthropic", "openai", "claude-sonnet-4-6", "gpt-5.5"])
        XCTAssertEqual([entry.inputTokens, entry.outputTokens], [7, 2])
    }

    /// Another key of the same provider answers with the group's model.
    func testAnotherKeyOfTheProviderUsesTheGroupsModel() async throws {
        try await start(backup: second, model: "claude-opus-4-1")
        StubUpstream.script(["FIRST": Self.refusal(529), "SECOND": Self.claude("ok")])
        _ = try await send()
        let models = try StubUpstream.bodies.map { try XCTUnwrap(try JSONSerialization.jsonObject(with: $0) as? [String: Any])["model"] as? String }
        XCTAssertEqual(models, ["claude-opus-4-1", "claude-opus-4-1"])
        XCTAssertEqual(wallet.requestLogs.first?.actualModel, "claude-opus-4-1")
    }

    func testARequestItCannotTakeGetsTheFirstError() async throws {
        try await start(backup: openAI)
        StubUpstream.script(["FIRST": Self.refusal(500)])
        let reply = try await send(url: Self.messages + "/count_tokens")
        XCTAssertEqual(reply.status, 500)
        XCTAssertEqual(called, ["FIRST"])
    }

    // MARK: - Limits

    /// The first key at its limit, and a clock to move.
    private func limited(_ headers: [String: String]) async throws -> (TimeInterval) -> Void {
        try await start(backup: second)
        StubUpstream.script(["FIRST": Self.refusal(429, headers), "SECOND": Self.claude("ok")])
        let keys = wallet.limitedKeys
        let now = Date()
        keys.now = { now }
        addTeardownBlock { @MainActor in keys.now = Date.init; keys.clear() }
        _ = try await send()
        StubUpstream.forget()
        return { seconds in keys.now = { now.addingTimeInterval(seconds) } }
    }

    func testALimitedKeyIsLeftAloneAsLongAsAsked() async throws {
        let at = try await limited(["Retry-After": "600"])
        at(599)
        _ = try await send()
        XCTAssertEqual(called, ["SECOND"])
        XCTAssertEqual(wallet.requestLogs.first?.backupFor, BackupReason(credentialId: first.id, status: 429))
        // Another model has a limit of its own.
        _ = try await send(Self.ask.replacingOccurrences(of: "claude-sonnet-4-6", with: "claude-haiku-4-5"))
        XCTAssertEqual(called, ["SECOND", "FIRST", "SECOND"])
        at(600)
        _ = try await send()
        XCTAssertEqual(called, ["SECOND", "FIRST", "SECOND", "FIRST", "SECOND"])
    }

    func testALimitWithoutATimeIsAMinute() async throws {
        let at = try await limited([:])
        at(59)
        _ = try await send()
        at(60)
        _ = try await send()
        XCTAssertEqual(called, ["SECOND", "FIRST", "SECOND"])
    }

    func testALimitedKeyIsAskedWhenTheBackupFails() async throws {
        _ = try await limited(["Retry-After": "600"])
        StubUpstream.script(["SECOND": Self.refusal(500)])
        let reply = try await send()
        XCTAssertEqual(reply.status, 429)
        XCTAssertEqual(called, ["SECOND", "FIRST"])
    }

    func testEditingTheGroupForgetsTheLimit() async throws {
        _ = try await limited(["Retry-After": "600"])
        try wallet.updateGroup(id: group.id, name: "Renamed")
        _ = try await send()
        XCTAssertEqual(called, ["FIRST", "SECOND"])
    }

    func testARequestCountsOnceAndAFullAppContactsNobody() async throws {
        try await start(backup: second)
        wallet.setAllowance(TokenAllowance(origin: BridgeHarness.origin, totalLimit: 100, providerLimits: nil))
        StubUpstream.script(["FIRST": Self.refusal(503), "SECOND": Self.claude("ok")])
        _ = try await send()
        XCTAssertEqual(wallet.tokenUsage(for: BridgeHarness.origin), 8)
        StubUpstream.script(["SECOND": Self.claude("ok", input: 90, output: 10)])
        _ = try await send()
        StubUpstream.forget()
        let reply = try await send()
        XCTAssertEqual(reply.error?["code"] as? String, "QUOTA_EXCEEDED")
        XCTAssertEqual(called, [])
    }
}
