import Foundation
import LocalAuthentication

// Unlocking with Face ID or Touch ID, once the user has turned it on. The
// wallet's key sits in a keychain item that the device's secure hardware
// releases only to the biometrics enrolled when it was stored
// (KeychainService.saveBiometric). The prompt is not a yes/no answer that
// this code acts on: without it there is no key to unlock with.
// WalletStore decides when the item may be used.

/// The device's biometrics as they are now.
struct BiometricStatus: Equatable {
    enum Kind: String {
        case faceID = "Face ID"
        case touchID = "Touch ID"

        /// Its SF Symbol.
        var symbol: String { self == .faceID ? "faceid" : "touchid" }
    }

    /// Why biometric unlock can't be used at the moment.
    enum Problem: Equatable {
        case noHardware
        case noPasscode
        case notEnrolled
        /// The user hasn't allowed Face ID for this app.
        case notAllowed
        /// Too many failed tries; the device passcode ends it.
        case lockedOut
    }

    var kind: Kind
    var problem: Problem?
    /// The system's hash of the enrolled faces or fingers. It changes when
    /// one is added or removed. Nil when the system doesn't say.
    var enrollment: Data?

    /// `problem`, for the setting that it makes unavailable.
    var explanation: String? {
        switch problem {
        case nil: return nil
        case .noHardware: return "This device has no Face ID or Touch ID."
        case .noPasscode: return "To use \(kind.rawValue), set a passcode for this device first."
        case .notEnrolled: return "To use \(kind.rawValue), set it up in this device's settings first."
        case .notAllowed: return "To use \(kind.rawValue), allow it for Byoky in this device's settings."
        case .lockedOut: return "\(kind.rawValue) is locked after too many tries. Unlock this device with its passcode first."
        }
    }
}

enum BiometricError: Error, Equatable {
    /// The user cancelled the prompt or chose the password, or the system
    /// took the prompt away.
    case cancelled
    /// The system gave up after failed tries.
    case notRecognized
    /// Biometrics can't be used now (see `BiometricStatus.problem`).
    case unavailable
    /// There is no item, or none that the enrolled biometrics can read: the
    /// keychain doesn't tell the two apart.
    case gone
    case failed(OSStatus)
}

/// The keychain item only biometrics can read, and the system's prompt for
/// it. WalletStore uses the device's; its tests use a fake.
protocol BiometricKeychain {
    func status() -> BiometricStatus
    /// Shows the prompt without reading anything.
    func authenticate(reason: String) async throws
    /// Stores the secret for the biometrics enrolled now, in place of any
    /// earlier one. Shows no prompt.
    func save(_ secret: Data) throws
    /// Shows the prompt and reads the secret with it. Throws `BiometricError`.
    func load(reason: String) async throws -> Data
    /// Shows no prompt. Not an error when there is nothing to delete.
    func delete() throws
}

struct SystemBiometricKeychain: BiometricKeychain {
    static let itemKey = "biometric_unlock"

    func status() -> BiometricStatus {
        let context = LAContext()
        var error: NSError?
        let usable = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        // Set by canEvaluatePolicy, also when it fails.
        let kind: BiometricStatus.Kind = context.biometryType == .touchID ? .touchID : .faceID
        guard usable else {
            return BiometricStatus(kind: kind, problem: Self.problem(for: error, biometryType: context.biometryType))
        }
        let enrollment: Data?
        if #available(iOS 18, *) {
            enrollment = context.domainState.biometry.stateHash
        } else {
            enrollment = context.evaluatedPolicyDomainState
        }
        return BiometricStatus(kind: kind, enrollment: enrollment)
    }

    static func problem(for error: NSError?, biometryType: LABiometryType) -> BiometricStatus.Problem {
        switch error.map({ LAError.Code(rawValue: $0.code) }) {
        case .passcodeNotSet: return .noPasscode
        case .biometryNotEnrolled: return .notEnrolled
        case .biometryLockout: return .lockedOut
        // Also what the system says when the user turned Face ID off for the app.
        default: return biometryType == .none ? .noHardware : .notAllowed
        }
    }

    func authenticate(reason: String) async throws {
        try await authenticatedContext(reason: reason).invalidate()
    }

    func save(_ secret: Data) throws {
        try KeychainService.shared.saveBiometric(key: Self.itemKey, data: secret)
    }

    func load(reason: String) async throws -> Data {
        let context = try await authenticatedContext(reason: reason)
        defer { context.invalidate() }
        // Off the main thread: a keychain that wants a prompt of its own
        // blocks until it is answered.
        return try await Task.detached(priority: .userInitiated) {
            try KeychainService.shared.loadBiometric(key: Self.itemKey, context: context)
        }.value
    }

    func delete() throws {
        try KeychainService.shared.delete(key: Self.itemKey)
    }

    /// A context the user has just authenticated with biometrics. The
    /// keychain item asks for exactly that, so reading it with this context
    /// takes no second prompt.
    private func authenticatedContext(reason: String) async throws -> LAContext {
        let context = LAContext()
        context.localizedFallbackTitle = "Use Password"
        do {
            try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
            return context
        } catch {
            throw Self.promptError(error)
        }
    }

    static func promptError(_ error: Error) -> BiometricError {
        switch (error as? LAError)?.code {
        case .userCancel, .userFallback, .systemCancel, .appCancel: return .cancelled
        case .authenticationFailed: return .notRecognized
        default: return .unavailable
        }
    }
}

/// What the biometric keychain item holds.
struct BiometricSecret: Codable, Equatable {
    /// The master password is due again this long after it was last entered.
    /// It can't be reset, and a backup or a new phone needs it.
    static let passwordInterval: TimeInterval = 14 * 24 * 60 * 60

    /// The key derived from the master password.
    let key: Data
    let passwordEnteredAt: Date
    /// The wallet the key belongs to (`WalletStore.walletFingerprint`).
    let wallet: Data

    /// Why the master password is needed at `now` instead of this key.
    func passwordNeeded(at now: Date) -> BiometricNotice? {
        let age = now.timeIntervalSince(passwordEnteredAt)
        // A clock set back would stretch the 14 days.
        if age < 0 { return .clockSetBack }
        return age >= Self.passwordInterval ? .passwordDue : nil
    }
}

/// Why the lock screen wants the master password although biometric unlock
/// was on.
enum BiometricNotice: String, Codable {
    // These turned the feature off:
    /// A face or finger was added or removed.
    case changed
    /// The keychain wouldn't store or release the key.
    case failed
    // It stays on after these:
    case passwordDue
    case clockSetBack
    /// Stored keys from an old version are waiting to be converted.
    case update
    case notRecognized

    var turnedOff: Bool { self == .changed || self == .failed }

    func message(_ kind: BiometricStatus.Kind) -> String {
        let name = kind.rawValue
        switch self {
        case .changed:
            return "\(name) on this device was changed, so it no longer unlocks Byoky. Enter your master password. You can turn \(name) on again in Settings."
        case .failed:
            return "Unlocking with \(name) stopped working and was turned off. Enter your master password. You can turn it on again in Settings."
        case .passwordDue:
            return "It's been two weeks since you entered your master password. Enter it now, so you don't forget it: nobody can reset it."
        case .clockSetBack:
            return "This device's clock was set back. Enter your master password to continue."
        case .update:
            return "Byoky needs your master password once to update your stored keys."
        case .notRecognized:
            return "\(name) didn't recognize you. Enter your master password."
        }
    }
}
