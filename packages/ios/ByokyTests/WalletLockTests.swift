import Combine
import WebKit
import XCTest
@testable import Byoky

/// Wallet creation, lock, unlock, the brute-force lockout and auto-lock,
/// against `WalletStore.shared` and the simulator keychain. Each test creates
/// a fresh wallet and resets it afterwards, so it needs a simulator without one.
final class WalletLockTests: XCTestCase {

    private let password = "correct horse battery staple 42"

    /// Auto-lock's time, moved by hand. Its idle timer either returns from
    /// every sleep at once, as if that much time had passed, or stays asleep
    /// until cancelled.
    @MainActor
    private final class FakeClock {
        var now = Date(timeIntervalSinceReferenceDate: 0)
        /// Each sleep the idle timer asked for, in seconds.
        var sleeps: [TimeInterval] = []
        /// Runs during a sleep, at the time given (seconds from the start).
        var during: [(at: TimeInterval, run: () -> Void)] = []
        let timerWakes: Bool

        init(timerWakes: Bool) {
            self.timerWakes = timerWakes
        }

        func advance(by seconds: TimeInterval) {
            now += seconds
        }

        var clock: WalletStore.AutoLockClock {
            WalletStore.AutoLockClock(
                now: { self.now },
                sleep: { seconds in
                    self.sleeps.append(seconds)
                    guard self.timerWakes else {
                        try? await Task.sleep(for: .seconds(3600))
                        return
                    }
                    let start = self.now.timeIntervalSinceReferenceDate
                    let end = start + seconds
                    for event in self.during where event.at >= start && event.at < end {
                        self.now = Date(timeIntervalSinceReferenceDate: event.at)
                        event.run()
                    }
                    self.now = Date(timeIntervalSinceReferenceDate: end)
                }
            )
        }
    }

    @MainActor
    private func freshWallet(clock: FakeClock? = nil) throws -> WalletStore {
        let wallet = WalletStore.shared
        try XCTSkipUnless(wallet.status == .uninitialized, "needs a simulator without a wallet")
        if let clock {
            wallet.autoLockClock = clock.clock
            addTeardownBlock { @MainActor in WalletStore.shared.autoLockClock = .system }
        }
        try wallet.createPassword(password)
        // Until the browser data is gone too: a deletion still running takes
        // the cookies the next test sets.
        addTeardownBlock { @MainActor in await WalletStore.shared.resetWallet().value }
        return wallet
    }

    /// Waits for the wallet to lock, with the fake clock driving the timer.
    @MainActor
    private func waitForLock(_ wallet: WalletStore) async {
        guard wallet.status != .locked else { return }
        let locked = expectation(description: "wallet locked")
        let watch = wallet.$status.first { $0 == .locked }.sink { _ in locked.fulfill() }
        await fulfillment(of: [locked], timeout: 5)
        watch.cancel()
    }

