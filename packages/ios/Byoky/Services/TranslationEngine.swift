import Foundation
import JavaScriptCore

/// Bridges native code to the byoky cross-family translation layer.
///
/// The translation layer lives in @byoky/core and is shipped as a self-contained
/// IIFE bundle (Resources/mobile.js, built by tsup). On first use we evaluate
/// the bundle into a JSContext on a dedicated serial queue and cache references
/// to the global BYOKY_TRANSLATE bridge object. All native callers go through
/// this engine — there is no native port of the translate layer, by design.
/// One source of truth, no Swift/Kotlin/TS divergence to debug.
///
/// Threading: JavaScriptCore JSContext is not thread-safe. We pin all JS work
/// to a single serial DispatchQueue so callers from any actor / queue can hop
/// into the engine safely. The native HTTP client (URLSession) stays on its
/// own queue; the translation step is a microsecond-scale string transform
/// inside the proxy pipeline.
///
/// Stream translators are stateful (they accumulate SSE buffer state across
/// chunks) so we can't expose them as native objects. Instead the JS side
/// holds them in a handle table and we pass integer handles back and forth.
final class TranslationEngine {
    static let shared = TranslationEngine()

    private let queue = DispatchQueue(label: "com.byoky.translation-engine")
    private var context: JSContext?
    private var bridge: JSValue?

    private init() {}

    /// Errors surfaced to native callers. JS exceptions thrown inside the
    /// bundle (e.g. TranslationError for unrepresentable features) are wrapped
    /// in `.translationFailed`, with the TranslationError's code when it has
    /// one. Bundle/load failures are `.bundleLoadFailed`.
    enum EngineError: LocalizedError {
        case bundleNotFound
        case bundleLoadFailed(String)
        case bridgeNotInitialized
        case translationFailed(code: String?, message: String)
        case invalidResult

        var errorDescription: String? {
            switch self {
            case .bundleNotFound:
                return "TranslationEngine: mobile.js bundle not found in app resources"
            case .bundleLoadFailed(let msg):
                return "TranslationEngine: failed to evaluate bundle: \(msg)"
            case .bridgeNotInitialized:
                return "TranslationEngine: BYOKY_TRANSLATE global not exposed by bundle"
            case .translationFailed(_, let message):
                return "TranslationEngine: \(message)"
            case .invalidResult:
                return "TranslationEngine: bridge returned an invalid result"
            }
        }

        /// Error code for the page: the TranslationError's own code (e.g.
        /// `UNSUPPORTED_FEATURE`), or `TRANSLATION_FAILED`.
        var pageCode: String {
            if case .translationFailed(let code?, _) = self { return code }
            return "TRANSLATION_FAILED"
        }

        /// Error message for the page, without the engine prefix.
        var pageMessage: String {
            if case .translationFailed(_, let message) = self { return message }
            return errorDescription ?? "Translation failed"
        }
    }

    // MARK: - Initialization

    /// Lazily evaluate the bundle and grab the bridge global. Idempotent and
    /// thread-safe (all work happens on `queue`). Call this from a background
    /// queue at app startup if you want to avoid first-call latency on the
    /// hot path.
    func warmUp() throws {
        try queue.sync {
            try ensureLoadedLocked()
        }
    }

    /// Caller must already hold `queue` (i.e. inside a `queue.sync` block).
    private func ensureLoadedLocked() throws {
        if bridge != nil { return }

        guard let url = Bundle.main.url(forResource: "mobile", withExtension: "js") else {
            throw EngineError.bundleNotFound
        }
        let source: String
        do {
            source = try String(contentsOf: url, encoding: .utf8)
        } catch {
            throw EngineError.bundleLoadFailed(error.localizedDescription)
        }

        guard let ctx = JSContext() else {
            throw EngineError.bundleLoadFailed("could not allocate JSContext")
        }

        var captured: String?
        ctx.exceptionHandler = { _, exception in
            captured = exception?.toString() ?? "unknown JS error"
        }

        Self.installURLPolyfill(in: ctx)
        ctx.evaluateScript(source)
        if let err = captured {
            throw EngineError.bundleLoadFailed(err)
        }
        // From here on keep exceptions on the context, where
        // `pendingException()` reads them. A custom handler that doesn't
        // store them hides every JS error behind `.invalidResult`.
        ctx.exceptionHandler = { context, exception in
            context?.exception = exception
        }

        guard let global = ctx.objectForKeyedSubscript("BYOKY_TRANSLATE"),
              !global.isUndefined,
              !global.isNull else {
            throw EngineError.bridgeNotInitialized
        }

        self.context = ctx
        self.bridge = global
    }

