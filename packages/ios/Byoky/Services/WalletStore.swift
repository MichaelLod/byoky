import Combine
import CryptoKit
import Foundation
import WebKit

@MainActor
final class WalletStore: ObservableObject {
    static let shared = WalletStore()

    @Published var status: WalletStatus = .uninitialized {
        // The idle timer runs exactly while the wallet is unlocked, whatever
        // path unlocked it (and even if a later step of unlocking threw).
        didSet {
            guard status != oldValue else { return }
            if status == .unlocked { startIdleTimer() } else { stopIdleTimer() }
        }
    }
    @Published var credentials: [Credential] = []
    @Published var sessions: [Session] = []
    @Published var requestLogs: [RequestLog] = []
    @Published var tokenAllowances: [TokenAllowance] = []
    /// Tokens each app has used, for allowances (see `TokenUsageLedger`).
    @Published private(set) var tokenLedger = TokenUsageLedger()
    @Published var groups: [Group] = []
    @Published var appGroups: AppGroups = [:]
    @Published var lockoutEndTime: Date?
    @Published var installedApps: [InstalledApp] = []
    /// One-time Wallet banner for users who relied on cloud sync, gifts or
    /// pairing before those features were retired.
    @Published var showRetiredFeaturesNotice = false
    /// A `.byoky` file opened from Files, AirDrop or Mail, waiting for the
    /// user to enter its password (MainTabView shows the import sheet).
    @Published var pendingBackupFile: PendingBackupFile?

    private let keychain = KeychainService.shared
    private let crypto = CryptoService.shared
    private var masterKey: SymmetricKey?

    private let passwordHashKey = "password_hash"
    private let masterSaltKey = "master_salt"
    private let credentialsKey = "credentials"
    private let sessionsKey = "sessions"
    private let requestLogKey = "requestLog"
    private let tokenAllowancesKey = "tokenAllowances"
    private let groupsKey = "groups"
    private let appGroupsKey = "appGroups"
    private let installedAppsKey = "installedApps"
    private let tokenLedgerKey = "tokenUsage"
    private let unlockLockoutKey = "unlockLockout"
    private let autoLockKey = "autoLockMinutes"
    private let biometricRecordKey = "biometricUnlock"

    private let appConsent = AppConsentStore()

    /// How long the wallet stays open unused; the user's choice.
    @Published private(set) var autoLockTime = AutoLockTime.standard
    /// Idle time after which the wallet locks, in the foreground or not.
    var autoLockTimeout: TimeInterval { autoLockTime.seconds }
    /// Where auto-lock reads the time and how its idle timer waits.
    var autoLockClock = AutoLockClock.system
    /// Where the 14 day rule reads the time.
    var passwordClock: () -> Date = { Date() }
    private var backgroundTime: Date?
    private var lastActivity = Date()
    private var idleLockTask: Task<Void, Never>?

    /// The keychain item that Face ID or Touch ID opens. Tests use a fake.
    var biometrics: BiometricKeychain = SystemBiometricKeychain()
    /// Whether the user turned on unlocking with biometrics.
    @Published private(set) var biometricUnlock = false
    /// The device's biometrics, as of the last `refreshBiometrics`.
    @Published private(set) var biometricStatus = BiometricStatus(kind: .faceID, problem: .noHardware)
    /// Why the lock screen wants the master password, or, once unlocked, why
    /// biometric unlock was turned off.
    @Published private(set) var biometricNotice: BiometricNotice?
    @Published private(set) var biometricPromptRunning = false
    /// Whether the lock screen shows the prompt by itself: after a launch or
    /// a return to the app, not when the user has just locked the wallet or
    /// it locked itself in the foreground, with nobody there.
    private(set) var biometricPromptDue = true
    /// From leaving the app until checkAutoLock on return.
    private var inBackground = false

    /// What the wallet keeps about biometric unlock outside the item only
    /// biometrics can read.
    private struct BiometricRecord: Codable {
        /// The biometrics it was turned on with (`BiometricStatus.enrollment`).
        var enrollment: Data?
        /// Why the wallet turned it off, until the next master password.
        var turnedOff: BiometricNotice?
    }

    /// Requests in flight and the tokens each one holds.
    private var reservations: [UUID: TokenReservation] = [:]
    /// Keys that reached a provider's limit, left alone for a while when
    /// there is a backup. Forgotten whenever a key or group is changed.
    let limitedKeys = LimitedKeys()

    /// Failed unlock attempts and the lockout they caused. Kept in the
    /// keychain (this device only, never synced) next to the password hash:
    /// UserDefaults would be wiped by a reinstall while the hash survives,
    /// handing an attacker a fresh set of attempts.
    private struct UnlockLockout: Codable {
        var failedAttempts = 0
        var lockedUntil: Date?

        func merged(with other: UnlockLockout) -> UnlockLockout {
            UnlockLockout(
                failedAttempts: max(failedAttempts, other.failedAttempts),
                lockedUntil: [lockedUntil, other.lockedUntil].compactMap { $0 }.max()
            )
        }
    }
    /// In-memory copy, so attempts still count if a keychain read fails.
    private var unlockLockout = UnlockLockout()
    private static let legacyFailedAttemptsKey = "byoky_failedUnlockAttempts"
    private static let legacyLockoutEndKey = "byoky_lockoutEndTime"

    private init() {
        // Drop data left behind by the retired cloud vault, gift and relay
        // pairing features before anything else reads the keychain.
        LegacyDataCleanup.runIfNeeded()
        AppGroupSync.shared.removeRetiredProxyQueue()
        showRetiredFeaturesNotice = LegacyDataCleanup.shouldShowRetiredNotice()
        checkInitialized()
        restoreLockoutState()
        loadAutoLockTime()
        loadInstalledApps()
    }

    // MARK: - Initialization

    private func checkInitialized() {
        status = Self.initialStatus { try keychain.exists(key: passwordHashKey) }
    }

    /// Locked when a wallet exists, uninitialized when none does. When the
    /// keychain can't tell (the app launched while the device was locked,
    /// say) the wallet counts as there: onboarding would replace its
    /// password and salt, and every stored key would be lost. Unlocking
    /// reads the keychain again.
    static func initialStatus(hasPasswordHash: () throws -> Bool) -> WalletStatus {
        do {
            return try hasPasswordHash() ? .locked : .uninitialized
        } catch {
            return .locked
        }
    }

    private func restoreLockoutState() {
        migrateLegacyLockout()
        if let until = currentLockout().lockedUntil, Date() < until {
            lockoutEndTime = until
        }
    }

    var isUnlocked: Bool {
        status == .unlocked
    }

    // MARK: - Password

    func createPassword(_ password: String) throws {
        guard let hash = crypto.hashPassword(password) else {
            throw WalletError.passwordHashFailed
        }

        try keychain.saveString(key: passwordHashKey, value: hash)

        let salt = crypto.generateSalt()
        try keychain.save(key: masterSaltKey, data: salt)

        guard let key = crypto.deriveKey(password: password, salt: salt) else {
            throw WalletError.passwordHashFailed
        }
        masterKey = key
        resetFailedAttempts()
        // Nothing of an earlier wallet carries over.
        try? keychain.delete(key: autoLockKey)
        autoLockTime = .standard
        forgetBiometricUnlock()

        // A new wallet starts empty, with the default group an unlock would
        // ensure. Without it, apps that connect right after setup don't show
        // in Connected Apps.
        credentials = []
        sessions = []
        requestLogs = []
        tokenAllowances = []
        tokenLedger = TokenUsageLedger()
        saveTokenLedger()
        groups = []
        appGroups = [:]
        status = .unlocked
        try? ensureDefaultGroup()

        AppGroupSync.shared.syncWalletState(isUnlocked: true, providers: [])
    }

    func unlock(password: String) throws {
        try checkLockout()

        let hash = try keychain.loadString(key: passwordHashKey)

        guard crypto.verifyPassword(password, hash: hash) else {
            handleFailedAttempt()
            throw WalletError.wrongPassword
        }

        resetFailedAttempts()

        let salt: Data
        do {
            salt = try keychain.load(key: masterSaltKey)
        } catch KeychainError.loadFailed {
            let newSalt = crypto.generateSalt()
            try keychain.save(key: masterSaltKey, data: newSalt)
            salt = newSalt
        }

        guard let key = crypto.deriveKey(password: password, salt: salt) else {
            throw WalletError.passwordHashFailed
        }
        masterKey = key
        renewBiometricSecret()
        try openWallet(password: password)
    }

