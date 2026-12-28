import XCTest
@testable import Byoky

/// A key and model of its own for an app: the rules of the extension's
/// `app-answer.ts`, and what the wallet stores then (openspec
/// choose-key-on-approval). Against `WalletStore.shared` and the simulator
/// keychain.
@MainActor
final class AppAnswerTests: XCTestCase {
    private let app = "https://app.example"
    private let other = "https://other.example"

    private var wallet: WalletStore { .shared }
    private var keychain: KeychainService { .shared }

    private struct WriteFailed: Error {}

    override func setUp() async throws {
        try XCTSkipUnless(wallet.status == .uninitialized, "needs a simulator without a wallet")
        try wallet.createPassword("correct horse battery staple 42")
        for (provider, label) in [("anthropic", "A1"), ("anthropic", "A2"), ("openai", "O1"), ("openai", "O2"), ("ollama", "Mac"), ("ollama", "NAS"), ("lm_studio", "Studio")] {
            try wallet.addCredential(providerId: provider, label: label, apiKey: "sk-not-a-real-key-\(label)")
        }
    }

    override func tearDown() async throws {
        keychain.fault = nil
        await wallet.resetWallet().value
    }

    private func key(_ label: String) -> Credential { wallet.credentials.first { $0.label == label }! }
    private func backup(_ label: String, model: String? = nil) -> GroupBackup {
        GroupBackup(providerId: key(label).providerId, credentialId: key(label).id, model: model)
    }

    /// The app in a group of its own on O1 and gpt-5.5.
    private func startInOwnGroup(backup: GroupBackup) throws {
        let group = try wallet.createGroup(name: "app.example", providerId: "openai", credentialId: key("O1").id, model: "gpt-5.5", backup: backup)
        try wallet.setAppGroup(origin: app, groupId: group.id)
    }

    private func pick(_ label: String, _ model: String? = nil) throws {
        try wallet.answerWithKey(origin: app, credentialId: key(label).id, model: model)
    }

    private var made: [Group] { wallet.groups.filter { $0.id != defaultGroupId } }
    private var current: Group { wallet.groupForOrigin(app)! }

    /// What the next start of the app reads.
    private func stored() throws -> (groups: [Group], appGroups: AppGroups) {
        (try keychain.loadCodable(key: "groups", as: [Group].self), (try? keychain.loadCodable(key: "appGroups", as: AppGroups.self)) ?? [:])
    }

    /// What the form says about the backup.
    private func note(_ label: String) -> String? {
        let own = AppAnswer.ownGroup(of: app, groups: wallet.groups, appGroups: wallet.appGroups)
        return AppAnswer.backupNote(own: own, key: key(label), credentials: wallet.credentials)
    }

    // MARK: - The app's group

    func testAPickMakesAGroupNamedAfterTheApp() throws {
        try pick("O1", " gpt-5.5 ")
        XCTAssertEqual(made.count, 1)
        XCTAssertEqual([current.name, current.providerId, current.credentialId, current.model], ["app.example", "openai", key("O1").id, "gpt-5.5"])
        XCTAssertNil(current.backup)
        XCTAssertEqual(try stored().groups, wallet.groups)
        XCTAssertEqual(try stored().appGroups, [app: current.id])
    }

    func testChoosingAgainChangesThatGroup() throws {
        try pick("O1", "gpt-5.5")
        let first = current
        try pick("A1")
        XCTAssertEqual(made.map(\.id), [first.id])
        XCTAssertEqual([current.name, current.providerId, current.credentialId, current.model], ["app.example", "anthropic", key("A1").id, nil])
        XCTAssertEqual(try stored().groups, wallet.groups)
    }

    func testAGroupThatIsNotItsOwnIsLeftAlone() throws {
        for (what, name, apps) in [
            ("shared", "app.example", [app, other]),
            ("another name", "Work", [app]),
            ("not in it", "app.example", []),
        ] {
            let group = try wallet.createGroup(name: name, providerId: "openai", credentialId: key("O1").id, model: "gpt-5.5")
            for origin in apps { try wallet.setAppGroup(origin: origin, groupId: group.id) }
            try pick("A1")
            XCTAssertEqual(made.first, group, what)
            XCTAssertEqual(made.map(\.name), [name, name == "Work" ? "app.example" : "app.example 2"], what)
            XCTAssertEqual(current.id, made.last?.id, what)
            // And that one is its own from now on.
            try pick("O2", "gpt-5.5")
            XCTAssertEqual(made.count, 2, what)
            XCTAssertEqual(current.credentialId, key("O2").id, what)
            for group in made { try wallet.deleteGroup(id: group.id) }
        }
    }

    func testATakenNameGetsTheNextNumber() throws {
        try wallet.createGroup(name: "App.Example", providerId: "openai")
        try wallet.createGroup(name: "APP.example 2", providerId: "openai")
        try pick("A1")
        XCTAssertEqual(current.name, "app.example 3")
        XCTAssertEqual(AppAnswer.name(of: "http://localhost:3000"), "localhost:3000")
        XCTAssertEqual(AppAnswer.name(of: "https://" + String(repeating: "a", count: 300)).count, 180)
    }

