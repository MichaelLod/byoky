import XCTest
@testable import Byoky

/// What becomes of the Claude setup tokens that 1.2.0 stored, against
/// `WalletStore.shared` and the simulator keychain (openspec
/// drop-claude-subscription). The routing rule itself is in
/// RoutingResolverTests and BackupRuleTests, from the shared vectors.
@MainActor
final class SetupTokenTests: XCTestCase {
    private let password = "correct horse battery staple 42"
    private var wallet: WalletStore { .shared }
    private var keychain: KeychainService { .shared }

    private struct WriteFailed: Error {}

    override func setUp() async throws {
        try XCTSkipUnless(wallet.status == .uninitialized, "needs a simulator without a wallet")
        try wallet.createPassword(password)
    }

    override func tearDown() async throws {
        keychain.fault = nil
        await wallet.resetWallet().value
    }

    /// Lock, put what 1.2.0 stored in the keychain, byte for byte its JSON,
    /// and unlock as after the update: a setup token that a group and an app
    /// use, then an Anthropic and an OpenAI key.
    private func openWalletOf1_2_0(token: String? = nil, unlock: Bool = true) throws {
        wallet.lock()
        let salt = try keychain.load(key: "master_salt")
        let key = try XCTUnwrap(CryptoService.shared.deriveKey(password: password, salt: salt))
        func store(_ name: String, _ json: String) throws { try keychain.save(key: name, data: Data(json.utf8)) }
        func secret(_ id: String, _ plaintext: String) throws {
            try keychain.saveString(key: "key_\(id)", value: "v2:" + (try CryptoService.shared.encrypt(plaintext: plaintext, key: key)))
        }
        try store("credentials", """
            [{"id":"T1","providerId":"anthropic","label":"Claude Max","authMethod":"oauth","createdAt":781000000},
             {"id":"A1","providerId":"anthropic","label":"Old key","authMethod":"api_key","createdAt":781000001.5},
             {"id":"O1","providerId":"openai","label":"OpenAI","authMethod":"api_key","createdAt":781000002}]
            """)
        if let token {
            try keychain.saveString(key: "key_T1", value: token)
        } else {
            try secret("T1", "sk-ant-oat01-not-a-real-token")
        }
        try secret("A1", "sk-ant-api03-old")
        try secret("O1", "sk-openai")
        try store("groups", """
            [{"id":"default","name":"Default","providerId":"","createdAt":781000000},
             {"id":"G1","name":"Plan","providerId":"anthropic","credentialId":"T1","createdAt":781000003,
              "backup":{"providerId":"openai","credentialId":"O1","model":"gpt-5.5"}},
             {"id":"G2","name":"Work","providerId":"openai","credentialId":"O1","createdAt":781000004,
              "backup":{"providerId":"anthropic","credentialId":"T1"}}]
            """)
        try store("requestLog", """
            [{"id":"L1","appOrigin":"https://app.example","providerId":"anthropic","method":"POST",
              "url":"https://api.anthropic.com/v1/messages","statusCode":200,"timestamp":781000005,
              "inputTokens":7,"outputTokens":3,"credentialId":"T1","covered":"subscription"}]
            """)
        if unlock { try wallet.unlock(password: password) }
    }

    /// Overwrite the stored key of `id`, as an earlier version would have it.
    private func storeSecret(_ plaintext: String, for id: String, password: String? = nil) throws {
        let key = try XCTUnwrap(CryptoService.shared.deriveKey(password: password ?? self.password, salt: try keychain.load(key: "master_salt")))
        try keychain.saveString(key: "key_\(id)", value: "v2:" + (try CryptoService.shared.encrypt(plaintext: plaintext, key: key)))
    }

    private func credential(_ id: String) throws -> Credential { try XCTUnwrap(wallet.credentials.first { $0.id == id }) }
    private func group(_ id: String) throws -> Group { try XCTUnwrap(wallet.groups.first { $0.id == id }) }

    // MARK: - The update

