import Foundation

/// Decides whether an incoming proxy request gets translated to a different
/// provider family, and if so, picks the destination credential.
///
/// This is the mobile port of `resolveCrossFamilyRoute` from
/// `packages/extension/entrypoints/background.ts:2909`. Pure logic over
/// (group, requestedProviderId, credentials). Translation feasibility checks
/// (`shouldTranslate`) are delegated to the JS bridge so the family →
/// providers mapping stays in core, not duplicated across Swift + Kotlin.
///
/// Mobile uses the default group as the global routing rule because the SDK
/// protocol doesn't yet carry per-app origin. Phase 2's data model supports
/// multiple groups for forward compat; the proxy currently only consults the
/// default.
struct RoutingResolver {
    /// Resolve the routing decision for a request.
    ///
    /// Resolution order (matches the extension's background.ts):
    ///   1. Cross-family translation (group binds to a different family)
    ///   2. Same-family swap (group binds to a different openai-family
    ///      provider with the same wire format)
    ///   3. Direct credential for the provider the SDK called — unless the
    ///      app's group binds another provider: a group 1 and 2 can't serve
    ///      (no model to translate with, its key deleted, a stale pin) gets
    ///      nothing, never the app's own key
    ///   4. Auto cross-family translation — opportunistic fallback when the
    ///      user holds credentials only in other families and the app has no
    ///      group binding. Skipped when a group is set (group intent wins).
    ///
    /// Returns `nil` (signaling "no credential available") only when none of
    /// the above yields a usable credential, or when the way leads to what is
    /// left of a Claude setup token (`isRetired`). The app then waits for the
    /// user, rather than running up a bill on another key.
    ///
    /// A group's credential pin only counts when that key belongs to the
    /// group's provider (core's `pinnedCredential`): groups aren't integrity
    /// protected, and a pin to another provider's key must never send that
    /// key to the group's provider.
    static func resolve(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine = .shared
    ) -> RoutingDecision? {
        let picked = pick(requestedProviderId: requestedProviderId, requestedModel: requestedModel,
                          group: group, credentials: credentials, engine: engine)
        return picked?.credential.isRetired == true ? nil : picked
    }

    /// Whether `resolve` found nothing because the way leads to a Claude
    /// setup token (core's `isRouteRetired`).
    static func isRetired(
        requestedProviderId: String,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine = .shared
    ) -> Bool {
        pick(requestedProviderId: requestedProviderId, requestedModel: nil,
             group: group, credentials: credentials, engine: engine)?.credential.isRetired == true
    }

    private static func pick(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine
    ) -> RoutingDecision? {
        // 1. Cross-family translation.
        if let cross = tryCrossFamily(
            requestedProviderId: requestedProviderId,
            requestedModel: requestedModel,
            group: group,
            credentials: credentials,
            engine: engine
        ) {
            return cross
        }

        // 2. Same-family swap.
        if let swap = trySameFamilySwap(
            requestedProviderId: requestedProviderId,
            group: group,
            credentials: credentials,
            engine: engine
        ) {
            return swap
        }

        // 3. Direct credential match. When the group also pins a model for
        // this provider, surface it so the proxy rewrites the body — the
        // group is the strongest routing force, stronger than the SDK's
        // model choice. A group bound to this provider with a pinned key
        // uses exactly that key; a stale pin resolves to nothing rather than
        // silently spending another key (core's resolveRoute does the same).
        let override: String? = (group?.providerId == requestedProviderId)
            ? group?.model?.nilIfEmpty
            : nil
        if let group, group.providerId == requestedProviderId, let pinnedId = group.credentialId {
            guard let pinned = credentials.first(where: { $0.id == pinnedId && $0.providerId == requestedProviderId }) else { return nil }
            return RoutingDecision(credential: pinned, translation: nil, modelOverride: override)
        }
        // A group bound to another provider that steps 1 and 2 couldn't
        // serve never falls back to the app's own key: the user routed this
        // app away from it (e.g. onto a local server). The empty providerId
        // is the default group, which binds nothing. Core's resolveRoute
        // does the same.
        if let group, !group.providerId.isEmpty, group.providerId != requestedProviderId { return nil }
        if let cred = credentials.first(where: { $0.providerId == requestedProviderId }) {
            return RoutingDecision(credential: cred, translation: nil, modelOverride: override)
        }

        // 4. Auto cross-family translation. Fires only when the app has no
        //    explicit group binding — the default sentinel group (empty
        //    providerId) counts as "no binding" because the user hasn't
        //    expressed routing intent. When the user HAS set a group, we
        //    never silently route around it; returning nil here surfaces
        //    PROVIDER_UNAVAILABLE so the stale config gets noticed.
        let hasExplicitGroup = (group?.providerId.isEmpty == false)
        if !hasExplicitGroup {
            if let auto = tryAutoCrossFamily(
                requestedProviderId: requestedProviderId,
                requestedModel: requestedModel,
                credentials: credentials,
                engine: engine
            ) {
                return auto
            }
        }

        return nil
    }

