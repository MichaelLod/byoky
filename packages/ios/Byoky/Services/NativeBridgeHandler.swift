import Combine
import Foundation
import WebKit

/// Handles messages from the injected JavaScript bridge in app WebViews,
/// mimicking the browser extension's content script + background proxy.
/// This lets web apps opened in the in-wallet browser auto-connect to the
/// local wallet; their requests are proxied on-device with the user's keys.
@MainActor
final class NativeBridgeHandler: NSObject, WKScriptMessageHandler {
    private let wallet: WalletStore
    private let appOrigin: String
    private let upstream: ProxyURLSession
    private weak var webView: WKWebView?
    private var sessionKey: String?
    /// Proxied requests still running, by request id. Cancelled when the
    /// page closes, reloads or navigates to another document, or the wallet
    /// locks, so nothing keeps spending a key on a reply nobody will read.
    private var inFlight: [String: Task<Void, Never>] = [:]
    private var lockObserver: AnyCancellable?
    /// Idle timeout of upstream requests (`URLRequest.timeoutInterval`).
    private let upstreamTimeout: TimeInterval
    /// Largest error body of a translated request held for translation.
    private let maxTranslatedErrorBytes: Int

    /// How long an upstream request may go without data. Non-streaming
    /// replies send their headers only once generation ends, which for long
    /// outputs and reasoning models often takes minutes; the provider SDKs
    /// allow 10.
    nonisolated static let defaultUpstreamTimeout: TimeInterval = 600

    init(
        wallet: WalletStore,
        appOrigin: String,
        upstream: ProxyURLSession = .shared,
        upstreamTimeout: TimeInterval = NativeBridgeHandler.defaultUpstreamTimeout,
        maxTranslatedErrorBytes: Int = NativeBridgeHandler.defaultMaxTranslatedErrorBytes
    ) {
        self.wallet = wallet
        self.appOrigin = appOrigin
        self.upstream = upstream
        self.upstreamTimeout = upstreamTimeout
        self.maxTranslatedErrorBytes = maxTranslatedErrorBytes
        super.init()
        // `status` is only ever set on the main actor.
        lockObserver = wallet.$status.sink { [weak self] status in
            guard status != .unlocked else { return }
            MainActor.assumeIsolated { self?.cancelRequests() }
        }
    }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    /// The app's page is closing: stop its requests.
    func close() {
        cancelRequests()
        lockObserver = nil
        sessionKey = nil
    }

    /// Another document replaced the app's page (Reload, a navigation within
    /// the app, a crashed web content process). The old page's requests stop,
    /// as when the browser extension's tab goes away: nothing is left to read
    /// their replies. A request that already went out is still charged and
    /// its reservation settled. Its session key goes too; the new page
    /// connects again (the SDK reconnects on SESSION_EXPIRED). Unlike
    /// `close()`, the handler stays in use for the new page.
    func pageDidChange() {
        cancelRequests()
        sessionKey = nil
    }

    private func cancelRequests() {
        for task in inFlight.values { task.cancel() }
        inFlight.removeAll()
    }

    // MARK: - WKScriptMessageHandler