    func testTheFirstUnlockDeletesTheTokenAndKeepsItsEntry() throws {
        try openWalletOf1_2_0(unlock: false)
        XCTAssertTrue(try keychain.exists(key: "key_T1"))

        for unlock in ["first", "second"] {
            if unlock == "second" { wallet.lock() }
            try wallet.unlock(password: password)
            XCTAssertFalse(try keychain.exists(key: "key_T1"), unlock)
            XCTAssertEqual(wallet.credentials.map(\.id), ["T1", "A1", "O1"], unlock)
            XCTAssertTrue(try credential("T1").isRetired, unlock)
            XCTAssertThrowsError(try wallet.decryptKey(for: credential("T1")), unlock)
            // Its groups stay on it, or they would use the other keys.
            XCTAssertEqual(try group("G1").credentialId, "T1", unlock)
            XCTAssertEqual(try group("G2").backup?.credentialId, "T1", unlock)
            // Everything else is as it was, the history too.
            XCTAssertEqual(try wallet.decryptKey(for: credential("A1")), "sk-ant-api03-old", unlock)
            XCTAssertEqual(try wallet.decryptKey(for: credential("O1")), "sk-openai", unlock)
            XCTAssertEqual(wallet.requestLogs.first?.covered, .subscription, unlock)
            XCTAssertEqual(CostSum(wallet.requestLogs).text, "subscription", unlock)
        }
    }

    /// Also for a token from before v2 encryption, which unlocking would
    /// otherwise convert.
    func testATokenThatCannotBeDeletedIsTriedAgain() throws {
        for token in [nil, "stored-before-v2"] {
            try openWalletOf1_2_0(token: token, unlock: false)
            keychain.fault = { if $0 == "key_T1" { throw WriteFailed() } }
            try wallet.unlock(password: password)
            XCTAssertEqual(wallet.status, .unlocked)
            XCTAssertEqual(wallet.credentials.count, 3)
            XCTAssertTrue(try keychain.exists(key: "key_T1"))
            // Still there, but nothing can read it.
            XCTAssertThrowsError(try wallet.decryptKey(for: credential("T1")))

            wallet.lock()
            keychain.fault = nil
            try wallet.unlock(password: password)
            XCTAssertFalse(try keychain.exists(key: "key_T1"))
            XCTAssertTrue(try credential("T1").isRetired)
        }
    }

    /// 1.2.0 took one in the API key field too.
    func testATokenStoredAsAnAPIKeyBecomesAnEntryToo() throws {
        try openWalletOf1_2_0(unlock: false)
        try storeSecret("sk-ant-oat01-saved-as-a-key", for: "A1")
        keychain.fault = { if $0 == "credentials" { throw WriteFailed() } }
        try wallet.unlock(password: password)
        // Not stored yet what it is, but known.
        XCTAssertEqual(wallet.credentials.filter(\.isRetired).map(\.id), ["T1", "A1"])
        XCTAssertFalse(try keychain.exists(key: "key_T1"))
        XCTAssertTrue(try keychain.exists(key: "key_A1"))

        keychain.fault = nil
        for unlock in ["second", "third"] {
            wallet.lock()
            try wallet.unlock(password: password)
            XCTAssertEqual(wallet.credentials.filter(\.isRetired).map(\.id), ["T1", "A1"], unlock)
            XCTAssertFalse(try keychain.exists(key: "key_A1"), unlock)
            XCTAssertEqual(try wallet.decryptKey(for: credential("O1")), "sk-openai", unlock)
        }
        try wallet.addCredential(providerId: "anthropic", label: "New", apiKey: "sk-ant-api03-new")
        XCTAssertEqual(wallet.credentials.map(\.label), ["New", "OpenAI"])
    }

    // MARK: - Adding a key

    func testNoSetupTokenCanBeAdded() throws {
        for (provider, key) in [("anthropic", "sk-ant-oat01-x"), ("anthropic", " \nsk-ant-oat01-x"), ("openai", "sk-ant-oat02-x")] {
            XCTAssertThrowsError(try wallet.addCredential(providerId: provider, label: "Plan", apiKey: key)) { error in
                XCTAssertEqual(error.localizedDescription, "This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Use an API key from platform.claude.com.")
            }
        }
        XCTAssertTrue(wallet.credentials.isEmpty)
        try wallet.addCredential(providerId: "anthropic", label: "Key", apiKey: "sk-ant-api03-x")
        XCTAssertEqual(wallet.credentials.count, 1)
    }