    // MARK: - Its backup

    func testTheBackupStays() throws {
        let kept = backup("O2", model: "gpt-5.4-mini")
        try startInOwnGroup(backup: kept)
        XCTAssertEqual(note("A1"), "Backup: O2 (gpt-5.4-mini)")
        try pick("A1", "claude-opus-4-8")
        XCTAssertEqual(current.backup, kept)
        XCTAssertEqual(try stored().groups, wallet.groups)
    }

    func testABackupWithoutAModelKeepsTheOneItWentBy() throws {
        try startInOwnGroup(backup: backup("O2"))
        // Another model of the same provider: the backup goes along.
        try pick("O1", "gpt-5.4")
        XCTAssertEqual(current.backup, backup("O2"))
        XCTAssertEqual(note("A1"), "Backup: O2 (gpt-5.4)")
        try pick("A1")
        XCTAssertEqual(current.backup, backup("O2", model: "gpt-5.4"))
    }

    func testABackupThatIsThePickedKeyGoes() throws {
        try startInOwnGroup(backup: backup("A1"))
        XCTAssertNil(note("A1"))
        try pick("A1")
        XCTAssertNil(current.backup)
    }

    /// The group editor asks before a local group gets such a backup.
    func testALocalPickRemovesABackupElsewhere() throws {
        try startInOwnGroup(backup: backup("A1", model: "claude-opus-4-8"))
        XCTAssertEqual(note("Mac"), "Its backup, A1 (claude-opus-4-8), is removed, so that prompts stay on this device.")
        try pick("Mac", "llama3.3")
        XCTAssertNil(current.backup)
        XCTAssertNil(try stored().groups.last?.backup)
        // From one local server to another too: the yes was for the first.
        let cloud = backup("A1")
        try wallet.updateGroup(id: current.id, backup: .some(cloud))
        XCTAssertEqual(note("Studio"), "Its backup, A1 (Anthropic), is removed, so that prompts stay on this device.")
        // With its key deleted there is no name to give.
        try wallet.removeCredential(key("A1"))
        XCTAssertEqual(note("Studio"), "Its backup is removed, so that prompts stay on this device.")
        try pick("Studio", "gemma")
        XCTAssertNil(current.backup)
    }

    func testALocalPickKeepsALocalBackupAndOneTheUserAgreedTo() throws {
        let local = backup("Studio", model: "gemma")
        try startInOwnGroup(backup: local)
        try pick("Mac", "llama3.3")
        XCTAssertEqual(current.backup, local)
        let agreed = backup("A1", model: "claude-opus-4-8")
        try wallet.updateGroup(id: current.id, backup: .some(agreed))
        XCTAssertEqual(note("NAS"), "Backup: A1 (claude-opus-4-8)")
        try pick("NAS", "llama3.3")
        XCTAssertEqual(current.backup, agreed)
    }

    // MARK: - What can't be saved

    func testAFailedSaveChangesNothing() throws {
        let work = try wallet.createGroup(name: "Work", providerId: "openai")
        try wallet.setAppGroup(origin: app, groupId: work.id)
        let before = (groups: wallet.groups, appGroups: wallet.appGroups)
        for item in ["groups", "appGroups"] {
            keychain.fault = { if $0 == item { throw WriteFailed() } }
            XCTAssertThrowsError(try pick("A1"), item) { XCTAssertEqual($0.localizedDescription, "Your choice couldn't be saved. Try again.") }
            keychain.fault = nil
            XCTAssertEqual(wallet.groups, before.groups, item)
            XCTAssertEqual(wallet.appGroups, before.appGroups, item)
            XCTAssertEqual(try stored().groups, before.groups, item)
            XCTAssertEqual(try stored().appGroups, before.appGroups, item)
        }
        // A change of the app's own group too.
        try pick("A1")
        let own = current
        keychain.fault = { if $0 == "groups" { throw WriteFailed() } }
        XCTAssertThrowsError(try pick("O1", "gpt-5.5"))
        keychain.fault = nil
        XCTAssertEqual(current, own)
        XCTAssertEqual(try stored().groups.last, own)
    }

    func testAPickThatCannotBeIsRefused() throws {
        func refusal(_ id: String, _ model: String? = nil) -> String? {
            do { try wallet.answerWithKey(origin: app, credentialId: id, model: model) } catch { return error.localizedDescription }
            return nil
        }
        XCTAssertEqual(refusal("gone"), "Credential not found")
        XCTAssertEqual(refusal(key("O1").id, String(repeating: "m", count: 201)), "Model names have at most 200 characters")
        XCTAssertEqual(made, [])
    }

    // MARK: - The form