    /// The rest of an unlock, with `masterKey` set. `password` is what the
    /// migration of keys stored by old versions needs; a biometric unlock
    /// has none and doesn't get here while there are such keys.
    private func openWallet(password: String?) throws {
        loadAutoLockTime()
        status = .unlocked
        try loadCredentials()
        deleteSetupTokens()
        try pruneRemovedProviders()
        try loadSessions()
        loadRequestLogs()
        loadTokenAllowances()
        loadTokenLedger()
        loadGroups()
        loadAppGroups()
        // lock() clears the in-memory list, so reload it on every unlock —
        // otherwise the Apps tab stays empty until the next cold start.
        loadInstalledApps()
        try ensureDefaultGroup()
        try? clearStaleCredentialPins()
        if let password { try migrateCredentials(password: password) }

        syncUnlockedState()
    }

    /// Tell the Safari extension which providers there are keys for.
    private func syncUnlockedState() {
        AppGroupSync.shared.syncWalletState(isUnlocked: true, providers: credentials.keys.map(\.providerId))
    }

    func lock() {
        masterKey = nil
        credentials = []
        sessions = []
        requestLogs = []
        tokenAllowances = []
        tokenLedger = TokenUsageLedger()
        reservations = [:]
        groups = []
        appGroups = [:]
        installedApps = []
        biometricNotice = nil
        biometricPromptDue = inBackground
        // Observers (the in-wallet browser) cancel their requests here.
        status = .locked
        backgroundTime = nil
        AppGroupSync.shared.syncWalletState(isUnlocked: false, providers: [])
    }

    /// Deletes the wallet: keys, sessions, settings, the lockout, and what
    /// apps stored in the built-in browser. The returned task finishes when
    /// WebKit has removed that site data.
    @discardableResult
    func resetWallet() -> Task<Void, Never> {
        masterKey = nil
        backgroundTime = nil

        // Load credential IDs from keychain even when locked,
        // so we can delete individual encrypted key entries
        var credentialIds: [String] = credentials.map(\.id)
        if credentialIds.isEmpty {
            if let stored = try? keychain.loadCodable(key: credentialsKey, as: [Credential].self) {
                credentialIds = stored.map(\.id)
            }
        }

        // Delete all keychain items
        for id in credentialIds {
            try? keychain.delete(key: "key_\(id)")
        }
        try? keychain.delete(key: passwordHashKey)
        try? keychain.delete(key: masterSaltKey)
        try? keychain.delete(key: credentialsKey)
        try? keychain.delete(key: sessionsKey)
        try? keychain.delete(key: requestLogKey)
        try? keychain.delete(key: tokenAllowancesKey)
        try? keychain.delete(key: tokenLedgerKey)
        try? keychain.delete(key: groupsKey)
        try? keychain.delete(key: appGroupsKey)
        try? keychain.delete(key: autoLockKey)
        forgetBiometricUnlock()
        // A full reset also removes anything the retired features left behind,
        // and the notice about them no longer applies to a fresh wallet.
        LegacyDataCleanup.purge()
        dismissRetiredFeaturesNotice()

        // Clear in-memory state
        credentials = []
        sessions = []
        requestLogs = []
        tokenAllowances = []
        tokenLedger = TokenUsageLedger()
        reservations = [:]
        groups = []
        appGroups = [:]
        installedApps = []
        autoLockTime = .standard
        UserDefaults.standard.removeObject(forKey: installedAppsKey)
        appConsent.clear()

        // Reset brute-force state
        resetFailedAttempts()

        AppGroupSync.shared.syncWalletState(isUnlocked: false, providers: [])
        status = .uninitialized

        // A reset hands the phone to a new wallet ("Forgot password?" needs no
        // password): an app added again must not open signed in to the
        // previous owner's account or with their data.
        return Task {
            await WKWebsiteDataStore.default().removeData(
                ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                modifiedSince: .distantPast
            )
        }
    }

    func dismissRetiredFeaturesNotice() {
        LegacyDataCleanup.dismissRetiredNotice()
        showRetiredFeaturesNotice = false
    }

    /// The notice is on screen: it won't come back on a later launch, but
    /// stays up for the rest of this session unless dismissed.
    func markRetiredFeaturesNoticeShown() {
        LegacyDataCleanup.markRetiredNoticeShown()
    }

    // MARK: - Installed Apps
    //
    // Web apps the user added by URL. They open in the in-wallet browser
    // (AppRuntimeView), where NativeBridgeHandler serves their requests with
    // the keys in this wallet.

    func loadInstalledApps() {
        guard let data = UserDefaults.standard.data(forKey: installedAppsKey),
              let apps = try? JSONDecoder().decode([InstalledApp].self, from: data) else { return }
        installedApps = apps
    }

    private func saveInstalledApps() {
        if let data = try? JSONEncoder().encode(installedApps) {
            UserDefaults.standard.set(data, forKey: installedAppsKey)
        }
    }

    /// Add a web app by URL. The input is normalized and must be https; when
    /// `name` is empty a name is derived from the host. Throws
    /// `InstalledApp.AddError` for invalid or already-added URLs.
    @discardableResult
    func addApp(urlString: String, name: String? = nil) throws -> InstalledApp {
        let app = try InstalledApp.make(from: urlString, name: name)
        if installedApps.contains(where: { $0.url == app.url }) {
            throw InstalledApp.AddError.duplicate
        }
        installedApps.append(app)
        saveInstalledApps()
        return app
    }

    /// Removes an app from the list, and what it stored in the built-in
    /// browser. The returned task finishes when WebKit has removed that.
    @discardableResult
    func uninstallApp(_ id: String) -> Task<Void, Never>? {
        guard let removed = installedApps.first(where: { $0.id == id }) else { return nil }
        installedApps.removeAll { $0.id == id }
        saveInstalledApps()
        let remainingHosts = installedApps.compactMap { URL(string: $0.url)?.host?.lowercased() }
        return Task { await Self.removeSiteData(of: removed, keepingFor: remainingHosts) }
    }

    /// WebKit keeps site data per registrable domain (`example.com` for
    /// `app.example.com`), so a domain's data stays while another app in the
    /// list is on it; a reset clears everything.
    private static func removeSiteData(of app: InstalledApp, keepingFor remainingHosts: [String]) async {
        guard let host = URL(string: app.url)?.host?.lowercased() else { return }
        func isOn(_ domain: String, _ host: String) -> Bool { host == domain || host.hasSuffix("." + domain) }
        let store = WKWebsiteDataStore.default()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        let records = await store.dataRecords(ofTypes: types).filter { record in
            let domain = record.displayName.lowercased()
            return isOn(domain, host) && !remainingHosts.contains { isOn(domain, $0) }
        }
        guard !records.isEmpty else { return }
        await store.removeData(ofTypes: types, for: records)
    }

    func toggleApp(_ id: String) {
        if let idx = installedApps.firstIndex(where: { $0.id == id }) {
            installedApps[idx].enabled.toggle()
            saveInstalledApps()
        }
    }

    // MARK: - Backup (.byoky)

    /// Encrypt every key into the contents of a `.byoky` file. Requires
    /// the wallet's master password again (an unlocked phone alone must not be
    /// enough to walk away with every key). Wrong attempts count toward the
    /// same lockout as unlocking. The PBKDF2-heavy work runs off the main
    /// actor; `progress` (0 → 1) is called from a background thread.
    func exportBackup(
        masterPassword: String,
        exportPassword: String,
        progress: @escaping @Sendable (Double) -> Void = { _ in }
    ) async throws -> String {
        guard masterKey != nil else { throw WalletError.locked }
        try await confirmMasterPassword(masterPassword)
        guard masterKey != nil else { throw WalletError.locked }

        let entries = try credentials.keys.compactMap { credential -> BackupFile.Entry? in
            let secret = try readSecret(of: credential)
            guard !SetupToken.matches(secret) else { return nil }
            return BackupFile.Entry(
                id: credential.id,
                providerId: credential.providerId,
                label: credential.label,
                createdAt: credential.createdAt,
                baseUrl: credential.baseUrl,
                secret: secret
            )
        }
        return try await Task.detached(priority: .userInitiated) {
            try BackupFile.export(entries, password: exportPassword, progress: progress)
        }.value
    }

    /// A decrypted, validated backup waiting for the user to confirm.
    struct BackupImportPreview: Equatable {
        let contents: BackupFile.Contents
        /// What would be added right now (duplicates already removed).
        let toAdd: [BackupFile.Entry]
        let duplicates: Int
        var unsupported: Int { contents.unsupportedCount }
        var setupTokens: Int { contents.setupTokenCount }
    }

    struct BackupImportSummary: Equatable {
        var added: Int
        var duplicates: Int
        var unsupported: Int
        var setupTokens: Int
    }

