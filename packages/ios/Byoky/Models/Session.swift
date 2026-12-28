import Foundation

struct Session: Identifiable, Codable {
    let id: String
    let appOrigin: String
    let sessionKey: String
    /// Those it asked for that a key served when it connected.
    let providers: [String]
    /// All it asked for (`asked`); nil in a session stored before 1.3.0.
    var requestedProviders: [String]?
    let createdAt: Date
    let expiresAt: Date

    /// Every provider the app asked for, also those no key serves.
    var asked: [String] { requestedProviders ?? providers }

    var isExpired: Bool {
        Date() > expiresAt
    }
}

struct RequestLog: Identifiable, Codable {
    let id: String
    let appOrigin: String
    let providerId: String
    let method: String
    let url: String
    let statusCode: Int
    let timestamp: Date
    var inputTokens: Int?
    var outputTokens: Int?
    var model: String?
    /// When cross-family routing translated this request, the upstream provider
    /// it was actually sent to (differs from `providerId`, which is the family
    /// the app called). Nil for pass-through requests.
    var actualProviderId: String?
    /// The destination model used after translation. Nil for pass-through.
    var actualModel: String?
    /// The routing group that resolved this request. Nil for pass-through or
    /// when the app wasn't bound to a group.
    var groupId: String?
    /// Advanced capabilities the request body used (tools, vision, etc.).
    /// Populated by `detectRequestCapabilities` at log time so the Apps screen
    /// can warn before moving an app to a group whose model lacks one of them.
    var usedCapabilities: CapabilitySet?
    /// The session the request ran in, for `session.getUsage()`. Nil for
    /// entries logged before it was recorded.
    var sessionId: String?
    /// The key that answered. Nil for entries logged before it was recorded.
    var credentialId: String?
    /// Set when the group's backup served the request.
    var backupFor: BackupReason?
    /// Its estimated cost in millionths of a dollar, at the list prices of
    /// that day. Nil when the wallet knows no price.
    var cost: Int?
    /// Why it cost nothing extra.
    var covered: RequestCost.Coverage?

    /// The provider that answered: where routing sent the request, or else
    /// the one the app asked for. What a key's statistics count by.
    var servedProviderId: String { actualProviderId ?? providerId }
    /// The model that answered: the one routing or a group's pin chose, or
    /// else the one the app asked for.
    var servedModel: String? { actualModel ?? model }
}

/// Why a backup answered: the key that couldn't, and what its provider
/// answered (0 when it couldn't be reached).
struct BackupReason: Codable, Equatable {
    let credentialId: String
    let status: Int

    /// In words, as the extension's request history says it.
    func text(credentials: [Credential]) -> String {
        let key = credentials.first { $0.id == credentialId }?.label ?? "A deleted key"
        switch status {
        case 0: return "\(key) couldn’t be reached"
        case 429: return "\(key) was over its limit"
        case 402: return "\(key) was out of credit"
        case 401, 403: return "\(key) was refused (\(status))"
        default: return "\(key)’s provider had a problem (\(status))"
        }
    }
}

/// One line of a key's "Backup" statistics: how often a backup answered for
/// the same reason, and when it last did.
struct BackupUse: Equatable, Identifiable {
    let text: String
    var requests: Int
    var latest: Date
    var id: String { text }

    /// The backups in `logs` that concern `credential`: another key stood in
    /// for it, or it (or another key of its provider) stood in for one.
    /// Newest first, as the log is.
    static func from(_ logs: [RequestLog], for credential: Credential, credentials: [Credential]) -> [BackupUse] {
        var uses: [BackupUse] = []
        for entry in logs {
            guard let reason = entry.backupFor,
                  reason.credentialId == credential.id || entry.servedProviderId == credential.providerId else { continue }
            let answered = credentials.first { $0.id == entry.credentialId }.map { " (\($0.label))" } ?? ""
            let text = "Answered by the backup\(answered): \(reason.text(credentials: credentials))"
            if let known = uses.firstIndex(where: { $0.text == text }) {
                uses[known].requests += 1
            } else {
                uses.append(BackupUse(text: text, requests: 1, latest: entry.timestamp))
            }
        }
        return uses
    }
}

