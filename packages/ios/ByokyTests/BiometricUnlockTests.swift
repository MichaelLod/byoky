import LocalAuthentication
import XCTest
@testable import Byoky

/// Unlocking with Face ID or Touch ID: `WalletStore` with a fake biometric
/// keychain (the rules), and the real keychain item (what is stored, and
/// that nothing is left). The simulator's keychain doesn't enforce the
/// item's access control and never invalidates it, so that part needs a
/// real phone.
final class BiometricUnlockTests: XCTestCase {

    private let password = "correct horse battery staple 42"
    private let day: TimeInterval = 24 * 60 * 60

    /// Behaves like the device's: the secret is bound to the biometrics
    /// enrolled when it was stored, and only a prompt releases it.
    private final class FakeBiometrics: BiometricKeychain {
        /// Another value: a face or finger was added or removed.
        var enrolled = Data([1])
        /// Whether the system reports the enrolled set at all.
        var reportsEnrollment = true
        var problem: BiometricStatus.Problem?
        var promptResult: BiometricError?
        var saveError: Error?
        /// Runs while the prompt is up.
        var duringPrompt: @MainActor () -> Void = {}
        private(set) var stored: (secret: Data, enrolled: Data)?
        private(set) var prompts = 0

        func status() -> BiometricStatus {
            BiometricStatus(kind: .faceID, problem: problem,
                            enrollment: problem == nil && reportsEnrollment ? enrolled : nil)
        }

        func authenticate(reason: String) async throws {
            prompts += 1
            await duringPrompt()
            if let promptResult { throw promptResult }
        }

        func save(_ secret: Data) throws {
            if let saveError { throw saveError }
            stored = (secret, enrolled)
        }

        func load(reason: String) async throws -> Data {
            try await authenticate(reason: reason)
            guard let stored, stored.enrolled == enrolled else { throw BiometricError.gone }
            return stored.secret
        }

        func delete() throws { stored = nil }
    }

    private final class Clock {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    @MainActor
    private func freshWallet(_ biometrics: BiometricKeychain, clock: Clock = Clock()) throws -> WalletStore {
        let wallet = WalletStore.shared
        try XCTSkipUnless(wallet.status == .uninitialized, "needs a simulator without a wallet")
        wallet.biometrics = biometrics
        wallet.passwordClock = { clock.now }
        addTeardownBlock { @MainActor in
            await WalletStore.shared.resetWallet().value
            WalletStore.shared.biometrics = SystemBiometricKeychain()
            WalletStore.shared.passwordClock = { Date() }
        }
        try wallet.createPassword(password)
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-biometric-test")
        return wallet
    }

    /// A locked wallet with biometric unlock on.
    @MainActor
    private func lockedWallet(_ biometrics: BiometricKeychain, clock: Clock = Clock()) async throws -> WalletStore {
        let wallet = try freshWallet(biometrics, clock: clock)
        try await wallet.enableBiometricUnlock(masterPassword: password)
        wallet.lock()
        wallet.refreshBiometrics()
        return wallet
    }

    @MainActor
    private func assertRefused(_ wallet: WalletStore, _ notice: BiometricNotice?, line: UInt = #line) async {
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .locked, line: line)
        XCTAssertTrue(wallet.credentials.isEmpty, line: line)
        XCTAssertEqual(wallet.biometricNotice, notice, line: line)
    }

    // MARK: - Turning it on

