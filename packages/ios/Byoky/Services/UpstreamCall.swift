import Foundation

/// An app's request, as far as a provider call needs it.
struct AppRequest {
    let requestId: String
    let providerId: String
    /// The URL as the app sent it, already checked to parse.
    let url: String
    let method: String
    let headers: [String: String]
    let body: ProxyBody?
    /// The model it names, in its body or (Gemini) its URL.
    let model: String?

    init(requestId: String, providerId: String, url: String, method: String, headers: [String: String], body: ProxyBody?) {
        self.requestId = requestId
        self.providerId = providerId
        self.url = url
        self.method = method
        self.headers = headers
        self.body = body
        model = RoutingResolver.requestedModel(body: body?.asText.map { Data($0.utf8) }, url: url)
    }
}

/// Why a request can't be sent to its route. `status` is the code's own
/// (`NativeBridgeHandler.status(forErrorCode:)`) when nil.
struct UpstreamRefusal: Error {
    let code: String
    let message: String
    var status: Int?
}

/// One call to a provider: how an app's request becomes what goes upstream,
/// for the route its group decided, and what serves it when that key can't.
/// Mirrors `packages/extension/lib/upstream.ts`.
struct UpstreamCall {
    let credential: Credential
    /// Who is called: the destination of a routed request, else the app's provider.
    let providerId: String
    /// The model the request names as it goes out, if any.
    let model: String?
    let pricing: RequestPricing
    let request: URLRequest
    /// Tool names to give back in the reply (`ClaudeCodeShaping`).
    let toolNameMap: [String: String]
    /// Set when the reply has to be translated back.
    let translationContext: String?
    /// The app's URL, with the credential's own host in place of a placeholder.
    let appURL: String

    // What the log says about it.
    let loggedURL: String
    let actualProviderId: String?
    let actualModel: String?

    /// The call for `app` on `routing`, or an error when the request can't go
    /// there: an `UpstreamRefusal` or an engine's error, both about the
    /// request, or what `apiKey` throws.
    static func prepare(
        _ app: AppRequest,
        routing: RoutingDecision,
        timeout: TimeInterval,
        apiKey: (Credential) throws -> String
    ) throws -> UpstreamCall {
        // Routing rewrites the request onto the destination's chat endpoint,
        // so only chat requests can be translated or swapped. Model lists,
        // token counting or embeddings would be mangled into billed chat calls.
        if let destination = routing.translation?.dstProviderId ?? routing.swapToProviderId,
           !TranslationEngine.shared.isChatEndpoint(providerId: app.providerId, url: app.url) {
            throw UpstreamRefusal(code: "ROUTING_UNSUPPORTED",
                                  message: "This app is routed to \(destination), and only chat requests can be routed to another provider")
        }
        // Translation: across families, or between OpenAI's two APIs.
        if let translation = routing.translation ?? dialectTranslation(for: routing, app: app) {
            return try translated(app, translation, credential: routing.credential, timeout: timeout, apiKey: apiKey)
        }
        if let destination = routing.swapToProviderId {
            return try swapped(app, to: destination, model: routing.swapDstModel, credential: routing.credential, timeout: timeout, apiKey: apiKey)
        }
        return try direct(app, model: routing.modelOverride?.nilIfEmpty, credential: routing.credential, timeout: timeout, apiKey: apiKey)
    }

    /// The translation a request needs within the OpenAI family: a Responses
    /// app swapped to a host that has only Chat Completions, or a Chat
    /// Completions app whose group pins a model OpenAI serves only on its
    /// Responses API. Nil when it goes out in the API the app wrote it for,
    /// as a request does that nothing routes or pins.
    private static func dialectTranslation(for routing: RoutingDecision, app: AppRequest) -> RoutingTranslation? {
        guard let text = app.body?.asText else { return nil }
        let destination = routing.swapToProviderId ?? app.providerId
        let pinned = routing.swapToProviderId != nil ? routing.swapDstModel ?? app.model : routing.modelOverride
        guard let model = pinned, !model.isEmpty,
              TranslationEngine.shared.needsTranslation(
                  srcProviderId: app.providerId, dstProviderId: destination, dstModel: model, url: app.url, body: text
              ) else { return nil }
        return RoutingTranslation(srcProviderId: app.providerId, dstProviderId: destination, srcModel: app.model ?? "", dstModel: model)
    }

    // MARK: - The app's own provider