/// One line of a key's "By Model" statistics: a model that answered, and
/// the models apps had asked for when it stood in for them. Mirrors the
/// extension's `modelUsage` and Android's `ModelUsage`.
struct ModelUsage: Equatable {
    let model: String
    var requests = 0
    var tokens = 0
    /// In the order of the log (newest first), without `model` itself.
    var askedFor: [String] = []
    var cost = CostSum()

    /// "asked for a", "asked for a, b", "asked for a, b and 2 more".
    var askedForText: String? {
        guard !askedFor.isEmpty else { return nil }
        let named = askedFor.prefix(2).joined(separator: ", ")
        return "asked for \(named)" + (askedFor.count > 2 ? " and \(askedFor.count - 2) more" : "")
    }

    /// The models in `logs`, most tokens first.
    static func from(_ logs: [RequestLog]) -> [ModelUsage] {
        var byModel: [String: ModelUsage] = [:]
        for entry in logs {
            guard let served = entry.servedModel else { continue }
            var usage = byModel[served] ?? ModelUsage(model: served)
            usage.requests += 1
            usage.tokens += (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0)
            usage.cost.add(entry)
            if let asked = entry.model, asked != served, !usage.askedFor.contains(asked) {
                usage.askedFor.append(asked)
            }
            byModel[served] = usage
        }
        return byModel.values.sorted { ($0.tokens, $1.model) > ($1.tokens, $0.model) }
    }
}

/// What `session.getUsage()` reports: a session's successful requests and
/// their tokens, in total and per provider. Mirrors `getSessionUsage` in the
/// extension's background script and `SessionUsage` in core.
struct SessionUsage: Equatable {
    struct Totals: Equatable {
        var requests = 0
        var inputTokens = 0
        var outputTokens = 0

        mutating func add(inputTokens input: Int, outputTokens output: Int) {
            requests += 1
            inputTokens += input
            outputTokens += output
        }

        var payload: [String: Int] {
            ["requests": requests, "inputTokens": inputTokens, "outputTokens": outputTokens]
        }
    }

    private(set) var total = Totals()
    private(set) var byProvider: [String: Totals] = [:]

    init(sessionId: String, logs: [RequestLog]) {
        for entry in logs where entry.sessionId == sessionId && entry.statusCode < 400 {
            let input = entry.inputTokens ?? 0
            let output = entry.outputTokens ?? 0
            total.add(inputTokens: input, outputTokens: output)
            byProvider[entry.providerId, default: Totals()].add(inputTokens: input, outputTokens: output)
        }
    }

    /// The SDK's shape: `{ requests, inputTokens, outputTokens, byProvider }`.
    var payload: [String: Any] {
        var payload: [String: Any] = total.payload
        payload["byProvider"] = byProvider.mapValues(\.payload)
        return payload
    }
}

/// Capability flags a single request used. Mirrors `CapabilitySet` in
/// `packages/core/src/types.ts`. Walked across an app's recent requests by
/// `detectAppCapabilities` to produce a per-app union, which the Apps screen
/// diffs against a candidate destination model via `capabilityGaps`.
struct CapabilitySet: Codable, Equatable {
    var tools: Bool
    var vision: Bool
    var structuredOutput: Bool
    var reasoning: Bool

    static let empty = CapabilitySet(tools: false, vision: false, structuredOutput: false, reasoning: false)
}

/// OR-merge an app's per-request capability fingerprints into a single union
/// describing everything it has ever needed. Mirrors `detectAppCapabilities`
/// in `packages/core/src/models.ts`.
func detectAppCapabilities(_ entries: [RequestLog]) -> CapabilitySet {
    var out = CapabilitySet.empty
    for e in entries {
        guard let used = e.usedCapabilities else { continue }
        if used.tools { out.tools = true }
        if used.vision { out.vision = true }
        if used.structuredOutput { out.structuredOutput = true }
        if used.reasoning { out.reasoning = true }
    }
    return out
}

