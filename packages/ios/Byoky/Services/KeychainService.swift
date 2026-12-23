import Foundation
import LocalAuthentication
import Security

enum KeychainError: LocalizedError {
    case saveFailed(OSStatus)
    case loadFailed
    /// The keychain couldn't say whether the item exists (device locked, …).
    case readFailed(OSStatus)
    case deleteFailed(OSStatus)
    case encodingFailed

    var errorDescription: String? {
        switch self {
        case .saveFailed(let status): return "Keychain save failed: \(status)"
        case .loadFailed: return "Item not found in Keychain"
        case .readFailed(let status): return "Keychain read failed: \(status)"
        case .deleteFailed(let status): return "Keychain delete failed: \(status)"
        case .encodingFailed: return "Data encoding failed"
        }
    }
}

final class KeychainService {
    static let shared = KeychainService()

    private let service = "com.byoky.app"
    private let accessGroup = "group.com.byoky.app"

    private init() {}

    #if DEBUG
    /// Tests throw here, to see what a write or delete that fails leaves behind.
    var fault: ((_ key: String) throws -> Void)?
    #endif

    // MARK: - Raw Data

    /// Update the item in place, or add it if it doesn't exist yet. Never
    /// deletes first, so a failed write leaves the previous value intact.
    func save(key: String, data: Data) throws {
        #if DEBUG
        try fault?(key)
        #endif
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]

        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else {
            throw KeychainError.saveFailed(status)
        }
    }

    func load(key: String) throws -> Data {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]

        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)

        guard status == errSecSuccess, let data = result as? Data else {
            throw KeychainError.loadFailed
        }

        return data
    }

    /// Whether the item exists. Throws `.readFailed` when the keychain can't
    /// tell (for instance while the device is locked), so "can't read" is
    /// never taken for "not there".
    func exists(key: String) throws -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        switch status {
        case errSecSuccess: return true
        case errSecItemNotFound: return false
        default: throw KeychainError.readFailed(status)
        }
    }

    func delete(key: String) throws {
        #if DEBUG
        try fault?(key)
        #endif
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
        ]

        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError.deleteFailed(status)
        }
    }

    // MARK: - Biometric items

    /// Store an item that only the Face ID or Touch ID enrolled right now can
    /// read. The device's secure hardware checks that. Adding or removing a
    /// face or finger, or turning the passcode off, makes the item unreadable
    /// for good, and it never leaves this device or enters a backup.
    func saveBiometric(key: String, data: Data) throws {
        guard let access = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil
        ) else {
            throw KeychainError.saveFailed(errSecParam)
        }
        // Not updated in place like the others: that would take a prompt.
        // Deleting doesn't. If adding then fails there is no item, and the
        // wallet asks for the password.
        try delete(key: key)
        let status = SecItemAdd([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrAccessControl as String: access,
            kSecValueData as String: data,
        ] as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw KeychainError.saveFailed(status)
        }
    }

    /// Read such an item with a context the user authenticated. Throws
    /// `BiometricError`.
    func loadBiometric(key: String, context: LAContext) throws -> Data {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: accessGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseAuthenticationContext as String: context,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if let error = Self.biometricError(for: status) { throw error }
        guard let data = result as? Data else { throw BiometricError.failed(errSecDecode) }
        return data
    }

    /// What a keychain status says about a biometric item. An item made
    /// unreadable by changed biometrics comes back as not found, or as an
    /// authentication failure although the prompt succeeded.
    static func biometricError(for status: OSStatus) -> BiometricError? {
        switch status {
        case errSecSuccess: return nil
        case errSecItemNotFound, errSecAuthFailed: return .gone
        // The user cancelled, or the device was locked meanwhile.
        case errSecUserCanceled, errSecInteractionNotAllowed: return .cancelled
        default: return .failed(status)
        }
    }

    // MARK: - Typed Helpers

    func saveString(key: String, value: String) throws {
        guard let data = value.data(using: .utf8) else {
            throw KeychainError.encodingFailed
        }
        try save(key: key, data: data)
    }

    func loadString(key: String) throws -> String {
        let data = try load(key: key)
        guard let string = String(data: data, encoding: .utf8) else {
            throw KeychainError.encodingFailed
        }
        return string
    }

    func saveCodable<T: Codable>(key: String, value: T) throws {
        let data = try JSONEncoder().encode(value)
        try save(key: key, data: data)
    }

    func loadCodable<T: Codable>(key: String, as type: T.Type) throws -> T {
        let data = try load(key: key)
        return try JSONDecoder().decode(type, from: data)
    }
}