    /// In its groups and in the list: an app without a group uses its
    /// provider's first key, and an older one mustn't get ahead of it.
    func testAnAnthropicKeyTakesThePlaceOfTheEntry() throws {
        try openWalletOf1_2_0()
        try wallet.addCredential(providerId: "anthropic", label: "New", apiKey: "sk-ant-api03-new")

        for unlock in ["now", "after an unlock"] {
            if unlock != "now" {
                wallet.lock()
                try wallet.unlock(password: password)
            }
            XCTAssertEqual(wallet.credentials.map(\.label), ["New", "Old key", "OpenAI"], unlock)
            let new = wallet.credentials[0]
            XCTAssertFalse(new.isRetired, unlock)
            XCTAssertEqual(try group("G1").credentialId, new.id, unlock)
            XCTAssertEqual(try group("G1").backup, GroupBackup(providerId: "openai", credentialId: "O1", model: "gpt-5.5"), unlock)
            XCTAssertEqual(try group("G2").credentialId, "O1", unlock)
            XCTAssertEqual(try group("G2").backup, GroupBackup(providerId: "anthropic", credentialId: new.id), unlock)
            XCTAssertEqual(RoutingResolver.canServe(providerId: "anthropic", group: nil, credentials: wallet.credentials)?.id, new.id, unlock)
        }
    }

    func testAnotherProvidersKeyChangesNothing() throws {
        try openWalletOf1_2_0()
        let groups = wallet.groups
        try wallet.addCredential(providerId: "gemini", label: "Gemini", apiKey: "AIza-x")
        XCTAssertEqual(wallet.credentials.map(\.label), ["Claude Max", "Old key", "OpenAI", "Gemini"])
        XCTAssertEqual(wallet.groups, groups)
    }

    func testTheKeyIsAddedWhenTheGroupsCannotBeMoved() throws {
        try openWalletOf1_2_0()
        let groups = wallet.groups
        keychain.fault = { if $0 == "groups" { throw WriteFailed() } }
        try wallet.addCredential(providerId: "anthropic", label: "New", apiKey: "sk-ant-api03-new")
        keychain.fault = nil
        XCTAssertEqual(wallet.credentials.map(\.label), ["New", "Claude Max", "Old key", "OpenAI"])
        XCTAssertEqual(wallet.groups, groups)

        // The next one finishes it.
        try wallet.addCredential(providerId: "anthropic", label: "Newer", apiKey: "sk-ant-api03-newer")
        XCTAssertEqual(wallet.credentials.map(\.label), ["New", "Newer", "Old key", "OpenAI"])
        XCTAssertEqual(try group("G1").credentialId, wallet.credentials[1].id)
    }

    // MARK: - Groups and the entry itself

    func testAGroupMayStayOnAnEntryButNoneIsMovedToOne() throws {
        try openWalletOf1_2_0()
        func refusal(_ change: () throws -> Void) -> String? {
            do { try change(); return nil } catch { return error.localizedDescription }
        }
        let retired = "Claude setup tokens are no longer supported. Pick an API key."
        XCTAssertEqual(refusal { try wallet.createGroup(name: "New", providerId: "anthropic", credentialId: "T1") }, retired)
        let work = try wallet.createGroup(name: "New", providerId: "anthropic", credentialId: "A1")
        XCTAssertEqual(refusal { try wallet.updateGroup(id: work.id, credentialId: .some("T1")) }, retired)
        XCTAssertEqual(refusal { try wallet.updateGroup(id: work.id, backup: .some(GroupBackup(providerId: "anthropic", credentialId: "T1"))) },
                       "A backup has to be an API key")
        XCTAssertNil(refusal { try wallet.updateGroup(id: "G1", name: "Renamed", providerId: "anthropic", credentialId: .some("T1")) })
        XCTAssertEqual(try group("G1").credentialId, "T1")
    }