    /// The route a request takes when its group's own key can't serve it, or
    /// nil without a usable backup. The backup is decided by the same rules
    /// as a group of its own. One that leads to the same key and model is no
    /// backup. Core's `resolveBackupRoute`.
    static func resolveBackup(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine = .shared
    ) -> RoutingDecision? {
        guard let group, !group.providerId.isEmpty, let backup = group.backup, !backup.providerId.isEmpty else { return nil }
        // A group whose own key is gone is shown as broken, not papered over.
        guard let first = resolve(requestedProviderId: requestedProviderId, requestedModel: requestedModel,
                                  group: group, credentials: credentials, engine: engine) else { return nil }
        var asGroup = group
        asGroup.providerId = backup.providerId
        asGroup.credentialId = backup.credentialId
        // Another key of the group's provider answers with the group's model,
        // not the app's.
        asGroup.model = backup.model?.nilIfEmpty ?? (backup.providerId == group.providerId ? group.model : nil)
        asGroup.backup = nil
        guard let decision = resolve(requestedProviderId: requestedProviderId, requestedModel: requestedModel,
                                     group: asGroup, credentials: credentials, engine: engine) else { return nil }
        let same = decision.credential.id == first.credential.id && decision.routedModel == first.routedModel
        return same ? nil : decision
    }

    /// Whether a provider's answer means its key or service can't serve the
    /// request, so that a backup should: a refused or empty key (401, 402,
    /// 403), a limit (429) or a fault of the provider's (5xx). Anything else
    /// is about the request itself, which another key wouldn't change.
    static func isBackupStatus(_ status: Int) -> Bool {
        [401, 402, 403, 429].contains(status) || (500...599).contains(status)
    }

    /// How long a key that answered 429 is left alone, in milliseconds: what
    /// the provider asked for in `retry-after` (seconds or an HTTP date), a
    /// minute if it named nothing readable, and an hour at most.
    static func limitWaitMs(retryAfter: String?, now: Date) -> Int {
        let text = (retryAfter ?? "").trimmingCharacters(in: .whitespaces)
        var asked: Double = 0
        if text.range(of: #"^[0-9]+(\.[0-9]+)?$"#, options: .regularExpression) != nil {
            asked = (Double(text) ?? 0) * 1000
        } else if text.hasSuffix("GMT"), let date = httpDate.date(from: text) {
            asked = date.timeIntervalSince(now) * 1000
        }
        guard asked > 0 else { return 60_000 }
        return Int(min(asked.rounded(.up), 3_600_000))
    }