    /// `pin` is the group's model, which replaces the app's: the group is the
    /// strongest routing force.
    private static func direct(
        _ app: AppRequest, model pin: String?, credential: Credential,
        timeout: TimeInterval, apiKey: (Credential) throws -> String
    ) throws -> UpstreamCall {
        let providerId = app.providerId
        var appURL = app.url
        var target = app.url
        var body = app.body
        if let pin {
            // Gemini names the model in the URL (and ignores one in the
            // body), so the pin goes there. The log keeps the app's URL.
            if providerId == "gemini", let pinned = RoutingResolver.geminiURL(app.url, pinning: pin) { target = pinned }
            if let text = body?.asText { body = .text(try pinModel(text, to: pin, providerId: providerId, url: app.url)) }
        }

        // The initial parse was permissive for providers without a fixed
        // host; now the credential is known, the URL has to be on its host.
        if Provider.find(providerId)?.requiresCustomBaseUrl == true {
            if let message = Provider.missingEndpointMessage(providerId: providerId, credentialBaseUrl: credential.baseUrl) {
                throw UpstreamRefusal(code: "PROVIDER_UNAVAILABLE", message: message)
            }
            // An app knows only the registry's placeholder host (Azure's
            // YOUR_RESOURCE, a local server's default port): such a
            // request goes to the credential's own endpoint (F020).
            if let rebased = Provider.rebasedOntoCredential(app.url, for: providerId, credentialBaseUrl: credential.baseUrl) {
                appURL = rebased
                target = rebased
            }
            if Provider.validateUrl(appURL, for: providerId, credentialBaseUrl: credential.baseUrl) == nil {
                throw UpstreamRefusal(code: "INVALID_URL", message: "URL doesn't match credential's registered base URL")
            }
        }
        guard let url = URL(string: target) else { throw UpstreamRefusal(code: "INVALID_URL", message: "URL doesn't parse") }
        let sent = read(app.method, target, body)
        if let pin { try checkPin(pin, on: app, model: sent.model) }

        let key = try apiKey(credential)

        // Setup tokens only work for Claude-Code-shaped requests. Binary
        // and form bodies are forwarded as they are.
        var toolNameMap: [String: String] = [:]
        if let text = body?.asText {
            var shaped: String? = text
            if ClaudeCodeShaping.applies(providerId: providerId, authMethod: credential.authMethod) {
                (shaped, toolNameMap) = ClaudeCodeShaping.shape(body: text)
            }
            body = injectStreamUsageOptions(providerId: providerId, body: shaped).map(ProxyBody.text)
        }

        // Embeddings, audio and the like keep the app's model.
        let pinned = pin.flatMap { ProxyPolicy.isModelPinnableRequest(url: app.url) ? $0 : nil }
        return UpstreamCall(
            credential: credential, providerId: providerId, model: sent.model, pricing: sent.pricing,
            request: request(app, to: url, body: body, providerId: providerId, credential: credential, key: key, timeout: timeout),
            toolNameMap: toolNameMap, translationContext: nil, appURL: appURL,
            loggedURL: appURL, actualProviderId: nil, actualModel: pinned
        )
    }

    // MARK: - Another provider