    /// WebKit exposes the message handler to every frame, including
    /// sandboxed iframes and `about:srcdoc` content an app embeds. Only the
    /// app's own top-level page may talk to the wallet.
    nonisolated func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        MainActor.assumeIsolated {
            let frame = message.frameInfo
            let origin = frame.securityOrigin
            guard Self.isTrustedFrame(
                isMainFrame: frame.isMainFrame,
                scheme: origin.protocol,
                host: origin.host,
                port: origin.port,
                appOrigin: appOrigin
            ),
            let body = message.body as? [String: Any],
            let type = body["type"] as? String else { return }
            handleMessage(type: type, body: body)
        }
    }

    /// The sender is the main frame of the app's own https origin (scheme,
    /// host and port). `port` is WebKit's: 0 means the scheme's default.
    nonisolated static func isTrustedFrame(isMainFrame: Bool, scheme: String, host: String, port: Int, appOrigin: String) -> Bool {
        guard isMainFrame, scheme.lowercased() == "https",
              let app = URL(string: appOrigin), app.scheme == "https",
              let appHost = app.host else { return false }
        let expectedPort = app.port.map { $0 == 443 ? 0 : $0 } ?? 0
        let actualPort = port == 443 ? 0 : port
        return host.lowercased() == appHost.lowercased() && actualPort == expectedPort
    }

    /// Request ids are page-supplied; only accept the SDK's shape (UUIDs and
    /// similar) so nothing odd ever reaches the reply path.
    nonisolated static func isValidRequestId(_ requestId: String) -> Bool {
        requestId.range(of: #"^[A-Za-z0-9_-]{1,128}$"#, options: .regularExpression) != nil
    }

    /// Internal (not private) so tests can drive messages in one main-actor
    /// turn; WebKit calls it through `userContentController`.
    func handleMessage(type: String, body: [String: Any]) {
        let requestId = body["requestId"] as? String ?? ""
        let payload = body["payload"] as? [String: Any]

        // Disconnect has no reply; everything else needs a usable request id.
        if type == "BYOKY_DISCONNECT" {
            handleDisconnect(payload: payload)
            return
        }
        guard Self.isValidRequestId(requestId) else { return }

        switch type {
        case "BYOKY_CONNECT_REQUEST":
            handleConnect(requestId: requestId, reconnectOnly: payload?["reconnectOnly"] as? Bool == true,
                          requested: Self.requestedProviderIds(payload?["providers"]))
        case "BYOKY_PROXY_REQUEST":
            handleProxy(body)
        case "BYOKY_PROXY_CANCEL":
            // The app aborted the request: stop the upstream call (usage up
            // to here is still charged, as when the page closes).
            inFlight[requestId]?.cancel()
        case "BYOKY_SESSION_STATUS":
            handleSessionStatus(requestId: requestId, payload: payload)
        case "BYOKY_SESSION_USAGE":
            handleSessionUsage(requestId: requestId, payload: payload)
        default:
            break
        }
    }

    // MARK: - Session

    /// The page holds the current session key and the session still exists
    /// (not revoked in Connected Apps, not expired, not disconnected).
    private func isSessionValid(_ presentedKey: String?) -> Bool {
        guard let sessionKey, let presentedKey, presentedKey == sessionKey else { return false }
        return wallet.hasActiveSession(appOrigin: appOrigin)
    }

    private func handleDisconnect(payload: [String: Any]?) {
        guard isSessionValid(payload?["sessionKey"] as? String) else { return }
        sessionKey = nil
        wallet.endSession(appOrigin: appOrigin)
    }

    // MARK: - Connect

    private func handleConnect(requestId: String, reconnectOnly: Bool, requested: [String]) {
        // Revoked in Connected Apps: no silent reconnect until the user opens
        // the app from the Apps grid again.
        if wallet.isAppAccessRevoked(origin: appOrigin) {
            sessionKey = nil
            deliver(requestId: requestId, message: [
                "type": "BYOKY_ERROR",
                "requestId": requestId,
                "payload": reconnectOnly
                    ? ["code": "NO_SESSION", "message": "No active session for this origin"]
                    : ["code": "USER_REJECTED", "message": "Access to this wallet was revoked. Open the app from Byoky's Apps tab to reconnect."],
            ])
            return
        }

        // One entry per provider the app asked for, available when routing
        // can serve it (as the extension answers).
        let group = wallet.groupForOrigin(appOrigin)
        let credentials = wallet.credentials
        let (providers, sessionProviders) = Self.connectProviders(requested: requested, credentials: credentials) {
            RoutingResolver.canServe(providerId: $0, group: group, credentials: credentials)
        }

        let key = "byk_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        sessionKey = key

        _ = try? wallet.upsertSession(appOrigin: appOrigin, providers: sessionProviders)

        deliver(requestId: requestId, message: [
            "type": "BYOKY_CONNECT_RESPONSE",
            "requestId": requestId,
            "payload": [
                "sessionKey": key,
                "providers": providers,
                "proxyUrl": "",
            ] as [String: Any],
        ])
    }

    /// The connect response's `providers` map, as the extension builds it
    /// (createSession): one entry per requested provider, available when
    /// `canServe` finds a key for it (direct, group pin, cross-family,
    /// same-family swap or auto-routing) and `{available: false}` otherwise,
    /// so `session.providers[id].available` works for every requested id. An
    /// app that names no providers gets every provider the wallet holds a key
    /// for, as before. Also returns the providers recorded on the session.
    nonisolated static func connectProviders(
        requested: [String],
        credentials: [Credential],
        canServe: (String) -> Credential?
    ) -> (providers: [String: [String: Any]], sessionProviders: [String]) {
        func authMethod(_ credential: Credential) -> String {
            credential.authMethod == .apiKey ? "api_key" : "oauth"
        }
        var providers: [String: [String: Any]] = [:]
        var sessionProviders: [String] = []
        if requested.isEmpty {
            for credential in credentials where providers[credential.providerId] == nil {
                providers[credential.providerId] = ["available": true, "authMethod": authMethod(credential)]
                sessionProviders.append(credential.providerId)
            }
            return (providers, sessionProviders)
        }
        for id in requested where providers[id] == nil {
            if let credential = canServe(id) {
                providers[id] = ["available": true, "authMethod": authMethod(credential)]
                sessionProviders.append(id)
            } else {
                providers[id] = ["available": false, "authMethod": "api_key"]
            }
        }
        return (providers, sessionProviders)
    }

    /// Provider ids from a connect request's `providers` array: `{id,
    /// required}` objects (the SDK) or bare strings. Anything else, and ids
    /// that aren't plausible provider ids, are skipped.
    nonisolated static func requestedProviderIds(_ value: Any?) -> [String] {
        guard let entries = value as? [Any] else { return [] }
        return entries.compactMap { entry -> String? in
            let id = (entry as? String) ?? ((entry as? [String: Any])?["id"] as? String)
            guard let id, id.range(of: #"^[a-z0-9_]{1,64}$"#, options: .regularExpression) != nil else { return nil }
            return id
        }
    }

    // MARK: - Proxy

    private func handleProxy(_ msg: [String: Any]) {
        guard let requestId = msg["requestId"] as? String,
              let providerId = msg["providerId"] as? String,
              let urlString = msg["url"] as? String,
              let method = msg["method"] as? String else { return }

        guard isSessionValid(msg["sessionKey"] as? String) else {
            deliverProxyError(requestId: requestId, code: "SESSION_EXPIRED", message: "Invalid or expired session")
            return
        }
        // A request id still in use gets nothing: replies to both would mix.
        guard inFlight[requestId] == nil else { return }

        // Apps get inference and model-listing endpoints only: no files,
        // batches, fine-tunes or account management, which would expose
        // other apps' stored data or change the account.
        guard ProxyPolicy.isAllowedRequest(method: method, url: urlString) else {
            deliverProxyError(requestId: requestId, code: ProxyPolicy.endpointNotAllowedCode,
                              message: ProxyPolicy.endpointNotAllowedMessage)
            return
        }

        // For requiresCustomBaseUrl providers (Azure, Ollama, LM Studio) we
        // can't validate the URL against a fixed host — the real host lives
        // on the credential's baseUrl, which we don't have yet. Parse the
        // URL now; UpstreamCall checks it against the resolved credential's
        // baseUrl before issuing the fetch.
        if Provider.find(providerId)?.requiresCustomBaseUrl == true {
            guard URL(string: urlString) != nil else {
                deliverProxyError(requestId: requestId, code: "INVALID_URL", message: "URL doesn't parse")
                return
            }
        } else if Provider.validateUrl(urlString, for: providerId) == nil {
            deliverProxyError(requestId: requestId, code: "INVALID_URL", message: "URL doesn't match provider")
            return
        }

        let rawBody = msg["body"] as? String
        let bodyEncoding = msg["bodyEncoding"] as? String
        let headers = msg["headers"] as? [String: String] ?? [:]

        // Capture wallet state before entering Task
        let group = wallet.groupForOrigin(appOrigin)
        let allCreds = wallet.credentials

        inFlight[requestId] = Task {
            defer { inFlight[requestId] = nil }
            // Decoding a large upload takes a while: off the main actor.
            guard let prepared = await Self.prepareBody(rawBody, encoding: bodyEncoding) else {
                deliverProxyError(requestId: requestId, code: "INVALID_BODY", message: "The request body couldn't be decoded")
                return
            }
            // Cancelled meanwhile: nothing was sent or reserved.
            guard !Task.isCancelled else { return }

            wallet.noteActivity()

            let app = AppRequest(requestId: requestId, providerId: providerId, url: urlString,
                                 method: method, headers: headers, body: prepared.body)
            await serve(app, estimate: prepared.estimate, group: group, credentials: allCreds)
            wallet.noteActivity()
        }
    }

    /// The page's body decoded (base64 and form data included) and its
    /// estimated cost, or nil when it can't be decoded. Nonisolated and
    /// async, so it runs off the main actor.
    nonisolated private static func prepareBody(_ body: String?, encoding: String?) async -> (body: ProxyBody?, estimate: UsageParser.TokenUsage)? {
        let decoded: ProxyBody?
        do {
            decoded = try ProxyBody.decode(body: body, encoding: encoding)
        } catch {
            return nil
        }
        return (decoded, UsageParser.requestEstimate(for: decoded))
    }

    /// Pick the route (translation, same-family swap or pass-through) and
    /// send the request, to the group's backup when its own key can't serve
    /// it, and count what it used against the app's allowance.
    private func serve(_ app: AppRequest, estimate: UsageParser.TokenUsage, group: Group?, credentials: [Credential]) async {
        guard let routing = RoutingResolver.resolve(
            requestedProviderId: app.providerId, requestedModel: app.model, group: group, credentials: credentials
        ) else {
            let message = RoutingResolver.noCredentialMessage(
                requestedProviderId: app.providerId,
                userCredentialProviderIds: Array(Set(credentials.map(\.providerId))).sorted(),
                group: group
            )
            deliverProxyError(requestId: app.requestId, code: "PROVIDER_UNAVAILABLE", message: message)
            return
        }
        let first: UpstreamCall
        do {
            first = try prepare(app, routing)
        } catch {
            deliverFailure(requestId: app.requestId, error: error)
            return
        }

        // Check the allowance and hold what this request may use until it
        // ends, so parallel requests can't all start on what's left.
        let reservation: TokenReservation
        switch wallet.reserveTokens(origin: appOrigin, providerId: app.providerId, estimatedTokens: estimate.total,
                                    price: first.price(for: estimate, at: wallet.now)) {
        case .success(let held):
            reservation = held
        case .failure(let exceeded):
            deliverProxyError(requestId: app.requestId, code: "QUOTA_EXCEEDED", message: exceeded.reason)
            return
        }

        var used = Used()
        defer { wallet.settleReservation(reservation, usedTokens: used.tokens, cost: used.cost) }
        var running: UpstreamCall?
        do {
            // Cancelled before anything went out: nothing to charge.
            try Task.checkCancellation()
            let served = try await UpstreamCall.fetch(
                first,
                backup: {
                    guard let backup = prepareBackup(app, instead: routing, group: group, credentials: credentials),
                          wallet.coverBackup(reservation, price: backup.price(for: estimate, at: wallet.now)) else { return nil }
                    return backup
                },
                limited: wallet.limitedKeys,
                over: upstream,
                willSend: { running = $0 }
            )
            used = await relay(served, app: app)
        } catch {
            if let running, Task.isCancelled {
                used = chargeCancelledRequest(app, call: running)
            } else {
                deliverFailure(requestId: app.requestId, error: error)
            }
        }
    }

    private func prepare(_ app: AppRequest, _ routing: RoutingDecision) throws -> UpstreamCall {
        try UpstreamCall.prepare(app, routing: routing, timeout: upstreamTimeout, apiKey: wallet.decryptKey(for:))
    }

    /// The call for the group's backup; nil without a usable one, or when the
    /// request can't go there. Backups are between API keys only: a Claude
    /// setup token neither has one nor is one.
    private func prepareBackup(
        _ app: AppRequest, instead first: RoutingDecision, group: Group?, credentials: [Credential]
    ) -> UpstreamCall? {
        guard first.credential.authMethod == .apiKey,
              let backup = RoutingResolver.resolveBackup(
                  requestedProviderId: app.providerId, requestedModel: app.model, group: group, credentials: credentials
              ),
              backup.credential.authMethod == .apiKey else { return nil }
        return try? prepare(app, backup)
    }

    /// Pass the reply on to the app, translated back if need be, and log the
    /// request. Returns what to count.
    private func relay(_ served: UpstreamCall.Served, app: AppRequest) async -> Used {
        let call = served.call
        let httpResponse = served.response
        // Usage is read from the upstream bytes, in the dialect of the
        // provider that was called. A reply cut off midway still counts what
        // arrived: the provider billed it either way.
        var meter = UsageMeter(providerId: call.providerId)
        if let context = call.translationContext {
            do {
                try await relayTranslated(served, context: context, requestId: app.requestId, meter: &meter)
            } catch let error as TranslationEngine.EngineError {
                // The provider's reply can't be translated.
                deliverProxyError(requestId: app.requestId, code: error.pageCode, message: error.pageMessage, status: 502)
            } catch {
                deliverFailure(requestId: app.requestId, error: error)
            }
        } else {
            // Give the app back its own tool names.
            let toolNameRewriter = (200..<300).contains(httpResponse.statusCode)
                ? ClaudeCodeResponseRewriter(toolNameMap: call.toolNameMap, streaming: isEventStream(httpResponse))
                : nil
            await streamResponse(requestId: app.requestId, httpResponse: httpResponse, bytes: served.bytes,
                                 rewriter: toolNameRewriter, meter: &meter)
        }

        meter.finish()
        let usage = UsageParser.settledUsage(
            statusCode: httpResponse.statusCode, meter: meter,
            shouldEstimate: ProxyPolicy.shouldEstimateUsage(
                upstreamProviderId: call.providerId, appUrl: call.appURL, contentType: contentType(httpResponse)
            ),
            requestBytes: app.body?.data.count ?? 0
        )
        return log(app, call: call, statusCode: httpResponse.statusCode, usage: usage, backupFor: served.backupFor)
    }

    private func relayTranslated(
        _ served: UpstreamCall.Served, context ctxJson: String, requestId: String, meter: inout UsageMeter
    ) async throws {
        let engine = TranslationEngine.shared
        let httpResponse = served.response
        let toolNameMap = served.call.toolNameMap

        deliverResponseHeaders(requestId: requestId, httpResponse: httpResponse)

        // The reply's Content-Type, not the request, decides how it's
        // translated: a destination may answer a stream request with
        // plain JSON, which the stream translator would swallow.
        if !(200..<300).contains(httpResponse.statusCode) {
            // The provider's error, in the app's dialect when core can
            // translate it (as the extension does); otherwise as sent.
            // Only a body within maxTranslatedErrorBytes is held for
            // that; a longer one goes out as it arrives.
            var errorBody = TranslatedErrorBody(limit: maxTranslatedErrorBytes)
            var chunk = Data()
            var reader = served.bytes.makeAsyncIterator()
            while try await Self.readChunk(into: &chunk, from: &reader, limit: 65_536) {
                meter.consume(chunk)
                deliverChunk(requestId, errorBody.append(chunk))
                chunk.removeAll(keepingCapacity: true)
            }
            meter.consume(chunk)
            meter.markComplete()
            deliverChunk(requestId, errorBody.append(chunk))
            deliverChunk(requestId, errorBody.finish {
                engine.translateErrorResponse(contextJson: ctxJson, body: $0, status: httpResponse.statusCode)
            })
        } else if isEventStream(httpResponse) {
            // Undo tool renames on the Anthropic stream first, then
            // translate it back to the app's dialect.
            let toolNameRewriter = ClaudeCodeResponseRewriter(toolNameMap: toolNameMap, streaming: true)
            let streamHandle = try engine.createStreamTranslator(contextJson: ctxJson)
            var releasedExplicitly = false
            var buffer = Data()
            var decoder = UTF8ChunkDecoder()
            defer { if !releasedExplicitly { engine.releaseStreamTranslator(handle: streamHandle) } }
            func translateAndDeliver(_ upstream: String) throws {
                guard !upstream.isEmpty else { return }
                deliverChunk(requestId, try engine.processStreamChunk(handle: streamHandle, chunk: upstream))
            }
            func rewriteAndTranslate(_ text: String) throws {
                guard !text.isEmpty else { return }
                try translateAndDeliver(toolNameRewriter?.process(text) ?? text)
            }
            var reader = served.bytes.makeAsyncIterator()
            while try await Self.readChunk(into: &buffer, from: &reader, limit: 4096, splitOnNewline: true) {
                meter.consume(buffer)
                try rewriteAndTranslate(decoder.decode(buffer))
                buffer.removeAll(keepingCapacity: true)
            }
            meter.consume(buffer)
            meter.markComplete()
            try rewriteAndTranslate(decoder.decode(buffer))
            try rewriteAndTranslate(decoder.finish())
            if let tail = toolNameRewriter?.finish() {
                try translateAndDeliver(tail)
            }
            let trailing = try engine.flushStreamTranslator(handle: streamHandle)
            releasedExplicitly = true
            deliverChunk(requestId, trailing)
        } else {
            // Metered as it downloads, so a reply cut off midway still
            // counts what arrived.
            var accumulated = Data()
            var chunk = Data()
            var reader = served.bytes.makeAsyncIterator()
            while try await Self.readChunk(into: &chunk, from: &reader, limit: 65_536) {
                meter.consume(chunk)
                accumulated.append(chunk)
                chunk.removeAll(keepingCapacity: true)
            }
            meter.consume(chunk)
            accumulated.append(chunk)
            meter.markComplete()
            var upstreamBody = String(decoding: accumulated, as: UTF8.self)
            if let toolNameRewriter = ClaudeCodeResponseRewriter(toolNameMap: toolNameMap, streaming: false) {
                _ = toolNameRewriter.process(upstreamBody)
                upstreamBody = toolNameRewriter.finish()
            }
            let translated = try engine.translateResponse(contextJson: ctxJson, body: upstreamBody)
            deliver(requestId: requestId, message: [
                "type": "BYOKY_PROXY_RESPONSE_CHUNK",
                "requestId": requestId, "chunk": translated,
            ])
        }

        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_DONE", "requestId": requestId,
        ])
    }

    /// The page closed or the wallet locked after the request went out but
    /// before any response arrived. The provider bills it anyway, so charge
    /// the request's estimate (prompt and output limit) and log it as 499,
    /// as the extension does. Returns what to count.
    private func chargeCancelledRequest(_ app: AppRequest, call: UpstreamCall) -> Used {
        log(app, call: call, statusCode: 499, usage: UsageParser.requestEstimate(for: app.body))
    }

    /// What a request counts against the app's allowance.
    private struct Used {
        var tokens = 0
        var cost: RequestCost?
    }

    /// Logs the request with its cost, priced as the call that was made.
    private func log(
        _ app: AppRequest, call: UpstreamCall, statusCode: Int,
        usage: UsageParser.TokenUsage?, backupFor: BackupReason? = nil
    ) -> Used {
        let cost = usage.flatMap { call.cost(of: $0, at: wallet.now) }
        wallet.logRequest(
            appOrigin: appOrigin, providerId: app.providerId,
            method: app.method, url: call.loggedURL,
            statusCode: statusCode,
            model: app.model,
            requestBody: app.body?.asText.map { Data($0.utf8) }, usage: usage,
            actualProviderId: call.actualProviderId,
            actualModel: call.actualModel,
            groupId: call.actualProviderId == nil ? nil : wallet.groupForOrigin(appOrigin)?.id,
            credentialId: call.credential.id,
            backupFor: backupFor,
            cost: cost
        )
        return Used(tokens: usage?.total ?? 0, cost: cost)
    }

    // MARK: - Session status / usage

    private func handleSessionStatus(requestId: String, payload: [String: Any]?) {
        deliver(requestId: requestId, message: [
            "type": "BYOKY_SESSION_STATUS_RESPONSE",
            "requestId": requestId,
            "payload": ["connected": isSessionValid(payload?["sessionKey"] as? String)],
        ])
    }

    /// The session's own usage, as the extension reports it. Without the
    /// live session key the payload is null, which the SDK reports as
    /// "Session not found".
    private func handleSessionUsage(requestId: String, payload: [String: Any]?) {
        let usage = isSessionValid(payload?["sessionKey"] as? String)
            ? wallet.sessionUsage(appOrigin: appOrigin)
            : nil
        deliver(requestId: requestId, message: [
            "type": "BYOKY_SESSION_USAGE_RESPONSE",
            "requestId": requestId,
            "payload": usage?.payload ?? NSNull(),
        ])
    }

    // MARK: - Response streaming helpers

    /// Forward a response as it arrives: META, the body, then DONE once it
    /// ended cleanly. A connection lost midway ends in an error instead, so
    /// the app never takes a cut-off stream or half a JSON body for a
    /// complete reply; a cancelled request gets nothing more.
    private func streamResponse(
        requestId: String,
        httpResponse: HTTPURLResponse,
        bytes: URLSession.AsyncBytes,
        rewriter: ClaudeCodeResponseRewriter? = nil,
        meter: inout UsageMeter
    ) async {
        deliverResponseHeaders(requestId: requestId, httpResponse: httpResponse)
        let failure = await streamRawBytes(
            requestId: requestId, bytes: bytes,
            binary: !Self.isTextContentType(contentType(httpResponse)),
            rewriter: rewriter, meter: &meter
        )
        guard !Task.isCancelled else { return }
        if failure != nil {
            deliverProxyError(requestId: requestId, code: "PROXY_ERROR", message: Self.connectionLostMessage, status: 502)
            return
        }
        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_DONE", "requestId": requestId,
        ])
    }

    /// Whether a response body is text the page can take as string chunks
    /// (core's `isTextContentType`): text/*, JSON, XML, event streams,
    /// JavaScript and form-encoded data. A missing type counts as text, as
    /// before. Anything else (audio, images, PDFs…) travels as base64.
    nonisolated static func isTextContentType(_ contentType: String) -> Bool {
        let type = contentType.split(separator: ";").first?
            .trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        if type.isEmpty || type.hasPrefix("text/") { return true }
        return ["json", "xml", "event-stream", "javascript", "x-www-form-urlencoded"].contains { type.contains($0) }
    }

    private func contentType(_ httpResponse: HTTPURLResponse) -> String {
        httpResponse.value(forHTTPHeaderField: "Content-Type") ?? ""
    }

    private func isEventStream(_ httpResponse: HTTPURLResponse) -> Bool {
        contentType(httpResponse).lowercased().contains("text/event-stream")
    }

    private func deliverChunk(_ requestId: String, _ chunk: String) {
        guard !chunk.isEmpty else { return }
        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_CHUNK",
            "requestId": requestId, "chunk": chunk,
        ])
    }

    /// Raw bytes of a binary response, base64 encoded (each chunk on its
    /// own), so nothing is lost to UTF-8 decoding.
    private func deliverBinaryChunk(_ requestId: String, _ bytes: Data) {
        guard !bytes.isEmpty else { return }
        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_CHUNK",
            "requestId": requestId, "chunk": bytes.base64EncodedString(), "chunkEncoding": "base64",
        ])
    }

    private func deliverResponseHeaders(requestId: String, httpResponse: HTTPURLResponse) {
        var responseHeaders: [String: String] = [:]
        for (key, value) in httpResponse.allHeaderFields {
            let lower = String(describing: key).lowercased()
            if ProxyPolicy.strippedResponseHeaders.contains(lower) { continue }
            responseHeaders[lower] = String(describing: value)
        }
        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_META", "requestId": requestId,
            "status": httpResponse.statusCode,
            "statusText": HTTPURLResponse.localizedString(forStatusCode: httpResponse.statusCode),
            "headers": responseHeaders,
        ])
    }

    /// Forward the body to the page as it arrives, feeding `meter` the
    /// upstream bytes on the way. Text goes out as string chunks, a binary
    /// body (`binary`) as base64 chunks. Whatever arrived is delivered and
    /// metered either way; returns the error that cut the body off, or nil
    /// when it ended cleanly.
    private func streamRawBytes(
        requestId: String,
        bytes: URLSession.AsyncBytes,
        binary: Bool = false,
        rewriter: ClaudeCodeResponseRewriter? = nil,
        meter: inout UsageMeter
    ) async -> Error? {
        var buffer = Data()
        // Reads are cut at 4 KB or a newline; the decoder carries a split
        // multi-byte character over to the next read instead of dropping it.
        var decoder = UTF8ChunkDecoder()
        func emit(_ chunk: Data) {
            if binary {
                deliverBinaryChunk(requestId, chunk)
                return
            }
            let text = decoder.decode(chunk)
            guard !text.isEmpty else { return }
            deliverChunk(requestId, rewriter?.process(text) ?? text)
        }
        var failure: Error?
        var reader = bytes.makeAsyncIterator()
        do {
            while try await Self.readChunk(into: &buffer, from: &reader, limit: 4096, splitOnNewline: !binary) {
                meter.consume(buffer)
                emit(buffer)
                buffer.removeAll(keepingCapacity: true)
            }
            meter.markComplete()
        } catch {
            failure = error
        }
        meter.consume(buffer)
        emit(buffer)
        if !binary {
            let tail = decoder.finish()
            if !tail.isEmpty { deliverChunk(requestId, rewriter?.process(tail) ?? tail) }
            if let tail = rewriter?.finish() {
                deliverChunk(requestId, tail)
            }
        }
        return failure
    }

    /// Reads the response body on into `buffer` until it holds `limit`
    /// bytes or, with `splitOnNewline`, a line. True when a chunk is ready;
    /// false once the body ended (`buffer` keeps any rest). Nonisolated, so
    /// the byte-by-byte reading runs off the main actor in the same task
    /// (cancellation and URLSession's backpressure unchanged) and only each
    /// chunk comes back to it: read byte by byte on the main actor, a reply
    /// moved at about 75 KB/s. `buffer` is inout so the bytes read before a
    /// connection drops stay with the caller to deliver and meter.
    nonisolated static func readChunk(
        into buffer: inout Data,
        from reader: inout URLSession.AsyncBytes.AsyncIterator,
        limit: Int,
        splitOnNewline: Bool = false
    ) async throws -> Bool {
        while let byte = try await reader.next() {
            buffer.append(byte)
            if buffer.count >= limit || (splitOnNewline && byte == 0x0A) { return true }
        }
        return false
    }

    // MARK: - Bridge delivery

    /// Hand a reply to the bridge script in the app's main frame. The request
    /// id and message travel as arguments (never spliced into script text),
    /// and the message is a JSON string, so any Unicode arrives intact.
    private func deliver(requestId: String, message: [String: Any]) {
        guard Self.isValidRequestId(requestId),
              let json = Self.encodeMessage(message) else { return }
        webView?.callAsyncJavaScript(
            "if (window.__byokyBridge) { window.__byokyBridge._deliver(requestId, message); }",
            arguments: ["requestId": requestId, "message": json],
            in: nil,
            in: .page,
            completionHandler: nil
        )
    }

    nonisolated static func encodeMessage(_ message: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: message) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// A request that threw. Nothing is sent once the request was cancelled
    /// (page closed, wallet locked). The text is fixed: an error's own
    /// description isn't written for the app and may quote the request.
    private func deliverFailure(requestId: String, error: Error) {
        guard !Task.isCancelled else { return }
        switch error {
        case let refusal as UpstreamRefusal:
            deliverProxyError(requestId: requestId, code: refusal.code, message: refusal.message, status: refusal.status)
        case let error as TranslationEngine.EngineError:
            deliverProxyError(requestId: requestId, code: error.pageCode, message: error.pageMessage)
        default:
            let message = error is URLError ? Self.unreachableMessage : Self.requestFailedMessage
            deliverProxyError(requestId: requestId, code: "PROXY_ERROR", message: message)
        }
    }

    nonisolated static let unreachableMessage = "Couldn't reach the provider. Check the connection and try again."
    nonisolated static let requestFailedMessage = "Request failed"
    nonisolated static let connectionLostMessage = "Upstream connection lost"
    nonisolated static let invalidResponseMessage = "The provider sent an invalid response"

    /// Largest error body handed to core for translation into the app's
    /// dialect; a bigger one is passed on as sent, as it arrives.
    nonisolated static let defaultMaxTranslatedErrorBytes = 1_048_576

    /// HTTP status of a proxy error, as the extension and Android send it.
    nonisolated static func status(forErrorCode code: String) -> Int {
        switch code {
        case "SESSION_EXPIRED": 401
        case "PROVIDER_UNAVAILABLE", "INVALID_URL", ProxyPolicy.endpointNotAllowedCode: 403
        // A request the destination can't serve, named by core.
        case "INVALID_BODY", "INVALID_JSON", "TRANSLATION_NOT_SUPPORTED", "ROUTING_UNSUPPORTED", "UNSUPPORTED_FEATURE": 400
        case "QUOTA_EXCEEDED": 429
        case "PROXY_ERROR", "TRANSLATION_FAILED", "SWAP_FAILED": 502
        default: 500
        }
    }

    private func deliverProxyError(requestId: String, code: String, message: String, status: Int? = nil) {
        let status = status ?? Self.status(forErrorCode: code)
        deliver(requestId: requestId, message: [
            "type": "BYOKY_PROXY_RESPONSE_ERROR", "requestId": requestId,
            "status": status,
            "error": ["code": code, "message": message],
        ])
    }
}

/// A translated request's error body (non-2xx). It is held for translation
/// into the app's dialect only up to `limit` bytes: once it grows past that,
/// what was held and everything after it is passed on as sent, as it
/// arrives, so a huge or endless error body is never buffered whole.
struct TranslatedErrorBody {
    let limit: Int
    private var held = Data()
    private var passingThrough = false
    private var decoder = UTF8ChunkDecoder()

    init(limit: Int) {
        self.limit = limit
    }

    /// Take the next bytes of the body. Returns the text to deliver now:
    /// empty while the body is still held for translation.
    mutating func append(_ bytes: Data) -> String {
        if passingThrough { return decoder.decode(bytes) }
        held.append(bytes)
        guard held.count > limit else { return "" }
        passingThrough = true
        let text = decoder.decode(held)
        held = Data()
        return text
    }

    /// The body ended: the rest to deliver. A body within the limit goes
    /// through `translate`, and as sent when that gives nil.
    mutating func finish(translate: (String) -> String?) -> String {
        if passingThrough { return decoder.finish() }
        let body = String(decoding: held, as: UTF8.self)
        held = Data()
        return translate(body) ?? body
    }
}