    /// Step 1 of an import: decrypt and validate the file off the main actor
    /// and work out what would be added. Nothing is stored. Cancelling the
    /// calling task stops between keys.
    func prepareBackupImport(
        contents: String,
        password: String,
        progress: @escaping @Sendable (Double) -> Void = { _ in }
    ) async throws -> BackupImportPreview {
        guard masterKey != nil else { throw WalletError.locked }
        let work = Task.detached(priority: .userInitiated) {
            try BackupFile.open(contents, password: password, progress: progress)
        }
        let opened = try await withTaskCancellationHandler {
            try await work.value
        } onCancel: {
            work.cancel()
        }
        try Task.checkCancellation()
        let plan = BackupFile.plan(opened.entries, existing: try existingBackupEntries())
        return BackupImportPreview(contents: opened, toAdd: plan.toAdd, duplicates: plan.duplicateCount)
    }

    /// Step 2: store what the user confirmed. The merge is recomputed against
    /// the wallet as it is now; new keys get fresh ids, duplicates are
    /// skipped, nothing existing is changed or removed (an Anthropic key from
    /// a file doesn't take the place of a Claude setup token's entry), and
    /// either every new key is stored or none is.
    func commitBackupImport(_ preview: BackupImportPreview) throws -> BackupImportSummary {
        guard let key = masterKey else { throw WalletError.locked }
        let plan = BackupFile.plan(preview.contents.entries, existing: try existingBackupEntries())

        let original = credentials
        var added: [Credential] = []
        var writtenKeys: [String] = []
        do {
            for entry in plan.toAdd {
                let credential = Credential(
                    id: UUID().uuidString,
                    providerId: entry.providerId,
                    label: entry.label,
                    authMethod: .apiKey,
                    createdAt: dateOfImport(entry),
                    baseUrl: entry.baseUrl
                )
                if !entry.secret.isEmpty {
                    let encrypted = try crypto.encrypt(plaintext: entry.secret, key: key)
                    try keychain.saveString(key: "key_\(credential.id)", value: "v2:" + encrypted)
                    writtenKeys.append(credential.id)
                }
                added.append(credential)
            }
            if !added.isEmpty {
                credentials = original + added
                try saveCredentials()
            }
        } catch {
            // Put the credential index back exactly as it was, so a failed
            // write can't lose existing keys, then drop the new key entries.
            credentials = original
            try? keychain.saveCodable(key: credentialsKey, value: original)
            for id in writtenKeys { try? keychain.delete(key: "key_\(id)") }
            throw error
        }

        if !added.isEmpty { syncUnlockedState() }
        return BackupImportSummary(
            added: added.count,
            duplicates: plan.duplicateCount,
            unsupported: preview.unsupported,
            setupTokens: preview.setupTokens
        )
    }

    /// The entry's own date, but before that of what is left of a setup token:
    /// automatic routing takes a provider's newest key, and a newer one from
    /// a file would get the token's apps, and their bill.
    private func dateOfImport(_ entry: BackupFile.Entry) -> Date {
        let retired = credentials.filter { $0.isRetired && $0.providerId == entry.providerId }.map(\.createdAt).min()
        return min(entry.createdAt, retired?.addingTimeInterval(-0.001) ?? .distantFuture)
    }

    /// The wallet's keys in backup form, for duplicate detection. A stored
    /// key that can't be read can't be matched; it doesn't block the import.
    private func existingBackupEntries() throws -> [BackupFile.Entry] {
        guard masterKey != nil else { throw WalletError.locked }
        return credentials.compactMap { credential in
            guard let secret = try? decryptKey(for: credential) else { return nil }
            return BackupFile.Entry(
                providerId: credential.providerId,
                label: credential.label,
                createdAt: credential.createdAt,
                baseUrl: Provider.find(credential.providerId)?.requiresCustomBaseUrl == true ? credential.baseUrl : nil,
                secret: secret
            )
        }
    }

    /// Called when the system hands Byoky a `.byoky` file. Reads it right away
    /// and queues the import sheet. The incoming copy is deleted afterwards
    /// when it lives in this app's own container (Documents/Inbox,
    /// tmp/<bundle>-Inbox, …); files elsewhere are never touched.
    func receiveBackupFile(at url: URL) {
        defer {
            if Self.isInsideAppContainer(url) {
                try? FileManager.default.removeItem(at: url)
            }
        }
        do {
            let contents = try BackupFile.readFile(at: url)
            pendingBackupFile = PendingBackupFile(fileName: url.lastPathComponent, contents: contents)
        } catch {
            pendingBackupFile = PendingBackupFile(fileName: url.lastPathComponent, contents: "", readError: error.localizedDescription)
        }
    }

    nonisolated static func isInsideAppContainer(_ url: URL, home: URL = URL(fileURLWithPath: NSHomeDirectory())) -> Bool {
        guard url.isFileURL else { return false }
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        let root = home.standardizedFileURL.resolvingSymlinksInPath().path
        return path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
    }

    // MARK: - Brute-Force Protection

    /// Re-checks the master password right before a sensitive action (export,
    /// changing where a key is sent). Wrong attempts count toward the same
    /// lockout as unlocking; the PBKDF2 check runs off the main actor.
    private func confirmMasterPassword(_ password: String) async throws {
        try checkLockout()
        let storedHash = try keychain.loadString(key: passwordHashKey)
        let verified = await Task.detached(priority: .userInitiated) {
            CryptoService.shared.verifyPassword(password, hash: storedHash)
        }.value
        guard verified else {
            handleFailedAttempt()
            throw WalletError.wrongPassword
        }
        resetFailedAttempts()
        renewBiometricSecret()
    }

    /// Throws while a lockout is running.
    private func checkLockout() throws {
        guard let endTime = currentLockout().lockedUntil, Date() < endTime else { return }
        lockoutEndTime = endTime
        throw WalletError.lockedOut(max(1, Int(endTime.timeIntervalSinceNow)))
    }

    /// The stored lockout state, merged with the in-memory copy (whichever
    /// counts more wins, so neither a failed read nor a stale copy can lower
    /// the count).
    private func currentLockout() -> UnlockLockout {
        if let stored = try? keychain.loadCodable(key: unlockLockoutKey, as: UnlockLockout.self) {
            unlockLockout = unlockLockout.merged(with: stored)
        }
        return unlockLockout
    }

    private func saveLockout(_ lockout: UnlockLockout) {
        unlockLockout = lockout
        try? keychain.saveCodable(key: unlockLockoutKey, value: lockout)
    }

    private func handleFailedAttempt() {
        var lockout = currentLockout()
        lockout.failedAttempts += 1
        if let duration = lockoutDuration(for: lockout.failedAttempts) {
            lockout.lockedUntil = Date().addingTimeInterval(duration)
            lockoutEndTime = lockout.lockedUntil
        }
        saveLockout(lockout)
    }

    private func resetFailedAttempts() {
        unlockLockout = UnlockLockout()
        lockoutEndTime = nil
        try? keychain.delete(key: unlockLockoutKey)
        // A copy the migration couldn't move yet would otherwise come back.
        UserDefaults.standard.removeObject(forKey: Self.legacyFailedAttemptsKey)
        UserDefaults.standard.removeObject(forKey: Self.legacyLockoutEndKey)
    }

    /// Earlier builds kept the counter in UserDefaults. Carry it over once,
    /// then drop it there.
    private func migrateLegacyLockout() {
        let defaults = UserDefaults.standard
        let attempts = defaults.integer(forKey: Self.legacyFailedAttemptsKey)
        let endTime = defaults.double(forKey: Self.legacyLockoutEndKey)
        guard attempts > 0 || endTime > 0 else { return }
        let legacy = UnlockLockout(
            failedAttempts: attempts,
            lockedUntil: endTime > 0 ? Date(timeIntervalSince1970: endTime) : nil
        )
        let merged = currentLockout().merged(with: legacy)
        unlockLockout = merged
        if (try? keychain.saveCodable(key: unlockLockoutKey, value: merged)) != nil {
            defaults.removeObject(forKey: Self.legacyFailedAttemptsKey)
            defaults.removeObject(forKey: Self.legacyLockoutEndKey)
        }
    }

    private func lockoutDuration(for attempts: Int) -> TimeInterval? {
        if attempts < 5 { return nil }
        if attempts < 10 { return 30 }
        if attempts < 15 { return 300 }
        return 1800
    }

    // MARK: - Auto-Lock
    //
    // The wallet locks after `autoLockTimeout` without activity: a touch
    // anywhere in the app (RootView) or a request from an app in the
    // in-wallet browser. Time in the background counts as idle.

