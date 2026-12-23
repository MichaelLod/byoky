import Foundation

/// How long the unlocked wallet may sit unused before it locks. The user
/// picks one of these; there is no "never", and 4 hours is the most.
enum AutoLockTime: Int, CaseIterable, Identifiable {
    case fiveMinutes = 5
    case fifteenMinutes = 15
    case oneHour = 60
    case fourHours = 240

    /// What every wallet used before there was a choice.
    static let standard: AutoLockTime = .fifteenMinutes

    /// The stored choice, in minutes. Anything that isn't one of the offered
    /// times (nothing stored, unreadable, tampered with) means the default.
    init(storedMinutes: Int?) {
        self = storedMinutes.flatMap(AutoLockTime.init(rawValue:)) ?? .standard
    }

    var id: Int { rawValue }
    var seconds: TimeInterval { TimeInterval(rawValue) * 60 }

    var label: String {
        switch self {
        case .fiveMinutes: return "5 minutes"
        case .fifteenMinutes: return "15 minutes"
        case .oneHour: return "1 hour"
        case .fourHours: return "4 hours"
        }
    }
}
