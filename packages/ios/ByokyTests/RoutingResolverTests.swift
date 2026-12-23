import XCTest
@testable import Byoky

/// Routing decisions that depend on the group's pin and on Gemini's
/// URL-borne model and streaming flag. Reference: resolveRoute in
/// packages/core/src/routing.ts.
final class RoutingResolverTests: XCTestCase {

    private func credential(_ providerId: String, _ label: String) -> Credential {
        Credential.create(providerId: providerId, label: label)
    }

    private func group(_ providerId: String, pin: String? = nil, model: String? = nil) -> Group {
        Group(id: UUID().uuidString, name: "Test", providerId: providerId, credentialId: pin, model: model, createdAt: Date())
    }

    // MARK: - Pins

    func testPinnedKeyIsUsedWhenTheAppCallsTheGroupsProvider() throws {
        let first = credential("anthropic", "Key 1")
        let second = credential("anthropic", "Key 2")
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-5",
            group: group("anthropic", pin: second.id, model: "claude-opus-4-1"),
            credentials: [first, second]
        ))
        XCTAssertEqual(decision.credential.id, second.id)
        XCTAssertNil(decision.translation)
        XCTAssertEqual(decision.modelOverride, "claude-opus-4-1")
    }

    func testUnpinnedGroupUsesAnyKeyOfItsProvider() throws {
        let first = credential("anthropic", "Key 1")
        let second = credential("anthropic", "Key 2")
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: nil,
            group: group("anthropic"), credentials: [first, second]
        ))
        XCTAssertEqual(decision.credential.id, first.id)
    }

    func testStalePinResolvesToNothing() {
        let first = credential("anthropic", "Key 1")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: nil,
            group: group("anthropic", pin: "removed-key"), credentials: [first]
        ))
    }

    // MARK: - Gemini

    func testGeminiModelComesFromTheURL() {
        let url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse"
        let named = Data(#"{"model":"from-body"}"#.utf8)
        XCTAssertEqual(RoutingResolver.requestedModel(body: nil, url: url), "gemini-2.5-pro")
        // Gemini goes by the URL, whatever the body says, escaped or not.
        XCTAssertEqual(RoutingResolver.requestedModel(body: named, url: url), "gemini-2.5-pro")
        XCTAssertEqual(RoutingResolver.requestedModel(body: named, url: url.replacingOccurrences(of: ":stream", with: "%3Astream")), "gemini-2.5-pro")
        XCTAssertNil(RoutingResolver.requestedModel(body: nil, url: "https://generativelanguage.googleapis.com/v1beta/models"))
        XCTAssertNil(RoutingResolver.requestedModel(body: nil, url: "https://generativelanguage.googleapis.com/v1beta/models/:generateContent"))
        XCTAssertEqual(RoutingResolver.requestedModel(body: named, url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"), "from-body")
    }

    // R4-03: Gemini takes the model from the URL and ignores a body `model`,
    // so a group's pinned model has to go into the URL.
    func testGeminiURLNamesThePinnedModel() {
        let base = "https://generativelanguage.googleapis.com/v1beta/models/"
        XCTAssertEqual(RoutingResolver.geminiURL(base + "gemini-2.5-flash:generateContent", pinning: "gemini-3.8-flash"),
                       base + "gemini-3.8-flash:generateContent")
        XCTAssertEqual(RoutingResolver.geminiURL(base + "gemini-2.5-flash:streamGenerateContent?alt=sse", pinning: "gemini-3.8-flash"),
                       base + "gemini-3.8-flash:streamGenerateContent?alt=sse")
        XCTAssertEqual(RoutingResolver.geminiURL(base + "gemini-2.5-pro:countTokens", pinning: "tuned model"),
                       base + "tuned%20model:countTokens")
        XCTAssertNil(RoutingResolver.geminiURL(base + "text-embedding-004:embedContent", pinning: "gemini-3.8-flash"))
        XCTAssertNil(RoutingResolver.geminiURL("https://generativelanguage.googleapis.com/v1beta/models", pinning: "gemini-3.8-flash"))
        XCTAssertNil(RoutingResolver.geminiURL(base + ":generateContent", pinning: "gemini-3.8-flash"))
        // The OpenAI-compatible endpoint names the model in the body: the pin goes there.
        XCTAssertNil(RoutingResolver.geminiURL("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", pinning: "gemini-3.8-flash"))
    }

    func testGeminiStreamingIsReadFromTheURL() {
        let base = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro"
        XCTAssertTrue(RoutingResolver.isStreamingRequest(body: Data(#"{"contents":[]}"#.utf8), url: base + ":streamGenerateContent?alt=sse"))
        XCTAssertFalse(RoutingResolver.isStreamingRequest(body: Data(#"{"contents":[]}"#.utf8), url: base + ":generateContent"))
        XCTAssertTrue(RoutingResolver.isStreamingRequest(body: Data(#"{"stream":true}"#.utf8), url: "https://api.openai.com/v1/chat/completions"))
        XCTAssertFalse(RoutingResolver.isStreamingRequest(body: nil))
    }

    /// Translation and swaps rewrite the request onto the destination's chat
    /// endpoint, so only chat requests may be routed; the proxy answers
    /// anything else with ROUTING_UNSUPPORTED.
    func testOnlyChatRequestsCanBeRouted() {
        let engine = TranslationEngine.shared
        let gemini = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro"
        XCTAssertTrue(engine.isChatEndpoint(providerId: "gemini", url: gemini + ":generateContent"))
        XCTAssertTrue(engine.isChatEndpoint(providerId: "gemini", url: gemini + ":streamGenerateContent?alt=sse"))
        XCTAssertFalse(engine.isChatEndpoint(providerId: "gemini", url: gemini + ":countTokens"))
        XCTAssertTrue(engine.isChatEndpoint(providerId: "anthropic", url: "https://api.anthropic.com/v1/messages"))
        XCTAssertFalse(engine.isChatEndpoint(providerId: "anthropic", url: "https://api.anthropic.com/v1/messages/count_tokens"))
        XCTAssertTrue(engine.isChatEndpoint(providerId: "groq", url: "https://api.groq.com/openai/v1/chat/completions"))
        XCTAssertFalse(engine.isChatEndpoint(providerId: "openai", url: "https://api.openai.com/v1/embeddings"))
        XCTAssertFalse(engine.isChatEndpoint(providerId: "openai", url: "https://api.openai.com/v1/models"))
        XCTAssertFalse(engine.isChatEndpoint(providerId: "nope", url: "https://api.openai.com/v1/chat/completions"))
    }

    /// A Gemini streaming request asks the destination for a stream.
    func testGeminiStreamTranslatesToAStreamingRequest() throws {
        let engine = TranslationEngine.shared
        let ctx = try engine.buildTranslationContext(
            srcProviderId: "gemini", dstProviderId: "anthropic",
            srcModel: "gemini-2.5-flash", dstModel: "claude-sonnet-4-6",
            isStreaming: true, requestId: "r1"
        )
        let body = try engine.translateRequest(contextJson: ctx, body: #"{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}"#)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["stream"] as? Bool, true)
    }

    /// A Gemini app with only an Anthropic key gets auto-translated, using
    /// the model named in its URL.
    func testGeminiAppsAreAutoRouted() throws {
        let anthropic = credential("anthropic", "Claude")
        let url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "gemini",
            requestedModel: RoutingResolver.requestedModel(body: Data(#"{"contents":[]}"#.utf8), url: url),
            group: Group.makeDefault(),
            credentials: [anthropic]
        ))
        XCTAssertEqual(decision.credential.id, anthropic.id)
        XCTAssertEqual(decision.translation?.srcModel, "gemini-2.5-flash")
        XCTAssertEqual(decision.translation?.dstProviderId, "anthropic")
    }

    // MARK: - Pins must belong to the group's provider (F010)

    func testAPinToAnotherProvidersKeyIsNeverUsed() throws {
        let claude = credential("anthropic", "Claude")
        let openai = credential("openai", "OpenAI")
        // Cross-family: the group binds Anthropic but pins the OpenAI key.
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "gemini", requestedModel: "gemini-2.5-pro",
            group: group("anthropic", pin: openai.id, model: "claude-sonnet-4-6"), credentials: [claude, openai]
        ))
        // Same-family swap: the group binds Groq but pins the OpenAI key.
        // The swap is refused, and the app's own key doesn't stand in for
        // the group either (F002).
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "openai", requestedModel: "gpt-5.5",
            group: group("groq", pin: openai.id), credentials: [openai]
        ))
        // Direct: the group binds OpenAI but pins the Anthropic key.
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "openai", requestedModel: "gpt-5.5",
            group: group("openai", pin: claude.id), credentials: [claude, openai]
        ))
    }

    // MARK: - A group bound elsewhere never falls back to the app's key (F002)

    func testAGroupBoundToAnotherProviderNeverFallsBackToTheAppsOwnKey() throws {
        let claude = credential("anthropic", "Claude")
        let deepseek = credential("deepseek", "DeepSeek")
        let ollama = Credential.create(providerId: "ollama", label: "Local", baseUrl: "http://localhost:11434")
        // No model, and DeepSeek has no routing default.
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("deepseek"), credentials: [claude, deepseek]
        ))
        XCTAssertEqual(
            RoutingResolver.noCredentialMessage(requestedProviderId: "anthropic", userCredentialProviderIds: ["anthropic", "deepseek"], group: group("deepseek")),
            "This app's group routes it to DeepSeek, which needs a model to translate Anthropic requests. Set a model on the group."
        )
        // A local-server group without a model.
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("ollama"), credentials: [claude, ollama]
        ))
        // A local-server group whose key was deleted, cross-family and same-family.
        let local = group("ollama", model: "llama3.3")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: local, credentials: [claude]
        ))
        XCTAssertEqual(
            RoutingResolver.noCredentialMessage(requestedProviderId: "anthropic", userCredentialProviderIds: ["anthropic"], group: local),
            "No API key for Ollama (local) found. Add one to your wallet, or assign this app to a provider you already have a key for."
        )
        XCTAssertEqual(
            RoutingResolver.noCredentialMessage(requestedProviderId: "anthropic", userCredentialProviderIds: ["openai", "gemini"], group: nil),
            "No API key for Anthropic found. You have keys for: OpenAI, Google Gemini. Add one, or assign this app to one of those providers."
        )
        let openai = credential("openai", "OpenAI")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "openai", requestedModel: "gpt-5.5",
            group: local, credentials: [openai]
        ))
        XCTAssertNil(RoutingResolver.canServe(providerId: "openai", group: local, credentials: [openai]))
        // A stale pin.
        let gemini = credential("gemini", "Gemini")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("gemini", pin: "removed"), credentials: [claude, gemini]
        ))
        // The default group binds nothing: the app's own key serves it.
        XCTAssertEqual(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: Group.makeDefault(), credentials: [claude]
        )?.credential.id, claude.id)
    }

    // MARK: - Requests that name no model are routed too (F041)

    /// A GET or a multipart upload names no model. The group still routes
    /// it (the proxy then refuses it as not a chat request), as core does;
    /// it doesn't go out on the key the group routes this app away from.
    func testARequestWithoutAModelIsRoutedByItsGroup() throws {
        let claude = credential("anthropic", "Claude")
        let openai = credential("openai", "OpenAI")
        let routed = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "openai", requestedModel: nil,
            group: group("anthropic", model: "claude-sonnet-4-6"), credentials: [claude, openai]
        ))
        XCTAssertEqual(routed.credential.id, claude.id)
        XCTAssertEqual(routed.translation?.dstProviderId, "anthropic")
        XCTAssertEqual(routed.translation?.srcModel, "")
        // Auto-routing doesn't depend on the model either.
        let auto = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: nil, group: nil, credentials: [openai]
        ))
        XCTAssertEqual(auto.credential.id, openai.id)
        XCTAssertEqual(auto.translation?.dstModel, "gpt-5.5")
    }

    // MARK: - Routing models from core (F015, F099, F100)

    func testAutoRoutingUsesCoresModel() throws {
        let openai = credential("openai", "OpenAI")
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: Group.makeDefault(), credentials: [openai]
        ))
        XCTAssertEqual(decision.translation?.dstModel, "gpt-5.5")
        XCTAssertEqual(TranslationEngine.shared.autoRouteModel(for: "openrouter"), "openai/gpt-5.5")
    }

    func testAutoRoutingSkipsProvidersCoreNamesNoModelFor() throws {
        let deepseek = credential("deepseek", "DeepSeek")
        let ollama = Credential.create(providerId: "ollama", label: "Local", baseUrl: "http://localhost:11434")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: nil, credentials: [deepseek, ollama]
        ))
        let openai = credential("openai", "OpenAI")
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: nil, credentials: [deepseek, ollama, openai]
        ))
        XCTAssertEqual(decision.credential.id, openai.id)
    }

    func testAModelLessCrossFamilyGroupUsesTheProvidersRoutingModel() throws {
        let claude = credential("anthropic", "Claude")
        let openai = credential("openai", "OpenAI")
        let decision = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("openai"), credentials: [claude, openai]
        ))
        XCTAssertEqual(decision.credential.id, openai.id)
        XCTAssertEqual(decision.translation?.dstModel, "gpt-5.5")
    }

    func testAModelLessGroupWithoutARoutingDefaultAsksForAModel() {
        let deepseek = credential("deepseek", "DeepSeek")
        XCTAssertNil(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("deepseek"), credentials: [deepseek]
        ))
        XCTAssertEqual(
            RoutingResolver.noCredentialMessage(requestedProviderId: "anthropic", userCredentialProviderIds: ["deepseek"], group: group("deepseek")),
            "This app's group routes it to DeepSeek, which needs a model to translate Anthropic requests. Set a model on the group."
        )
    }

    // MARK: - Local servers (F032)

    func testGroupsBoundToALocalServerRoute() throws {
        let ollama = Credential.create(providerId: "ollama", label: "Local", baseUrl: "http://localhost:11434")
        let openai = credential("openai", "OpenAI")
        let swap = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "openai", requestedModel: "gpt-5.5",
            group: group("ollama", model: "llama3.1"), credentials: [ollama, openai]
        ))
        XCTAssertEqual(swap.swapToProviderId, "ollama")
        XCTAssertEqual(swap.swapDstModel, "llama3.1")
        let translated = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "anthropic", requestedModel: "claude-sonnet-4-6",
            group: group("ollama", model: "llama3.1"), credentials: [ollama]
        ))
        XCTAssertEqual(translated.translation?.dstProviderId, "ollama")
        XCTAssertEqual(
            TranslationEngine.shared.rewriteProxyUrl(dstProviderId: "ollama", model: "llama3.1", stream: false, overrideBaseUrl: "http://localhost:11434"),
            "http://localhost:11434/v1/chat/completions"
        )
    }

    /// A request meant for a local server never goes to a cloud key unless
    /// a group says so (R2-01).
    func testARequestForALocalServerIsNeverAutoRoutedToACloudKey() throws {
        let cloud = [credential("anthropic", "Claude"), credential("gemini", "Gemini"), credential("cohere", "Cohere")]
        for local in ["ollama", "lm_studio"] {
            XCTAssertNil(RoutingResolver.resolve(requestedProviderId: local, requestedModel: "llama3.1", group: nil, credentials: cloud), local)
            XCTAssertNil(RoutingResolver.resolve(requestedProviderId: local, requestedModel: "llama3.1", group: Group.makeDefault(), credentials: cloud), local)
            XCTAssertNil(RoutingResolver.canServe(providerId: local, group: nil, credentials: cloud), local)
        }
        // A group the user set still routes it.
        let claude = cloud[0]
        let routed = try XCTUnwrap(RoutingResolver.resolve(
            requestedProviderId: "ollama", requestedModel: "llama3.1",
            group: group("anthropic", model: "claude-sonnet-4-6"), credentials: [claude]
        ))
        XCTAssertEqual(routed.credential.id, claude.id)
        XCTAssertEqual(routed.translation?.dstProviderId, "anthropic")
    }

    // MARK: - Shared routing vectors (F092)

    /// packages/core/tests/vectors/routing.json, written from core by
    /// scripts/gen-routing-vectors.mjs: the routing decisions every wallet
    /// makes the same way, run against the bundled core's family answers.
    func testSharedRoutingVectors() throws {
        let vectors = try SharedVectors.load("routing")
        let engine = TranslationEngine.shared

        // The bundled core answers as the tables say (a stale mobile.js fails here).
        let providers = try XCTUnwrap(vectors["providers"] as? [String: [String: Any]])
        XCTAssertEqual(Set(providers.keys), Set(Provider.all.map(\.id)))
        for (src, row) in providers {
            XCTAssertEqual(engine.autoRouteModel(for: src), row["autoRouteModel"] as? String, src)
            let srcFamily = row["family"] as? String
            for (dst, other) in providers {
                let dstFamily = other["family"] as? String
                XCTAssertEqual(engine.shouldTranslate(srcProviderId: src, dstProviderId: dst),
                               srcFamily != nil && dstFamily != nil && srcFamily != dstFamily, "\(src) to \(dst)")
                XCTAssertEqual(engine.sameFamily(srcProviderId: src, dstProviderId: dst),
                               srcFamily != nil && srcFamily == dstFamily, "\(src) and \(dst)")
            }
        }

        let cases = try XCTUnwrap(vectors["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 40)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let requested = try XCTUnwrap(c["requested"] as? String, name)
            let model = c["model"] as? String
            let group = (c["group"] as? [String: Any]).map { g -> Group in
                let providerId = g["providerId"] as? String ?? ""
                return Group(id: providerId.isEmpty ? defaultGroupId : "g", name: "Group", providerId: providerId,
                             credentialId: g["credentialId"] as? String, model: g["model"] as? String,
                             createdAt: Date(timeIntervalSince1970: 0))
            }
            let credentials = try XCTUnwrap(c["credentials"] as? [[String: Any]], name).map { k in
                Credential(id: k["id"] as? String ?? "", providerId: k["providerId"] as? String ?? "", label: "key",
                           authMethod: try XCTUnwrap(AuthMethod(rawValue: k["authMethod"] as? String ?? "api_key"), name),
                           createdAt: Date(timeIntervalSince1970: ((k["createdAt"] as? NSNumber)?.doubleValue ?? 0) / 1000),
                           baseUrl: nil)
            }

            let decision = RoutingResolver.resolve(requestedProviderId: requested, requestedModel: model,
                                                   group: group, credentials: credentials)
            // Connect availability is the same decision without a model.
            XCTAssertEqual(RoutingResolver.canServe(providerId: requested, group: group, credentials: credentials)?.id,
                           decision?.credential.id, name)
            // And the message says why, exactly where a setup token is the reason.
            XCTAssertEqual(RoutingResolver.isRetired(requestedProviderId: requested, group: group, credentials: credentials),
                           name.hasPrefix("retired:") && decision == nil, name)
            guard let expect = c["expect"] as? [String: Any] else {
                XCTAssertNil(decision, name)
                continue
            }
            let d = try XCTUnwrap(decision, name)
            XCTAssertEqual(d.credential.id, expect["credential"] as? String, name)
            let translation = expect["translation"] as? [String: Any]
            XCTAssertEqual(d.translation?.dstProviderId, translation?["dstProviderId"] as? String, name)
            XCTAssertEqual(d.translation?.dstModel, translation?["dstModel"] as? String, name)
            if let t = d.translation {
                XCTAssertEqual(t.srcProviderId, requested, name)
                XCTAssertEqual(t.srcModel, model ?? "", name)
            }
            let swap = expect["swap"] as? [String: Any]
            XCTAssertEqual(d.swapToProviderId, swap?["dstProviderId"] as? String, name)
            XCTAssertEqual(d.swapDstModel, swap?["dstModel"] as? String, name)
            XCTAssertEqual(d.modelOverride, expect["modelOverride"] as? String, name)
        }
    }

    // MARK: - Connect availability (F101)

    func testCanServeFollowsRoutingWithoutAModel() {
        let openai = credential("openai", "OpenAI")
        // OpenAI key only, no group: an Anthropic app is auto-routed.
        XCTAssertEqual(RoutingResolver.canServe(providerId: "anthropic", group: nil, credentials: [openai])?.id, openai.id)
        // A pin to a key that's gone can't serve its provider.
        XCTAssertNil(RoutingResolver.canServe(providerId: "openai", group: group("openai", pin: "gone"), credentials: [openai]))
    }

    func testConnectListsEveryRequestedProvider() {
        let openai = credential("openai", "OpenAI")
        let requested = NativeBridgeHandler.requestedProviderIds([
            ["id": "anthropic", "required": true], "mistral", ["id": "Bad Id"], 42,
        ])
        XCTAssertEqual(requested, ["anthropic", "mistral"])
        let result = NativeBridgeHandler.connectProviders(requested: requested, credentials: [openai]) { id in
            RoutingResolver.canServe(providerId: id, group: nil, credentials: [openai])
        }
        XCTAssertEqual(result.providers["anthropic"]?["available"] as? Bool, true)
        XCTAssertEqual(result.providers["anthropic"]?["authMethod"] as? String, "api_key")
        // Same dialect as OpenAI but no group swaps to it: unavailable.
        XCTAssertEqual(result.providers["mistral"]?["available"] as? Bool, false)
        XCTAssertNil(result.providers["openai"])
        XCTAssertEqual(result.sessionProviders, ["anthropic"])

        // No providers named: the wallet's own providers, as before.
        let all = NativeBridgeHandler.connectProviders(requested: [], credentials: [openai]) { _ in nil }
        XCTAssertEqual(all.providers["openai"]?["available"] as? Bool, true)
        XCTAssertEqual(all.sessionProviders, ["openai"])
    }

    /// What is left of a setup token is no key: its provider is only listed
    /// for an app that another key of it serves.
    func testConnectDoesNotListASetupToken() {
        let retired = Credential(id: "t1", providerId: "anthropic", label: "Plan", authMethod: .oauth, createdAt: Date(timeIntervalSince1970: 0))
        let claude = credential("anthropic", "Claude")
        let openai = credential("openai", "OpenAI")
        func listed(_ requested: [String], _ credentials: [Credential], in group: Group? = nil) -> [String] {
            NativeBridgeHandler.connectProviders(requested: requested, credentials: credentials) {
                RoutingResolver.canServe(providerId: $0, group: group, credentials: credentials)
            }.sessionProviders
        }
        XCTAssertEqual(listed([], [retired, openai]), ["openai"])
        XCTAssertEqual(listed(["anthropic", "openai"], [retired, openai]), ["openai"])
        XCTAssertEqual(listed([], [retired, claude, openai]), ["openai"])
        XCTAssertEqual(listed([], [retired, claude, openai], in: group("anthropic", pin: claude.id)), ["anthropic", "openai"])
    }
}