    /// The time source and the idle timer's sleep. The app uses the system
    /// clock; tests swap in a clock they move by hand.
    struct AutoLockClock {
        var now: () -> Date
        /// Waits about this many seconds (returns early when cancelled).
        var sleep: (TimeInterval) async -> Void

        static var system: AutoLockClock {
            AutoLockClock(
                now: { Date() },
                sleep: { seconds in try? await Task.sleep(for: .seconds(seconds)) }
            )
        }
    }

    /// Change how long the wallet stays open unused. A longer time takes the
    /// master password, like an export: an unlocked phone alone must not be
    /// enough to keep it open for longer. A shorter one doesn't.
    func setAutoLockTime(_ time: AutoLockTime, masterPassword: String? = nil) async throws {
        guard masterKey != nil else { throw WalletError.locked }
        if time.rawValue > autoLockTime.rawValue {
            guard let masterPassword else { throw WalletError.passwordRequired }
            try await confirmMasterPassword(masterPassword)
            // The wallet may have locked during the check.
            guard masterKey != nil else { throw WalletError.locked }
        }
        try keychain.saveCodable(key: autoLockKey, value: time.rawValue)
        autoLockTime = time
        // The running timer waits for the old time.
        startIdleTimer()
    }

    /// Read again on every unlock: at launch the keychain may still be shut.
    private func loadAutoLockTime() {
        autoLockTime = AutoLockTime(storedMinutes: try? keychain.loadCodable(key: autoLockKey, as: Int.self))
    }

    /// Restart the idle clock.
    func noteActivity() {
        guard status == .unlocked else { return }
        lastActivity = autoLockClock.now()
    }

    func recordBackgroundTime() {
        inBackground = true
        biometricPromptDue = true
        if status == .unlocked {
            backgroundTime = autoLockClock.now()
        }
    }

    /// Back in the foreground: lock if the wallet sat idle (or in the
    /// background) longer than the timeout. The idle timer can't fire while
    /// the app is suspended.
    func checkAutoLock() {
        defer {
            backgroundTime = nil
            inBackground = false
        }
        guard status == .unlocked else { return }
        let now = autoLockClock.now()
        let idle = now.timeIntervalSince(lastActivity)
        let away = backgroundTime.map { now.timeIntervalSince($0) } ?? 0
        if idle > autoLockTimeout || away > autoLockTimeout {
            lock()
        }
    }

