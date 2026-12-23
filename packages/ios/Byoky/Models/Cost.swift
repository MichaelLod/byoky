import Foundation

/// What a request cost, estimated from list prices by core (`costOf`, see
/// `TranslationEngine.costOf`), in whole millionths of a dollar. No value at
/// all means that the wallet knows no price, which is not zero.
enum RequestCost: Equatable {
    case microDollars(Int)
    /// Nothing on top of what the user pays anyway.
    case covered(Coverage)

    enum Coverage: String, Codable {
        /// A Claude setup token. Only in logs from before 1.3.0.
        case subscription
        /// A server on the user's own machine.
        case local
    }

    /// What it adds to an app's spending.
    var microDollars: Int {
        if case .microDollars(let amount) = self { return amount }
        return 0
    }

    /// From core's JSON: `{"microDollars":N}`, with `covered` when it cost nothing extra.
    init?(json: String) {
        guard let parsed = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              let amount = parsed["microDollars"] as? Int, amount >= 0 else { return nil }
        if let covered = parsed["covered"] as? String {
            guard let coverage = Coverage(rawValue: covered) else { return nil }
            self = .covered(coverage)
        } else {
            self = .microDollars(amount)
        }
    }
}

/// What a request's price depends on, as core's `requestPricing` reads it.
struct RequestPricing: Equatable {
    var model: String?
    /// A model list or a token count: no provider charges for these.
    var free = false
    /// Why it has no known price whatever its model: "Byoky doesn't know the
    /// price of ...".
    var unpriced: String?

    /// For a request core couldn't be asked about.
    static let unreadable = RequestPricing(unpriced: "a request it can't read")

    init(model: String? = nil, free: Bool = false, unpriced: String? = nil) {
        self.model = model
        self.free = free
        self.unpriced = unpriced
    }

    init?(json: String) {
        guard let parsed = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { return nil }
        self.init(model: parsed["model"] as? String, free: parsed["free"] as? Bool == true, unpriced: parsed["unpriced"] as? String)
    }
}

/// What a request may cost, for the check of a dollar cap.
struct RequestPrice: Equatable {
    /// Its estimate; nil when it has no known price.
    var cost: RequestCost?
    /// What has no price then: the model, or why.
    var unpriced = "this request"
}

/// What requests cost together, as far as the wallet knows. The same rules
/// and texts as the extension's `popup/utils/cost.ts`.
struct CostSum: Equatable {
    private(set) var microDollars = 0
    private(set) var priced = 0
    /// Requests that used tokens, but whose model has no known price.
    private(set) var unpriced = 0
    /// Requests on a subscription or on the user's own machine.
    private(set) var covered: Set<RequestCost.Coverage> = []

    init(_ entries: [RequestLog] = []) {
        entries.forEach { add($0) }
    }

    mutating func add(_ entry: RequestLog) {
        if let coverage = entry.covered {
            covered.insert(coverage)
        } else if let cost = entry.cost {
            microDollars += cost
            priced += 1
        } else if (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0) > 0 {
            unpriced += 1
        }
    }

    /// In a few characters: `≈ $1.24`, `≈ $1.24+` when part of it has no
    /// price, `no price`, `subscription`, `on your device`; nil for nothing.
    var text: String? {
        if priced > 0 { return Dollars.estimated(microDollars) + (unpriced > 0 ? "+" : "") }
        if unpriced > 0 { return "no price" }
        if covered.contains(.subscription) { return "subscription" }
        return covered.contains(.local) ? "on your device" : nil
    }

    /// What the estimate is, and what it leaves out.
    func note(provider: String) -> String {
        if priced == 0, unpriced == 0 {
            if covered.contains(.subscription) { return "Covered by the Claude subscription." }
            if covered.contains(.local) { return "Runs on your own machine." }
        }
        let missing = unpriced == 0 ? ""
            : unpriced == 1 ? "1 request has no known price and isn’t included. "
            : "\(unpriced) requests have no known price and aren’t included. "
        return "\(missing)Worked out from list prices. The bill from \(provider) decides."
    }
}