    func testDeletingTheEntryWorksLikeDeletingAKey() throws {
        try openWalletOf1_2_0()
        try wallet.removeCredential(credential("T1"))
        XCTAssertEqual(wallet.credentials.map(\.id), ["A1", "O1"])
        XCTAssertNil(try group("G1").credentialId)
        XCTAssertEqual(RoutingResolver.canServe(providerId: "anthropic", group: try group("G1"), credentials: wallet.credentials)?.id, "A1")
    }

    // MARK: - Backup files

    func testAnExportLeavesTheEntryOut() async throws {
        try openWalletOf1_2_0()
        let file = try await wallet.exportBackup(masterPassword: password, exportPassword: "pw")
        let contents = try BackupFile.open(file, password: "pw")
        XCTAssertEqual(contents.entries.map(\.label), ["Old key", "OpenAI"])
        XCTAssertEqual(contents.setupTokenCount, 0)

        // One stored as an API key too, before an unlock has seen it.
        try storeSecret("sk-ant-oat01-saved-as-a-key", for: "A1")
        let second = try await wallet.exportBackup(masterPassword: password, exportPassword: "pw")
        let secondContents = try BackupFile.open(second, password: "pw")
        XCTAssertEqual(secondContents.entries.map(\.label), ["OpenAI"])
        XCTAssertEqual(secondContents.setupTokenCount, 0)
    }

    /// Automatic routing takes a provider's newest key: one from a file must
    /// not get the token's apps, however new it is.
    func testAnImportedKeyDoesNotTakeOverTheTokensApps() async throws {
        try openWalletOf1_2_0()
        try wallet.removeCredential(credential("A1"))
        try wallet.removeCredential(credential("O1"))
        func isRefused() -> Bool {
            RoutingResolver.resolve(requestedProviderId: "openai", requestedModel: "gpt-5.5", group: nil, credentials: wallet.credentials) == nil
                && RoutingResolver.isRetired(requestedProviderId: "openai", group: nil, credentials: wallet.credentials)
        }
        XCTAssertTrue(isRefused())

        let old = Date(timeIntervalSinceReferenceDate: 700_000_000)
        let file = try BackupFile.export([
            BackupFile.Entry(providerId: "anthropic", label: "Newer", createdAt: Date(timeIntervalSinceReferenceDate: 782_000_000), baseUrl: nil, secret: "sk-ant-api03-a"),
            BackupFile.Entry(providerId: "anthropic", label: "Older", createdAt: old, baseUrl: nil, secret: "sk-ant-api03-b"),
            BackupFile.Entry(providerId: "gemini", label: "Gemini", createdAt: Date(timeIntervalSinceReferenceDate: 782_000_000), baseUrl: nil, secret: "AIza-c"),
        ], password: "pw")
        _ = try wallet.commitBackupImport(try await wallet.prepareBackupImport(contents: file, password: "pw"))
        XCTAssertEqual(wallet.credentials.map(\.label), ["Claude Max", "Newer", "Older", "Gemini"])
        XCTAssertTrue(isRefused())
        XCTAssertLessThan(wallet.credentials[1].createdAt, try credential("T1").createdAt)
        XCTAssertEqual(wallet.credentials[2].createdAt.timeIntervalSinceReferenceDate, old.timeIntervalSinceReferenceDate, accuracy: 0.001)
        XCTAssertEqual(wallet.credentials[3].createdAt.timeIntervalSinceReferenceDate, 782_000_000, accuracy: 0.001)

        // The user's own decision: the entry goes, and the app gets a key.
        try wallet.removeCredential(credential("T1"))
        XCTAssertEqual(RoutingResolver.canServe(providerId: "openai", group: nil, credentials: wallet.credentials)?.label, "Newer")
    }