/// Diff a set of capabilities the app has used against a destination model's
/// `capabilities` map (decoded from the JS bridge `describeModel` JSON).
/// Returns the subset of keys the model lacks. Empty array means the model
/// satisfies everything the app has needed so far. Mirrors `capabilityGaps`
/// in `packages/core/src/models.ts`.
func capabilityGaps(used: CapabilitySet, modelCapabilities caps: [String: Bool]) -> [String] {
    var gaps: [String] = []
    if used.tools && caps["tools"] != true { gaps.append("tools") }
    if used.vision && caps["vision"] != true { gaps.append("vision") }
    if used.structuredOutput && caps["structuredOutput"] != true { gaps.append("structuredOutput") }
    if used.reasoning && caps["reasoning"] != true { gaps.append("reasoning") }
    return gaps
}

/// What to ask before an app moves to a group with a pinned model: the app
/// has used something the model lacks, or something Byoky can't tell about
/// because it doesn't know the model. The extension and Android say the same.
struct CapabilityWarning: Equatable {
    let title: String
    let message: String
    /// The model isn't in Byoky's list: a gap is possible, not certain.
    let isUnknownModel: Bool

    /// Nil when there is nothing to ask. `capabilities` are the model's, or
    /// nil for a model Byoky doesn't know.
    init?(host: String, groupName: String, model: String, used: CapabilitySet, capabilities: [String: Bool]?) {
        let gaps = capabilityGaps(used: used, modelCapabilities: capabilities ?? [:]).map(capabilityLabel)
        guard !gaps.isEmpty else { return nil }
        let one = gaps.count == 1
        let usedText = "\(host) has used \(gaps.joined(separator: ", ")) in past requests"
        isUnknownModel = capabilities == nil
        if isUnknownModel {
            title = "Unknown model"
            message = "\(usedText). Byoky doesn’t know \(model) in \(groupName) yet, so it can’t tell whether the model supports \(one ? "that" : "those"). If it doesn’t, those requests fail until you switch back."
        } else {
            title = "Capability mismatch"
            message = "\(usedText), but \(model) in \(groupName) does not support \(one ? "it" : "one or more of these"). Requests using \(one ? "that feature" : "those features") will fail until you switch back."
        }
    }
}

/// Human label for a capability key. Used in warning messages. Mirrors
/// `capabilityLabel` in `packages/core/src/models.ts`.
func capabilityLabel(_ key: String) -> String {
    switch key {
    case "tools": return "tool calling"
    case "vision": return "image inputs"
    case "structuredOutput": return "structured outputs"
    case "reasoning": return "extended reasoning"
    default: return key
    }
}

struct TokenAllowance: Codable {
    let origin: String
    var totalLimit: Int?
    var providerLimits: [String: Int]?
    /// What the app may spend in a calendar month, in millionths of a dollar.
    var monthlyLimit: Int?
}

extension TokenAllowance {
    /// A token limit field as it keeps it: digits only, so a separator, sign
    /// or space pasted or typed on a hardware keyboard ("100,000") is dropped
    /// as it arrives and the field shows what will be saved.
    static func limitDigits(_ field: String) -> String {
        field.filter { $0.isASCII && $0.isNumber }
    }

    /// What a token limit field holds: nil when it has no digits (no limit),
    /// otherwise the number, 0 blocking the app. Too long for an Int is
    /// capped at Int.max, never dropped as no limit.
    static func limit(fromField field: String) -> Int? {
        let digits = limitDigits(field)
        guard !digits.isEmpty else { return nil }
        return Int(digits) ?? Int.max
    }

    /// The allowance a limit form's fields describe, or nil when every field
    /// is empty: then there is nothing to limit, and no record should say
    /// otherwise. `monthlyLimit` is the dollar field's amount (`Dollars.parse`).
    static func fromFields(origin: String, total: String, perProvider: [String: String], monthlyLimit: Int? = nil) -> TokenAllowance? {
        var allowance = TokenAllowance(origin: origin)
        allowance.monthlyLimit = monthlyLimit
        allowance.totalLimit = limit(fromField: total)
        let limits = perProvider.compactMapValues { limit(fromField: $0) }
        allowance.providerLimits = limits.isEmpty ? nil : limits
        return allowance.totalLimit == nil && allowance.providerLimits == nil && monthlyLimit == nil ? nil : allowance
    }
}