/// Dollar amounts, kept in whole millionths.
enum Dollars {
    /// `$1.24`, `$0.003`, `<$0.001`: enough digits to tell small amounts
    /// apart. Core's `formatDollars`.
    static func format(_ microDollars: Int) -> String {
        if microDollars > 0, microDollars < 1_000 { return "<$0.001" }
        if microDollars > 0, microDollars < 10_000 {
            return String(format: "$0.%03d", (microDollars + 500) / 1_000)
        }
        let cents = (microDollars + 5_000) / 10_000
        var whole = String(cents / 100)
        var at = whole.count - 3
        while at > 0 {
            whole.insert(",", at: whole.index(whole.startIndex, offsetBy: at))
            at -= 3
        }
        return "$\(whole)" + String(format: ".%02d", cents % 100)
    }

    /// An estimated amount: `≈ $1.24`, or `<$0.001`.
    static func estimated(_ microDollars: Int) -> String {
        let text = format(microDollars)
        return text.hasPrefix("<") ? text : "≈ \(text)"
    }

    enum Field: Equatable {
        /// What the field holds; nil when it is empty (no cap).
        case amount(Int?)
        case invalid
    }

    /// What a dollar field holds. One separator with one or two digits after
    /// it is the decimal one, a comma too. A thousands separator is refused
    /// rather than guessed: "1,000" is a thousand dollars to some and one to
    /// others.
    static func parse(_ field: String) -> Field {
        let raw = field.trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty { return .amount(nil) }
        let text = raw.hasPrefix("$") ? raw.dropFirst().trimmingCharacters(in: .whitespaces) : raw
        guard text.range(of: #"^[0-9]{1,7}([.,][0-9]{1,2})?$"#, options: .regularExpression) != nil else { return .invalid }
        let parts = text.split(whereSeparator: { $0 == "." || $0 == "," })
        let fraction = parts.count > 1 ? parts[1].padding(toLength: 2, withPad: "0", startingAt: 0) : "00"
        guard let whole = Int(parts[0]), let cents = Int(fraction) else { return .invalid }
        return .amount((whole * 100 + cents) * 10_000)
    }

    /// A stored cap as its field shows it: `5`, `2.50`.
    static func field(_ microDollars: Int?) -> String {
        guard let microDollars else { return "" }
        let cents = microDollars / 10_000
        return cents % 100 == 0 ? "\(cents / 100)" : String(format: "%d.%02d", cents / 100, cents % 100)
    }
}

/// What each app has spent in one calendar month. Only the current month is
/// kept: a total of another one counts for nothing, and the next request
/// replaces it.
struct MonthlySpend: Codable, Equatable {
    /// `2026-12`, in the device's time zone.
    private(set) var month: String
    /// origin → millionths of a dollar
    private(set) var apps: [String: Int] = [:]

    init(at date: Date) {
        month = Self.month(of: date)
    }

    func spent(origin: String, at date: Date) -> Int {
        month == Self.month(of: date) ? apps[origin] ?? 0 : 0
    }

    mutating func add(_ microDollars: Int, origin: String, at date: Date) {
        guard microDollars > 0 else { return }
        if month != Self.month(of: date) { self = MonthlySpend(at: date) }
        apps[origin, default: 0] += microDollars
    }

    /// The month a dollar cap counts for, whatever calendar the device shows.
    static func month(of date: Date, timeZone: TimeZone = .current) -> String {
        let parts = calendar(timeZone).dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0)
    }

    /// The first day of the next month, as core's message names it: "January 1".
    static func resetsOn(after date: Date, timeZone: TimeZone = .current) -> String {
        let month = calendar(timeZone).component(.month, from: date) % 12
        let names = ["January", "February", "March", "April", "May", "June", "July",
                     "August", "September", "October", "November", "December"]
        return "\(names[month]) 1"
    }

    private static func calendar(_ timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }
}