    func testItStartsWithWhatTheAppHas() throws {
        func draft(_ group: Group?) -> [String] {
            let draft = AppAnswerDraft(group: group, credentials: wallet.credentials)
            return [wallet.credentials.first { $0.id == draft.credentialId }?.label ?? "", draft.model]
        }
        func group(on provider: String, key: String? = nil) -> Group {
            Group(id: "g", name: "G", providerId: provider, credentialId: key, model: "m", createdAt: Date())
        }
        XCTAssertEqual(draft(wallet.groupForOrigin(app)), ["A1", ""])
        XCTAssertEqual(draft(group(on: "openai", key: key("O2").id)), ["O2", "m"])
        // Any key of its provider: the one that answers now.
        XCTAssertEqual(draft(group(on: "openai")), ["O1", "m"])
        XCTAssertEqual(draft(group(on: "mistral")), ["A1", ""])
    }

    func testAnotherFamilysAppNeedsAModelWhereRoutingHasNone() {
        let engine = TranslationEngine.shared
        func needsModel(_ provider: String, _ asked: [String]) -> Bool {
            AppAnswer.needsModel(provider, asked: asked, sameFamily: { engine.sameFamily(srcProviderId: $0, dstProviderId: $1) }, autoRouteModel: { engine.autoRouteModel(for: $0) })
        }
        XCTAssertTrue(needsModel("deepseek", ["anthropic"]))
        XCTAssertTrue(needsModel("deepseek", ["deepseek", "anthropic"]))
        XCTAssertFalse(needsModel("deepseek", ["deepseek"]))
        // DeepSeek speaks OpenAI's language.
        XCTAssertFalse(needsModel("deepseek", ["openai"]))
        XCTAssertFalse(needsModel("openai", ["anthropic"]))
        XCTAssertFalse(needsModel("deepseek", []))
    }

    /// Everything the app asked for counts, also what no key served.
    func testASessionKnowsWhatTheAppAskedFor() throws {
        try wallet.upsertSession(appOrigin: app, providers: ["openai"], requested: ["openai", "cohere"])
        XCTAssertEqual(wallet.sessions.last?.providers, ["openai"])
        XCTAssertEqual(wallet.sessions.last?.asked, ["openai", "cohere"])
        try wallet.upsertSession(appOrigin: app, providers: ["anthropic"], requested: ["anthropic", "openai"])
        XCTAssertEqual(wallet.sessions.last?.providers, ["anthropic"])
        XCTAssertEqual(wallet.sessions.last?.asked, ["openai", "cohere", "anthropic"])
        XCTAssertEqual(try keychain.loadCodable(key: "sessions", as: [Session].self).last?.asked, ["openai", "cohere", "anthropic"])
        // As 1.2.0 stored one.
        let old = #"{"id":"1","appOrigin":"https://a.example","sessionKey":"k","providers":["gemini"],"createdAt":781000000,"expiresAt":791000000}"#
        XCTAssertEqual(try JSONDecoder().decode(Session.self, from: Data(old.utf8)).asked, ["gemini"])
    }
}

/// An open session's requests go to the picked key at once.
@MainActor
final class AppAnswerProxyTests: XCTestCase {
    func testTheNextRequestGoesToThePickedKey() async throws {
        let h = try await BridgeHarness.make(self, provider: "openai")
        try h.wallet.addCredential(providerId: "anthropic", label: "FIRST", apiKey: "sk-ant-api03-FIRST")
        try h.wallet.addCredential(providerId: "anthropic", label: "SECOND", apiKey: "sk-ant-api03-SECOND")
        func ask() async throws -> [String] {
            StubUpstream.forget()
            _ = try await h.proxy(providerId: "anthropic", url: "https://api.anthropic.com/v1/messages",
                                  body: #"{"model":"claude-sonnet-4-6","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}"#)
            let request = try XCTUnwrap(StubUpstream.requests.first)
            let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(StubUpstream.bodies.first)) as? [String: Any]
            return [request.url?.host ?? "", StubUpstream.key(of: request), body?["model"] as? String ?? ""]
        }
        func pick(_ label: String, _ model: String) throws {
            try h.wallet.answerWithKey(origin: BridgeHarness.origin, credentialId: h.wallet.credentials.first { $0.label == label }!.id, model: model)
        }
        var went = try await ask()
        XCTAssertEqual(went, ["api.anthropic.com", "FIRST", "claude-sonnet-4-6"])
        // It named no provider, so it may use all the wallet has.
        XCTAssertEqual(h.wallet.sessions.first?.asked, ["openai", "anthropic"])
        try pick("SECOND", "claude-opus-4-8")
        went = try await ask()
        XCTAssertEqual(went, ["api.anthropic.com", "SECOND", "claude-opus-4-8"])
        // Another family's, translated.
        try pick("Test", "gpt-5.5")
        went = try await ask()
        XCTAssertEqual(went, ["api.openai.com", "OPENAI", "gpt-5.5"])
        XCTAssertEqual(h.wallet.groups.count, 2)
    }
}