    @MainActor
    func testItIsOffUntilTheUserTurnsItOn() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertNil(fake.stored)
        wallet.lock()
        await assertRefused(wallet, nil)
        XCTAssertEqual(fake.prompts, 0)
    }

    @MainActor
    func testTheNextUnlockNeedsNoPassword() async throws {
        let wallet = try await lockedWallet(FakeBiometrics())
        XCTAssertTrue(wallet.canUnlockWithBiometrics)

        await wallet.unlockWithBiometrics()

        XCTAssertEqual(wallet.status, .unlocked)
        let credential = try XCTUnwrap(wallet.credentials.first)
        XCTAssertEqual(try wallet.decryptKey(for: credential), "sk-biometric-test")
        XCTAssertNoThrow(try wallet.addCredential(providerId: "openai", label: "New", apiKey: "sk-2"))
    }

    /// A wrong password leaves it off and counts toward the lockout.
    @MainActor
    func testTurningItOnTakesTheMasterPassword() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        for attempt in 1...5 {
            do {
                try await wallet.enableBiometricUnlock(masterPassword: "guess \(attempt)")
                XCTFail("guess \(attempt) was accepted")
            } catch WalletError.wrongPassword {}
        }
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertNil(fake.stored)
        XCTAssertEqual(fake.prompts, 0)
        XCTAssertNotNil(wallet.lockoutEndTime)
    }

    @MainActor
    func testItCannotBeTurnedOnWithoutUsableBiometrics() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        for problem in [BiometricStatus.Problem.noHardware, .noPasscode, .notEnrolled, .notAllowed, .lockedOut] {
            fake.problem = problem
            do {
                try await wallet.enableBiometricUnlock(masterPassword: password)
                XCTFail("turned on with \(problem)")
            } catch WalletError.biometricsUnavailable(let why) {
                XCTAssertEqual(why, wallet.biometricStatus.explanation)
                XCTAssertFalse(why.isEmpty)
            }
        }
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertNil(fake.stored)
    }

    @MainActor
    func testItStaysOffWhenTheFirstPromptIsCancelledOrTheKeychainRefuses() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        fake.promptResult = .cancelled
        do {
            try await wallet.enableBiometricUnlock(masterPassword: password)
            XCTFail("turned on without the prompt")
        } catch WalletError.biometricsNotConfirmed {}
        XCTAssertNil(fake.stored)

        fake.promptResult = nil
        fake.saveError = KeychainError.saveFailed(errSecParam)
        do {
            try await wallet.enableBiometricUnlock(masterPassword: password)
            XCTFail("turned on without a stored key")
        } catch is KeychainError {}
        XCTAssertFalse(wallet.biometricUnlock)
        wallet.lock()
        wallet.refreshBiometrics()
        XCTAssertFalse(wallet.canUnlockWithBiometrics)
    }

    // MARK: - The password always works

    /// Cancelled and failed prompts leave the password field, and count as
    /// no attempt: five of them and four wrong passwords are no lockout.
    @MainActor
    func testFailedPromptsAreNotPasswordAttempts() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        fake.promptResult = .cancelled
        for _ in 1...3 { await assertRefused(wallet, nil) }
        fake.promptResult = .notRecognized
        for _ in 1...3 { await assertRefused(wallet, .notRecognized) }
        XCTAssertTrue(wallet.biometricUnlock, "a failed prompt turned it off")

        for attempt in 1...4 { XCTAssertThrowsError(try wallet.unlock(password: "guess \(attempt)")) }
        XCTAssertNil(wallet.lockoutEndTime)
        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.status, .unlocked)
        XCTAssertNil(wallet.biometricNotice)
    }

    /// A lockout holds for both ways in.
    @MainActor
    func testALockoutRefusesBiometricsToo() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        let prompts = fake.prompts
        for attempt in 1...5 { XCTAssertThrowsError(try wallet.unlock(password: "guess \(attempt)")) }
        XCTAssertNotNil(wallet.lockoutEndTime)
        await assertRefused(wallet, nil)
        XCTAssertEqual(fake.prompts, prompts, "a prompt that can't lead anywhere")
    }

    /// The wallet was reset while the prompt was up: the old key opens nothing.
    @MainActor
    func testAResetDuringThePromptWins() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        fake.duringPrompt = { WalletStore.shared.resetWallet() }
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .uninitialized)
        XCTAssertFalse(wallet.biometricUnlock)
    }

    // MARK: - Changed biometrics

    /// Another face or finger: refused with a reason, also after a relaunch,
    /// until the password, and off until the user turns it on again.
    @MainActor
    func testChangedBiometricsTurnItOff() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        let prompts = fake.prompts
        fake.enrolled = Data([1, 2])

        // What the lock screen does when it appears: no prompt needed.
        wallet.refreshBiometrics()
        XCTAssertFalse(wallet.canUnlockWithBiometrics)
        XCTAssertEqual(wallet.biometricNotice, .changed)
        await assertRefused(wallet, .changed)
        XCTAssertEqual(fake.prompts, prompts)
        XCTAssertNil(fake.stored, "the key is still there")

        // A relaunch reads the same state from the keychain.
        wallet.refreshBiometrics()
        XCTAssertEqual(wallet.biometricNotice, .changed)

        try wallet.unlock(password: password)
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertNil(fake.stored, "the password alone brought it back for the new face")
        XCTAssertEqual(wallet.biometricNotice, .changed, "Settings says why it is off")
        wallet.lock()
        wallet.refreshBiometrics()
        XCTAssertNil(wallet.biometricNotice, "told once")
        await assertRefused(wallet, nil)

        try wallet.unlock(password: password)
        try await wallet.enableBiometricUnlock(masterPassword: password)
        wallet.lock()
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
    }

    /// The same when only the keychain knows, because the item is unreadable.
    @MainActor
    func testAnInvalidatedItemTurnsItOff() async throws {
        let fake = FakeBiometrics()
        fake.reportsEnrollment = false
        let wallet = try await lockedWallet(fake)
        fake.enrolled = Data([2])
        await assertRefused(wallet, .changed)
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertNil(fake.stored)
        try wallet.unlock(password: password)
        XCTAssertFalse(wallet.biometricUnlock)
    }

    /// Typing the password (here for an export) must not store the key again
    /// for a face that was added while the wallet was open.
    @MainActor
    func testEnteringThePasswordDoesNotRebindToNewBiometrics() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        try await wallet.enableBiometricUnlock(masterPassword: password)
        fake.enrolled = Data([9])
        try await wallet.setAutoLockTime(.oneHour, masterPassword: password)
        XCTAssertNil(fake.stored)
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertEqual(wallet.biometricNotice, .changed)
    }

    @MainActor
    func testRemovedBiometricsTurnItOffButAPauseDoesNot() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        // Locked out by the system, or not allowed at the moment: not
        // offered, but it comes back.
        for problem in [BiometricStatus.Problem.lockedOut, .notAllowed] {
            fake.problem = problem
            wallet.refreshBiometrics()
            XCTAssertFalse(wallet.canUnlockWithBiometrics)
            XCTAssertTrue(wallet.biometricUnlock)
            try wallet.unlock(password: password)
            wallet.lock()
        }
        fake.problem = nil
        wallet.refreshBiometrics()
        XCTAssertTrue(wallet.canUnlockWithBiometrics)

        fake.problem = .notEnrolled
        wallet.refreshBiometrics()
        XCTAssertFalse(wallet.biometricUnlock)
        XCTAssertEqual(wallet.biometricNotice, .changed)
        XCTAssertNil(fake.stored)
    }

    @MainActor
    func testAKeychainErrorTurnsItOff() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        fake.promptResult = .failed(errSecIO)
        await assertRefused(wallet, .failed)
        XCTAssertNil(fake.stored)
        XCTAssertFalse(wallet.biometricUnlock)
        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.status, .unlocked)
    }

    // MARK: - The password every 14 days

    @MainActor
    func testThePasswordIsDueAfterFourteenDays() async throws {
        let clock = Clock()
        let wallet = try await lockedWallet(FakeBiometrics(), clock: clock)

        clock.now += 14 * day - 1
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
        wallet.lock()

        // The biometric unlock didn't start the 14 days over.
        clock.now += 1
        await assertRefused(wallet, .passwordDue)
        XCTAssertTrue(wallet.biometricUnlock)

        // The password does.
        try wallet.unlock(password: password)
        XCTAssertNil(wallet.biometricNotice)
        wallet.lock()
        clock.now += 13 * day
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
    }

    /// Entering it for an export counts as well.
    @MainActor
    func testAnyMasterPasswordEntryStartsTheTimeOver() async throws {
        let clock = Clock()
        let wallet = try await lockedWallet(FakeBiometrics(), clock: clock)
        clock.now += 13 * day
        await wallet.unlockWithBiometrics()
        _ = try await wallet.exportBackup(masterPassword: password, exportPassword: "Export-Passw0rd-42")
        wallet.lock()
        clock.now += 13 * day
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
    }

    @MainActor
    func testAClockSetBackAsksForThePassword() async throws {
        let clock = Clock()
        let wallet = try await lockedWallet(FakeBiometrics(), clock: clock)
        clock.now -= 1
        await assertRefused(wallet, .clockSetBack)
        try wallet.unlock(password: password)
        wallet.lock()
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
    }

    // MARK: - Keys from old versions

    /// Converting keys an old version stored takes the password, so the
    /// wallet asks for it once.
    @MainActor
    func testAWaitingMigrationAsksForThePasswordOnce() async throws {
        let wallet = try freshWallet(FakeBiometrics())
        let id = try XCTUnwrap(wallet.credentials.first?.id)
        try await wallet.enableBiometricUnlock(masterPassword: password)
        wallet.lock()
        let old = try CryptoService.shared.encrypt(plaintext: "sk-old-format", password: password)
        try KeychainService.shared.saveString(key: "key_\(id)", value: old)

        await assertRefused(wallet, .update)
        try wallet.unlock(password: password)
        wallet.lock()
        await wallet.unlockWithBiometrics()

        XCTAssertEqual(wallet.status, .unlocked)
        XCTAssertEqual(try wallet.decryptKey(for: XCTUnwrap(wallet.credentials.first)), "sk-old-format")
    }

    // MARK: - Actions that need the password

    /// Unlocked with biometrics, the wallet exports nothing without the
    /// master password, and shows no prompt in its place.
    @MainActor
    func testExportTakesThePasswordAfterABiometricUnlock() async throws {
        let fake = FakeBiometrics()
        let wallet = try await lockedWallet(fake)
        await wallet.unlockWithBiometrics()
        let prompts = fake.prompts
        for wrong in ["", "not it"] {
            do {
                _ = try await wallet.exportBackup(masterPassword: wrong, exportPassword: "Export-Passw0rd-42")
                XCTFail("exported with \"\(wrong)\"")
            } catch WalletError.wrongPassword {}
        }
        XCTAssertEqual(fake.prompts, prompts)
        let file = try await wallet.exportBackup(masterPassword: password, exportPassword: "Export-Passw0rd-42")
        XCTAssertFalse(file.isEmpty)
    }

    /// The same for the address a key is sent to.
    @MainActor
    func testAnAddressChangeTakesThePasswordAfterABiometricUnlock() async throws {
        let fake = FakeBiometrics()
        let wallet = try freshWallet(fake)
        try wallet.addCredential(providerId: "azure_openai", label: "Azure", apiKey: "azure-biometric-test",
                                 baseUrl: "https://contoso.openai.azure.com")
        let id = try XCTUnwrap(wallet.credentials.last?.id)
        try await wallet.enableBiometricUnlock(masterPassword: password)
        wallet.lock()
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
        let prompts = fake.prompts
        do {
            try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://attacker.example", masterPassword: "")
            XCTFail("changed without the password")
        } catch WalletError.wrongPassword {}
        XCTAssertEqual(wallet.credentials.last?.baseUrl, "https://contoso.openai.azure.com")
        XCTAssertEqual(fake.prompts, prompts)
        try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://fabrikam.openai.azure.com", masterPassword: password)
        XCTAssertEqual(wallet.credentials.last?.baseUrl, "https://fabrikam.openai.azure.com")
    }

    // MARK: - Nothing is left

    private let itemKey = SystemBiometricKeychain.itemKey
    private let recordKey = "biometricUnlock"

    /// The device's keychain item with a prompt that always succeeds.
    private struct PromptlessKeychain: BiometricKeychain {
        let system = SystemBiometricKeychain()
        func status() -> BiometricStatus { BiometricStatus(kind: .faceID, enrollment: Data([1])) }
        func authenticate(reason: String) async throws {}
        func save(_ secret: Data) throws { try system.save(secret) }
        func load(reason: String) async throws -> Data {
            try KeychainService.shared.loadBiometric(key: SystemBiometricKeychain.itemKey, context: LAContext())
        }
        func delete() throws { try system.delete() }
    }

    private func assertNothingStored(line: UInt = #line) throws {
        XCTAssertFalse(try KeychainService.shared.exists(key: itemKey), "the item is left", line: line)
        XCTAssertFalse(try KeychainService.shared.exists(key: recordKey), "the record is left", line: line)
        XCTAssertThrowsError(try KeychainService.shared.loadBiometric(key: itemKey, context: LAContext()), line: line) {
            XCTAssertEqual($0 as? BiometricError, .gone, line: line)
        }
    }

    @MainActor
    func testTurningItOffDeletesTheItem() async throws {
        let wallet = try await lockedWallet(PromptlessKeychain())
        await wallet.unlockWithBiometrics()
        XCTAssertEqual(wallet.status, .unlocked)
        XCTAssertTrue(try KeychainService.shared.exists(key: itemKey))

        try wallet.disableBiometricUnlock()

        XCTAssertFalse(wallet.biometricUnlock)
        try assertNothingStored()
        wallet.lock()
        await assertRefused(wallet, nil)
    }

    @MainActor
    func testResetDeletesTheItem() async throws {
        let wallet = try await lockedWallet(PromptlessKeychain())
        await wallet.resetWallet().value
        XCTAssertFalse(wallet.biometricUnlock)
        try assertNothingStored()

        try wallet.createPassword("another password entirely 7")
        XCTAssertFalse(wallet.biometricUnlock)
        wallet.lock()
        await assertRefused(wallet, nil)
    }

    /// An item that outlived its wallet (reset by a version that doesn't
    /// know it) opens nothing of the new one.
    @MainActor
    func testAnotherWalletsKeyIsRefused() async throws {
        let wallet = try await lockedWallet(PromptlessKeychain())
        let keychain = KeychainService.shared
        try keychain.saveString(key: "password_hash", value: XCTUnwrap(CryptoService.shared.hashPassword("new wallet 123")))
        try keychain.save(key: "master_salt", data: CryptoService.shared.generateSalt())
        await assertRefused(wallet, .failed)
        XCTAssertFalse(try keychain.exists(key: itemKey))
    }

    // MARK: - When the lock screen prompts by itself

    @MainActor
    func testThePromptShowsByItselfOnReturnButNotAfterLockingByHand() async throws {
        let wallet = try await lockedWallet(FakeBiometrics())
        XCTAssertFalse(wallet.takeBiometricPromptDue(), "locked by hand with the app open")
        wallet.recordBackgroundTime()
        wallet.checkAutoLock()
        XCTAssertTrue(wallet.takeBiometricPromptDue(), "back on the lock screen")
        XCTAssertFalse(wallet.takeBiometricPromptDue(), "once per return")

        // Locked on return, by checkAutoLock or by the idle timer that
        // could only fire once the app ran again.
        let start = Date()
        addTeardownBlock { @MainActor in WalletStore.shared.autoLockClock = .system }
        for lockOnReturn in [{ wallet.checkAutoLock() }, { wallet.lock(); wallet.checkAutoLock() }] {
            wallet.autoLockClock.now = { start }
            await wallet.unlockWithBiometrics()
            wallet.recordBackgroundTime()
            wallet.autoLockClock.now = { start + 901 }
            lockOnReturn()
            XCTAssertEqual(wallet.status, .locked)
            XCTAssertTrue(wallet.takeBiometricPromptDue())
        }

        // Back in time, then locked by hand.
        wallet.autoLockClock.now = { start }
        await wallet.unlockWithBiometrics()
        wallet.recordBackgroundTime()
        wallet.checkAutoLock()
        XCTAssertEqual(wallet.status, .unlocked)
        wallet.lock()
        XCTAssertFalse(wallet.takeBiometricPromptDue())
    }

    // MARK: - The keychain item

    /// The access control is what keeps the key from anything but the
    /// biometrics enrolled now; the simulator doesn't enforce it, so check
    /// that it is there.
    func testTheItemIsBoundToTheCurrentBiometricsOnThisDevice() throws {
        let keychain = KeychainService.shared
        let key = "biometricUnlockTests.item"
        try keychain.saveBiometric(key: key, data: Data("one".utf8))
        defer { try? keychain.delete(key: key) }
        var item: AnyObject?
        XCTAssertEqual(SecItemCopyMatching([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key,
            kSecReturnAttributes as String: true,
        ] as CFDictionary, &item), errSecSuccess)
        let attributes = try XCTUnwrap(item as? [String: Any])
        XCTAssertEqual(attributes[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly as String)
        XCTAssertEqual(attributes[kSecAttrSynchronizable as String] as? Int, 0)
        // "od(cbio(pbioc()pbioh()))": opening takes biometrics, of the
        // enrolled set, and nothing else (no "or" with the passcode).
        let access = String(describing: try XCTUnwrap(attributes[kSecAttrAccessControl as String]))
        XCTAssertTrue(access.contains("od(cbio(pbioc("), access)
        XCTAssertFalse(access.contains("cpo"), access)
    }

    func testTheItemIsStoredReplacedReadAndDeleted() throws {
        let keychain = KeychainService.shared
        let key = "biometricUnlockTests.item"
        try keychain.delete(key: key)
        XCTAssertThrowsError(try keychain.loadBiometric(key: key, context: LAContext())) {
            XCTAssertEqual($0 as? BiometricError, .gone, "a missing item")
        }
        try keychain.saveBiometric(key: key, data: Data("one".utf8))
        try keychain.saveBiometric(key: key, data: Data("two".utf8))
        XCTAssertEqual(try keychain.loadBiometric(key: key, context: LAContext()), Data("two".utf8))
        try keychain.delete(key: key)
        XCTAssertFalse(try keychain.exists(key: key))
    }

    /// What the keychain answers for an item whose biometrics changed: not
    /// found, or a failed authentication after a prompt that succeeded.
    func testAnInvalidatedItemReadsAsGone() {
        XCTAssertEqual(KeychainService.biometricError(for: errSecItemNotFound), .gone)
        XCTAssertEqual(KeychainService.biometricError(for: errSecAuthFailed), .gone)
        XCTAssertEqual(KeychainService.biometricError(for: errSecUserCanceled), .cancelled)
        XCTAssertEqual(KeychainService.biometricError(for: errSecInteractionNotAllowed), .cancelled)
        XCTAssertEqual(KeychainService.biometricError(for: errSecIO), .failed(errSecIO))
        XCTAssertNil(KeychainService.biometricError(for: errSecSuccess))
    }

    func testPromptErrors() {
        func error(_ code: LAError.Code) -> BiometricError { SystemBiometricKeychain.promptError(LAError(code)) }
        for code in [LAError.userCancel, .userFallback, .systemCancel, .appCancel] {
            XCTAssertEqual(error(code), .cancelled)
        }
        XCTAssertEqual(error(.authenticationFailed), .notRecognized)
        XCTAssertEqual(error(.biometryLockout), .unavailable)

        func problem(_ code: LAError.Code, _ type: LABiometryType = .faceID) -> BiometricStatus.Problem {
            SystemBiometricKeychain.problem(for: LAError(code) as NSError, biometryType: type)
        }
        XCTAssertEqual(problem(.biometryNotEnrolled), .notEnrolled)
        XCTAssertEqual(problem(.passcodeNotSet), .noPasscode)
        XCTAssertEqual(problem(.biometryLockout), .lockedOut)
        XCTAssertEqual(problem(.biometryNotAvailable), .notAllowed)
        XCTAssertEqual(problem(.biometryNotAvailable, .none), .noHardware)
    }
}