    private func startIdleTimer() {
        lastActivity = autoLockClock.now()
        idleLockTask?.cancel()
        idleLockTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.status == .unlocked else { return }
                let remaining = self.autoLockTimeout - self.autoLockClock.now().timeIntervalSince(self.lastActivity)
                if remaining <= 0 {
                    self.lock()
                    return
                }
                await self.autoLockClock.sleep(remaining)
            }
        }
    }

    private func stopIdleTimer() {
        idleLockTask?.cancel()
        idleLockTask = nil
    }

    // MARK: - Biometric unlock
    //
    // Opt-in, and only ever a way past the lock screen: exports, address
    // changes and a longer auto-lock time go through confirmMasterPassword.
    // The secret is this wallet's key, in a keychain item that only the
    // biometrics enrolled at the time can read (BiometricUnlock.swift).

    /// Whether the lock screen offers the prompt now.
    var canUnlockWithBiometrics: Bool {
        biometricUnlock && biometricStatus.problem == nil
    }

    /// Look at the device's biometrics again: at launch, on return to the
    /// app, and before each use. Turns biometric unlock off when other faces
    /// or fingers are enrolled than it was turned on with. The keychain item
    /// can't be read then anyway; this tells the user why without a prompt.
    func refreshBiometrics() {
        biometricStatus = biometrics.status()
        let record = try? keychain.loadCodable(key: biometricRecordKey, as: BiometricRecord.self)
        if let record, let why = record.turnedOff {
            biometricUnlock = false
            if status == .locked { biometricNotice = why }
            return
        }
        biometricUnlock = record != nil
        guard let record else { return }

        switch biometricStatus.problem {
        case .notEnrolled, .noPasscode:
            turnOffBiometricUnlock(.changed)
        case nil:
            if let then = record.enrollment, let now = biometricStatus.enrollment, then != now {
                turnOffBiometricUnlock(.changed)
            }
        default:
            // Not usable for now, which says nothing about a change.
            break
        }
    }

    /// Turn it on. Takes the master password (wrong ones count toward the
    /// unlock lockout), then the biometrics once: the system asks for its
    /// permission the first time, and better here than at the next unlock.
    func enableBiometricUnlock(masterPassword: String) async throws {
        guard masterKey != nil else { throw WalletError.locked }
        refreshBiometrics()
        if let why = biometricStatus.explanation { throw WalletError.biometricsUnavailable(why) }
        try await confirmMasterPassword(masterPassword)
        do {
            biometricPromptRunning = true
            defer { biometricPromptRunning = false }
            try await biometrics.authenticate(reason: Self.biometricReason)
        } catch {
            refreshBiometrics()
            if let why = biometricStatus.explanation { throw WalletError.biometricsUnavailable(why) }
            throw WalletError.biometricsNotConfirmed(biometricStatus.kind)
        }
        // The wallet may have locked meanwhile.
        guard masterKey != nil else { throw WalletError.locked }
        biometricStatus = biometrics.status()
        do {
            try saveBiometricSecret()
        } catch {
            forgetBiometricUnlock()
            throw error
        }
        biometricNotice = nil
        biometricUnlock = true
    }

    /// Turn it off and delete the secret. Throws, and stays on, when the
    /// keychain won't delete it.
    func disableBiometricUnlock() throws {
        try biometrics.delete()
        try keychain.delete(key: biometricRecordKey)
        biometricUnlock = false
        biometricNotice = nil
    }

    /// The lock screen shows the prompt by itself once per launch or return.
    func takeBiometricPromptDue() -> Bool {
        defer { biometricPromptDue = false }
        return biometricPromptDue
    }

    /// Show the prompt and unlock with the key it releases. Whenever that
    /// doesn't work the wallet stays locked and the password field is there;
    /// `biometricNotice` says why, unless the user simply cancelled. Never
    /// counts as a failed password attempt. During a lockout it is refused
    /// like the password.
    func unlockWithBiometrics() async {
        guard status == .locked, !biometricPromptRunning else { return }
        refreshBiometrics()
        guard canUnlockWithBiometrics, (try? checkLockout()) != nil else { return }

        let released: Data
        do {
            biometricPromptRunning = true
            defer { biometricPromptRunning = false }
            released = try await biometrics.load(reason: Self.biometricReason)
        } catch {
            guard status == .locked, biometricUnlock else { return }
            switch error as? BiometricError {
            case .cancelled: break
            case .notRecognized: biometricNotice = .notRecognized
            case .unavailable: refreshBiometrics()
            case .gone: turnOffBiometricUnlock(.changed)
            case .failed, nil: turnOffBiometricUnlock(.failed)
            }
            return
        }

        // Unlocked with the password, or reset, while the prompt was up.
        guard status == .locked, biometricUnlock else { return }
        // The key of another wallet (an older version that doesn't know this
        // item was reset and set up again) opens nothing here.
        guard let secret = try? JSONDecoder().decode(BiometricSecret.self, from: released),
              let wallet = walletFingerprint(), secret.wallet == wallet else {
            turnOffBiometricUnlock(.failed)
            return
        }
        if let why = secret.passwordNeeded(at: passwordClock()) {
            biometricNotice = why
            return
        }
        guard !hasKeysToMigrate() else {
            biometricNotice = .update
            return
        }

        biometricNotice = nil
        resetFailedAttempts()
        masterKey = SymmetricKey(data: secret.key)
        // Like after the password: once the key is there the wallet is open,
        // and a part that can't be loaded shows as missing.
        try? openWallet(password: nil)
    }

    private static let biometricReason = "Unlock your wallet"

    /// The master password was just entered: start the 14 days over. Storing
    /// the item again would bind it to whatever is enrolled now, so not
    /// before refreshBiometrics has seen that nothing changed.
    private func renewBiometricSecret() {
        refreshBiometrics()
        if canUnlockWithBiometrics {
            do { try saveBiometricSecret() } catch { turnOffBiometricUnlock(.failed) }
        }
        if !biometricUnlock {
            // Never on, or turned off for a reason the user has seen by now.
            try? biometrics.delete()
            try? keychain.delete(key: biometricRecordKey)
        }
        if biometricNotice?.turnedOff != true { biometricNotice = nil }
    }

    private func saveBiometricSecret() throws {
        guard let key = masterKey, let wallet = walletFingerprint() else { throw WalletError.locked }
        let secret = BiometricSecret(
            key: key.withUnsafeBytes { Data($0) },
            passwordEnteredAt: passwordClock(),
            wallet: wallet
        )
        try biometrics.save(JSONEncoder().encode(secret))
        try keychain.saveCodable(key: biometricRecordKey, value: BiometricRecord(enrollment: biometricStatus.enrollment))
    }

    /// The wallet can't or mustn't use the item any more: delete it, and
    /// remember why until the next master password.
    private func turnOffBiometricUnlock(_ why: BiometricNotice) {
        try? biometrics.delete()
        try? keychain.saveCodable(key: biometricRecordKey, value: BiometricRecord(turnedOff: why))
        biometricUnlock = false
        biometricNotice = why
    }

    /// Delete everything stored for biometric unlock, with the wallet.
    private func forgetBiometricUnlock() {
        try? biometrics.delete()
        try? keychain.delete(key: biometricRecordKey)
        biometricUnlock = false
        biometricNotice = nil
    }

    /// Identifies the wallet a biometric secret belongs to: its password
    /// hash and salt, both random per wallet.
    private func walletFingerprint() -> Data? {
        guard let hash = try? keychain.load(key: passwordHashKey),
              let salt = try? keychain.load(key: masterSaltKey) else { return nil }
        return Data(SHA256.hash(data: hash + salt))
    }

    /// Keys stored by a version before v2 encryption: converting them takes
    /// the master password (`migrateCredentials`).
    private func hasKeysToMigrate() -> Bool {
        let stored = (try? keychain.loadCodable(key: credentialsKey, as: [Credential].self)) ?? []
        return stored.keys.contains { credential in
            guard let encrypted = try? keychain.loadString(key: "key_\(credential.id)") else { return false }
            return !encrypted.hasPrefix("v2:")
        }
    }

    // MARK: - Credentials

    /// An Anthropic key takes the place of what is left of Claude setup
    /// tokens: in the list, since an app without a group uses its provider's
    /// first key, and in the groups that named one.
    func addCredential(providerId: String, label: String, apiKey: String, baseUrl: String? = nil) throws {
        guard let key = masterKey else { throw WalletError.locked }
        guard !SetupToken.matches(apiKey) else { throw WalletError.setupToken }

        let credential = Credential.create(providerId: providerId, label: label, baseUrl: baseUrl)
        // Local providers may legitimately have an empty key (unauthenticated
        // server). Only encrypt + store ciphertext when a key was supplied.
        if !apiKey.isEmpty {
            let encrypted = try crypto.encrypt(plaintext: apiKey, key: key)
            try keychain.saveString(key: "key_\(credential.id)", value: "v2:" + encrypted)
        }

        let retired = credentials.filter { $0.isRetired && $0.providerId == providerId }.map(\.id)
        credentials.insert(credential, at: credentials.firstIndex { retired.contains($0.id) } ?? credentials.endIndex)
        try saveCredentials()
        if !retired.isEmpty { replace(Set(retired), with: credential.id) }

        syncUnlockedState()
    }

    /// Move the groups from the entries of `retired` setup tokens to a new
    /// key, then remove those. When the groups can't be saved, both stay as
    /// they were: the key has been added all the same.
    private func replace(_ retired: Set<String>, with id: String) {
        let before = groups
        for idx in groups.indices {
            if let pinned = groups[idx].credentialId, retired.contains(pinned) { groups[idx].credentialId = id }
            if let backup = groups[idx].backup?.credentialId, retired.contains(backup) { groups[idx].backup?.credentialId = id }
        }
        do {
            if groups != before { try saveGroups() }
        } catch {
            groups = before
            return
        }
        // An entry stays as long as its token can't be deleted.
        credentials.removeAll { retired.contains($0.id) && (try? keychain.delete(key: "key_\($0.id)")) != nil }
        // Not saved, they are back at the next unlock, with no group on them.
        try? saveCredentials()
    }

    func updateCredentialLabel(id: String, newLabel: String) throws {
        let trimmed = newLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw WalletError.invalidInput }
        guard let idx = credentials.firstIndex(where: { $0.id == id }) else { return }
        guard credentials[idx].label != trimmed else { return }
        credentials[idx].label = trimmed
        try saveCredentials()
    }

    /// Set the endpoint / server URL of an Azure, Ollama or LM Studio
    /// credential (e.g. an Azure key added before endpoints were required).
    /// That decides where the key is sent, so it takes the master password
    /// again, like export: an unlocked phone alone must not be enough to send
    /// a key somewhere else. The endpoint is checked before the password, so
    /// a typo costs no attempt.
    func updateCredentialEndpoint(id: String, endpoint: String, masterPassword: String) async throws {
        guard let idx = credentials.firstIndex(where: { $0.id == id }) else { throw WalletError.credentialNotFound }
        guard let normalized = Provider.normalizedEndpoint(endpoint, for: credentials[idx].providerId) else {
            throw WalletError.invalidEndpoint
        }
        try await confirmMasterPassword(masterPassword)
        // The wallet may have locked (or the key gone) during the check.
        guard let current = credentials.firstIndex(where: { $0.id == id }) else { throw WalletError.credentialNotFound }
        credentials[current].baseUrl = normalized
        try saveCredentials()
    }

    func removeCredential(_ credential: Credential) throws {
        try keychain.delete(key: "key_\(credential.id)")
        credentials.removeAll { $0.id == credential.id }
        try saveCredentials()
        // A group pinned to this key falls back to any key of its provider,
        // like the extension does; a stale pin would fail every request.
        try clearStaleCredentialPins()

        syncUnlockedState()
    }

    /// The key to send. Never a setup token, also while one couldn't be
    /// deleted yet (`deleteSetupTokens`).
    func decryptKey(for credential: Credential) throws -> String {
        guard !credential.isRetired else { throw WalletError.setupToken }
        let secret = try readSecret(of: credential)
        guard !SetupToken.matches(secret) else { throw WalletError.setupToken }
        return secret
    }

    private func readSecret(of credential: Credential) throws -> String {
        guard let key = masterKey else { throw WalletError.locked }

        // Local providers (Ollama, LM Studio) may be stored with no key at
        // all — their keychain entry is absent rather than empty. Return ""
        // so callers that just feed this into applyAuth get the "no auth"
        // path instead of a CryptoError.invalidData blowup.
        let isLocalProvider = credential.providerId == "ollama" || credential.providerId == "lm_studio"
        guard let encrypted = try? keychain.loadString(key: "key_\(credential.id)") else {
            if isLocalProvider { return "" }
            throw CryptoError.invalidData
        }

        guard encrypted.hasPrefix("v2:") else {
            throw CryptoError.invalidData
        }

        return try crypto.decrypt(encoded: String(encrypted.dropFirst(3)), key: key)
    }

    // MARK: - Migration

    /// Delete the Claude setup tokens an earlier version stored, also as an
    /// Anthropic API key, which 1.2.0 let through. Their entries stay, without
    /// a token, until the user decides what their apps use
    /// (`Credential.isRetired`). Runs on every unlock: one that couldn't be
    /// deleted is tried again.
    private func deleteSetupTokens() {
        let asKeys = Set(credentials.keys.filter { credential in
            credential.providerId == "anthropic" && (try? readSecret(of: credential)).map(SetupToken.matches) == true
        }.map(\.id))
        var saved = true
        if !asKeys.isEmpty {
            credentials = credentials.map { asKeys.contains($0.id) ? $0.retired : $0 }
            saved = (try? saveCredentials()) != nil
        }
        // One stays until its entry is known to say what it was.
        for credential in credentials where credential.isRetired && (saved || !asKeys.contains(credential.id)) {
            try? keychain.delete(key: "key_\(credential.id)")
        }
    }

    /// Drop any stored credentials that reference providers we've removed from
    /// the registry (e.g. replicate, huggingface, the legacy "azure-openai" id).
    /// Runs once per unlock; cheap if there's nothing to do.
    private func pruneRemovedProviders() throws {
        let stale = credentials.filter { Provider.removedProviderIds.contains($0.providerId) }
        guard !stale.isEmpty else { return }
        for credential in stale {
            try? keychain.delete(key: "key_\(credential.id)")
        }
        credentials.removeAll { Provider.removedProviderIds.contains($0.providerId) }
        try saveCredentials()
    }

    private func migrateCredentials(password: String) throws {
        guard let key = masterKey else { return }

        for credential in credentials.keys {
            let encrypted: String
            do {
                encrypted = try keychain.loadString(key: "key_\(credential.id)")
            } catch {
                continue
            }

            if encrypted.hasPrefix("v2:") { continue }

            let plaintext = try crypto.decryptLegacy(encoded: encrypted, password: password)
            let reEncrypted = try crypto.encrypt(plaintext: plaintext, key: key)
            try keychain.saveString(key: "key_\(credential.id)", value: "v2:" + reEncrypted)
        }
    }

    // MARK: - Sessions

    /// Default expiry window for connected-app sessions. An app stays in the
    /// Connected Apps screen for 30 days after it last connected — the user
    /// revokes explicitly when they're done. Lines up with how the extension
    /// treats sessions as durable trust records, not live connections.
    private static let sessionTTL: TimeInterval = 30 * 24 * 60 * 60

    /// Upsert a session for `appOrigin`. Called by `NativeBridgeHandler` when
    /// an app in the in-wallet browser connects, so it shows up in Connected
    /// Apps across launches. Reconnecting the same origin updates the
    /// providers list and resets the expiry, but keeps the existing session id
    /// and what the app has `requested` so far: other pages of it may still
    /// use that.
    @discardableResult
    func upsertSession(appOrigin: String, providers: [String], requested: [String]) throws -> Session {
        let now = Date()
        let expiresAt = now.addingTimeInterval(Self.sessionTTL)
        let before = sessions.first { $0.appOrigin == appOrigin && !$0.isExpired }?.asked ?? []
        let asked = (before + requested).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        // No real app names more, by far; the extension's limit.
        let requestedProviders = Array(asked.prefix(32))

        if let idx = sessions.firstIndex(where: { $0.appOrigin == appOrigin }) {
            let existing = sessions[idx]
            let updated = Session(
                id: existing.id,
                appOrigin: appOrigin,
                sessionKey: existing.sessionKey,
                providers: providers,
                requestedProviders: requestedProviders,
                createdAt: existing.createdAt,
                expiresAt: expiresAt
            )
            sessions[idx] = updated
            try saveSessions()
            return updated
        }

        let session = Session(
            id: UUID().uuidString,
            appOrigin: appOrigin,
            sessionKey: UUID().uuidString,
            providers: providers,
            requestedProviders: requestedProviders,
            createdAt: now,
            expiresAt: expiresAt
        )
        sessions.append(session)
        try saveSessions()
        return session
    }

    /// User revoked an app in Connected Apps: drop its session and block
    /// reconnects from that origin until the user confirms "Reconnect" when
    /// opening the app again (`needsReapproval` / `grantAppAccess`).
    func revokeSession(_ session: Session) throws {
        appConsent.revoke(session.appOrigin)
        sessions.removeAll { $0.id == session.id }
        try saveSessions()
    }

    /// The app itself disconnected (BYOKY_DISCONNECT): end the session, but
    /// don't block it from connecting again.
    func endSession(appOrigin: String) {
        guard sessions.contains(where: { $0.appOrigin == appOrigin }) else { return }
        sessions.removeAll { $0.appOrigin == appOrigin }
        try? saveSessions()
    }

    /// The user confirmed "Reconnect" for a revoked app: it may connect again.
    func grantAppAccess(origin: String) {
        appConsent.grant(origin)
    }

    /// Opening `app` must ask "Reconnect?" first: the user revoked its origin
    /// in Connected Apps. Apps that disconnected themselves open as usual.
    func needsReapproval(_ app: InstalledApp) -> Bool {
        appConsent.needsReapproval(appURL: app.url)
    }

    func isAppAccessRevoked(origin: String) -> Bool {
        appConsent.isRevoked(origin)
    }

    /// The app has a live (connected, unexpired) session.
    func hasActiveSession(appOrigin: String) -> Bool {
        sessions.contains { $0.appOrigin == appOrigin && !$0.isExpired }
    }

    /// Usage of the app's live session, from the request log; nil without one.
    func sessionUsage(appOrigin: String) -> SessionUsage? {
        guard let session = sessions.first(where: { $0.appOrigin == appOrigin && !$0.isExpired }) else { return nil }
        return SessionUsage(sessionId: session.id, logs: requestLogs)
    }

    func cleanExpiredSessions() throws {
        sessions.removeAll { $0.isExpired }
        try saveSessions()
    }

    // MARK: - Token Allowances
    //
    // Usage is counted in `tokenLedger` (per app and provider). Each request
    // holds a reservation while it runs, so parallel requests can't all start
    // on the same remaining allowance.

    func setAllowance(_ allowance: TokenAllowance) {
        if let idx = tokenAllowances.firstIndex(where: { $0.origin == allowance.origin }) {
            tokenAllowances[idx] = allowance
        } else {
            tokenAllowances.append(allowance)
        }
        saveTokenAllowances()
    }

    func removeAllowance(origin: String) {
        tokenAllowances.removeAll { $0.origin == origin }
        saveTokenAllowances()
    }

    /// Whether `origin` may start another `providerId` request: tokens
    /// counted so far plus those held by its requests still in flight, and
    /// under a dollar cap what it has spent, with what those may cost.
    func checkAllowance(origin: String, providerId: String, price: RequestPrice = RequestPrice(cost: .microDollars(0))) -> AllowanceCheck {
        let held = reservations.values.filter { $0.origin == origin }
        return AllowanceCheck.compute(
            allowance: tokenAllowances.first { $0.origin == origin },
            totalUsed: tokenLedger.total(origin: origin) + held.reduce(0) { $0 + $1.tokens },
            providerUsed: tokenLedger.used(origin: origin, providerId: providerId)
                + held.filter { $0.providerId == providerId }.reduce(0) { $0 + $1.tokens },
            providerId: providerId,
            spend: AllowanceSpend(
                microDollars: spentThisMonth(origin: origin) + held.reduce(0) { $0 + $1.microDollars },
                unpriced: price.cost == nil ? price.unpriced : nil,
                resetsOn: MonthlySpend.resetsOn(after: now)
            )
        )
    }

    /// Check the allowance and, if the request may go ahead, hold
    /// `estimatedTokens` and its price for it until `settleReservation`.
    func reserveTokens(
        origin: String, providerId: String, estimatedTokens: Int, price: RequestPrice = RequestPrice(cost: .microDollars(0))
    ) -> Result<TokenReservation, AllowanceExceeded> {
        let check = checkAllowance(origin: origin, providerId: providerId, price: price)
        guard check.allowed else {
            return .failure(AllowanceExceeded(reason: check.reason ?? "Token allowance exceeded"))
        }
        let reservation = TokenReservation(origin: origin, providerId: providerId, tokens: max(0, estimatedTokens),
                                           microDollars: price.cost?.microDollars ?? 0)
        reservations[reservation.id] = reservation
        return .success(reservation)
    }

    /// Hold what the group's backup may cost, if that is more: the first key
    /// may have cost nothing. False when the app's cap leaves no room, or
    /// can't be kept because the call has no known price; then it mustn't run.
    func coverBackup(_ reservation: TokenReservation, price: RequestPrice) -> Bool {
        guard var held = reservations[reservation.id] else { return false }
        if let cap = tokenAllowances.first(where: { $0.origin == held.origin })?.monthlyLimit {
            let others = reservations.values.filter { $0.origin == held.origin && $0.id != held.id }.reduce(0) { $0 + $1.microDollars }
            guard price.cost != nil, spentThisMonth(origin: held.origin) + others < cap else { return false }
        }
        held.microDollars = max(held.microDollars, price.cost?.microDollars ?? 0)
        reservations[held.id] = held
        return true
    }

    /// The request is over: release its hold and count what it used.
    func settleReservation(_ reservation: TokenReservation, usedTokens: Int, cost: RequestCost? = nil) {
        reservations[reservation.id] = nil
        guard usedTokens > 0 else { return }
        func count(in ledger: inout TokenUsageLedger) {
            ledger.add(usedTokens, origin: reservation.origin, providerId: reservation.providerId)
            ledger.addSpend(cost?.microDollars ?? 0, origin: reservation.origin, at: now)
        }
        if masterKey != nil {
            count(in: &tokenLedger)
            saveTokenLedger()
        } else if var stored = try? keychain.loadCodable(key: tokenLedgerKey, as: TokenUsageLedger.self) {
            // Locked while the request ran: count it in the stored ledger
            // without bringing any state back into memory.
            count(in: &stored)
            try? keychain.saveCodable(key: tokenLedgerKey, value: stored)
        }
    }

    /// The wallet's clock, which tests can set.
    var now: Date { autoLockClock.now() }

    /// What `origin` has spent this calendar month, estimated, in millionths of a dollar.
    func spentThisMonth(origin: String) -> Int {
        tokenLedger.spent(origin: origin, at: now)
    }

    func tokenUsage(for origin: String) -> Int {
        tokenLedger.total(origin: origin)
    }

    // MARK: - Persistence

    private func loadCredentials() throws {
        do {
            credentials = try keychain.loadCodable(key: credentialsKey, as: [Credential].self)
        } catch KeychainError.loadFailed {
            credentials = []
        }
    }

    private func saveCredentials() throws {
        limitedKeys.clear()
        try keychain.saveCodable(key: credentialsKey, value: credentials)
    }

    private func loadSessions() throws {
        do {
            sessions = try keychain.loadCodable(key: sessionsKey, as: [Session].self)
            try cleanExpiredSessions()
        } catch KeychainError.loadFailed {
            sessions = []
        }
    }

    private func saveSessions() throws {
        try keychain.saveCodable(key: sessionsKey, value: sessions)
    }

    // MARK: - Request Logging

    /// Record a finished request. Does nothing once the wallet is locked: the
    /// in-memory log is empty then, and saving it would wipe the stored one.
    func logRequest(
        appOrigin: String,
        providerId: String,
        method: String,
        url: String,
        statusCode: Int,
        /// The model the app asked for.
        model: String?,
        requestBody: Data?,
        usage: UsageParser.TokenUsage?,
        actualProviderId: String? = nil,
        actualModel: String? = nil,
        groupId: String? = nil,
        credentialId: String? = nil,
        backupFor: BackupReason? = nil,
        cost: RequestCost? = nil
    ) {
        guard masterKey != nil else { return }
        var sanitizedUrl = url
        if let comps = URLComponents(string: url) {
            var clean = comps
            clean.query = nil
            sanitizedUrl = clean.string ?? url
        }

        var entry = RequestLog(
            id: UUID().uuidString,
            appOrigin: appOrigin,
            providerId: providerId,
            method: method,
            url: sanitizedUrl,
            statusCode: statusCode,
            timestamp: Date()
        )

        entry.model = model
        entry.inputTokens = usage?.inputTokens
        entry.outputTokens = usage?.outputTokens

        entry.actualProviderId = actualProviderId
        entry.actualModel = actualModel
        entry.groupId = groupId
        entry.credentialId = credentialId
        entry.backupFor = backupFor
        switch cost {
        case .microDollars(let amount): entry.cost = amount
        case .covered(let coverage): entry.covered = coverage
        case nil: break
        }
        entry.sessionId = sessions.first { $0.appOrigin == appOrigin }?.id

        // Tag the entry with the capability fingerprint of the source request
        // body (tools / vision / structured output / extended reasoning). The
        // Apps screen aggregates these per-app to warn before moving an app
        // to a group whose model lacks one of those features.
        entry.usedCapabilities = TranslationEngine.shared.detectRequestCapabilities(body: requestBody)

        requestLogs.insert(entry, at: 0)
        if requestLogs.count > 500 {
            requestLogs = Array(requestLogs.prefix(500))
        }
        saveRequestLogs()
    }

    private func loadRequestLogs() {
        do {
            requestLogs = try keychain.loadCodable(key: requestLogKey, as: [RequestLog].self)
        } catch {
            requestLogs = []
        }
    }

    private func saveRequestLogs() {
        try? keychain.saveCodable(key: requestLogKey, value: requestLogs)
    }

    private func loadTokenAllowances() {
        do {
            tokenAllowances = try keychain.loadCodable(key: tokenAllowancesKey, as: [TokenAllowance].self)
        } catch {
            tokenAllowances = []
        }
    }

    private func saveTokenAllowances() {
        try? keychain.saveCodable(key: tokenAllowancesKey, value: tokenAllowances)
    }

    /// Load the usage ledger. The first time (no ledger stored yet) it starts
    /// from the usage still in the request log and is saved right away, so a
    /// request that ends after a lock always finds one to add to.
    private func loadTokenLedger() {
        if let stored = try? keychain.loadCodable(key: tokenLedgerKey, as: TokenUsageLedger.self) {
            tokenLedger = stored
        } else {
            tokenLedger = TokenUsageLedger.seeded(from: requestLogs)
            saveTokenLedger()
        }
    }

    private func saveTokenLedger() {
        try? keychain.saveCodable(key: tokenLedgerKey, value: tokenLedger)
    }

    // MARK: - Groups
    //
    // Groups are routing rules. Each app origin is bound to a group via
    // `appGroups` (origin → groupId), set from the Connected Apps screen. The
    // default group catches anything not explicitly bound. RoutingResolver
    // looks up `groupForOrigin(_:)` on every request to decide credentials +
    // (when cross-family) translation destination.

    private func loadGroups() {
        do {
            groups = try keychain.loadCodable(key: groupsKey, as: [Group].self)
        } catch {
            groups = []
        }
    }

    private func saveGroups() throws {
        limitedKeys.clear()
        try keychain.saveCodable(key: groupsKey, value: groups)
    }

    private func loadAppGroups() {
        do {
            appGroups = try keychain.loadCodable(key: appGroupsKey, as: AppGroups.self)
        } catch {
            appGroups = [:]
        }
    }

    private func saveAppGroups() throws {
        limitedKeys.clear()
        try keychain.saveCodable(key: appGroupsKey, value: appGroups)
    }

    /// Drop group pins to keys that no longer exist (removed here, or left
    /// behind by older builds). The group then uses any key of its provider.
    /// What is left of a setup token exists, so its groups keep their pin.
    private func clearStaleCredentialPins() throws {
        let ids = Set(credentials.map(\.id))
        var changed = false
        for idx in groups.indices {
            if let pinned = groups[idx].credentialId, !ids.contains(pinned) {
                groups[idx].credentialId = nil
                changed = true
            }
        }
        if changed { try saveGroups() }
    }

    /// Make sure the default group exists as a routing-neutral sentinel.
    /// Apps with no explicit binding land here; the resolver sees an empty
    /// providerId and falls through to direct credential lookup.
    private func ensureDefaultGroup() throws {
        if let idx = groups.firstIndex(where: { $0.id == defaultGroupId }) {
            // Migrate stale default groups that were auto-populated with a
            // provider binding (pre-sentinel behavior).
            if !groups[idx].providerId.isEmpty || groups[idx].credentialId != nil {
                groups[idx].providerId = ""
                groups[idx].credentialId = nil
                try saveGroups()
            }
            return
        }
        groups.insert(Group.makeDefault(), at: 0)
        try saveGroups()
    }

    /// Returns the group that should route this origin's requests — the user's
    /// per-app binding from `appGroups`, falling back to the default group when
    /// no binding exists. Used by `NativeBridgeHandler` before each upstream call.
    func groupForOrigin(_ origin: String) -> Group? {
        if let bound = appGroups[origin], let group = groups.first(where: { $0.id == bound }) {
            return group
        }
        return groups.first(where: { $0.id == defaultGroupId })
    }

    /// Bind an app origin to a group. Called from the Connected Apps screen
    /// when the user assigns an app to a group (the per-app routing knob).
    /// `RoutingResolver` picks this up on the next request via
    /// `groupForOrigin(_:)` — no other plumbing required.
    func setAppGroup(origin: String, groupId: String) throws {
        guard groups.contains(where: { $0.id == groupId }) else { throw GroupError.notFound }
        appGroups[origin] = groupId
        try saveAppGroups()
    }

    /// Answer an app with a key and a model of its own: the group it has to
    /// itself is changed, or one with its name is made (`AppAnswer`). Saved as
    /// a whole or not at all. The next request goes there, as after
    /// `setAppGroup`. The extension's `answerWithKey`.
    func answerWithKey(origin: String, credentialId: String, model: String?) throws {
        guard let key = credentials.first(where: { $0.id == credentialId }) else { throw GroupError.credentialNotFound }
        guard !key.isRetired else { throw GroupError.credentialRetired }
        let model = model.trimmedNilIfEmpty
        guard (model ?? "").count <= 200 else { throw GroupError.modelTooLong }

        let before = (groups: groups, appGroups: appGroups)
        if let own = AppAnswer.ownGroup(of: origin, groups: groups, appGroups: appGroups),
           let idx = groups.firstIndex(where: { $0.id == own.id }) {
            groups[idx].providerId = key.providerId
            groups[idx].credentialId = key.id
            groups[idx].model = model
            groups[idx].backup = AppAnswer.keptBackup(of: own, for: key)
        } else {
            let group = Group(
                id: UUID().uuidString,
                name: AppAnswer.freeName(AppAnswer.name(of: origin), among: groups),
                providerId: key.providerId,
                credentialId: key.id,
                model: model,
                createdAt: Date()
            )
            groups.append(group)
            appGroups[origin] = group.id
        }
        do {
            try saveGroups()
            if appGroups != before.appGroups { try saveAppGroups() }
        } catch {
            (groups, appGroups) = before
            // Its group may have been stored before the app's place in it failed.
            try? saveGroups()
            throw GroupError.answerNotSaved
        }
    }

    enum GroupError: LocalizedError {
        case nameInvalid
        case nameDuplicate
        case providerInvalid
        case credentialNotFound
        case credentialMismatch
        case credentialRetired
        case backupProviderInvalid
        case backupKeyNotFound
        case backupKeyMismatch
        case backupNotAnAPIKey
        case defaultGroupBackup
        case modelTooLong
        case answerNotSaved
        case notFound
        case cannotDeleteDefault

        var errorDescription: String? {
            switch self {
            case .nameInvalid: return "Group name must be 1–200 characters"
            case .nameDuplicate: return "A group with this name already exists"
            case .providerInvalid: return "Invalid provider"
            case .credentialNotFound: return "Credential not found"
            case .credentialMismatch: return "Credential does not match provider"
            case .credentialRetired: return "Claude setup tokens are no longer supported. Pick an API key."
            case .backupProviderInvalid: return "Invalid backup provider"
            case .backupKeyNotFound: return "Backup key not found"
            case .backupKeyMismatch: return "Backup key does not match its provider"
            case .backupNotAnAPIKey: return "A backup has to be an API key"
            case .defaultGroupBackup: return "The default group has no key of its own, so it can't have a backup"
            case .modelTooLong: return "Model names have at most 200 characters"
            case .answerNotSaved: return "Your choice couldn't be saved. Try again."
            case .notFound: return "Group not found"
            case .cannotDeleteDefault: return "Cannot delete the default group"
            }
        }
    }

    /// The backup the editor sent for a group, checked against the keys.
    private func checkedBackup(_ backup: GroupBackup) throws -> GroupBackup {
        guard Provider.find(backup.providerId) != nil else { throw GroupError.backupProviderInvalid }
        if let id = backup.credentialId {
            guard let key = credentials.first(where: { $0.id == id }) else { throw GroupError.backupKeyNotFound }
            guard key.providerId == backup.providerId else { throw GroupError.backupKeyMismatch }
            guard !key.isRetired else { throw GroupError.backupNotAnAPIKey }
        }
        return GroupBackup(providerId: backup.providerId, credentialId: backup.credentialId, model: backup.model.trimmedNilIfEmpty)
    }

    @discardableResult
    func createGroup(
        name: String,
        providerId: String,
        credentialId: String? = nil,
        model: String? = nil,
        backup: GroupBackup? = nil
    ) throws -> Group {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, trimmed.count <= 200 else { throw GroupError.nameInvalid }
        guard Provider.find(providerId) != nil else { throw GroupError.providerInvalid }
        if let credentialId {
            guard let cred = credentials.first(where: { $0.id == credentialId }) else { throw GroupError.credentialNotFound }
            guard cred.providerId == providerId else { throw GroupError.credentialMismatch }
            guard !cred.isRetired else { throw GroupError.credentialRetired }
        }
        if groups.contains(where: { $0.name.lowercased() == trimmed.lowercased() }) {
            throw GroupError.nameDuplicate
        }
        let group = Group(
            id: UUID().uuidString,
            name: trimmed,
            providerId: providerId,
            credentialId: credentialId,
            model: model?.trimmingCharacters(in: .whitespaces).nilIfEmpty,
            backup: try backup.map(checkedBackup),
            createdAt: Date()
        )
        groups.append(group)
        try saveGroups()
        return group
    }

    @discardableResult
    func updateGroup(
        id: String,
        name: String? = nil,
        providerId: String? = nil,
        credentialId: String?? = nil, // double optional: nil = no change, .some(nil) = unset
        model: String?? = nil,
        backup: GroupBackup?? = nil // as credentialId
    ) throws -> Group {
        guard let idx = groups.firstIndex(where: { $0.id == id }) else { throw GroupError.notFound }
        var next = groups[idx]

        if let name {
            let trimmed = name.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty, trimmed.count <= 200 else { throw GroupError.nameInvalid }
            if id != defaultGroupId,
               groups.contains(where: { $0.id != id && $0.name.lowercased() == trimmed.lowercased() }) {
                throw GroupError.nameDuplicate
            }
            next.name = trimmed
        }
        if let providerId {
            guard Provider.find(providerId) != nil else { throw GroupError.providerInvalid }
            next.providerId = providerId
            // Provider change invalidates the pin unless this same patch sets one.
            if credentialId == nil { next.credentialId = nil }
        }
        if case .some(let value) = credentialId {
            if let value {
                guard let cred = credentials.first(where: { $0.id == value }) else { throw GroupError.credentialNotFound }
                guard cred.providerId == next.providerId else { throw GroupError.credentialMismatch }
                // A group on one may stay there, but none is moved to it.
                guard !cred.isRetired || value == groups[idx].credentialId else { throw GroupError.credentialRetired }
                next.credentialId = value
            } else {
                next.credentialId = nil
            }
        }
        if case .some(let value) = model {
            next.model = value?.trimmingCharacters(in: .whitespaces).nilIfEmpty
        }
        if case .some(let value) = backup {
            guard value == nil || id != defaultGroupId else { throw GroupError.defaultGroupBackup }
            next.backup = try value.map(checkedBackup)
        }

        groups[idx] = next
        try saveGroups()
        return next
    }

    func deleteGroup(id: String) throws {
        guard id != defaultGroupId else { throw GroupError.cannotDeleteDefault }
        guard groups.contains(where: { $0.id == id }) else { throw GroupError.notFound }
        groups.removeAll { $0.id == id }
        try saveGroups()
        // Reassign any apps that pointed at this group back to the default.
        var reassigned = false
        for (origin, gid) in appGroups where gid == id {
            appGroups[origin] = defaultGroupId
            reassigned = true
        }
        if reassigned { try saveAppGroups() }
    }
}