    // MARK: - URL polyfill
    //
    // JavaScriptCore has no WHATWG `URL`. The core bundle uses it to vet
    // credential base URLs (`resolveProviderBaseUrl`) and to match endpoints;
    // without it every `new URL()` throws, so e.g. Azure rewrites come back
    // null. This installs a minimal Foundation-backed stand-in exposing the
    // fields the bundle reads (single-argument constructor only).

    private static func installURLPolyfill(in ctx: JSContext) {
        let parse: @convention(block) (String) -> NSDictionary? = { input in
            urlParts(input).map { $0 as NSDictionary }
        }
        ctx.setObject(parse, forKeyedSubscript: "__byokyParseURL" as NSString)
        ctx.evaluateScript("""
        (function (g) {
            if (typeof g.URL !== 'undefined') return;
            function URL(input, base) {
                if (base !== undefined) throw new TypeError('URL: base argument not supported');
                var s = String(input);
                var parts = g.__byokyParseURL(s);
                // No input in the message: Gemini keys travel in the query.
                if (!parts) throw new TypeError('Invalid URL');
                for (var k in parts) this[k] = parts[k];
            }
            URL.prototype.toString = function () { return this.href; };
            URL.prototype.toJSON = function () { return this.href; };
            g.URL = URL;
        })(this);
        """)
    }

    private static let defaultPorts = ["http": 80, "https": 443, "ws": 80, "wss": 443, "ftp": 21]

    /// WHATWG-style components (`protocol` with its colon, `hostname`
    /// lowercased with IPv6 brackets, `port` empty when default, `search` /
    /// `hash` with their prefix or empty, `origin`). Nil when the string isn't
    /// an absolute URL, or a special-scheme URL has no host.
    static func urlParts(_ input: String) -> [String: String]? {
        // Fail closed like core's url-fallback: reject whitespace and control
        // characters rather than trimming them away.
        guard input.unicodeScalars.allSatisfy({ !CharacterSet.whitespacesAndNewlines.contains($0) && !CharacterSet.controlCharacters.contains($0) }),
              let components = URLComponents(string: input),
              let scheme = components.scheme?.lowercased(), !scheme.isEmpty else { return nil }
        let isSpecial = defaultPorts[scheme] != nil

        var hostname = (components.percentEncodedHost ?? "").lowercased()
        if hostname.contains(":") && !hostname.hasPrefix("[") { hostname = "[\(hostname)]" }
        if isSpecial && hostname.isEmpty { return nil }

        var port = ""
        if let value = components.port, value != defaultPorts[scheme] { port = String(value) }
        let host = port.isEmpty ? hostname : "\(hostname):\(port)"

        var pathname = components.percentEncodedPath
        if pathname.isEmpty && isSpecial { pathname = "/" }
        let query = components.percentEncodedQuery ?? ""
        let fragment = components.percentEncodedFragment ?? ""
        let search = query.isEmpty ? "" : "?\(query)"
        let hash = fragment.isEmpty ? "" : "#\(fragment)"
        let username = components.percentEncodedUser ?? ""
        let password = components.percentEncodedPassword ?? ""

        var userinfo = ""
        if !username.isEmpty || !password.isEmpty {
            userinfo = username + (password.isEmpty ? "" : ":\(password)") + "@"
        }
        let authority = components.percentEncodedHost == nil ? "" : "//\(userinfo)\(host)"
        return [
            "href": "\(scheme):\(authority)\(pathname)\(search)\(hash)",
            "protocol": "\(scheme):",
            "username": username,
            "password": password,
            "host": host,
            "hostname": hostname,
            "port": port,
            "pathname": pathname,
            "search": search,
            "hash": hash,
            "origin": isSpecial ? "\(scheme)://\(host)" : "null",
        ]
    }