    private static let httpDate: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "GMT")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
        return formatter
    }()

    /// Whether a request for `providerId` from an app in `group` can be
    /// served at all, and with which key. A connect request names no model,
    /// and routing doesn't depend on one. Used for the connect response's
    /// per-provider `available` flags.
    static func canServe(
        providerId: String,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine = .shared
    ) -> Credential? {
        resolve(requestedProviderId: providerId, requestedModel: nil, group: group,
                credentials: credentials, engine: engine)?.credential
    }

    /// Cross-family resolution. Returns nil if any precondition fails.
    /// Mirrors `resolveCrossFamilyRoute`: the destination model is the
    /// group's, or else core's routing default for the group's provider.
    /// The request's own model doesn't matter: a request without one (a
    /// GET, a multipart upload) is still routed by the group, and `route`
    /// then refuses it as not a chat request rather than sending it to the
    /// provider the group routes this app away from. `srcModel` is empty
    /// then.
    private static func tryCrossFamily(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine
    ) -> RoutingDecision? {
        guard let group else { return nil }
        guard group.providerId != requestedProviderId else { return nil }
        guard let dstModel = group.model?.nilIfEmpty ?? engine.autoRouteModel(for: group.providerId) else { return nil }

        // Family compatibility check via the JS bridge — single source of truth.
        guard engine.shouldTranslate(srcProviderId: requestedProviderId, dstProviderId: group.providerId) else {
            return nil
        }

        // Pin enforcement: when a pin is set we honor it strictly. A stale
        // pin returns nil rather than silently swapping to a different
        // credential of the same provider — that would mask the user's
        // cost-attribution intent. A pin to another provider's key counts
        // as stale.
        let resolved: Credential?
        if let pinnedId = group.credentialId {
            resolved = credentials.first(where: { $0.id == pinnedId && $0.providerId == group.providerId })
        } else {
            resolved = credentials.first(where: { $0.providerId == group.providerId })
        }
        guard let cred = resolved else { return nil }

        return RoutingDecision(
            credential: cred,
            translation: RoutingTranslation(
                srcProviderId: requestedProviderId,
                dstProviderId: group.providerId,
                srcModel: requestedModel ?? "",
                dstModel: dstModel
            )
        )
    }

    /// Same-family swap resolution. Two providers in the same family (e.g.
    /// Groq and OpenAI, both in the openai family) speak identical wire
    /// protocols, so "routing" collapses to: swap credentials, rewrite the
    /// destination URL, and optionally override the body's model field.
    ///
    /// Preconditions (all must hold):
    ///   - a group exists
    ///   - the group targets a *different* provider than what the SDK called
    ///   - both providers are in the same family (per the JS bridge)
    ///   - a credential is available for the destination
    ///
    /// Notably, `group.model` is *not* required here — a swap works even
    /// when the group has no model pinned (we just forward the SDK's model).
    /// If the group does pin a model, we pass it along as `swapDstModel`
    /// so the caller can substitute it into the request body.
    private static func trySameFamilySwap(
        requestedProviderId: String,
        group: Group?,
        credentials: [Credential],
        engine: TranslationEngine
    ) -> RoutingDecision? {
        guard let group else { return nil }
        guard group.providerId != requestedProviderId else { return nil }

        // Must be same family AND not a no-op (different provider id).
        guard engine.sameFamily(srcProviderId: requestedProviderId, dstProviderId: group.providerId) else {
            return nil
        }

        // Strict pin enforcement: stale pin → nil, no silent fallback to a
        // different credential of the destination provider. A pin to another
        // provider's key counts as stale.
        let resolved: Credential?
        if let pinnedId = group.credentialId {
            resolved = credentials.first(where: { $0.id == pinnedId && $0.providerId == group.providerId })
        } else {
            resolved = credentials.first(where: { $0.providerId == group.providerId })
        }
        guard let cred = resolved else { return nil }

        return RoutingDecision(
            credential: cred,
            swapToProviderId: group.providerId,
            swapDstModel: group.model?.nilIfEmpty
        )
    }

    /// Auto cross-family fallback — mirrors `resolveAutoCrossFamilyRoute` in
    /// `packages/core/src/routing.ts`. Picks a translatable credential from
    /// the user's wallet when the app asks for a provider they don't hold.
    ///
    /// Candidate ordering (`Credential` on iOS has no `lastUsedAt` yet, so MRU
    /// degrades to family order + createdAt):
    ///   1. Family preference: anthropic > openai > gemini > cohere > other
    ///   2. Tiebreak by `createdAt` desc (newest credential first)
    ///
    /// The destination model is core's `autoRouteModelFor` for the
    /// candidate's provider; providers it names none for (OpenAI-compatible
    /// hosts other than OpenAI and OpenRouter, Azure, Ollama, LM Studio) are
    /// skipped. The `srcModel` field of RoutingTranslation is the inbound
    /// request's model, empty when it names none: like core, routing doesn't
    /// depend on it (`route` refuses a request that isn't chat).
    ///
    /// A request meant for a local server (Ollama, LM Studio) is never
    /// auto-routed: the app asked for a model on the user's own machine, so
    /// its prompts must not silently go to a paid cloud key. A group can
    /// still route it (core's `resolveAutoCrossFamilyRoute` does the same).
    private static func tryAutoCrossFamily(
        requestedProviderId: String,
        requestedModel: String?,
        credentials: [Credential],
        engine: TranslationEngine
    ) -> RoutingDecision? {
        // Defensive: if the user already holds the requested provider, the
        // direct-match branch above already took it and we never run. But
        // guard just in case callers invoke this method directly.
        if credentials.contains(where: { $0.providerId == requestedProviderId }) {
            return nil
        }
        if Provider.isLocal(requestedProviderId) { return nil }

        // A future createdAt (e.g. from a hand-edited backup) must not let a
        // credential jump the queue: treat it as "now".
        let now = Date()
        let sorted = credentials.sorted { a, b in
            let ao = familyOrder(for: a.providerId)
            let bo = familyOrder(for: b.providerId)
            if ao != bo { return ao < bo }
            return min(a.createdAt, now) > min(b.createdAt, now)
        }

        for cred in sorted {
            guard engine.shouldTranslate(srcProviderId: requestedProviderId, dstProviderId: cred.providerId) else {
                continue
            }
            guard let dstModel = engine.autoRouteModel(for: cred.providerId) else { continue }
            return RoutingDecision(
                credential: cred,
                translation: RoutingTranslation(
                    srcProviderId: requestedProviderId,
                    dstProviderId: cred.providerId,
                    srcModel: requestedModel ?? "",
                    dstModel: dstModel
                )
            )
        }

        return nil
    }

    /// Family preference index for tiebreaking auto cross-family candidate
    /// ordering. Mirrors `FAMILY_ORDER` in routing.ts — keep these in lockstep.
    /// Ollama and LM Studio (openai family in core) stay at 99: auto-routing
    /// never picks them, as there is no model it could name for them.
    private static func familyOrder(for providerId: String) -> Int {
        switch providerId {
        case "anthropic": return 0
        case "openai", "azure_openai", "groq", "together", "deepseek",
             "xai", "perplexity", "fireworks", "openrouter", "mistral":
            return 1
        case "gemini": return 2
        case "cohere": return 3
        default: return 99
        }
    }

    /// Human-readable message for a PROVIDER_UNAVAILABLE proxy error
    /// (core's `buildNoCredentialMessage`). `retired`: a Claude setup token
    /// served the app (`isRetired`), which comes before the other cases, and
    /// `userCredentialProviderIds` doesn't count what is left of one:
    ///   1. The app's group routes to a provider the user has no key for,
    ///      or has a key for but no model to translate with.
    ///   2. The user has keys, just not for the requested provider.
    ///   3. The wallet holds no keys at all.
    static func noCredentialMessage(
        requestedProviderId: String,
        userCredentialProviderIds: [String],
        group: Group?,
        retired: Bool = false,
        engine: TranslationEngine = .shared
    ) -> String {
        if retired { return retiredMessage }
        let req = requestedProviderId
        // An empty providerId means the sentinel default group — no routing,
        // so treat as if no group were set.
        if let groupBinding = group?.providerId.nilIfEmpty, groupBinding != req {
            let modelMissing = group?.model?.nilIfEmpty == nil && engine.autoRouteModel(for: groupBinding) == nil
            if modelMissing, userCredentialProviderIds.contains(groupBinding),
               engine.shouldTranslate(srcProviderId: req, dstProviderId: groupBinding) {
                return "This app's group routes it to \(providerName(groupBinding)), which needs a model to translate \(providerName(req)) requests. Set a model on the group."
            }
            return "No API key for \(providerName(groupBinding)) found. Add one to your wallet, or assign this app to a provider you already have a key for."
        }
        if !userCredentialProviderIds.isEmpty {
            let list = userCredentialProviderIds.map(providerName).joined(separator: ", ")
            return "No API key for \(providerName(req)) found. You have keys for: \(list). Add one, or assign this app to one of those providers."
        }
        return "No API keys in your wallet. Add a key for any provider to get started."
    }

    static let retiredMessage = "This app used a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Add an Anthropic API key to your wallet."

    /// A provider's display name ("Ollama (local)"), or its id when unknown.
    private static func providerName(_ providerId: String) -> String {
        Provider.find(providerId)?.name ?? providerId
    }

    /// Best-effort `model` extraction from a JSON request body. Returns nil
    /// for malformed bodies or when `model` is absent. Used to populate the
    /// translation context's `srcModel` field.
    static func parseModel(from body: Data?) -> String? {
        guard let body, !body.isEmpty,
              let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
              let model = json["model"] as? String,
              !model.isEmpty else {
            return nil
        }
        return model
    }

    /// The model a request is for. Gemini's own API names it in the path
    /// (`/v1beta/models/{model}:generateContent`) and goes by that, whatever
    /// the body says; the others name it in the body. Core's `requestedModel`.
    static func requestedModel(body: Data?, url: String) -> String? {
        let path = ProxyPolicy.decodedPath(url)
        if let last = path.split(separator: "/", omittingEmptySubsequences: false).last, let colon = last.firstIndex(of: ":"),
           colon > last.startIndex, last[last.index(after: colon)...].range(of: "^[A-Za-z]+$", options: .regularExpression) != nil {
            return String(last[..<colon])
        }
        return parseModel(from: body)
    }

    /// `url` naming `model` instead of the app's in a Gemini
    /// generateContent, streamGenerateContent or countTokens call
    /// (`…/models/{model}:{method}`). Gemini takes the model from the path
    /// and ignores a `model` in the body, so a group's pinned model goes
    /// here. Nil for any other URL. The query stays as it was. Mirrors core
    /// `rewriteRequestUrl`.
    static func geminiURL(_ url: String, pinning model: String) -> String? {
        let end = url.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? url.endIndex
        let path = url[..<end]
        guard let models = path.range(of: "/models/", options: .backwards) else { return nil }
        let segment = path[models.upperBound...]
        guard let colon = segment.firstIndex(of: ":") else { return nil }
        let current = segment[..<colon]
        let method = segment[segment.index(after: colon)...]
        guard !current.isEmpty, !current.contains("/"),
              ["generateContent", "streamGenerateContent", "countTokens"].contains(String(method)),
              let encoded = model.addingPercentEncoding(withAllowedCharacters: uriComponentAllowed) else { return nil }
        return String(path[..<models.upperBound]) + encoded + ":" + String(method) + String(url[end...])
    }

    /// What JavaScript's encodeURIComponent leaves as it is.
    private static let uriComponentAllowed = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"
    )

    /// Detect whether a request asked for a streaming response. The bridge
    /// needs this to pick request vs stream translator paths. Gemini says so
    /// in the URL (`:streamGenerateContent`, `?alt=sse`), the other dialects
    /// with `"stream": true` in the body.
    static func isStreamingRequest(body: Data?, url: String? = nil) -> Bool {
        if let url, let path = URLComponents(string: url)?.path,
           path.hasSuffix(":streamGenerateContent") {
            return true
        }
        guard let body,
              let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
            return false
        }
        return (json["stream"] as? Bool) == true
    }
}