    private static func translated(
        _ app: AppRequest, _ translation: RoutingTranslation, credential: Credential,
        timeout: TimeInterval, apiKey: (Credential) throws -> String
    ) throws -> UpstreamCall {
        // Translation works on JSON; binary and form bodies can't be translated.
        if let body = app.body, body.asText == nil {
            throw UpstreamRefusal(code: "TRANSLATION_NOT_SUPPORTED", message: "Cross-family routing does not support binary request bodies.")
        }
        let engine = TranslationEngine.shared
        let destination = translation.dstProviderId
        let text = app.body?.asText ?? ""
        let context = try engine.buildTranslationContext(
            srcProviderId: translation.srcProviderId,
            dstProviderId: destination,
            srcModel: translation.srcModel,
            dstModel: translation.dstModel,
            // Gemini asks for a stream in the URL; the context tells the
            // translator to request one from the destination.
            isStreaming: RoutingResolver.isStreamingRequest(body: Data(text.utf8), url: app.url),
            requestId: app.requestId,
            body: text,
            url: app.url
        )
        var body = try engine.translateRequest(contextJson: context, body: text)

        if let message = Provider.missingEndpointMessage(providerId: destination, credentialBaseUrl: credential.baseUrl) {
            throw UpstreamRefusal(code: "PROVIDER_UNAVAILABLE", message: message)
        }
        guard let rewritten = engine.rewriteTranslatedUrl(
            contextJson: context,
            overrideBaseUrl: Provider.baseUrlOverride(for: destination, credentialBaseUrl: credential.baseUrl)
        ) else {
            throw UpstreamRefusal(code: "TRANSLATION_FAILED", message: "No destination URL for \(destination)")
        }
        let url = try checked(rewritten, for: destination, credential: credential)
        let sent = read(app.method, rewritten, .text(body))
        let key = try apiKey(credential)

        // A setup-token destination needs the translated (now Anthropic-
        // shaped) body in Claude Code shape too.
        var toolNameMap: [String: String] = [:]
        if ClaudeCodeShaping.applies(providerId: destination, authMethod: credential.authMethod) {
            let shaped = ClaudeCodeShaping.shape(body: body)
            body = shaped.body ?? body
            toolNameMap = shaped.toolNameMap
        }
        body = injectStreamUsageOptions(providerId: destination, body: body) ?? body

        return UpstreamCall(
            credential: credential, providerId: destination, model: sent.model, pricing: sent.pricing,
            // The app's anthropic-version belongs to the source dialect.
            request: request(app, to: url, body: .text(body), providerId: destination, credential: credential, key: key,
                             timeout: timeout, excluding: ["anthropic-version"]),
            toolNameMap: toolNameMap, translationContext: context, appURL: app.url,
            loggedURL: rewritten, actualProviderId: destination, actualModel: translation.dstModel
        )
    }

    /// Another provider of the same family: the same wire format, so only the
    /// URL, the key and, if the group pins one, the model change.
    private static func swapped(
        _ app: AppRequest, to destination: String, model pin: String?, credential: Credential,
        timeout: TimeInterval, apiKey: (Credential) throws -> String
    ) throws -> UpstreamCall {
        if let message = Provider.missingEndpointMessage(providerId: destination, credentialBaseUrl: credential.baseUrl) {
            throw UpstreamRefusal(code: "PROVIDER_UNAVAILABLE", message: message)
        }
        guard let rewritten = TranslationEngine.shared.rewriteSwappedUrl(
            srcProviderId: app.providerId, url: app.url,
            dstProviderId: destination, model: pin ?? app.model ?? "",
            stream: RoutingResolver.isStreamingRequest(body: app.body?.asText.map { Data($0.utf8) }, url: app.url),
            overrideBaseUrl: Provider.baseUrlOverride(for: destination, credentialBaseUrl: credential.baseUrl)
        ) else {
            throw UpstreamRefusal(code: "SWAP_FAILED", message: "No destination URL for \(destination)")
        }
        let url = try checked(rewritten, for: destination, credential: credential)

        // Only JSON bodies are touched (model pin, stream usage).
        var body = app.body
        if let text = body?.asText {
            let forwarded = try pin?.nilIfEmpty.map { try pinModel(text, to: $0, providerId: destination, url: app.url) } ?? text
            body = injectStreamUsageOptions(providerId: destination, body: forwarded).map(ProxyBody.text)
        }
        let sent = read(app.method, rewritten, body)
        if let pin = pin?.nilIfEmpty { try checkPin(pin, on: app, model: sent.model) }
        let key = try apiKey(credential)

        return UpstreamCall(
            credential: credential, providerId: destination, model: sent.model, pricing: sent.pricing,
            request: request(app, to: url, body: body, providerId: destination, credential: credential, key: key,
                             timeout: timeout, excluding: ["anthropic-version"]),
            toolNameMap: [:], translationContext: nil, appURL: app.url,
            loggedURL: rewritten, actualProviderId: destination, actualModel: pin
        )
    }

    // MARK: - Pieces

    /// An encoded body, or an oddly escaped URL, must not carry the app's own
    /// model past the group's. What a pin leaves alone (audio, files) goes
    /// out as it is.
    private static func checkPin(_ pin: String, on app: AppRequest, model: String?) throws {
        guard app.method.uppercased() == "POST", ProxyPolicy.isModelPinnableRequest(url: app.url), model != pin else { return }
        throw UpstreamRefusal(code: "ROUTING_UNSUPPORTED",
                              message: "This app is set to use \(pin), and its request can't be changed to that model")
    }