    // MARK: - Translation API
    //
    // All methods take a `TranslationContext` (encoded as JSON) plus a string
    // body. Returning Swift Strings keeps the bridge contract minimal — no
    // native object marshaling. Errors propagate as Swift `EngineError`.

    /// Translate a request body from src to dst dialect.
    func translateRequest(contextJson: String, body: String) throws -> String {
        try invokeString("translateRequest", args: [contextJson, body])
    }

    /// Translate a non-streaming response body from dst back to src dialect.
    func translateResponse(contextJson: String, body: String) throws -> String {
        try invokeString("translateResponse", args: [contextJson, body])
    }

    /// A provider's error body (a non-2xx reply to a translated request) in
    /// the app's dialect, via core's `translateErrorResponse`, with the app
    /// dialect's error type for `status` (the HTTP status, which the app
    /// gets unchanged). Nil when the body isn't an error core can parse (an
    /// HTML gateway page, say), on any failure, and when the bundle predates
    /// that export: the caller then passes the body on as sent.
    func translateErrorResponse(contextJson: String, body: String, status: Int? = nil) -> String? {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge,
                      let fn = bridge.objectForKeyedSubscript("translateErrorResponse"), !fn.isUndefined else { return nil }
                context?.exception = nil
                let args: [Any] = status.map { [contextJson, body, $0] } ?? [contextJson, body]
                let result = bridge.invokeMethod("translateErrorResponse", withArguments: args)
                if pendingException() != nil { return nil }
                guard let result, result.isString, let translated = result.toString(), !translated.isEmpty else { return nil }
                return translated
            }
        } catch {
            return nil
        }
    }

    /// Open a stateful stream translator. Returns an integer handle that
    /// must be passed to `processStreamChunk` / `flushStreamTranslator` and
    /// eventually released via either `flush` (which releases) or
    /// `releaseStreamTranslator` (which discards without flushing).
    func createStreamTranslator(contextJson: String) throws -> Int {
        try queue.sync {
            try ensureLoadedLocked()
            guard let bridge = self.bridge else { throw EngineError.bridgeNotInitialized }
            context?.exception = nil
            let result = bridge.invokeMethod("createStreamTranslator", withArguments: [contextJson])
            if let err = pendingException() { throw err }
            guard let result, result.isNumber else { throw EngineError.invalidResult }
            return Int(result.toInt32())
        }
    }

    /// Process one upstream SSE chunk through a stream handle. Returns the
    /// translated chunk (may be empty if the parser is mid-event).
    func processStreamChunk(handle: Int, chunk: String) throws -> String {
        try invokeString("processStreamChunk", args: [handle, chunk])
    }

    /// Flush any buffered output for a stream handle and release it.
    func flushStreamTranslator(handle: Int) throws -> String {
        try invokeString("flushStreamTranslator", args: [handle])
    }

    /// Release a stream handle without flushing (e.g. on cancellation).
    /// Safe to call on an unknown handle.
    func releaseStreamTranslator(handle: Int) {
        queue.sync {
            try? ensureLoadedLocked()
            bridge?.invokeMethod("releaseStreamTranslator", withArguments: [handle])
            _ = pendingException()
        }
    }

    /// Bundle version, for debug surfaces.
    var bundleVersion: String? {
        queue.sync {
            try? ensureLoadedLocked()
            return bridge?.objectForKeyedSubscript("version")?.toString()
        }
    }

    // MARK: - Routing helpers
    //
    // Wrappers around bridge functions used by RoutingResolver. The native side
    // intentionally does not duplicate the family→providers mapping — it lives
    // in core. These thin wrappers are the only place mobile asks "is this
    // pair translatable?" and "what's the destination URL?"

    /// True iff a request from `srcProviderId` should be translated to
    /// `dstProviderId`. False on errors / unknown providers — caller treats
    /// false as "no translation, use direct credential lookup".
    func shouldTranslate(srcProviderId: String, dstProviderId: String) -> Bool {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge else { return false }
                guard let result = bridge.invokeMethod("shouldTranslate", withArguments: [srcProviderId, dstProviderId]) else {
                    return false
                }
                if pendingException() != nil { return false }
                return result.toBool()
            }
        } catch {
            return false
        }
    }

    /// True iff both providers live in the same known family — i.e. the
    /// routing resolver can perform a *same-family swap* (different provider
    /// id and credential, identical wire format). Distinct from
    /// `shouldTranslate`, which is only true for *cross*-family pairs.
    func sameFamily(srcProviderId: String, dstProviderId: String) -> Bool {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge else { return false }
                guard let result = bridge.invokeMethod("sameFamily", withArguments: [srcProviderId, dstProviderId]) else {
                    return false
                }
                if pendingException() != nil { return false }
                return result.toBool()
            }
        } catch {
            return false
        }
    }

    /// The model routing names for `providerId` when nothing else does: the
    /// auto cross-family fallback and a cross-family group saved without a
    /// model (core `autoRouteModelFor`). Nil when routing must skip the
    /// provider, and on errors (including a bundle without the export).
    func autoRouteModel(for providerId: String) -> String? {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge,
                      let fn = bridge.objectForKeyedSubscript("autoRouteModelFor"), !fn.isUndefined else { return nil }
                let result = bridge.invokeMethod("autoRouteModelFor", withArguments: [providerId])
                if pendingException() != nil { return nil }
                guard let result, result.isString, let model = result.toString(), !model.isEmpty else { return nil }
                return model
            }
        } catch {
            return nil
        }
    }

    /// What a request that used `usage` cost, estimated from the list prices
    /// of `date` (core `costOf`: one price table and one formula for every
    /// wallet). Nil when no price is known.
    func costOf(_ usage: UsageParser.TokenUsage, providerId: String, model: String?, authMethod: AuthMethod, at date: Date) -> RequestCost? {
        let counts = [
            "inputTokens": usage.inputTokens, "outputTokens": usage.outputTokens,
            "cacheReadTokens": usage.cached.read, "cacheWriteTokens": usage.cached.write, "cacheWriteLongTokens": usage.cached.writeLong,
        ]
        guard let json = try? JSONSerialization.data(withJSONObject: counts) else { return nil }
        return optionalString("costOf", args: [
            String(decoding: json, as: UTF8.self), providerId, model ?? NSNull(), authMethod.rawValue,
            (date.timeIntervalSince1970 * 1000).rounded(),
        ]).flatMap(RequestCost.init(json:))
    }

    /// What the price of a request depends on, read by core
    /// (`requestPricing`) from the request as it goes to the provider.
    /// `body` is nil for one that isn't plain text, with `encoded` true.
    func requestPricing(method: String, url: String, body: String?, encoded: Bool) -> RequestPricing {
        optionalString("requestPricing", args: [method, url, body ?? NSNull(), encoded]).flatMap(RequestPricing.init(json:)) ?? .unreadable
    }

    /// What `rewriteRequestModel` made of a request.
    enum ModelRewrite: Equatable {
        /// The body with the pinned model, fitted to that model's request rules.
        case body(String)
        /// The model can't serve the request; `message` is written for the app.
        case refused(code: String, message: String)
    }

    /// Point a request at the model a group pins within the app's own family
    /// and fit it to that model's request rules (core `rewriteRequestModel`).
    /// Nil on errors, including a bundle without the export: the caller then
    /// only renames the model.
    func rewriteRequestModel(dstProviderId: String, url: String, body: String, model: String) -> ModelRewrite? {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge,
                      let fn = bridge.objectForKeyedSubscript("rewriteRequestModel"), !fn.isUndefined else { return nil }
                context?.exception = nil
                let result = bridge.invokeMethod("rewriteRequestModel", withArguments: [dstProviderId, url, body, model])
                if pendingException() != nil { return nil }
                guard let result, result.isString, let json = result.toString(),
                      let answer = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return nil }
                if let body = answer["body"] as? String { return .body(body) }
                if let error = answer["error"] as? [String: Any],
                   let code = error["code"] as? String, let message = error["message"] as? String {
                    return .refused(code: code, message: message)
                }
                return nil
            }
        } catch {
            return nil
        }
    }

    /// True iff `url` is the chat endpoint of `providerId`'s family: the only
    /// request shape a translation or same-family swap can carry, since both
    /// rewrite the request onto the destination's chat endpoint. False on
    /// errors and unknown providers.
    func isChatEndpoint(providerId: String, url: String) -> Bool {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge else { return false }
                guard let result = bridge.invokeMethod("isChatEndpoint", withArguments: [providerId, url]) else {
                    return false
                }
                if pendingException() != nil { return false }
                return result.toBool()
            }
        } catch {
            return false
        }
    }

    /// Build a JSON-encoded TranslationContext for use with translateRequest /
    /// translateResponse / createStreamTranslator. Throws if either provider
    /// is outside a known family — caller is expected to gate on
    /// shouldTranslate or needsTranslation first. `body` is the app's request
    /// and `url` the one it called: core reads from them which of OpenAI's two
    /// APIs each side speaks, and what the reply has to know of the request.
    func buildTranslationContext(
        srcProviderId: String,
        dstProviderId: String,
        srcModel: String,
        dstModel: String,
        isStreaming: Bool,
        requestId: String,
        body: String = "",
        url: String = ""
    ) throws -> String {
        try invokeString(
            "buildTranslationContext",
            args: [srcProviderId, dstProviderId, srcModel, dstModel, isStreaming, requestId, body, url]
        )
    }

    /// Whether a request that stays in its provider family has to be
    /// translated all the same, because one side speaks OpenAI's Responses API
    /// and the other Chat Completions (core `needsTranslation`). `url` and
    /// `body` are the app's. False on errors.
    func needsTranslation(srcProviderId: String, dstProviderId: String, dstModel: String, url: String, body: String) -> Bool {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let result = bridge?.invokeMethod("needsTranslation", withArguments: [srcProviderId, dstProviderId, dstModel, url, body]) else {
                    return false
                }
                return pendingException() == nil && result.toBool()
            }
        } catch {
            return false
        }
    }

    /// The URL a translated request goes to, on the API its context says.
    func rewriteTranslatedUrl(contextJson: String, overrideBaseUrl: String? = nil) -> String? {
        optionalString("rewriteTranslatedUrl", args: [contextJson, overrideBaseUrl ?? ""])
    }

    /// The URL for a same-family swap, on the API the app called at `url`.
    func rewriteSwappedUrl(
        srcProviderId: String, url: String, dstProviderId: String, model: String, stream: Bool, overrideBaseUrl: String? = nil
    ) -> String? {
        optionalString("rewriteSwappedUrl", args: [srcProviderId, url, dstProviderId, model, stream, overrideBaseUrl ?? ""])
    }

    /// Return JSON-encoded list of model entries for a provider, or "[]"
    /// if the registry has no entries. Used by the routing editor to suggest
    /// destination models. Caller decodes the JSON.
    func getModelsForProvider(_ providerId: String) -> String {
        do {
            return try invokeString("getModelsForProvider", args: [providerId])
        } catch {
            return "[]"
        }
    }

    /// How to ask a provider which models a key can use: `{path, headers}` as
    /// JSON, or nil when there is nothing to ask. See mobile-entry.ts.
    func modelListRequest(_ providerId: String) -> String? {
        optionalString("modelListRequest", args: [providerId])
    }

    /// The chat models in a provider's answer as a JSON array of
    /// `{id, displayName}`, or nil when it holds none.
    func parseModelList(_ providerId: String, body: String) -> String? {
        optionalString("parseModelList", args: [providerId, body])
    }

    /// Return a JSON-encoded summary for a single model id, or nil if the
    /// registry doesn't have it.
    func describeModel(_ modelId: String) -> String? {
        optionalString("describeModel", args: [modelId])
    }

    /// Call a bundle function that returns a string or null.
    private func optionalString(_ method: String, args: [Any]) -> String? {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge else { return nil }
                guard let result = bridge.invokeMethod(method, withArguments: args) else {
                    return nil
                }
                if pendingException() != nil { return nil }
                if result.isNull || result.isUndefined { return nil }
                return result.toString()
            }
        } catch {
            return nil
        }
    }

    /// Inspect a request body and return the capability fingerprint it uses
    /// (tools / vision / structured output / extended reasoning). The native
    /// side calls this from `WalletStore.logRequest` so each entry's
    /// `usedCapabilities` is populated at log time. Returns the empty set on
    /// any error — capability detection is best-effort, never fatal.
    func detectRequestCapabilities(body: Data?) -> CapabilitySet {
        guard let body, let bodyString = String(data: body, encoding: .utf8) else {
            return .empty
        }
        do {
            let json = try invokeString("detectRequestCapabilities", args: [bodyString])
            guard let data = json.data(using: .utf8),
                  let parsed = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return .empty
            }
            return CapabilitySet(
                tools: parsed["tools"] as? Bool ?? false,
                vision: parsed["vision"] as? Bool ?? false,
                structuredOutput: parsed["structuredOutput"] as? Bool ?? false,
                reasoning: parsed["reasoning"] as? Bool ?? false,
            )
        } catch {
            return .empty
        }
    }

    /// Apply Claude-Code request-shape compatibility transforms to an
    /// Anthropic OAuth request body. Returns the rewritten body and the
    /// alias→original tool name map (empty if no rewriting was needed).
    ///
    /// The body prefix/system relocation always fires when the credential is
    /// an Anthropic setup token; tool-name rewriting only fires when tools[]
    /// contains non-PascalCase names. The caller must thread `toolNameMap`
    /// through to the response path (SSE rewriter or JSON body rewriter) so
    /// upstream frameworks see their original tool names.
    func prepareClaudeCodeBody(_ body: String) throws -> (body: String, toolNameMap: [String: String]) {
        let json = try invokeString("prepareClaudeCodeBody", args: [body])
        guard let data = json.data(using: .utf8),
              let parsed = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw EngineError.invalidResult
        }
        let rewrittenBody = parsed["body"] as? String ?? body
        let map = parsed["toolNameMap"] as? [String: String] ?? [:]
        return (rewrittenBody, map)
    }

    /// Open a stateful Claude-Code SSE rewriter. Empty `toolNameMap` → the
    /// rewriter is a no-op passthrough. Returns a handle that must be passed
    /// to `processClaudeCodeSSE` / `flushClaudeCodeSSE` and eventually
    /// released via flush or `releaseClaudeCodeSSE`.
    func createClaudeCodeSSERewriter(toolNameMap: [String: String]) throws -> Int {
        let data = try JSONSerialization.data(withJSONObject: toolNameMap)
        let mapJson = String(data: data, encoding: .utf8) ?? "{}"
        return try queue.sync {
            try ensureLoadedLocked()
            guard let bridge = self.bridge else { throw EngineError.bridgeNotInitialized }
            context?.exception = nil
            let result = bridge.invokeMethod("createClaudeCodeSSERewriter", withArguments: [mapJson])
            if let err = pendingException() { throw err }
            guard let result, result.isNumber else { throw EngineError.invalidResult }
            return Int(result.toInt32())
        }
    }

    /// Process one upstream SSE chunk through a Claude Code rewriter handle.
    func processClaudeCodeSSE(handle: Int, chunk: String) throws -> String {
        try invokeString("processClaudeCodeSSE", args: [handle, chunk])
    }

    /// Flush any buffered output for a Claude Code rewriter handle and
    /// release it.
    func flushClaudeCodeSSE(handle: Int) throws -> String {
        try invokeString("flushClaudeCodeSSE", args: [handle])
    }

    /// Release a Claude Code rewriter handle without flushing.
    func releaseClaudeCodeSSE(handle: Int) {
        queue.sync {
            try? ensureLoadedLocked()
            bridge?.invokeMethod("releaseClaudeCodeSSE", withArguments: [handle])
            _ = pendingException()
        }
    }

    /// Rewrite `tool_use.name` in a non-streaming Anthropic Messages JSON
    /// response body using the alias→original map. Empty map or unparseable
    /// JSON → body returned unchanged.
    func rewriteClaudeCodeJSONBody(toolNameMap: [String: String], body: String) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: toolNameMap)
        let mapJson = String(data: data, encoding: .utf8) ?? "{}"
        return try invokeString("rewriteClaudeCodeJSONBody", args: [mapJson, body])
    }

    /// Rewrite an upstream URL when routing cross-family. The SDK built the
    /// source URL against the source provider's base + path; we replace it
    /// with the destination provider's canonical chat endpoint, which may
    /// have a different shape (e.g. gemini puts the model in the path).
    /// Returns nil when the destination has no adapter or can't build a URL.
    func rewriteProxyUrl(dstProviderId: String, model: String, stream: Bool, overrideBaseUrl: String? = nil) -> String? {
        do {
            return try queue.sync {
                try ensureLoadedLocked()
                guard let bridge = self.bridge else { return nil }
                let override = overrideBaseUrl ?? ""
                guard let result = bridge.invokeMethod("rewriteProxyUrl", withArguments: [dstProviderId, model, stream, override]) else {
                    return nil
                }
                if pendingException() != nil { return nil }
                if result.isNull || result.isUndefined { return nil }
                return result.toString()
            }
        } catch {
            return nil
        }
    }

    // MARK: - Internals

    private func invokeString(_ method: String, args: [Any]) throws -> String {
        try queue.sync {
            try ensureLoadedLocked()
            guard let bridge = self.bridge else { throw EngineError.bridgeNotInitialized }
            context?.exception = nil
            let result = bridge.invokeMethod(method, withArguments: args)
            if let err = pendingException() {
                throw err
            }
            guard let result, result.isString else {
                throw EngineError.invalidResult
            }
            return result.toString() ?? ""
        }
    }

    /// Pull and clear any pending JS exception captured by the context's
    /// exception handler. Caller holds `queue`.
    private func pendingException() -> EngineError? {
        guard let ctx = context else { return nil }
        guard let exception = ctx.exception, !exception.isUndefined else { return nil }
        ctx.exception = nil
        return Self.engineError(from: exception)
    }

    /// A thrown JS value as an engine error: a TranslationError's `code`
    /// (only when it looks like one, so the page gets a fixed vocabulary)
    /// and its `message`.
    static func engineError(from exception: JSValue) -> EngineError {
        var code: String?
        if let value = exception.objectForKeyedSubscript("code"), value.isString,
           let string = value.toString(),
           string.range(of: #"^[A-Z][A-Z0-9_]{0,63}$"#, options: .regularExpression) != nil {
            code = string
        }
        var message = exception.toString() ?? "Translation failed"
        if let value = exception.objectForKeyedSubscript("message"), value.isString,
           let string = value.toString(), !string.isEmpty {
            message = string
        }
        return .translationFailed(code: code, message: message)
    }

    // MARK: - Self-test
    //
    // Phase 1b ships without a wired-up XCTest target (none exists in the
    // project today). This method gives a debug surface to verify the bundle
    // loads and the bridge round-trips correctly. Call from a Settings debug
    // screen or app launch in DEBUG builds. Returns a multi-line report.

    func runSelfTest() -> String {
        var lines: [String] = []
        do {
            try warmUp()
            lines.append("✓ bundle loaded")
            if let v = bundleVersion {
                lines.append("  bundle version: \(v)")
            }

            let ctxJson = """
            {"srcFamily":"anthropic","dstFamily":"openai",\
            "srcProviderId":"anthropic","dstProviderId":"openai",\
            "srcModel":"claude-sonnet-5-5","dstModel":"gpt-5.5"}
            """
            let reqBody = """
            {"model":"claude-sonnet-5-5","max_tokens":100,\
            "messages":[{"role":"user","content":"hi"}]}
            """

            let translated = try translateRequest(contextJson: ctxJson, body: reqBody)
            lines.append("✓ translateRequest round-trip")
            lines.append("  output: \(translated.prefix(120))...")

            let handle = try createStreamTranslator(contextJson: ctxJson)
            lines.append("✓ createStreamTranslator → handle \(handle)")
            releaseStreamTranslator(handle: handle)
            lines.append("✓ releaseStreamTranslator")

            lines.append("--- self-test passed ---")
        } catch {
            lines.append("✗ self-test failed: \(error.localizedDescription)")
        }
        return lines.joined(separator: "\n")
    }
}