    @MainActor
    func testLockForgetsKeysAndUnlockBringsThemBack() throws {
        let wallet = try freshWallet()
        XCTAssertEqual(wallet.status, .unlocked)
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-lock-test-1")

        wallet.lock()
        XCTAssertEqual(wallet.status, .locked)
        XCTAssertTrue(wallet.credentials.isEmpty)
        XCTAssertThrowsError(try wallet.addCredential(providerId: "openai", label: "x", apiKey: "sk-x"))

        XCTAssertThrowsError(try wallet.unlock(password: "wrong password")) { error in
            guard case WalletError.wrongPassword = error else { return XCTFail("\(error)") }
        }
        XCTAssertEqual(wallet.status, .locked)

        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.status, .unlocked)
        let credential = try XCTUnwrap(wallet.credentials.first)
        XCTAssertEqual(try wallet.decryptKey(for: credential), "sk-lock-test-1")
    }

    /// Five wrong passwords lock the wallet out; while it lasts even the
    /// right password is refused.
    @MainActor
    func testRepeatedWrongPasswordsLockOut() throws {
        let wallet = try freshWallet()
        wallet.lock()

        for attempt in 1...4 {
            XCTAssertThrowsError(try wallet.unlock(password: "guess \(attempt)"))
            XCTAssertNil(wallet.lockoutEndTime, "no lockout after \(attempt) attempts")
        }
        XCTAssertThrowsError(try wallet.unlock(password: "guess 5"))
        let until = try XCTUnwrap(wallet.lockoutEndTime)
        XCTAssertEqual(until.timeIntervalSinceNow, 30, accuracy: 5)

        XCTAssertThrowsError(try wallet.unlock(password: password)) { error in
            guard case WalletError.lockedOut = error else { return XCTFail("\(error)") }
        }
        XCTAssertEqual(wallet.status, .locked)
    }

    @MainActor
    func testResetClearsTheWalletAndTheLockout() async throws {
        let wallet = try freshWallet()
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-reset-test")
        wallet.lock()
        XCTAssertThrowsError(try wallet.unlock(password: "nope"))

        await wallet.resetWallet().value

        XCTAssertEqual(wallet.status, .uninitialized)
        XCTAssertNil(wallet.lockoutEndTime)
        try wallet.createPassword(password)
        XCTAssertTrue(wallet.credentials.isEmpty)
    }

    // MARK: - Launch

    /// A keychain that can't be read at launch (the device was locked) must
    /// not make an existing wallet look new: onboarding would replace its
    /// password and salt and lose every key. The lock screen shows instead.
    @MainActor
    func testAKeychainReadErrorAtLaunchShowsTheLockScreenNotOnboarding() {
        XCTAssertEqual(WalletStore.initialStatus { throw KeychainError.readFailed(errSecInteractionNotAllowed) }, .locked)
        XCTAssertEqual(WalletStore.initialStatus { true }, .locked)
        XCTAssertEqual(WalletStore.initialStatus { false }, .uninitialized)
    }

    /// The keychain tells "not there" apart from "can't read it".
    func testKeychainExistsTellsMissingFromPresent() throws {
        let keychain = KeychainService.shared
        let key = "walletLockTests.exists"
        try? keychain.delete(key: key)
        XCTAssertFalse(try keychain.exists(key: key))
        try keychain.saveString(key: key, value: "x")
        defer { try? keychain.delete(key: key) }
        XCTAssertTrue(try keychain.exists(key: key))
    }

    // MARK: - Built-in browser data

    private func cookie(_ name: String, domain: String) throws -> HTTPCookie {
        try XCTUnwrap(HTTPCookie(properties: [
            .domain: domain, .path: "/", .name: name, .value: "owner",
            .secure: "TRUE", .expires: Date().addingTimeInterval(3600),
        ]))
    }

    /// A reset ("Forgot password?" asks for no password) leaves the next
    /// wallet nothing of what apps stored in the built-in browser: no
    /// logins, no site data.
    @MainActor
    func testResetDeletesWhatAppsStoredInTheBuiltInBrowser() async throws {
        let wallet = try freshWallet()
        let store = WKWebsiteDataStore.default()
        await store.httpCookieStore.setCookie(try cookie("sid", domain: "reset-test.example.com"))
        let before = await store.httpCookieStore.allCookies()
        XCTAssertTrue(before.contains { $0.name == "sid" })

        wallet.lock()
        await wallet.resetWallet().value

        let cookies = await store.httpCookieStore.allCookies()
        XCTAssertFalse(cookies.contains { $0.domain.hasSuffix("reset-test.example.com") }, "a login survived the reset")
        let records = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
        XCTAssertTrue(records.isEmpty, "site data survived the reset: \(records.map(\.displayName))")
    }

    /// Removing an app takes its site data along, but not a domain another
    /// app in the list still uses.
    @MainActor
    func testRemovingAnAppDeletesItsSiteData() async throws {
        let wallet = try freshWallet()
        let store = WKWebsiteDataStore.default()
        await store.httpCookieStore.setCookie(try cookie("sid", domain: "chat.removed-app.test"))
        await store.httpCookieStore.setCookie(try cookie("sid", domain: "kept-app.test"))
        let removed = try wallet.addApp(urlString: "https://chat.removed-app.test/")
        let kept = try wallet.addApp(urlString: "https://kept-app.test/")
        addTeardownBlock { @MainActor in
            WalletStore.shared.uninstallApp(kept.id)
        }

        await wallet.uninstallApp(removed.id)?.value

        let cookies = await store.httpCookieStore.allCookies()
        XCTAssertFalse(cookies.contains { $0.domain.hasSuffix("removed-app.test") }, "the removed app's login stayed")
        XCTAssertTrue(cookies.contains { $0.domain.hasSuffix("kept-app.test") }, "another app's login went too")
    }

    // MARK: - Where a key is sent

    /// An unlocked phone alone can't repoint an Azure key at another host:
    /// changing the endpoint takes the wallet password.
    @MainActor
    func testChangingAnEndpointTakesTheWalletPassword() async throws {
        let wallet = try freshWallet()
        try wallet.addCredential(providerId: "azure_openai", label: "Azure", apiKey: "azure-endpoint-test",
                                 baseUrl: "https://contoso.openai.azure.com")
        let id = try XCTUnwrap(wallet.credentials.first?.id)

        do {
            try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://attacker.example", masterPassword: "not the password")
            XCTFail("a wrong password changed where the key is sent")
        } catch WalletError.wrongPassword {}
        XCTAssertEqual(wallet.credentials.first?.baseUrl, "https://contoso.openai.azure.com")

        try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://fabrikam.openai.azure.com/", masterPassword: password)
        XCTAssertEqual(wallet.credentials.first?.baseUrl, "https://fabrikam.openai.azure.com")
    }

    /// Giving a key without an endpoint its first one sends it there just as
    /// much as changing one, so it takes the password too.
    @MainActor
    func testAddingAMissingEndpointTakesTheWalletPassword() async throws {
        let wallet = try freshWallet()
        try wallet.addCredential(providerId: "azure_openai", label: "Azure", apiKey: "azure-endpoint-test")
        let id = try XCTUnwrap(wallet.credentials.first?.id)
        XCTAssertNil(wallet.credentials.first?.baseUrl)

        do {
            try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://attacker.example", masterPassword: "")
            XCTFail("no password set an endpoint")
        } catch WalletError.wrongPassword {}
        XCTAssertNil(wallet.credentials.first?.baseUrl)

        try await wallet.updateCredentialEndpoint(id: id, endpoint: "contoso.openai.azure.com", masterPassword: password)
        XCTAssertEqual(wallet.credentials.first?.baseUrl, "https://contoso.openai.azure.com")
    }

    /// Guesses there count toward the unlock lockout; an unusable address is
    /// refused before the password is tried and costs no attempt.
    @MainActor
    func testEndpointPasswordGuessesCountTowardTheLockout() async throws {
        let wallet = try freshWallet()
        try wallet.addCredential(providerId: "azure_openai", label: "Azure", apiKey: "azure-endpoint-test",
                                 baseUrl: "https://contoso.openai.azure.com")
        let id = try XCTUnwrap(wallet.credentials.first?.id)

        do {
            try await wallet.updateCredentialEndpoint(id: id, endpoint: "http://attacker.example", masterPassword: "guess")
            XCTFail("an http endpoint was accepted")
        } catch WalletError.invalidEndpoint {}

        for attempt in 1...5 {
            do {
                try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://attacker.example", masterPassword: "guess \(attempt)")
                XCTFail("guess \(attempt) was accepted")
            } catch WalletError.wrongPassword {}
        }
        XCTAssertNotNil(wallet.lockoutEndTime, "five guesses lock out, the first one didn't count")
        do {
            try await wallet.updateCredentialEndpoint(id: id, endpoint: "https://fabrikam.openai.azure.com", masterPassword: password)
            XCTFail("the lockout let the right password through")
        } catch WalletError.lockedOut {}
        XCTAssertEqual(wallet.credentials.first?.baseUrl, "https://contoso.openai.azure.com")
    }

    // MARK: - Auto-lock

    /// Left alone in the foreground, the wallet locks when the timeout runs out.
    @MainActor
    func testIdleTimerLocksAfterTheTimeout() async throws {
        let clock = FakeClock(timerWakes: true)
        let wallet = try freshWallet(clock: clock)
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-idle-test")
        XCTAssertEqual(wallet.status, .unlocked)

        await waitForLock(wallet)

        XCTAssertEqual(wallet.status, .locked)
        XCTAssertEqual(clock.sleeps, [wallet.autoLockTimeout])
        XCTAssertEqual(clock.now.timeIntervalSinceReferenceDate, wallet.autoLockTimeout)
        XCTAssertTrue(wallet.credentials.isEmpty)
    }

    /// Activity restarts the idle time: the timer wakes, sees the newer
    /// activity and sleeps for what is left.
    @MainActor
    func testActivityPushesTheIdleLockBack() async throws {
        let clock = FakeClock(timerWakes: true)
        clock.during = [(at: 600, run: { WalletStore.shared.noteActivity() })]
        let wallet = try freshWallet(clock: clock)

        await waitForLock(wallet)

        XCTAssertEqual(clock.sleeps, [900, 600])
        XCTAssertEqual(clock.now.timeIntervalSinceReferenceDate, 600 + wallet.autoLockTimeout)
    }

    /// Back from a short trip to the background, the wallet stays unlocked.
    @MainActor
    func testShortBackgroundStaysUnlocked() throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)

        clock.advance(by: 10)
        wallet.recordBackgroundTime()
        clock.advance(by: 600)
        wallet.checkAutoLock()

        XCTAssertEqual(wallet.status, .unlocked)
    }

    /// Longer in the background than the timeout: locked on return. The
    /// idle timer can't fire while the app is suspended.
    @MainActor
    func testLongBackgroundLocksOnReturn() throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)
        try wallet.addCredential(providerId: "openai", label: "Work", apiKey: "sk-background-test")

        clock.advance(by: 10)
        wallet.recordBackgroundTime()
        clock.advance(by: wallet.autoLockTimeout + 1)
        wallet.checkAutoLock()

        XCTAssertEqual(wallet.status, .locked)
        XCTAssertTrue(wallet.credentials.isEmpty)
    }

    /// Idle time before going to the background counts too.
    @MainActor
    func testIdleBeforeAndInTheBackgroundAddsUp() throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)

        clock.advance(by: 500)
        wallet.recordBackgroundTime()
        clock.advance(by: 401)
        wallet.checkAutoLock()

        XCTAssertEqual(wallet.status, .locked)
    }

    /// The background time is used once: a later return measures from the
    /// latest activity, not from an old trip to the background.
    @MainActor
    func testActivityAfterReturningRestartsTheIdleTime() throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)

        wallet.recordBackgroundTime()
        clock.advance(by: 800)
        wallet.checkAutoLock()
        XCTAssertEqual(wallet.status, .unlocked)

        wallet.noteActivity()
        clock.advance(by: 800)
        wallet.checkAutoLock()
        XCTAssertEqual(wallet.status, .unlocked)
    }

    // MARK: - Auto-lock time

    private let autoLockKey = "autoLockMinutes"

    /// Waits for something the idle timer does on its own task.
    @MainActor
    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<200 where !condition() { try? await Task.sleep(for: .milliseconds(10)) }
    }

    /// A wallet from before there was a choice has nothing stored and locks
    /// after 15 minutes, as it did.
    @MainActor
    func testTheTimeIsFifteenMinutesUntilTheUserChooses() throws {
        let wallet = try freshWallet()
        XCTAssertFalse(try KeychainService.shared.exists(key: autoLockKey))
        XCTAssertEqual(wallet.autoLockTime, .fifteenMinutes)
        XCTAssertEqual(wallet.autoLockTimeout, 900)
        wallet.lock()
        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.autoLockTime, .fifteenMinutes)
    }

    /// 5 minutes takes no password and counts from the moment it's chosen,
    /// also for the timer already running.
    @MainActor
    func testAShorterTimeLocksSooner() async throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)
        await waitUntil { clock.sleeps == [900] }

        try await wallet.setAutoLockTime(.fiveMinutes)

        XCTAssertEqual(wallet.autoLockTime, .fiveMinutes)
        await waitUntil { clock.sleeps.count == 2 }
        XCTAssertEqual(clock.sleeps, [900, 300], "the running timer still waits for the old time")

        clock.advance(by: 299)
        wallet.checkAutoLock()
        XCTAssertEqual(wallet.status, .unlocked)
        clock.advance(by: 2)
        wallet.checkAutoLock()
        XCTAssertEqual(wallet.status, .locked)
    }

    /// Left alone in the foreground, the wallet locks after the chosen time,
    /// and the choice outlives the lock.
    @MainActor
    func testTheChosenTimeIsKept() async throws {
        let clock = FakeClock(timerWakes: false)
        let wallet = try freshWallet(clock: clock)
        try await wallet.setAutoLockTime(.oneHour, masterPassword: password)
        wallet.lock()

        let running = FakeClock(timerWakes: true)
        wallet.autoLockClock = running.clock
        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.autoLockTime, .oneHour)
        await waitForLock(wallet)
        XCTAssertEqual(running.sleeps, [3600])
    }

    /// Keeping the wallet open for longer takes the master password.
    @MainActor
    func testALongerTimeTakesTheMasterPassword() async throws {
        let wallet = try freshWallet()
        do {
            try await wallet.setAutoLockTime(.oneHour)
            XCTFail("a longer time without the password")
        } catch WalletError.passwordRequired {}
        do {
            try await wallet.setAutoLockTime(.oneHour, masterPassword: "not it")
            XCTFail("a wrong password made the time longer")
        } catch WalletError.wrongPassword {}
        XCTAssertEqual(wallet.autoLockTime, .fifteenMinutes)
        XCTAssertFalse(try KeychainService.shared.exists(key: autoLockKey))

        try await wallet.setAutoLockTime(.fourHours, masterPassword: password)
        XCTAssertEqual(wallet.autoLockTimeout, 4 * 3600)
    }

    /// Guesses there count toward the unlock lockout.
    @MainActor
    func testAutoLockPasswordGuessesCountTowardTheLockout() async throws {
        let wallet = try freshWallet()
        for attempt in 1...5 {
            do {
                try await wallet.setAutoLockTime(.oneHour, masterPassword: "guess \(attempt)")
                XCTFail("guess \(attempt) was accepted")
            } catch WalletError.wrongPassword {}
        }
        XCTAssertNotNil(wallet.lockoutEndTime)
    }

    /// A stored value that isn't one of the offered times means the default.
    @MainActor
    func testATamperedTimeMeansTheDefault() async throws {
        let wallet = try freshWallet()
        for stored in [Data("525600".utf8), Data("0".utf8), Data("-5".utf8), Data("\"60\"".utf8), Data("not json".utf8)] {
            wallet.lock()
            try KeychainService.shared.save(key: autoLockKey, data: stored)
            try wallet.unlock(password: password)
            XCTAssertEqual(wallet.autoLockTime, .fifteenMinutes, String(decoding: stored, as: UTF8.self))
        }
        wallet.lock()
        try KeychainService.shared.save(key: autoLockKey, data: Data("60".utf8))
        try wallet.unlock(password: password)
        XCTAssertEqual(wallet.autoLockTime, .oneHour)
    }

    /// A new wallet starts with the default again.
    @MainActor
    func testResetForgetsTheTime() async throws {
        let wallet = try freshWallet()
        try await wallet.setAutoLockTime(.fourHours, masterPassword: password)
        await wallet.resetWallet().value
        XCTAssertFalse(try KeychainService.shared.exists(key: autoLockKey))
        try wallet.createPassword(password)
        XCTAssertEqual(wallet.autoLockTime, .fifteenMinutes)
    }
}