    /// The model a request names as it goes out, and what core reads from it for its price.
    private static func read(_ method: String, _ url: String, _ body: ProxyBody?) -> (model: String?, pricing: RequestPricing) {
        let text = body?.asText
        return (
            RoutingResolver.requestedModel(body: text.map { Data($0.utf8) }, url: url),
            TranslationEngine.shared.requestPricing(method: method, url: url, body: text, encoded: body != nil && text == nil)
        )
    }

    /// The destination, checked before any key is attached.
    private static func checked(_ url: String, for providerId: String, credential: Credential) throws -> URL {
        guard let valid = Provider.validateUrl(url, for: providerId, credentialBaseUrl: credential.baseUrl) else {
            throw UpstreamRefusal(code: "INVALID_URL", message: "Destination URL doesn't match the provider")
        }
        return valid
    }

    /// The app's allowed headers (see `ProxyPolicy.forwardedHeaders`), a form
    /// body's own Content-Type with its boundary, and the key.
    private static func request(
        _ app: AppRequest, to url: URL, body: ProxyBody?, providerId: String, credential: Credential, key: String,
        timeout: TimeInterval, excluding: Set<String> = []
    ) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = app.method
        request.timeoutInterval = timeout
        request.httpBody = body?.data
        for (name, value) in ProxyPolicy.forwardedHeaders(app.headers, excluding: excluding) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let contentType = body?.contentTypeOverride {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        Credential.applyAuth(to: &request, providerId: providerId, authMethod: credential.authMethod, apiKey: key)
        return request
    }

    /// `text` with the group's pinned `model` (a model of the app's own
    /// family, sent to `providerId`), fitted by core to that model's request
    /// rules for a chat request to `url`. Throws for a request the model
    /// can't serve. Only renames the model when the engine can't help (an
    /// older bundle).
    private static func pinModel(_ text: String, to model: String, providerId: String, url: String) throws -> String {
        switch TranslationEngine.shared.rewriteRequestModel(dstProviderId: providerId, url: url, body: text, model: model) {
        case .body(let body):
            return body
        case .refused(let code, let message):
            throw UpstreamRefusal(code: code, message: message, status: 400)
        case nil:
            // Embeddings, audio and the like keep the app's model, as in core.
            if !ProxyPolicy.isModelPinnableRequest(url: url) { return text }
            // A Gemini URL that names the model gets the pin instead (a body
            // `model` would be ignored); Gemini's OpenAI-compatible endpoint
            // takes it from the body like everyone else.
            if providerId == "gemini", RoutingResolver.geminiURL(url, pinning: model) != nil { return text }
            return rewriteModelInJsonBody(text, to: model)
        }
    }

    private static func rewriteModelInJsonBody(_ body: String, to newModel: String) -> String {
        guard var json = try? JSONSerialization.jsonObject(with: Data(body.utf8), options: [.mutableContainers]) as? [String: Any] else {
            return body
        }
        json["model"] = newModel
        guard let rewritten = try? JSONSerialization.data(withJSONObject: json) else { return body }
        return String(decoding: rewritten, as: UTF8.self)
    }
}

// MARK: - Price

extension UpstreamCall {
    /// What this call cost with `usage`, or nil without a known price. A
    /// local server and a setup token cost nothing extra whatever was asked.
    func cost(of usage: UsageParser.TokenUsage, at date: Date) -> RequestCost? {
        if !Provider.isLocal(providerId), credential.authMethod != .oauth {
            if pricing.free { return .microDollars(0) }
            if pricing.unpriced != nil { return nil }
        }
        return TranslationEngine.shared.costOf(usage, providerId: providerId, model: pricing.model, authMethod: credential.authMethod, at: date)
    }

    /// What it may cost, for the check of a dollar cap.
    func price(for estimate: UsageParser.TokenUsage, at date: Date) -> RequestPrice {
        RequestPrice(cost: cost(of: estimate, at: date), unpriced: pricing.unpriced ?? pricing.model ?? RequestPricing.unreadable.unpriced!)
    }
}

// MARK: - Sending, with a backup

extension UpstreamCall {
    /// The call that answered, and its reply so far.
    struct Served {
        let call: UpstreamCall
        let response: HTTPURLResponse
        let bytes: URLSession.AsyncBytes
        /// Set when the backup answered.
        var backupFor: BackupReason?
    }

