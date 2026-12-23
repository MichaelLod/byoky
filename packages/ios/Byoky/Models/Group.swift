import Foundation

/// Stable id for the always-present default group. Mirrors `DEFAULT_GROUP_ID`
/// in `packages/core/src/types.ts`. Apps with no explicit binding land here.
let defaultGroupId = "default"

/// A logical bucket that an app's requests are routed through. Binding the
/// group to (provider, credential, model) lets us reroute every app in the
/// group transparently — and, when the destination is in a different family
/// than what the app called, drives cross-family translation.
///
/// Mirrors `Group` in `packages/core/src/types.ts`. Mobile groups today are
/// global routing rules (the proxy doesn't track per-app origin), so the
/// default group is the only one consulted in the proxy path. The data model
/// supports multiple groups for forward compat with per-app routing once the
/// SDK protocol carries app identity.
struct Group: Identifiable, Codable, Equatable {
    let id: String
    var name: String
    var providerId: String
    var credentialId: String?
    var model: String?
    /// What serves a request the group's own key can't. Never set on the
    /// default group, which has no key of its own.
    var backup: GroupBackup?
    let createdAt: Date

    /// The default group is a sentinel bucket for apps with no explicit
    /// binding. It carries no routing (empty providerId), so unbound apps
    /// fall through to direct credential lookup for the provider they
    /// actually request. Mirrors the extension's ensureDefaultGroup.
    static func makeDefault() -> Group {
        Group(
            id: defaultGroupId,
            name: "Default",
            providerId: "",
            credentialId: nil,
            model: nil,
            createdAt: Date()
        )
    }
}

/// Where a group's requests go when its own key can't serve them: another
/// key, or another provider with a model. Mirrors `GroupBackup` in core.
struct GroupBackup: Codable, Equatable {
    var providerId: String
    var credentialId: String?
    var model: String?
}

/// `origin -> groupId` map. On mobile this is currently single-entry (the
/// hardcoded "bridge" origin maps to the default group), but the type matches
/// the extension's so storage migration is trivial when per-app routing lands.
typealias AppGroups = [String: String]

/// Cross-family routing context attached to a request when the resolver
/// decided this request needs translation. Threaded through the proxy path
/// so the JS bridge knows what to translate to and from.
///
/// Mirrors `SessionTranslation` in `packages/core/src/types.ts`. The mobile
/// version adds `srcModel` because we extract it per-request from the body
/// (the extension extracts it later in the proxy pipeline).
struct RoutingTranslation: Equatable {
    let srcProviderId: String
    let dstProviderId: String
    let srcModel: String
    let dstModel: String
}

/// Result of running RoutingResolver on a request. Three mutually exclusive
/// shapes, collapsed into one struct for ergonomic call sites:
///
///   1. Pass-through:         translation == nil, swapToProviderId == nil
///   2. Cross-family:         translation != nil
///   3. Same-family swap:     swapToProviderId != nil
///
/// Same-family swaps skip the JS translation bridge entirely — only URL
/// rewrite, credential swap, and (optionally) body model substitution are
/// needed, because both providers speak the identical wire format.
struct RoutingDecision {
    let credential: Credential
    let translation: RoutingTranslation?
    let swapToProviderId: String?
    /// When set, rewrite the outgoing body's `model` field to this value
    /// before forwarding. Used by same-family swaps where the group binds a
    /// specific destination model that should override the SDK's choice.
    let swapDstModel: String?
    /// Direct-path model override. Set when the group targets the same
    /// provider as the request (no translation/swap needed) but pins a
    /// specific model. The proxy rewrites the body's `model` field. The
    /// group is the strongest routing force — its model wins over the SDK's.
    let modelOverride: String?

    init(
        credential: Credential,
        translation: RoutingTranslation? = nil,
        swapToProviderId: String? = nil,
        swapDstModel: String? = nil,
        modelOverride: String? = nil
    ) {
        self.credential = credential
        self.translation = translation
        self.swapToProviderId = swapToProviderId
        self.swapDstModel = swapDstModel
        self.modelOverride = modelOverride
    }

    var needsTranslation: Bool { translation != nil }
    var needsSwap: Bool { swapToProviderId != nil }

    /// The model it sends requests to; nil leaves the app's (core's `routedModel`).
    var routedModel: String? { translation?.dstModel ?? swapDstModel ?? modelOverride }
}

// MARK: - Small helpers

extension String {
    /// Returns nil if the string is empty, otherwise self. Convenient for
    /// optional fields like `Group.model` that should be `nil` rather than `""`.
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

extension Optional where Wrapped == String {
    /// Trim and convert empty to nil. Useful for cleaning up text-field input.
    var trimmedNilIfEmpty: String? {
        guard let s = self?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
        return s
    }
}