/// What the check of a dollar cap goes by. Mirrors `AllowanceSpend` in core.
struct AllowanceSpend {
    /// Spent this month, with what running requests may still cost.
    let microDollars: Int
    /// What the wallet has no price for, when the request can't be priced.
    let unpriced: String?
    /// The first day of the next month, as text.
    let resetsOn: String
}

struct AllowanceCheck {
    let allowed: Bool
    let reason: String?

    /// `totalUsed` and `providerUsed` include tokens held by requests still
    /// in flight. Mirrors `computeAllowanceCheck` in core proxy-utils.ts.
    static func compute(
        allowance: TokenAllowance?, totalUsed: Int, providerUsed: Int, providerId: String, spend: AllowanceSpend? = nil
    ) -> AllowanceCheck {
        guard let allowance else { return AllowanceCheck(allowed: true, reason: nil) }

        if let totalLimit = allowance.totalLimit, totalUsed >= totalLimit {
            return AllowanceCheck(allowed: false, reason: "Token allowance exceeded for \(allowance.origin)")
        }

        if let providerLimit = allowance.providerLimits?[providerId], providerUsed >= providerLimit {
            return AllowanceCheck(allowed: false, reason: "Token allowance for \(providerId) exceeded")
        }

        if let cap = allowance.monthlyLimit, let spend {
            if let unpriced = spend.unpriced {
                return AllowanceCheck(allowed: false, reason: "\(allowance.origin) has a monthly dollar cap, and Byoky doesn't know the price of \(unpriced). Set a token limit instead to allow it.")
            }
            if spend.microDollars >= cap {
                let amount = String(format: "%d.%02d", cap / 1_000_000, cap / 10_000 % 100)
                return AllowanceCheck(allowed: false, reason: "\(allowance.origin) has reached its cap of $\(amount) for this month (estimated). It starts again on \(spend.resetsOn).")
            }
        }

        return AllowanceCheck(allowed: true, reason: nil)
    }
}

/// Tokens each app has used, per provider, counted against its allowance.
/// Unlike the request log, which keeps only the latest 500 entries, it never
/// drops anything, so an app can't outrun its limit by sheer request count.
struct TokenUsageLedger: Codable, Equatable {
    /// origin → providerId → tokens
    private(set) var tokens: [String: [String: Int]] = [:]
    /// What the apps have spent this month. Nil in a ledger from before
    /// costs were counted, and until the first request with one.
    private(set) var spend: MonthlySpend?

    func total(origin: String) -> Int {
        tokens[origin]?.values.reduce(0, +) ?? 0
    }

    func used(origin: String, providerId: String) -> Int {
        tokens[origin]?[providerId] ?? 0
    }

    mutating func add(_ count: Int, origin: String, providerId: String) {
        guard count > 0 else { return }
        tokens[origin, default: [:]][providerId, default: 0] += count
    }

    func spent(origin: String, at date: Date) -> Int {
        spend?.spent(origin: origin, at: date) ?? 0
    }

    mutating func addSpend(_ microDollars: Int, origin: String, at date: Date) {
        guard microDollars > 0 else { return }
        var month = spend ?? MonthlySpend(at: date)
        month.add(microDollars, origin: origin, at: date)
        spend = month
    }

    /// Usage recorded before the ledger existed: the successful requests
    /// still in the log.
    static func seeded(from logs: [RequestLog]) -> TokenUsageLedger {
        var ledger = TokenUsageLedger()
        for entry in logs where entry.statusCode < 400 {
            ledger.add((entry.inputTokens ?? 0) + (entry.outputTokens ?? 0), origin: entry.appOrigin, providerId: entry.providerId)
        }
        return ledger
    }
}

/// Tokens and dollars held against an app's allowance while one of its
/// requests runs. Settled with the real count when the request ends.
struct TokenReservation: Hashable {
    let id = UUID()
    let origin: String
    let providerId: String
    let tokens: Int
    /// What the call that is running may cost; raised for a dearer backup.
    var microDollars = 0
}

struct AllowanceExceeded: Error {
    let reason: String
}