    func testAnImportLeavesTokensOutAndReplacesNoEntry() async throws {
        try openWalletOf1_2_0()
        let groups = wallet.groups
        let preview = try await wallet.prepareBackupImport(contents: BackupFixture.fileContents, password: BackupFixture.password)
        XCTAssertEqual(preview.toAdd.map(\.label), ["Anthropic work", "OpenAI", "Azure (Contoso)", "Ollama"])
        XCTAssertEqual(preview.setupTokens, 1)
        let summary = try wallet.commitBackupImport(preview)
        XCTAssertEqual(summary, .init(added: 4, duplicates: 0, unsupported: 1, setupTokens: 1))
        XCTAssertEqual(wallet.credentials.prefix(3).map(\.id), ["T1", "A1", "O1"])
        XCTAssertEqual(wallet.credentials.filter(\.isRetired).count, 1)
        XCTAssertEqual(wallet.groups, groups)
    }

    // MARK: - An app that used the token

    /// It gets no answer and the reason, whatever other keys there are and
    /// whatever its group's backup, until the user adds an API key.
    func testItsAppIsRefusedUntilAnAPIKeyIsAdded() async throws {
        await wallet.resetWallet().value
        let h = try await BridgeHarness.make(self, password: password)
        try wallet.addCredential(providerId: "anthropic", label: "TOKEN", apiKey: "stands in for the token")
        try wallet.addCredential(providerId: "anthropic", label: "OLD", apiKey: "sk-ant-api03-OLD")
        // As 1.2.0 stored it; the harness knows its wallet's password only at first.
        wallet.credentials = wallet.credentials.map {
            $0.label == "TOKEN" ? Credential(id: "T1", providerId: "anthropic", label: "TOKEN", authMethod: .oauth, createdAt: $0.createdAt) : $0
        }
        let openAI = try XCTUnwrap(wallet.credentials.first { $0.providerId == "openai" })
        wallet.groups.append(Group(id: "G1", name: "Plan", providerId: "anthropic", credentialId: "T1",
                                   backup: GroupBackup(providerId: "openai", credentialId: openAI.id, model: "gpt-5.5"), createdAt: Date()))
        StubUpstream.script(.init(chunks: [Data(#"{"id":"m","type":"message","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}"#.utf8)]))
        func ask() async throws -> [[String: Any]] {
            try await h.proxy(providerId: "anthropic", url: "https://api.anthropic.com/v1/messages",
                              body: #"{"model":"claude-sonnet-4-6","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}"#)
        }

        for groupId in ["default", "G1"] {
            try wallet.setAppGroup(origin: BridgeHarness.origin, groupId: groupId)
            let reply = try await ask()
            XCTAssertEqual(reply.last?["status"] as? Int, 403, groupId)
            let error = try XCTUnwrap(reply.last?["error"] as? [String: Any], groupId)
            XCTAssertEqual(error["code"] as? String, "PROVIDER_UNAVAILABLE", groupId)
            XCTAssertEqual(error["message"] as? String, "This app used a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Add an Anthropic API key to your wallet.", groupId)
        }
        XCTAssertTrue(StubUpstream.requests.isEmpty)
        XCTAssertTrue(wallet.requestLogs.isEmpty)

        try wallet.addCredential(providerId: "anthropic", label: "NEW", apiKey: "sk-ant-api03-NEW")
        for groupId in ["default", "G1"] {
            try wallet.setAppGroup(origin: BridgeHarness.origin, groupId: groupId)
            _ = try await ask()
        }
        XCTAssertEqual(StubUpstream.requests.map(StubUpstream.key(of:)), ["NEW", "NEW"])
        XCTAssertEqual(StubUpstream.requests.first?.value(forHTTPHeaderField: "x-api-key"), "sk-ant-api03-NEW")

        // One stored as an API key, before an unlock has seen it.
        let new = try XCTUnwrap(wallet.credentials.first { $0.label == "NEW" })
        try storeSecret("sk-ant-oat01-saved-as-a-key", for: new.id)
        let reply = try await ask()
        XCTAssertEqual((reply.last?["error"] as? [String: Any])?["message"] as? String, RoutingResolver.retiredMessage)
        XCTAssertEqual(reply.last?["status"] as? Int, 403)
        XCTAssertEqual(StubUpstream.requests.count, 2)
    }
}