/// Origins whose access the user revoked in Connected Apps. They can't
/// reconnect until the user opens the app again and confirms "Reconnect".
struct AppConsentStore {
    static let defaultsKey = "byoky_revokedAppOrigins"
    var defaults: UserDefaults = .standard

    func isRevoked(_ origin: String) -> Bool {
        revoked.contains(origin)
    }

    func revoke(_ origin: String) {
        var set = revoked
        set.insert(origin)
        defaults.set(Array(set).sorted(), forKey: Self.defaultsKey)
    }

    func grant(_ origin: String) {
        var set = revoked
        guard set.remove(origin) != nil else { return }
        defaults.set(Array(set).sorted(), forKey: Self.defaultsKey)
    }

    func clear() {
        defaults.removeObject(forKey: Self.defaultsKey)
    }

    /// The app at `appURL` belongs to a revoked origin, so opening it needs
    /// the user's explicit "Reconnect" first.
    func needsReapproval(appURL: String) -> Bool {
        guard let url = URL(string: appURL), url.host != nil else { return false }
        return isRevoked(InstalledApp.origin(of: url))
    }

    private var revoked: Set<String> {
        Set(defaults.stringArray(forKey: Self.defaultsKey) ?? [])
    }
}

/// A `.byoky` file picked or opened for import.
struct PendingBackupFile: Identifiable, Equatable {
    let id = UUID()
    let fileName: String
    let contents: String
    /// Set when the file couldn't be read (too large, not text, …).
    var readError: String?
}

enum WalletError: LocalizedError {
    case locked
    case wrongPassword
    case passwordRequired
    case passwordHashFailed
    case credentialNotFound
    case lockedOut(Int)
    case invalidInput
    case invalidEndpoint
    case setupToken
    case biometricsUnavailable(String)
    case biometricsNotConfirmed(BiometricStatus.Kind)

    var errorDescription: String? {
        switch self {
        case .locked: return "Wallet is locked"
        case .wrongPassword: return "Wrong password"
        case .passwordRequired: return "Enter your wallet password"
        case .passwordHashFailed: return "Failed to hash password"
        case .credentialNotFound: return "Credential not found"
        case .lockedOut(let seconds): return "Too many attempts. Try again in \(seconds)s"
        case .invalidInput: return "Invalid input"
        case .invalidEndpoint: return "Enter a valid endpoint address"
        case .setupToken: return SetupToken.refusal
        case .biometricsUnavailable(let why): return why
        case .biometricsNotConfirmed(let kind): return "\(kind.rawValue) wasn't confirmed, so it stays off"
        }
    }
}