    /// Sends `first`, and the backup's call when that key can't serve it. The
    /// switch is made on the status, before anything has reached the app, so
    /// the app sees one reply. When both fail it gets the first one's. Throws
    /// when `first` can't be reached, or the task was cancelled.
    ///
    /// `backup` gives the backup's call, or nil when there is none or the
    /// request can't go there. `willSend` hears of each call as it goes out,
    /// so that a cancelled request is charged as the call that was running.
    @MainActor
    static func fetch(
        _ first: UpstreamCall,
        backup: () -> UpstreamCall?,
        limited: LimitedKeys,
        over upstream: ProxyURLSession,
        willSend: (UpstreamCall) -> Void
    ) async throws -> Served {
        var backupTried = false
        func tryBackup(_ status: Int) async throws -> Served? {
            guard !backupTried else { return nil }
            backupTried = true
            guard !Task.isCancelled, let call = backup(), !limited.has(call) else { return nil }
            willSend(call)
            let served: Served
            do {
                served = try await call.send(over: upstream)
            } catch {
                // The app hung up while the backup worked: that is its request now.
                if Task.isCancelled { throw error }
                return nil
            }
            limited.note(call, served.response)
            guard (200..<300).contains(served.response.statusCode) else {
                served.bytes.task.cancel()
                return nil
            }
            return Served(call: call, response: served.response, bytes: served.bytes,
                          backupFor: BackupReason(credentialId: first.credential.id, status: status))
        }

        if limited.has(first), let served = try await tryBackup(429) { return served }
        let served: Served
        do {
            willSend(first)
            served = try await first.send(over: upstream)
        } catch {
            if !Task.isCancelled, let backup = try await tryBackup(0) { return backup }
            throw error
        }
        limited.note(first, served.response)
        guard RoutingResolver.isBackupStatus(served.response.statusCode),
              let backup = try await tryBackup(served.response.statusCode) else { return served }
        served.bytes.task.cancel()
        return backup
    }

    private func send(over upstream: ProxyURLSession) async throws -> Served {
        let (bytes, response) = try await upstream.bytes(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw UpstreamRefusal(code: "PROXY_ERROR", message: NativeBridgeHandler.invalidResponseMessage)
        }
        return Served(call: self, response: http, bytes: bytes)
    }
}

/// Keys that answered 429, and until when they are left alone when there is
/// a backup. By key and model, since providers limit each model by itself.
/// In memory only: a restart costs one more refused request at most.
@MainActor
final class LimitedKeys {
    private struct Limit: Hashable {
        let credentialId: String
        let model: String?
    }

    private var until: [Limit: Date] = [:]
    /// The clock; tests set their own.
    var now: () -> Date = Date.init

    private func limit(of call: UpstreamCall) -> Limit { Limit(credentialId: call.credential.id, model: call.model) }

    func has(_ call: UpstreamCall) -> Bool {
        guard let end = until[limit(of: call)] else { return false }
        if now() < end { return true }
        until[limit(of: call)] = nil
        return false
    }

    func note(_ call: UpstreamCall, _ response: HTTPURLResponse) {
        guard response.statusCode == 429 else { return }
        let wait = RoutingResolver.limitWaitMs(retryAfter: response.value(forHTTPHeaderField: "retry-after"), now: now())
        until[limit(of: call)] = now().addingTimeInterval(Double(wait) / 1000)
    }

    /// A key or group was changed: a limit noted before may no longer hold.
    func clear() {
        until.removeAll()
    }
}

/// Providers that need `stream_options.include_usage` injected for streaming.
private let streamUsageProviders: Set<String> = [
    "openai", "azure_openai", "together", "deepseek",
]

/// Inject `stream_options.include_usage` into a streaming request body for
/// providers that don't report token usage in streaming responses by default,
/// so the wallet's usage stats stay accurate.
private func injectStreamUsageOptions(providerId: String, body: String?) -> String? {
    guard let body else { return nil }
    guard streamUsageProviders.contains(providerId),
          let data = body.data(using: .utf8),
          var parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          parsed["stream"] as? Bool == true,
          // OpenAI's Responses API always reports usage, and refuses the
          // field (a 400): told by its `input`, or a stored prompt's object.
          parsed["input"] == nil, !(parsed["prompt"] is [String: Any]) else { return body }
    var streamOptions = parsed["stream_options"] as? [String: Any] ?? [:]
    guard streamOptions["include_usage"] as? Bool != true else { return body }
    streamOptions["include_usage"] = true
    parsed["stream_options"] = streamOptions
    guard let injected = try? JSONSerialization.data(withJSONObject: parsed),
          let result = String(data: injected, encoding: .utf8) else { return body }
    return result
}
