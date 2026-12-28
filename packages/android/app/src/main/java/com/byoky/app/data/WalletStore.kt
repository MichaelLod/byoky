package com.byoky.app.data

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewDatabase
import androidx.biometric.BiometricManager
import com.byoky.app.crypto.CryptoService
import com.byoky.app.proxy.TranslationEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher

enum class WalletStatus { UNINITIALIZED, LOCKED, UNLOCKED }

sealed class UnlockResult {
    data object Success : UnlockResult()
    data object WrongPassword : UnlockResult()
    data class LockedOut(val secondsRemaining: Int) : UnlockResult()
}

class WalletStore(
    context: Context,
    /** Where the password for fingerprint unlock is sealed; tests use a fake. */
    biometricBox: BiometricUnlock.SecretBox = KeystoreSecretBox(),
    /** Where the 14 day rule, provider limits and monthly spending read the time. */
    private val wallClock: () -> Long = System::currentTimeMillis,
) {
    /** App context, retained for lazy access to TranslationEngine when logging
     *  requests (capability fingerprint detection runs through the JS bridge). */
    private val appContext: Context = context.applicationContext

    // Encrypted local store for the password hash, encrypted keys, groups,
    // sessions and logs. The file name predates the local-only design and
    // must stay as is: renaming it would orphan every existing wallet. A
    // vault this device can't decrypt (copied over from another phone) is
    // set aside and the wallet starts fresh (see VaultPrefs).
    private val prefs: SharedPreferences = VaultPrefs.open(context).prefs

    private val plainPrefs: SharedPreferences =
        context.getSharedPreferences(VaultPrefs.PLAIN_STATE_FILE, Context.MODE_PRIVATE)

    /**
     * Keys that reached a provider's limit, left alone for a while when there
     * is a backup. Forgotten whenever a key or group is changed.
     */
    val limitedKeys = LimitedKeys(wallClock)

    private val _status = MutableStateFlow(WalletStatus.UNINITIALIZED)
    val status: StateFlow<WalletStatus> = _status.asStateFlow()

    private val _credentials = MutableStateFlow<List<Credential>>(emptyList())
    val credentials: StateFlow<List<Credential>> = _credentials.asStateFlow()

    private val _sessions = MutableStateFlow<List<Session>>(emptyList())
    val sessions: StateFlow<List<Session>> = _sessions.asStateFlow()

    private val _requestLogs = MutableStateFlow<List<RequestLog>>(emptyList())
    val requestLogs: StateFlow<List<RequestLog>> = _requestLogs.asStateFlow()

    private val _tokenAllowances = MutableStateFlow<List<TokenAllowance>>(emptyList())
    val tokenAllowances: StateFlow<List<TokenAllowance>> = _tokenAllowances.asStateFlow()

    private val _groups = MutableStateFlow<List<Group>>(emptyList())
    val groups: StateFlow<List<Group>> = _groups.asStateFlow()

    private val _appGroups = MutableStateFlow<Map<String, String>>(emptyMap())
    val appGroups: StateFlow<Map<String, String>> = _appGroups.asStateFlow()

    /**
     * End of the current unlock lockout on the `SystemClock.elapsedRealtime`
     * clock (never the wall clock), or null when there is none.
     */
    private val _lockoutUntil = MutableStateFlow<Long?>(null)
    val lockoutUntil: StateFlow<Long?> = _lockoutUntil.asStateFlow()

    private val _installedApps = MutableStateFlow<List<InstalledApp>>(emptyList())
    val installedApps: StateFlow<List<InstalledApp>> = _installedApps.asStateFlow()

    /**
     * Origins whose access the user revoked. They can't silently reconnect;
     * reopening the app from the Apps tab asks the user first, and confirming
     * lifts the block (see [openDecision]).
     */
    private val _blockedOrigins = MutableStateFlow<Set<String>>(emptySet())

    /**
     * The one-time notice for installs that used cloud sync, gifts or relay
     * pairing before those were retired. The launch cleanup raises the flag;
     * it shows on one launch only.
     */
    private val retiredNotice = OneTimeNotice(
        isPending = { plainPrefs.getBoolean(RETIRED_FEATURES_NOTICE_FLAG, false) },
        clearPending = { plainPrefs.edit().remove(RETIRED_FEATURES_NOTICE_FLAG).apply() },
    )
    val retiredFeaturesNotice: StateFlow<Boolean> = retiredNotice.visible

    /**
     * The one-time notice after an unreadable vault (from another device) was
     * set aside: the wallet started fresh and can be restored from a .byoky
     * backup. Raised by [VaultPrefs]; shown on one launch only.
     */
    private val unreadableVaultNoticeState = OneTimeNotice(
        isPending = { plainPrefs.getBoolean(VaultPrefs.RESET_NOTICE_FLAG, false) },
        clearPending = { plainPrefs.edit().remove(VaultPrefs.RESET_NOTICE_FLAG).apply() },
    )
    val unreadableVaultNotice: StateFlow<Boolean> = unreadableVaultNoticeState.visible

    /** Released once the launch cleanup has finished (or given up). */
    private val launchCleanupDone = CountDownLatch(1)

    @Volatile private var masterPassword: String? = null

    /** Held while the wallet locks, and while a change that took its time is stored ([whileOpen]). */
    private val openLock = Any()

    /** Decrypted keys while unlocked (see [SecretCache]); cleared on lock and reset. */
    private val secretCache = SecretCache()

    /** Guards the request log: concurrent requests append to it from IO threads. */
    private val logLock = Any()

    /** Serializes ledger writes so the stored totals are never an older snapshot. */
    private val usageLock = Any()

    /**
     * Running usage per app and provider; allowances are enforced against it.
     * Independent of the lock state (an in-flight request may settle after a
     * lock), so it is loaded once and kept.
     */
    private val ledger: UsageLedger by lazy {
        val stored = prefs.getString(USAGE_KEY, null)
        if (stored != null) UsageLedger.fromJson(stored) else UsageLedger.fromLog(parseRequestLogs(prefs.getString("requestLogs", null)))
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val _autoLockTime = MutableStateFlow(storedAutoLockTime())
    /** How long the wallet stays open unused; the user's choice. */
    val autoLockTime: StateFlow<AutoLockTime> = _autoLockTime.asStateFlow()

    private val autoLock = AutoLockTimer(_autoLockTime.value.millis) { SystemClock.elapsedRealtime() }
    @Volatile private var idleWatch: Job? = null

    private val biometric = BiometricUnlock(
        store = object : BiometricUnlock.Store {
            override fun read(key: String) = prefs.getString(key, null)
            override fun write(values: Map<String, String?>) {
                val editor = prefs.edit()
                values.forEach { (key, value) -> if (value == null) editor.remove(key) else editor.putString(key, value) }
                editor.apply()
            }
        },
        box = biometricBox,
        now = wallClock,
    )

    /** Whether the user turned on unlocking with a fingerprint or face. */
    val biometricUnlock: StateFlow<Boolean> = biometric.enabled

    /** Why the lock screen wants the master password, or, once unlocked, why that was turned off. */
    val biometricNotice: StateFlow<BiometricNotice?> = biometric.notice

    private val _biometricProblem = MutableStateFlow<String?>(null)
    /** Why this phone can't unlock Byoky with biometrics now, or null. See [refreshBiometrics]. */
    val biometricProblem: StateFlow<String?> = _biometricProblem.asStateFlow()

    /**
     * Whether the lock screen shows the prompt by itself: after a launch or
     * a return to the app, not when the user has just locked the wallet or
     * it locked itself in the foreground, with nobody there.
     */
    @Volatile private var biometricPromptDue = true

    /** From leaving the app until [checkAutoLock] on return. */
    @Volatile private var inBackground = false

    private val throttle = UnlockThrottle(
        store = object : UnlockThrottle.Store {
            override fun getInt(key: String, default: Int) = plainPrefs.getInt(key, default)
            override fun getLong(key: String, default: Long) = plainPrefs.getLong(key, default)
            override fun write(ints: Map<String, Int>, longs: Map<String, Long>) {
                val editor = plainPrefs.edit()
                ints.forEach { (k, v) -> editor.putInt(k, v) }
                longs.forEach { (k, v) -> editor.putLong(k, v) }
                // Attempts are counted off the main thread and must reach disk
                // before the password check; the main thread only does housekeeping.
                if (Looper.myLooper() == Looper.getMainLooper()) editor.apply() else editor.commit()
            }
        },
        elapsed = { SystemClock.elapsedRealtime() },
        bootCount = {
            try { Settings.Global.getInt(appContext.contentResolver, Settings.Global.BOOT_COUNT) } catch (_: Exception) { null }
        },
    )

    init {
        // Off the main thread: it reads and rewrites the encrypted store.
        CoroutineScope(Dispatchers.IO).launch {
            try {
                purgeRetiredServiceData()
                retiredNotice.load()
            } catch (_: Exception) {
                // Best-effort; retried next launch.
            } finally {
                launchCleanupDone.countDown()
            }
        }
        _status.value = if (prefs.contains("password_hash")) WalletStatus.LOCKED else WalletStatus.UNINITIALIZED
        unreadableVaultNoticeState.load()
        restoreLockoutState()
        loadInstalledApps()
        _blockedOrigins.value = plainPrefs.getStringSet(BLOCKED_ORIGINS_KEY, emptySet())?.toSet() ?: emptySet()
    }

    val isUnlocked: Boolean get() = _status.value == WalletStatus.UNLOCKED

    // MARK: - Password

    /**
     * Create the wallet's master password. The 600k-iteration PBKDF2 hash
     * runs on [Dispatchers.Default], so this is safe to call from the UI.
     */
    suspend fun createPassword(password: String) = withContext(Dispatchers.Default) {
        val hash = CryptoService.hashPassword(password)
        // Nothing of an earlier wallet carries over.
        biometric.forget()
        prefs.edit().putString("password_hash", hash).remove(AUTO_LOCK_KEY).apply()
        applyAutoLockTime(AutoLockTime.DEFAULT)
        masterPassword = password
        awaitLaunchCleanup()
        loadGroups()
        loadAppGroups()
        ensureDefaultGroup()
        loadInstalledApps()
        _status.value = WalletStatus.UNLOCKED
        onUnlocked()
    }

    /**
     * Verify the master password and load the wallet. The PBKDF2 check and
     * the loads run on [Dispatchers.Default]; status flips to UNLOCKED only
     * once everything is loaded, so the main screen never shows a half-empty
     * wallet.
     */
    suspend fun unlock(password: String): UnlockResult =
        withContext(Dispatchers.Default) { openWallet(password, checkTypedPassword(password)) }

    /**
     * Re-check the master password right before a sensitive action (export;
     * a key's endpoint checks it itself, see [updateCredentialEndpoint]).
     * Shares the unlock brute-force counter and lockout, so an unlocked phone
     * can't be used to guess the password. PBKDF2 runs on Dispatchers.Default.
     */
    suspend fun confirmMasterPassword(password: String): UnlockResult = withContext(Dispatchers.Default) {
        checkTypedPassword(password)
    }

    /** [checkPassword] for one the user typed, which starts fingerprint unlock's 14 days over. */
    private fun checkTypedPassword(password: String): UnlockResult {
        val result = checkPassword(password)
        if (result == UnlockResult.Success) walletFingerprint()?.let { biometric.passwordTyped(password, it) }
        return result
    }

    /** The password check shared by unlock and re-confirmation, with brute-force protection. */
    private fun checkPassword(password: String): UnlockResult {
        val remaining = throttle.remainingMs()
        if (remaining > 0) {
            publishLockout(remaining)
            return UnlockResult.LockedOut(maxOf(1, ((remaining + 999) / 1000).toInt()))
        }
        val hash = prefs.getString("password_hash", null) ?: return UnlockResult.WrongPassword
        throttle.beginAttempt()
        if (!CryptoService.verifyPassword(password, hash)) {
            throttle.recordFailure()
            publishLockout(throttle.remainingMs())
            return UnlockResult.WrongPassword
        }
        throttle.reset()
        _lockoutUntil.value = null
        return UnlockResult.Success
    }

    /** The rest of an unlock, once [password] was checked with [result]. */
    private suspend fun openWallet(password: String, result: UnlockResult): UnlockResult {
        if (result != UnlockResult.Success) return result

        masterPassword = password
        awaitLaunchCleanup()
        loadCredentials()
        deleteSetupTokens()
        pruneRemovedProviders()
        loadGroups()
        clearStalePins()
        loadAppGroups()
        ensureDefaultGroup()
        loadSessions()
        loadRequestLogs()
        loadTokenAllowances()
        loadInstalledApps()
        ledger // load the usage totals now rather than on the first request
        _status.value = WalletStatus.UNLOCKED
        onUnlocked()
        return UnlockResult.Success
    }

    /** Start the idle watch and warm the translation sandbox off the main thread. */
    private fun onUnlocked() {
        startIdleWatch()
        scope.launch(Dispatchers.IO) {
            try {
                val engine = TranslationEngine.get(appContext)
                if (engine.isSupported) engine.warmUp()
            } catch (_: Throwable) {
                // Best-effort: the first routed request retries.
            }
        }
    }

    fun lock() {
        idleWatch?.cancel()
        idleWatch = null
        synchronized(openLock) { masterPassword = null }
        // Before the status, which brings the lock screen up.
        biometric.locked()
        biometricPromptDue = inBackground
        secretCache.clear()
        _credentials.value = emptyList()
        _sessions.value = emptyList()
        synchronized(logLock) {
            _requestLogs.value = emptyList()
            _status.value = WalletStatus.LOCKED
        }
        _tokenAllowances.value = emptyList()
        _groups.value = emptyList()
        _appGroups.value = emptyMap()
        _installedApps.value = emptyList()
    }

    // MARK: - Biometric unlock
    //
    // Opt-in, and only ever a way past the lock screen: exports, address
    // changes and a longer auto-lock time check the master password itself.

    /**
     * Look at the phone's biometrics and the key again: on the lock screen,
     * in Settings, and before each use. Turns fingerprint unlock off, with
     * the reason, once the key no longer works.
     */
    suspend fun refreshBiometrics() = withContext(Dispatchers.Default) {
        _biometricProblem.value = biometricProblemNow()
        biometric.openingCipher()
        Unit
    }

    private fun biometricProblemNow(): String? = try {
        val manager = BiometricManager.from(appContext)
        BiometricUnlock.problem(
            strong = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG),
            weak = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK),
        )
    } catch (_: Exception) {
        BiometricUnlock.problem(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE, BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE)
    }

    /**
     * Turn fingerprint unlock on. Takes the master password; wrong ones
     * count toward the unlock lockout. Throws, and it stays off, when the
     * phone's Keystore won't make the key.
     */
    suspend fun enableBiometricUnlock(password: String): UnlockResult = withContext(Dispatchers.Default) {
        val result = checkTypedPassword(password)
        if (result == UnlockResult.Success) {
            val wallet = walletFingerprint()
            // Locked or reset during the check.
            check(isUnlocked && wallet != null) { "Wallet locked" }
            biometric.enable(password, wallet)
        }
        result
    }

    /** Turn it off and delete the key and what it sealed. */
    suspend fun disableBiometricUnlock() = withContext(Dispatchers.Default) { biometric.forget() }

    /** The lock screen shows the prompt by itself once per launch or return. */
    fun takeBiometricPromptDue(): Boolean = biometricPromptDue.also { biometricPromptDue = false }

    /** The cipher for the prompt to unlock, or null when only the password will do now. */
    suspend fun biometricCipher(): Cipher? = withContext(Dispatchers.Default) {
        if (_status.value != WalletStatus.LOCKED || throttle.remainingMs() > 0) null else biometric.openingCipher()
    }

    /**
     * Unlock with the password that [cipher], which the prompt has unlocked,
     * releases. From there it is the normal unlock, lockout included. Null
     * when the password has to be typed; [biometricNotice] says why.
     */
    suspend fun unlockWithBiometrics(cipher: Cipher): UnlockResult? = withContext(Dispatchers.Default) {
        val wallet = walletFingerprint()
        if (_status.value != WalletStatus.LOCKED || wallet == null) return@withContext null
        when (val released = biometric.release(cipher, wallet)) {
            is BiometricUnlock.Release.Password -> openWallet(released.value, checkPassword(released.value))
            BiometricUnlock.Release.Refused -> null
        }
    }

    /** The prompt gave up after failed tries; no password attempt is counted. */
    fun biometricsNotRecognized() = biometric.notRecognized()

    /** Identifies the wallet a sealed password belongs to: its password hash, salted per wallet. */
    private fun walletFingerprint(): String? = prefs.getString("password_hash", null)?.let {
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(it.toByteArray()))
    }

    // MARK: - Brute-Force Protection

    private fun publishLockout(remainingMs: Long) {
        _lockoutUntil.value = if (remainingMs > 0) SystemClock.elapsedRealtime() + remainingMs else null
    }

    private fun restoreLockoutState() {
        // Older builds stored a wall-clock end time.
        val legacyEnd = plainPrefs.getLong(LEGACY_LOCKOUT_END_KEY, 0L)
        if (legacyEnd > 0) {
            throttle.migrateWallClockLockout(legacyEnd, System.currentTimeMillis())
            plainPrefs.edit().remove(LEGACY_LOCKOUT_END_KEY).apply()
        }
        publishLockout(throttle.remainingMs())
    }

    // MARK: - Auto-Lock

    /**
     * Interaction with the app, or a request an app made through the wallet:
     * restarts the idle timeout while in the foreground.
     */
    fun noteActivity() = autoLock.noteActivity()

    fun recordBackgroundTime() {
        inBackground = true
        biometricPromptDue = true
        autoLock.enterBackground()
    }

    /** Back in the foreground: lock if the app was away longer than the timeout. */
    fun checkAutoLock() {
        if (autoLock.enterForeground() && isUnlocked) lock()
        inBackground = false
    }

    /**
     * Change how long the wallet stays open unused. A longer time takes the
     * master password, like an export: an unlocked phone alone must not be
     * enough to keep it open for longer. A shorter one doesn't.
     */
    suspend fun setAutoLockTime(time: AutoLockTime, password: String? = null): UnlockResult = withContext(Dispatchers.Default) {
        check(isUnlocked) { "Wallet locked" }
        if (time > _autoLockTime.value) {
            // Nothing typed is no guess either.
            if (password.isNullOrEmpty()) return@withContext UnlockResult.WrongPassword
            val result = checkTypedPassword(password)
            if (result != UnlockResult.Success) return@withContext result
            check(isUnlocked) { "Wallet locked" }
        }
        prefs.edit().putInt(AUTO_LOCK_KEY, time.minutes).apply()
        applyAutoLockTime(time)
        UnlockResult.Success
    }

    private fun applyAutoLockTime(time: AutoLockTime) {
        _autoLockTime.value = time
        autoLock.setTimeout(time.millis)
    }

    private fun storedAutoLockTime(): AutoLockTime = try {
        AutoLockTime.fromStored(prefs.getInt(AUTO_LOCK_KEY, AutoLockTime.DEFAULT.minutes))
    } catch (_: Exception) {
        // Not a number, or not decryptable.
        AutoLockTime.DEFAULT
    }

    /** Locks the wallet once the idle (or background) timeout passes, also while the app is open. */
    private fun startIdleWatch() {
        autoLock.reset()
        idleWatch?.cancel()
        idleWatch = scope.launch {
            while (isActive) {
                delay(IDLE_CHECK_INTERVAL_MS)
                if (isUnlocked && autoLock.isExpired()) lock()
            }
        }
    }

    // MARK: - Credentials

    /**
     * Store a [change] that was worked out since [password] was read, if the
     * wallet has been open all along. Locking empties the lists in memory:
     * saved after that, they would hold the change and nothing else.
     */
    private inline fun <T> whileOpen(password: String, change: () -> T): T = synchronized(openLock) {
        check(masterPassword === password) { "Wallet locked" }
        change()
    }

    /**
     * Add a credential. Encrypting the key is a 600k-iteration PBKDF2, so the
     * whole thing runs on [Dispatchers.Default]; safe to call from the UI.
     *
     * An Anthropic key takes the place of what is left of Claude setup
     * tokens: in the list, since an app without a group uses its provider's
     * first key, and in the groups that named one.
     */
    suspend fun addCredential(providerId: String, label: String, apiKey: String, baseUrl: String? = null) = withContext(Dispatchers.Default) {
        val password = masterPassword ?: throw IllegalStateException("Wallet locked")
        require(!SetupToken.matches(apiKey)) { SetupToken.REFUSAL }
        val key = ApiKeyFormat.normalize(apiKey) ?: throw IllegalArgumentException(ApiKeyFormat.INVALID_MESSAGE)
        // Fixed-host providers never keep a base URL; the others must have a safe one.
        val safeBaseUrl = CredentialBaseUrl.normalize(providerId, baseUrl)
        if (CredentialBaseUrl.isRequired(providerId) && safeBaseUrl == null) {
            throw IllegalArgumentException("A valid server URL is required for this provider")
        }
        val credential = Credential(providerId = providerId, label = label, baseUrl = safeBaseUrl)
        // Local providers may legitimately ship with an empty key
        // (unauthenticated server). Only persist ciphertext when a key was
        // actually supplied — decryptKey handles the missing-entry case.
        val encrypted = if (key.isNotEmpty()) CryptoService.encrypt(key, password) else null
        fun isReplaced(it: Credential) = it.isRetired && it.providerId == providerId
        val retired = whileOpen(password) {
            if (encrypted != null) prefs.edit().putString("key_${credential.id}", encrypted).apply()
            _credentials.update { list ->
                val at = list.indexOfFirst(::isReplaced).takeIf { it >= 0 } ?: list.size
                list.take(at) + credential + list.drop(at)
            }
            saveCredentials()
            _credentials.value.filter(::isReplaced).mapTo(HashSet()) { it.id }
        }
        if (retired.isNotEmpty()) replaceRetired(retired, credential.id, password)
    }

    /**
     * Move the groups from the entries of [retired] setup tokens to the new
     * key [id], then remove those. When the groups can't be saved, or the
     * wallet locks, both stay as they were: the key has been added all the
     * same.
     */
    private fun replaceRetired(retired: Set<String>, id: String, password: String) {
        try {
            whileOpen(password) {
                val before = _groups.value
                _groups.value = movedToKey(before, retired, id)
                try {
                    if (_groups.value != before) saveGroups()
                } catch (e: Exception) {
                    _groups.value = before
                    throw e
                }
                // With their tokens, in case one couldn't be deleted at the
                // unlock: with its entry gone nothing would try again.
                val editor = prefs.edit()
                retired.forEach { editor.remove("key_$it") }
                editor.apply()
                _credentials.update { list -> list.filterNot { it.id in retired } }
                saveCredentials()
            }
        } catch (_: Exception) {
            // The entries say what to do, as before.
        }
    }

    fun removeCredential(credential: Credential) {
        prefs.getString("key_${credential.id}", null)?.let(secretCache::remove)
        prefs.edit().remove("key_${credential.id}").apply()
        _credentials.value = _credentials.value.filter { it.id != credential.id }
        saveCredentials()
        clearStalePins()
    }

    /**
     * Unpin groups from keys that no longer exist, so they fall back to any
     * key of their provider instead of failing (the extension does the same
     * on removal). What is left of a setup token exists, so its groups keep
     * their pin.
     */
    private fun clearStalePins() {
        val ids = _credentials.value.mapTo(HashSet()) { it.id }
        if (_groups.value.none { it.credentialId != null && it.credentialId !in ids }) return
        _groups.value = _groups.value.map {
            if (it.credentialId != null && it.credentialId !in ids) it.copy(credentialId = null) else it
        }
        saveGroups()
    }

    fun updateCredentialLabel(credentialId: String, newLabel: String) {
        val trimmed = newLabel.trim()
        if (trimmed.isEmpty()) return
        val current = _credentials.value
        val idx = current.indexOfFirst { it.id == credentialId }
        if (idx < 0) return
        if (current[idx].label == trimmed) return
        _credentials.value = current.toMutableList().apply {
            this[idx] = this[idx].copy(label = trimmed)
        }
        saveCredentials()
    }

    /**
     * Point a credential of a provider without a fixed host (Azure OpenAI,
     * Ollama, LM Studio) at another server. That decides where the key is
     * sent, so it takes the master password again, like export: an unlocked
     * phone alone must not be enough to send a key somewhere else. Wrong
     * attempts count toward the unlock lockout. The URL passes the same check
     * as when the key was added, and the id stays, so group pins survive.
     * Throws IllegalArgumentException for an unknown id or an unusable URL,
     * before the password is checked. PBKDF2 runs on Dispatchers.Default.
     */
    suspend fun updateCredentialEndpoint(credentialId: String, newBaseUrl: String, password: String): UnlockResult =
        withContext(Dispatchers.Default) {
            val open = masterPassword ?: throw IllegalStateException("Wallet locked")
            withCredentialEndpoint(_credentials.value, credentialId, newBaseUrl)
            val result = checkTypedPassword(password)
            if (result == UnlockResult.Success) {
                whileOpen(open) {
                    _credentials.update { withCredentialEndpoint(it, credentialId, newBaseUrl) }
                    saveCredentials()
                }
            }
            result
        }

    /**
     * Whether a key is stored for this credential. A local server (Ollama,
     * LM Studio) can be added without one, for a server with no auth.
     */
    fun hasSecret(credentialId: String): Boolean = prefs.contains("key_$credentialId")

    /**
     * The key to send. Never a setup token ([SetupToken.Stored]), also while
     * one couldn't be deleted yet (see [deleteSetupTokens]).
     */
    fun decryptKey(credential: Credential): String {
        if (credential.isRetired) throw SetupToken.Stored()
        val secret = readSecret(credential)
        if (SetupToken.matches(secret)) throw SetupToken.Stored()
        return secret
    }

    private fun readSecret(credential: Credential): String {
        val password = masterPassword ?: throw IllegalStateException("Wallet locked")
        val encrypted = prefs.getString("key_${credential.id}", null)
        if (encrypted == null) {
            // Local providers may be stored with no keychain entry at all
            // (unauthenticated server). Treat that as an empty key rather
            // than an error so callers can fall through to the "no auth"
            // header path.
            if (credential.providerId == "ollama" || credential.providerId == "lm_studio") return ""
            throw IllegalStateException("Key not found")
        }
        val secret = secretCache.get(encrypted) { CryptoService.decrypt(it, password) }
        // Locked while decrypting: don't leave the key cached past the lock.
        if (masterPassword !== password) secretCache.clear()
        return secret
    }

    // MARK: - Backup support

    /**
     * Plaintext secrets of [credentials], decrypted in parallel (one PBKDF2
     * each). Entries that can't be decrypted map to null. CPU-heavy: runs on
     * [Dispatchers.Default]; [onStep] fires from worker threads.
     */
    suspend fun decryptSecrets(
        credentials: List<Credential>,
        onStep: () -> Unit = {},
    ): List<String?> = coroutineScope {
        if (masterPassword == null) throw IllegalStateException("Wallet locked")
        credentials.map { cred ->
            async(Dispatchers.Default) {
                try { readSecret(cred) } catch (_: Exception) { null }.also { onStep() }
            }
        }.awaitAll()
    }

    /**
     * Append credentials restored from a backup. Each gets the id already
     * assigned in [items] (fresh, never an existing one) and its secret is
     * encrypted under the master password like any other key. Existing
     * credentials are not touched. Encryption runs in parallel on
     * [Dispatchers.Default]; the final write is not cancellable so a
     * half-written import can't happen.
     *
     * A key is dated before what is left of its provider's setup tokens:
     * automatic routing takes a provider's newest key, and a newer one from
     * a file would get the token's apps, and their bill.
     */
    suspend fun addImportedCredentials(
        items: List<BackupFile.PlainCredential>,
        onStep: () -> Unit = {},
    ): List<Credential> {
        val password = masterPassword ?: throw IllegalStateException("Wallet locked")
        val existingIds = _credentials.value.mapTo(HashSet()) { it.id }
        val prepared = coroutineScope {
            items.map { item ->
                async(Dispatchers.Default) {
                    require(item.id !in existingIds) { "Credential id collision" }
                    require(ApiKeyFormat.isValid(item.secret)) { ApiKeyFormat.INVALID_MESSAGE }
                    require(!SetupToken.matches(item.secret)) { SetupToken.REFUSAL }
                    val safeBaseUrl = CredentialBaseUrl.normalize(item.providerId, item.baseUrl)
                    require(!CredentialBaseUrl.isRequired(item.providerId) || safeBaseUrl != null) { "Unsafe server URL" }
                    val credential = Credential(
                        id = item.id,
                        providerId = item.providerId,
                        label = item.label,
                        createdAt = minOf(item.createdAt, System.currentTimeMillis()),
                        baseUrl = safeBaseUrl,
                    )
                    // Keyless local providers have no keychain entry, same as addCredential.
                    val encrypted = if (item.secret.isNotEmpty()) {
                        CryptoService.encrypt(item.secret, password).also { onStep() }
                    } else null
                    credential to encrypted
                }
            }.awaitAll()
        }
        return withContext(NonCancellable + Dispatchers.IO) {
            whileOpen(password) {
                // Keys first, then the list that references them.
                val editor = prefs.edit()
                prepared.forEach { (cred, encrypted) -> if (encrypted != null) editor.putString("key_${cred.id}", encrypted) }
                if (!editor.commit()) throw IllegalStateException("Could not save the imported keys")
                val retired = _credentials.value.filter { it.isRetired }
                val added = prepared.map { (cred, _) ->
                    val before = retired.filter { it.providerId == cred.providerId }.minOfOrNull { it.createdAt - 1 }
                    cred.copy(createdAt = minOf(cred.createdAt, before ?: Long.MAX_VALUE))
                }
                _credentials.update { it + added }
                saveCredentials()
                added
            }
        }
    }

    // MARK: - Sessions

    /**
     * How long a connected app stays listed without reconnecting. Sessions
     * are durable trust records (like the extension's), not live sockets:
     * the user revokes them explicitly from the Connected tab.
     */
    private val sessionTtlMs: Long = 30L * 24 * 60 * 60 * 1000

    /**
     * Upsert a session for `appOrigin`. Called by the in-wallet app bridge
     * when an app connects, so it shows up in the Connected tab. Connecting
     * the same origin again refreshes the providers list and the expiry but
     * keeps the existing session id and what the app has [requested] so far:
     * other pages of it may still use that.
     */
    fun upsertSession(appOrigin: String, providers: List<String>, requested: List<String>): Session {
        val now = System.currentTimeMillis()
        val expiresAt = now + sessionTtlMs

        val existing = _sessions.value.firstOrNull { it.appOrigin == appOrigin }
        val before = existing?.takeUnless { it.isExpired }?.asked.orEmpty()
        // No real app names more, by far; the extension's limit.
        val asked = (before + requested).distinct().take(32)
        if (existing != null) {
            val updated = existing.copy(providers = providers, requestedProviders = asked, expiresAt = expiresAt)
            _sessions.value = _sessions.value.map { if (it.id == existing.id) updated else it }
            saveSessions()
            return updated
        }

        val session = Session(
            id = java.util.UUID.randomUUID().toString(),
            appOrigin = appOrigin,
            sessionKey = java.util.UUID.randomUUID().toString(),
            providers = providers,
            createdAt = now,
            expiresAt = expiresAt,
            requestedProviders = asked,
        )
        _sessions.value = _sessions.value + session
        saveSessions()
        return session
    }

    /**
     * Disconnect an app. Its origin is also blocked from reconnecting on its
     * own until the user confirms reopening it from the Apps tab ([allowOrigin]).
     */
    fun revokeSession(session: Session) {
        _sessions.value = _sessions.value.filter { it.id != session.id }
        saveSessions()
        setBlockedOrigins(_blockedOrigins.value + session.appOrigin)
    }

    /** The app disconnected itself: drop its session without blocking it from reconnecting. */
    fun endSession(appOrigin: String) {
        if (_sessions.value.none { it.appOrigin == appOrigin }) return
        _sessions.value = _sessions.value.filter { it.appOrigin != appOrigin }
        saveSessions()
    }

    fun isOriginBlocked(origin: String): Boolean = origin in _blockedOrigins.value

    /** Whether [app] opens right away or first asks to reconnect (revoked origin). */
    fun openDecision(app: InstalledApp): AppOpenGate.Decision = AppOpenGate.decide(app, _blockedOrigins.value)

    /** The user confirmed reconnecting this app: lift the revoke. */
    fun allowOrigin(origin: String) {
        if (origin in _blockedOrigins.value) setBlockedOrigins(_blockedOrigins.value - origin)
    }

    private fun setBlockedOrigins(origins: Set<String>) {
        _blockedOrigins.value = origins
        plainPrefs.edit().putStringSet(BLOCKED_ORIGINS_KEY, origins).apply()
    }

    // MARK: - Reset

    fun resetWallet() {
        idleWatch?.cancel()
        idleWatch = null
        synchronized(openLock) { masterPassword = null }
        secretCache.clear()

        // Load credential IDs from prefs even when locked,
        // so we can delete individual encrypted key entries
        var credentialIds = _credentials.value.map { it.id }
        if (credentialIds.isEmpty()) {
            val json = prefs.getString("credentials", null)
            if (json != null) {
                try {
                    val arr = JSONArray(json)
                    credentialIds = (0 until arr.length()).map { arr.getJSONObject(it).getString("id") }
                } catch (_: Exception) {}
            }
        }

        // Delete all encrypted keys
        val editor = prefs.edit()
        credentialIds.forEach { editor.remove("key_$it") }
        editor.remove("password_hash")
        editor.remove("credentials")
        editor.remove("sessions")
        editor.remove("requestLogs")
        editor.remove("tokenAllowances")
        editor.remove("groups")
        editor.remove("appGroups")
        editor.remove(AUTO_LOCK_KEY)
        editor.apply()
        applyAutoLockTime(AutoLockTime.DEFAULT)
        biometric.forget()

        // Clear in-memory state
        _credentials.value = emptyList()
        _sessions.value = emptyList()
        synchronized(logLock) { _requestLogs.value = emptyList() }
        // Under the lock, so a request settling meanwhile can't write the old totals back.
        synchronized(usageLock) {
            ledger.clear()
            prefs.edit().remove(USAGE_KEY).apply()
        }
        _tokenAllowances.value = emptyList()
        _groups.value = emptyList()
        _appGroups.value = emptyMap()
        _installedApps.value = emptyList()
        // Neither one-time notice applies to the fresh wallet the user asked for.
        retiredNotice.dismiss()
        unreadableVaultNoticeState.dismiss()
        _blockedOrigins.value = emptySet()
        plainPrefs.edit()
            .remove("installed_apps")
            .remove(BLOCKED_ORIGINS_KEY)
            .apply()

        // Reset brute-force state
        throttle.reset()
        _lockoutUntil.value = null

        clearBrowserData()

        _status.value = WalletStatus.UNINITIALIZED
    }

    // MARK: - In-wallet browser data

    /**
     * Deletes what the in-wallet browser kept for every site: cookies, web
     * storage (localStorage, IndexedDB, caches, service workers), the HTTP
     * cache and saved HTTP auth. A reset hands the phone to a new wallet
     * (Forgot password? needs no password), and an app added again must not
     * open signed in to the previous owner's account or with their data.
     */
    private fun clearBrowserData() = onMainThread {
        try {
            CookieManager.getInstance().run {
                removeAllCookies(null)
                flush()
            }
            WebStorage.getInstance().deleteAllData()
            WebViewDatabase.getInstance(appContext).clearHttpAuthUsernamePassword()
            WebView(appContext).run {
                clearCache(true)
                destroy()
            }
        } catch (_: Exception) {
            // No usable WebView on this device (missing or updating): nothing stored.
        }
    }

    /**
     * Deletes what the in-wallet browser kept for a removed app's origin,
     * unless another app in the list shares the origin: its web storage
     * (IndexedDB and the like, then localStorage, which deleteOrigin leaves)
     * and the cookies set for that host at `/`. Cookies of a parent domain
     * stay, as other apps may use them; a reset clears everything.
     */
    private fun clearSiteData(app: InstalledApp) {
        if (_installedApps.value.any { it.origin == app.origin }) return
        val host = android.net.Uri.parse(app.origin).host ?: return
        onMainThread {
            try {
                WebStorage.getInstance().deleteOrigin(app.origin)
                val cookies = CookieManager.getInstance()
                cookies.getCookie(app.origin).orEmpty().split(';')
                    .map { it.substringBefore('=').trim() }
                    .filter { it.isNotEmpty() }
                    .forEach { name ->
                        // Host-only, then one set with Domain=<this host>.
                        cookies.setCookie(app.origin, "$name=; Max-Age=0; Path=/; Secure")
                        cookies.setCookie(app.origin, "$name=; Max-Age=0; Path=/; Secure; Domain=$host")
                    }
                cookies.flush()
                // An empty page of the origin, loaded without the network,
                // clears its localStorage. Held until done (or given up on),
                // or it could be collected before the page loads.
                val cleaner = WebView(appContext)
                siteDataCleaners += cleaner
                fun done() {
                    if (siteDataCleaners.remove(cleaner)) cleaner.destroy()
                }
                cleaner.settings.javaScriptEnabled = true
                cleaner.settings.domStorageEnabled = true
                cleaner.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String?) {
                        view.evaluateJavascript("localStorage.clear()") { done() }
                    }
                }
                cleaner.loadDataWithBaseURL("${app.origin}/", "", "text/html", "utf-8", null)
                Handler(Looper.getMainLooper()).postDelayed(::done, SITE_DATA_CLEANER_TIMEOUT_MS)
            } catch (_: Exception) {
                // No usable WebView on this device: nothing stored.
            }
        }
    }

    /** Hidden WebViews clearing a removed app's localStorage (main thread only). */
    private val siteDataCleaners = mutableSetOf<WebView>()

    /** WebView's storage APIs want the main thread; reset is also called from others. */
    private fun onMainThread(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else Handler(Looper.getMainLooper()).post(block)
    }

    // MARK: - Installed Apps

    private fun loadInstalledApps() {
        val json = plainPrefs.getString("installed_apps", null) ?: run {
            _installedApps.value = emptyList()
            return
        }
        val apps = mutableListOf<InstalledApp>()
        try {
            val arr = JSONArray(json)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                // Entries written by older builds carry extra registry
                // metadata (slug, icon, author…); only the fields below
                // matter now. Anything that isn't a valid https URL is
                // dropped rather than opened.
                val valid = AppUrl.normalize(o.optString("url", "")) as? AppUrl.Result.Valid ?: continue
                val id = o.optString("id", "").ifEmpty { java.util.UUID.randomUUID().toString() }
                apps.add(InstalledApp(
                    id = id,
                    name = o.optString("name", "").ifBlank { valid.suggestedName },
                    url = valid.url,
                    installedAt = o.optLong("installedAt", 0),
                    enabled = o.optBoolean("enabled", true),
                ))
            }
        } catch (_: Exception) {}
        _installedApps.value = apps
    }

    private fun saveInstalledApps() {
        val arr = JSONArray()
        for (app in _installedApps.value) {
            arr.put(JSONObject().apply {
                put("id", app.id)
                put("name", app.name)
                put("url", app.url)
                put("installedAt", app.installedAt)
                put("enabled", app.enabled)
            })
        }
        plainPrefs.edit().putString("installed_apps", arr.toString()).apply()
    }

    sealed class AddAppResult {
        data class Added(val app: InstalledApp) : AddAppResult()
        data class Rejected(val reason: String) : AddAppResult()
    }

    /**
     * "Add app by URL". Only https URLs are accepted (see [AppUrl.normalize]);
     * the name defaults to the host when left blank. The same URL can't be
     * added twice.
     */
    fun addAppByUrl(input: String, name: String? = null): AddAppResult {
        val valid = when (val r = AppUrl.normalize(input)) {
            is AppUrl.Result.Invalid -> return AddAppResult.Rejected(r.reason)
            is AppUrl.Result.Valid -> r
        }
        if (_installedApps.value.any { it.url == valid.url }) {
            return AddAppResult.Rejected("That app is already in your list")
        }
        val app = InstalledApp(
            id = java.util.UUID.randomUUID().toString(),
            name = name?.trim()?.take(60)?.ifEmpty { null } ?: valid.suggestedName,
            url = valid.url,
        )
        _installedApps.value = _installedApps.value + app
        saveInstalledApps()
        return AddAppResult.Added(app)
    }

    /** Remove an app from the list, and what it stored in the in-wallet browser. */
    fun uninstallApp(id: String) {
        val removed = _installedApps.value.firstOrNull { it.id == id } ?: return
        _installedApps.value = _installedApps.value.filter { it.id != id }
        saveInstalledApps()
        clearSiteData(removed)
    }

    fun toggleApp(id: String) {
        _installedApps.value = _installedApps.value.map {
            if (it.id == id) it.copy(enabled = !it.enabled) else it
        }
        saveInstalledApps()
    }

    // MARK: - Request Logging

    /**
     * Add an entry to the request log (display only, newest first, capped).
     * [usage] is what the request counted against its allowance (see
     * [settleUsage]), so the log and the totals agree.
     */
    fun logRequest(
        appOrigin: String,
        providerId: String,
        method: String,
        url: String,
        statusCode: Int,
        /** The model the app asked for. */
        model: String?,
        requestBody: ByteArray?,
        usage: UsageLedger.Usage?,
        actualProviderId: String? = null,
        actualModel: String? = null,
        groupId: String? = null,
        credentialId: String? = null,
        backupFor: BackupReason? = null,
        cost: RequestCost? = null,
    ) {
        var sanitizedUrl = url
        val queryIndex = url.indexOf('?')
        if (queryIndex >= 0) sanitizedUrl = url.substring(0, queryIndex)

        val inputTokens = usage?.inputTokens?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt()
        val outputTokens = usage?.outputTokens?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt()

        // Tag the entry with the capability fingerprint of the source request
        // body (tools / vision / structured output / extended reasoning). The
        // Apps screen aggregates these per-app to warn before moving an app
        // to a group whose model lacks one of those features. Best-effort —
        // skipped on devices without JavaScriptSandbox support.
        val usedCapabilities: CapabilitySet? = try {
            if (TranslationEngine.get(appContext).isSupported && requestBody != null) {
                val bodyString = requestBody.toString(Charsets.UTF_8)
                val json = TranslationEngine.get(appContext).detectRequestCapabilities(bodyString)
                val parsed = JSONObject(json)
                CapabilitySet(
                    tools = parsed.optBoolean("tools"),
                    vision = parsed.optBoolean("vision"),
                    structuredOutput = parsed.optBoolean("structuredOutput"),
                    reasoning = parsed.optBoolean("reasoning"),
                )
            } else null
        } catch (_: Throwable) { null }

        val entry = RequestLog(
            appOrigin = appOrigin,
            providerId = providerId,
            method = method,
            url = sanitizedUrl,
            statusCode = statusCode,
            model = model,
            inputTokens = inputTokens,
            outputTokens = outputTokens,
            actualProviderId = actualProviderId,
            actualModel = actualModel,
            groupId = groupId,
            usedCapabilities = usedCapabilities,
            // The app's live session, as iOS tags it; bridge traffic has none.
            sessionId = _sessions.value.firstOrNull { it.appOrigin == appOrigin }?.id,
            credentialId = credentialId,
            backupFor = backupFor,
            cost = cost?.takeIf { it.covered == null }?.microDollars,
            covered = cost?.covered,
        )

        synchronized(logLock) {
            // Locked meanwhile: the stored log isn't loaded, so writing now would replace it.
            if (!isUnlocked) return
            _requestLogs.value = (listOf(entry) + _requestLogs.value).take(MAX_LOG_ENTRIES)
            saveRequestLogs()
        }
    }

    // MARK: - Usage

    /**
     * Admit a request of [origin] to [providerId] under its allowance and
     * reserve its [estimate] and what that may cost, or deny it. Every admitted request
     * must be settled with [settleUsage].
     */
    fun admitRequest(origin: String, providerId: String, estimate: UsageLedger.Usage, price: () -> RequestPrice): UsageLedger.Admission =
        ledger.admit(allowanceOf(origin), origin, providerId, wallClock(), price) { estimate.tokens }

    /** Hold what the group's backup may cost; false when the app's cap has no room for it (see [UsageLedger.cover]). */
    fun coverBackup(reservation: UsageLedger.Reservation, price: RequestPrice): Boolean =
        ledger.cover(reservation, allowanceOf(reservation.origin), price, wallClock())

    private fun allowanceOf(origin: String) = _tokenAllowances.value.firstOrNull { it.origin == origin }

    /** Release the reservation and add what the request [counted], and its [cost], to the persisted totals. */
    fun settleUsage(reservation: UsageLedger.Reservation, counted: UsageLedger.Usage?, cost: RequestCost? = null) {
        synchronized(usageLock) {
            if (ledger.settle(reservation, counted, cost?.microDollars ?: 0, SpendMonth.of(wallClock()))) {
                prefs.edit().putString(USAGE_KEY, ledger.toJson()).apply()
            }
        }
    }

    /** The wallet's clock, which tests can set. */
    fun now(): Long = wallClock()

    /** What [origin] has spent this calendar month, estimated, in millionths of a dollar. */
    fun spentThisMonth(origin: String): Long = ledger.spent(origin, SpendMonth.of(wallClock()))

    fun usageTotal(origin: String): UsageLedger.Usage = ledger.total(origin)

    /** Usage of [appOrigin]'s live session, from the request log; null without one. */
    fun sessionUsage(appOrigin: String): SessionUsage? {
        val session = _sessions.value.firstOrNull { it.appOrigin == appOrigin && !it.isExpired } ?: return null
        return SessionUsage.from(session.id, _requestLogs.value)
    }

    fun usageByProvider(origin: String): Map<String, UsageLedger.Usage> = ledger.byProvider(origin)

    // MARK: - Persistence

    private fun loadCredentials() {
        val json = prefs.getString("credentials", null) ?: return
        val arr = JSONArray(json)
        val list = mutableListOf<Credential>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            list.add(
                Credential(
                    id = obj.getString("id"),
                    providerId = obj.getString("providerId"),
                    label = obj.getString("label"),
                    authMethod = AuthMethod.valueOf(obj.optString("authMethod", "API_KEY")),
                    createdAt = obj.getLong("createdAt"),
                    baseUrl = obj.optString("baseUrl", "").ifEmpty { null },
                )
            )
        }
        _credentials.value = list
    }

    /**
     * Delete the Claude setup tokens an earlier version stored. Their entries
     * stay, without a token, until the user decides what their apps use (see
     * [Credential.isRetired]). Runs on every unlock, off the main thread: a
     * write that failed is tried again, and one with nothing to do is none.
     *
     * 1.2.0 also let one through as an API key. Looking for those takes a
     * PBKDF2 per Anthropic key, so that is done once per wallet; none can be
     * added since.
     */
    private suspend fun deleteSetupTokens() {
        try {
            val checked = prefs.getBoolean(SETUP_TOKENS_CHECKED_KEY, false)
            if (!checked) {
                val keys = _credentials.value.keys.filter { it.providerId == "anthropic" }
                val tokens = keys.zip(decryptSecrets(keys))
                    .mapNotNullTo(HashSet()) { (key, secret) -> key.id.takeIf { secret != null && SetupToken.matches(secret) } }
                _credentials.update { list -> list.map { if (it.id in tokens) it.copy(authMethod = AuthMethod.OAUTH) else it } }
            }
            val retired = _credentials.value.filter { it.isRetired }
            if (checked && retired.isEmpty()) return
            // One write, so that no entry loses its token without saying what it was.
            val editor = prefs.edit()
            if (!checked) editor.putString("credentials", credentialsJson()).putBoolean(SETUP_TOKENS_CHECKED_KEY, true)
            retired.forEach { credential ->
                prefs.getString("key_${credential.id}", null)?.let(secretCache::remove)
                editor.remove("key_${credential.id}")
            }
            editor.commit()
        } catch (_: Exception) {
            // The vault's Keystore key failed; nothing uses the tokens meanwhile.
        }
    }

    /**
     * Drop any stored credentials that reference providers we've removed from
     * the registry (replicate, huggingface, the legacy "azure-openai" id).
     * Runs once per unlock; cheap if there's nothing to do.
     */
    private fun pruneRemovedProviders() {
        val stale = _credentials.value.filter { it.providerId in Provider.removedProviderIds }
        if (stale.isEmpty()) return
        val editor = prefs.edit()
        stale.forEach { editor.remove("key_${it.id}") }
        editor.apply()
        _credentials.value = _credentials.value.filterNot { it.providerId in Provider.removedProviderIds }
        saveCredentials()
    }

    // ──────────────────────────────────────────────────────────────────────
    // Groups
    //
    // Mobile uses the default group as a global routing rule because the SDK
    // protocol doesn't yet carry per-app origin. Multi-group CRUD is wired
    // through for parity with the extension and forward compat.
    // ──────────────────────────────────────────────────────────────────────

    private fun loadGroups() {
        val json = prefs.getString("groups", null) ?: run {
            _groups.value = emptyList()
            return
        }
        try {
            val arr = JSONArray(json)
            val list = mutableListOf<Group>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                list.add(
                    Group(
                        id = obj.getString("id"),
                        name = obj.getString("name"),
                        providerId = obj.getString("providerId"),
                        credentialId = if (obj.has("credentialId") && !obj.isNull("credentialId")) obj.getString("credentialId") else null,
                        model = if (obj.has("model") && !obj.isNull("model")) obj.getString("model") else null,
                        backup = obj.optJSONObject("backup")?.let(::parseGroupBackup),
                        createdAt = obj.optLong("createdAt", System.currentTimeMillis()),
                    )
                )
            }
            _groups.value = list
        } catch (_: Exception) {
            _groups.value = emptyList()
        }
    }

    private fun parseGroupBackup(obj: JSONObject): GroupBackup? {
        val providerId = obj.optString("providerId", "").ifEmpty { return null }
        return GroupBackup(
            providerId = providerId,
            credentialId = obj.optString("credentialId", "").ifEmpty { null },
            model = obj.optString("model", "").ifEmpty { null },
        )
    }

    private fun saveGroups() {
        limitedKeys.clear()
        prefs.edit().putString("groups", groupsJson(_groups.value)).apply()
    }

    private fun groupsJson(groups: List<Group>): String {
        val arr = JSONArray()
        groups.forEach { g ->
            arr.put(JSONObject().apply {
                put("id", g.id)
                put("name", g.name)
                put("providerId", g.providerId)
                if (g.credentialId != null) put("credentialId", g.credentialId)
                if (g.model != null) put("model", g.model)
                g.backup?.let { b ->
                    put("backup", JSONObject().apply {
                        put("providerId", b.providerId)
                        b.credentialId?.let { put("credentialId", it) }
                        b.model?.let { put("model", it) }
                    })
                }
                put("createdAt", g.createdAt)
            })
        }
        return arr.toString()
    }

    private fun loadAppGroups() {
        val json = prefs.getString("appGroups", null) ?: run {
            _appGroups.value = emptyMap()
            return
        }
        try {
            val obj = JSONObject(json)
            val map = mutableMapOf<String, String>()
            obj.keys().forEach { key -> map[key] = obj.getString(key) }
            _appGroups.value = map
        } catch (_: Exception) {
            _appGroups.value = emptyMap()
        }
    }

    private fun saveAppGroups() {
        limitedKeys.clear()
        prefs.edit().putString("appGroups", JSONObject(_appGroups.value).toString()).apply()
    }

    /**
     * Make sure the default group exists as a routing-neutral sentinel.
     * Apps with no explicit binding land here; the resolver sees an empty
     * providerId and falls through to direct credential lookup.
     */
    private fun ensureDefaultGroup() {
        val existing = _groups.value.firstOrNull { it.id == DEFAULT_GROUP_ID }
        if (existing != null) {
            // Migrate stale default groups that were auto-populated with a
            // provider binding (pre-sentinel behavior).
            if (existing.providerId.isNotEmpty() || existing.credentialId != null) {
                val sentinel = existing.copy(providerId = "", credentialId = null)
                _groups.value = _groups.value.map { if (it.id == DEFAULT_GROUP_ID) sentinel else it }
                saveGroups()
            }
            return
        }
        _groups.value = listOf(Group.makeDefault()) + _groups.value
        saveGroups()
    }

    /**
     * Returns the group that should route this origin's requests — the user's
     * per-app binding from `appGroups`, falling back to the default group when
     * no binding exists. Used by `ProxyService` before each upstream call.
     */
    fun groupForOrigin(origin: String): Group? {
        val bound = _appGroups.value[origin]
        if (bound != null) {
            val match = _groups.value.firstOrNull { it.id == bound }
            if (match != null) return match
        }
        return _groups.value.firstOrNull { it.id == DEFAULT_GROUP_ID }
    }

    /**
     * Bind an app origin to a group. Called from the Apps screen when the
     * user assigns a connected app to a group (the per-app routing knob).
     * `RoutingResolver` picks this up on the next request via
     * `groupForOrigin()` — no other plumbing required.
     */
    fun setAppGroup(origin: String, groupId: String) {
        if (_groups.value.none { it.id == groupId }) throw GroupError.NotFound()
        _appGroups.value = _appGroups.value + (origin to groupId)
        saveAppGroups()
    }

    /**
     * Answer an app with a key and a model of its own: the group it has to
     * itself is changed, or one with its name is made ([AppAnswer]). Saved as
     * a whole or not at all. The next request goes there, as after
     * [setAppGroup]. The extension's `answerWithKey`.
     */
    suspend fun answerWithKey(origin: String, credentialId: String, model: String?) = withContext(Dispatchers.IO) {
        val named = model?.trim()?.ifEmpty { null }
        if (named != null && named.length > 200) throw GroupError.ModelTooLong()
        val password = masterPassword ?: throw IllegalStateException("Wallet locked")
        whileOpen(password) {
            val key = _credentials.value.firstOrNull { it.id == credentialId } ?: throw GroupError.CredentialNotFound()
            if (key.isRetired) throw GroupError.CredentialRetired()

            var groups = _groups.value
            var appGroups = _appGroups.value
            val own = AppAnswer.ownGroup(origin, groups, appGroups)
            if (own != null) {
                val next = own.copy(
                    providerId = key.providerId,
                    credentialId = key.id,
                    model = named,
                    backup = AppAnswer.keptBackup(own, key),
                )
                groups = groups.map { if (it.id == own.id) next else it }
            } else {
                val group = Group(
                    id = java.util.UUID.randomUUID().toString(),
                    name = AppAnswer.freeName(AppAnswer.name(origin), groups),
                    providerId = key.providerId,
                    credentialId = key.id,
                    model = named,
                )
                groups = groups + group
                appGroups = appGroups + (origin to group.id)
            }
            val saved = try {
                prefs.edit().putString("groups", groupsJson(groups)).putString("appGroups", JSONObject(appGroups).toString()).commit()
            } catch (_: Exception) {
                false
            }
            if (!saved) {
                // The preferences keep in memory what they couldn't write,
                // and would write it with the next change of anything.
                try { saveGroups(); saveAppGroups() } catch (_: Exception) {}
                throw GroupError.AnswerNotSaved()
            }
            limitedKeys.clear()
            _groups.value = groups
            _appGroups.value = appGroups
        }
    }

    sealed class GroupError(message: String) : RuntimeException(message) {
        class ModelTooLong : GroupError("Model names have at most 200 characters")
        class AnswerNotSaved : GroupError("Your choice couldn't be saved. Try again.")
        class NameInvalid : GroupError("Group name must be 1–200 characters")
        class NameDuplicate : GroupError("A group with this name already exists")
        class ProviderInvalid : GroupError("Invalid provider")
        class CredentialNotFound : GroupError("Credential not found")
        class CredentialMismatch : GroupError("Credential does not match provider")
        class CredentialRetired : GroupError("Claude setup tokens are no longer supported. Pick an API key.")
        class BackupProviderInvalid : GroupError("Invalid backup provider")
        class BackupKeyNotFound : GroupError("Backup key not found")
        class BackupKeyMismatch : GroupError("Backup key does not match its provider")
        class BackupNotAnApiKey : GroupError("A backup has to be an API key")
        class DefaultGroupBackup : GroupError("The default group has no key of its own, so it can't have a backup")
        class NotFound : GroupError("Group not found")
        class CannotDeleteDefault : GroupError("Cannot delete the default group")
    }

    /** The backup the editor sent for a group, checked against the keys. */
    private fun checkedBackup(backup: GroupBackup): GroupBackup {
        if (Provider.find(backup.providerId) == null) throw GroupError.BackupProviderInvalid()
        if (backup.credentialId != null) {
            val key = _credentials.value.firstOrNull { it.id == backup.credentialId } ?: throw GroupError.BackupKeyNotFound()
            if (key.providerId != backup.providerId) throw GroupError.BackupKeyMismatch()
            if (key.isRetired) throw GroupError.BackupNotAnApiKey()
        }
        return backup.copy(model = backup.model?.trim()?.ifEmpty { null })
    }

    fun createGroup(
        name: String,
        providerId: String,
        credentialId: String? = null,
        model: String? = null,
        backup: GroupBackup? = null,
    ): Group {
        val trimmed = name.trim()
        if (trimmed.isEmpty() || trimmed.length > 200) throw GroupError.NameInvalid()
        if (Provider.find(providerId) == null) throw GroupError.ProviderInvalid()
        if (credentialId != null) {
            val cred = _credentials.value.firstOrNull { it.id == credentialId }
                ?: throw GroupError.CredentialNotFound()
            if (cred.providerId != providerId) throw GroupError.CredentialMismatch()
            if (cred.isRetired) throw GroupError.CredentialRetired()
        }
        if (_groups.value.any { it.name.equals(trimmed, ignoreCase = true) }) {
            throw GroupError.NameDuplicate()
        }
        val group = Group(
            id = java.util.UUID.randomUUID().toString(),
            name = trimmed,
            providerId = providerId,
            credentialId = credentialId,
            model = model?.trim()?.takeIf { it.isNotEmpty() },
            backup = backup?.let(::checkedBackup),
        )
        _groups.value = _groups.value + group
        saveGroups()
        return group
    }

    /**
     * Update a group. Pass nulls for fields you don't want to change. To
     * explicitly UNSET credentialId / model / backup, pass the corresponding
     * unset*** flag — the credentialId / model / backup args are ignored when
     * the flag is set.
     *
     * Why a sentinel rather than a triple-state Optional<Optional<String>>:
     * Kotlin doesn't have a clean way to express "missing vs. nullable" for
     * single-string params, and adding a sealed-class wrapper is overkill.
     */
    fun updateGroup(
        id: String,
        name: String? = null,
        providerId: String? = null,
        credentialId: String? = null,
        model: String? = null,
        unsetCredentialId: Boolean = false,
        unsetModel: Boolean = false,
        backup: GroupBackup? = null,
        unsetBackup: Boolean = false,
    ): Group {
        val idx = _groups.value.indexOfFirst { it.id == id }
        if (idx < 0) throw GroupError.NotFound()
        var next = _groups.value[idx]

        if (name != null) {
            val trimmed = name.trim()
            if (trimmed.isEmpty() || trimmed.length > 200) throw GroupError.NameInvalid()
            if (id != DEFAULT_GROUP_ID &&
                _groups.value.any { it.id != id && it.name.equals(trimmed, ignoreCase = true) }
            ) throw GroupError.NameDuplicate()
            next = next.copy(name = trimmed)
        }
        if (providerId != null) {
            if (Provider.find(providerId) == null) throw GroupError.ProviderInvalid()
            // Provider change invalidates the pin unless this same patch sets one.
            next = next.copy(
                providerId = providerId,
                credentialId = if (credentialId != null || unsetCredentialId) next.credentialId else null,
            )
        }
        if (unsetCredentialId) {
            next = next.copy(credentialId = null)
        } else if (credentialId != null) {
            val cred = _credentials.value.firstOrNull { it.id == credentialId }
                ?: throw GroupError.CredentialNotFound()
            if (cred.providerId != next.providerId) throw GroupError.CredentialMismatch()
            // A group on one may stay there, but none is moved to it.
            if (cred.isRetired && credentialId != _groups.value[idx].credentialId) throw GroupError.CredentialRetired()
            next = next.copy(credentialId = credentialId)
        }
        if (unsetModel) {
            next = next.copy(model = null)
        } else if (model != null) {
            next = next.copy(model = model.trim().takeIf { it.isNotEmpty() })
        }
        if (unsetBackup) {
            next = next.copy(backup = null)
        } else if (backup != null) {
            if (id == DEFAULT_GROUP_ID) throw GroupError.DefaultGroupBackup()
            next = next.copy(backup = checkedBackup(backup))
        }

        val updated = _groups.value.toMutableList().also { it[idx] = next }
        _groups.value = updated
        saveGroups()
        return next
    }

    fun deleteGroup(id: String) {
        if (id == DEFAULT_GROUP_ID) throw GroupError.CannotDeleteDefault()
        if (_groups.value.none { it.id == id }) throw GroupError.NotFound()
        _groups.value = _groups.value.filterNot { it.id == id }
        saveGroups()
        // Reassign any apps that pointed at this group back to the default.
        if (_appGroups.value.containsValue(id)) {
            _appGroups.value = _appGroups.value.mapValues { (_, gid) ->
                if (gid == id) DEFAULT_GROUP_ID else gid
            }
            saveAppGroups()
        }
    }

    private fun saveCredentials() {
        limitedKeys.clear()
        prefs.edit().putString("credentials", credentialsJson()).apply()
    }

    private fun credentialsJson(): String {
        val arr = JSONArray()
        _credentials.value.forEach { c ->
            arr.put(JSONObject().apply {
                put("id", c.id)
                put("providerId", c.providerId)
                put("label", c.label)
                put("authMethod", c.authMethod.name)
                put("createdAt", c.createdAt)
                c.baseUrl?.let { put("baseUrl", it) }
            })
        }
        return arr.toString()
    }

    private fun loadSessions() {
        val json = prefs.getString("sessions", null) ?: return
        val arr = JSONArray(json)
        val list = mutableListOf<Session>()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            list.add(
                Session(
                    id = obj.getString("id"),
                    appOrigin = obj.getString("appOrigin"),
                    sessionKey = obj.getString("sessionKey"),
                    providers = List(obj.getJSONArray("providers").length()) {
                        obj.getJSONArray("providers").getString(it)
                    },
                    createdAt = obj.getLong("createdAt"),
                    expiresAt = obj.getLong("expiresAt"),
                    requestedProviders = obj.optJSONArray("requestedProviders")?.let { asked -> List(asked.length()) { asked.getString(it) } },
                )
            )
        }
        _sessions.value = list.filter { !it.isExpired }
    }

    private fun saveSessions() {
        val arr = JSONArray()
        _sessions.value.forEach { s ->
            arr.put(JSONObject().apply {
                put("id", s.id)
                put("appOrigin", s.appOrigin)
                put("sessionKey", s.sessionKey)
                put("providers", JSONArray(s.providers))
                s.requestedProviders?.let { put("requestedProviders", JSONArray(it)) }
                put("createdAt", s.createdAt)
                put("expiresAt", s.expiresAt)
            })
        }
        prefs.edit().putString("sessions", arr.toString()).apply()
    }

    private fun loadRequestLogs() {
        val list = parseRequestLogs(prefs.getString("requestLogs", null))
        synchronized(logLock) { _requestLogs.value = list }
    }

    private fun parseRequestLogs(json: String?): List<RequestLog> {
        if (json == null) return emptyList()
        return try {
            val arr = JSONArray(json)
            val list = mutableListOf<RequestLog>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val capsObj = obj.optJSONObject("usedCapabilities")
                val caps = if (capsObj != null) CapabilitySet(
                    tools = capsObj.optBoolean("tools"),
                    vision = capsObj.optBoolean("vision"),
                    structuredOutput = capsObj.optBoolean("structuredOutput"),
                    reasoning = capsObj.optBoolean("reasoning"),
                ) else null
                list.add(
                    RequestLog(
                        id = obj.getString("id"),
                        appOrigin = obj.getString("appOrigin"),
                        providerId = obj.getString("providerId"),
                        method = obj.getString("method"),
                        url = obj.getString("url"),
                        statusCode = obj.getInt("statusCode"),
                        timestamp = obj.getLong("timestamp"),
                        inputTokens = if (obj.has("inputTokens")) obj.optInt("inputTokens") else null,
                        outputTokens = if (obj.has("outputTokens")) obj.optInt("outputTokens") else null,
                        model = obj.optString("model", "").takeIf { it.isNotEmpty() },
                        actualProviderId = obj.optString("actualProviderId", "").takeIf { it.isNotEmpty() },
                        actualModel = obj.optString("actualModel", "").takeIf { it.isNotEmpty() },
                        groupId = obj.optString("groupId", "").takeIf { it.isNotEmpty() },
                        usedCapabilities = caps,
                        sessionId = obj.optString("sessionId", "").takeIf { it.isNotEmpty() },
                        credentialId = obj.optString("credentialId", "").takeIf { it.isNotEmpty() },
                        backupFor = obj.optJSONObject("backupFor")?.let {
                            BackupReason(it.optString("credentialId"), it.optInt("status"))
                        },
                        cost = if (obj.has("cost")) obj.optLong("cost") else null,
                        covered = RequestCost.Coverage.of(obj.optString("covered")),
                    )
                )
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun saveRequestLogs() {
        val arr = JSONArray()
        _requestLogs.value.forEach { r ->
            arr.put(JSONObject().apply {
                put("id", r.id)
                put("appOrigin", r.appOrigin)
                put("providerId", r.providerId)
                put("method", r.method)
                put("url", r.url)
                put("statusCode", r.statusCode)
                put("timestamp", r.timestamp)
                r.inputTokens?.let { put("inputTokens", it) }
                r.outputTokens?.let { put("outputTokens", it) }
                r.model?.let { put("model", it) }
                r.actualProviderId?.let { put("actualProviderId", it) }
                r.actualModel?.let { put("actualModel", it) }
                r.groupId?.let { put("groupId", it) }
                r.sessionId?.let { put("sessionId", it) }
                r.credentialId?.let { put("credentialId", it) }
                r.cost?.let { put("cost", it) }
                r.covered?.let { put("covered", it.id) }
                r.backupFor?.let { put("backupFor", JSONObject().put("credentialId", it.credentialId).put("status", it.status)) }
                r.usedCapabilities?.let { caps ->
                    put("usedCapabilities", JSONObject().apply {
                        put("tools", caps.tools)
                        put("vision", caps.vision)
                        put("structuredOutput", caps.structuredOutput)
                        put("reasoning", caps.reasoning)
                    })
                }
            })
        }
        prefs.edit().putString("requestLogs", arr.toString()).apply()
    }

    // MARK: - Token Allowances

    fun setAllowance(allowance: TokenAllowance) {
        val list = _tokenAllowances.value.toMutableList()
        val idx = list.indexOfFirst { it.origin == allowance.origin }
        if (idx >= 0) list[idx] = allowance else list.add(allowance)
        _tokenAllowances.value = list
        saveTokenAllowances()
    }

    fun removeAllowance(origin: String) {
        _tokenAllowances.value = _tokenAllowances.value.filter { it.origin != origin }
        saveTokenAllowances()
    }

    /** Tokens [origin] has used in total, from the running totals (not the capped log). */
    fun tokenUsage(origin: String): Int =
        ledger.total(origin).tokens.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

    private fun loadTokenAllowances() {
        val json = prefs.getString("tokenAllowances", null) ?: return
        try {
            val arr = JSONArray(json)
            val list = mutableListOf<TokenAllowance>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val providerLimits = if (obj.has("providerLimits")) {
                    val pl = obj.getJSONObject("providerLimits")
                    val map = mutableMapOf<String, Int>()
                    pl.keys().forEach { key -> map[key] = pl.getInt(key) }
                    map
                } else null
                list.add(
                    TokenAllowance(
                        origin = obj.getString("origin"),
                        totalLimit = if (obj.has("totalLimit")) obj.getInt("totalLimit") else null,
                        providerLimits = providerLimits,
                        monthlyLimit = if (obj.has("monthlyLimit")) obj.getLong("monthlyLimit") else null,
                    )
                )
            }
            _tokenAllowances.value = list
        } catch (_: Exception) {
            _tokenAllowances.value = emptyList()
        }
    }

    private fun saveTokenAllowances() {
        val arr = JSONArray()
        _tokenAllowances.value.forEach { a ->
            arr.put(JSONObject().apply {
                put("origin", a.origin)
                a.totalLimit?.let { put("totalLimit", it) }
                a.monthlyLimit?.let { put("monthlyLimit", it) }
                a.providerLimits?.let { pl ->
                    put("providerLimits", JSONObject().apply {
                        pl.forEach { (k, v) -> put(k, v) }
                    })
                }
            })
        }
        prefs.edit().putString("tokenAllowances", arr.toString()).apply()
    }

    // MARK: - Retired service data

    /**
     * One-time, best-effort removal of state left behind by the hosted
     * services this wallet no longer talks to: cloud-sync account tokens and
     * key-wrapping material, gift and gift-link records, and relay pairing
     * sessions (every stored session was created by relay pairing, since
     * nothing else wrote sessions before the in-wallet browser existed).
     *
     * Only the keys named in [RETIRED_ENCRYPTED_KEYS] are removed, plus gift
     * pins inside `groups`. The password hash, the encrypted API keys
     * (`key_*`), `credentials`, app bindings, allowances and request logs are
     * never touched. Runs on a background thread at launch; a failure leaves
     * the done-flag unset so the next launch retries.
     */
    private fun purgeRetiredServiceData() {
        if (plainPrefs.getBoolean(RETIRED_DATA_PURGED_FLAG, false)) return

        // Record whether the user actually used a retired feature before the
        // evidence is deleted, so the Wallet screen can explain once.
        if (usedRetiredFeatures()) {
            plainPrefs.edit().putBoolean(RETIRED_FEATURES_NOTICE_FLAG, true).commit()
        }

        val editor = prefs.edit()
        RETIRED_ENCRYPTED_KEYS.forEach { editor.remove(it) }
        stripGroupPinsToRetiredItems()?.let { editor.putString("groups", it) }
        if (!editor.commit()) return
        plainPrefs.edit().putBoolean(RETIRED_DATA_PURGED_FLAG, true).commit()
    }

    private fun usedRetiredFeatures(): Boolean {
        fun flag(key: String) = try { prefs.getBoolean(key, false) } catch (_: Exception) { false }
        fun present(key: String) = try { !prefs.getString(key, null).isNullOrEmpty() } catch (_: Exception) { false }
        fun nonEmptyArray(key: String) = try {
            prefs.getString(key, null)?.let { JSONArray(it).length() > 0 } ?: false
        } catch (_: Exception) { false }

        val cloudSync = flag("cloudVault_enabled") ||
            present("cloudVault_username") ||
            present("cloudVault_lastUsername") ||
            present("cloudVault_token")
        val gifts = nonEmptyArray("gifts") || nonEmptyArray("giftedCredentials")
        val pairing = nonEmptyArray("sessions")
        return cloudSync || gifts || pairing
    }

    /** Groups could pin a received gift (`giftId`). Returns the rewritten
     *  `groups` JSON with those pins removed, or null when nothing changed. */
    private fun stripGroupPinsToRetiredItems(): String? {
        val json = prefs.getString("groups", null) ?: return null
        return try {
            val arr = JSONArray(json)
            var changed = false
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (obj.has("giftId")) {
                    obj.remove("giftId")
                    changed = true
                }
            }
            if (changed) arr.toString() else null
        } catch (_: Exception) { null }
    }

    /**
     * Unlock must not load sessions or groups while the cleanup may still be
     * rewriting them. The cleanup takes milliseconds and the user is still
     * typing the password, so this normally returns immediately. True once
     * the cleanup has finished. Internal for the instrumented tests: they
     * remove the vault file, which a cleanup still running would write back.
     */
    internal fun awaitLaunchCleanup(): Boolean =
        try { launchCleanupDone.await(5, TimeUnit.SECONDS) } catch (_: InterruptedException) { false }

    /**
     * The retired-features notice is on screen: no later launch shows it
     * again. It stays up for this session until dismissed.
     */
    fun markRetiredFeaturesNoticeShown() = retiredNotice.markShown()

    /** Hide the one-time retired-features notice for good. */
    fun dismissRetiredFeaturesNotice() = retiredNotice.dismiss()

    /** The unreadable-vault notice is on screen: no later launch shows it again. */
    fun markUnreadableVaultNoticeShown() = unreadableVaultNoticeState.markShown()

    /** Hide the unreadable-vault notice for good. */
    fun dismissUnreadableVaultNotice() = unreadableVaultNoticeState.dismiss()

    companion object {
        /** Name of the EncryptedSharedPreferences file holding local wallet data. */
        const val ENCRYPTED_PREFS_FILE = VaultPrefs.FILE

        private const val RETIRED_DATA_PURGED_FLAG = "retiredServiceDataPurged_v1"
        private const val RETIRED_FEATURES_NOTICE_FLAG = "retiredFeaturesNoticePending"
        private const val BLOCKED_ORIGINS_KEY = "blockedOrigins"
        private const val USAGE_KEY = "usageCounters"
        private const val LEGACY_LOCKOUT_END_KEY = "lockoutEndTime"
        private const val MAX_LOG_ENTRIES = 500

        private const val AUTO_LOCK_KEY = "autoLockMinutes"
        private const val SETUP_TOKENS_CHECKED_KEY = "setupTokensChecked"
        private const val IDLE_CHECK_INTERVAL_MS = 10_000L
        private const val SITE_DATA_CLEANER_TIMEOUT_MS = 30_000L

        private val RETIRED_ENCRYPTED_KEYS = listOf(
            // Cloud sync account
            "cloudVault_enabled",
            "cloudVault_username",
            "cloudVault_lastUsername",
            "cloudVault_token",
            "cloudVault_sessionId",
            "cloudVault_tokenIssuedAt",
            "cloudVault_tokenExpired",
            "cloudVault_credentialMap",
            "cloudVault_credentialMeta",
            "cloudVault_lastSyncAt",
            "cloudVault_vaultKey",
            "vaultBannerDismissedAt",
            // Gifts (sent, received, per-provider preference)
            "gifts",
            "giftedCredentials",
            "giftPreferences",
            // Relay pairing sessions
            "sessions",
        )
    }
}

/**
 * [credentials] with [credentialId]'s server URL set to [input], normalized
 * by [CredentialBaseUrl]. Throws IllegalArgumentException when there is no
 * such credential or the URL isn't acceptable for its provider (fixed-host
 * providers never take one).
 */
internal fun withCredentialEndpoint(credentials: List<Credential>, credentialId: String, input: String): List<Credential> {
    val index = credentials.indexOfFirst { it.id == credentialId }
    require(index >= 0) { "Credential not found" }
    val credential = credentials[index]
    val baseUrl = requireNotNull(CredentialBaseUrl.normalize(credential.providerId, input)) {
        "A valid server URL is required for this provider"
    }
    return credentials.toMutableList().apply { this[index] = credential.copy(baseUrl = baseUrl) }
}
