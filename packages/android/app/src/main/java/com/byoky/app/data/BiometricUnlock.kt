package com.byoky.app.data

import androidx.biometric.BiometricManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import java.util.Base64
import javax.crypto.Cipher

/** Why the lock screen wants the master password although fingerprint unlock was on. */
enum class BiometricNotice(val turnedOff: Boolean, val message: String) {
    /** A fingerprint or face was added, or all were removed. */
    CHANGED(true, "The fingerprints or face on this phone changed, so they no longer unlock Byoky. Enter your master password. You can turn this on again in Settings."),
    /** The phone's Keystore wouldn't store or release the password. */
    FAILED(true, "Unlocking with your fingerprint or face stopped working and was turned off. Enter your master password. You can turn it on again in Settings."),
    PASSWORD_DUE(false, "It's been two weeks since you entered your master password. Enter it now, so you don't forget it: nobody can reset it."),
    CLOCK_SET_BACK(false, "This phone's clock was set back. Enter your master password to continue."),
    NOT_RECOGNIZED(false, "Your fingerprint or face wasn't accepted. Enter your master password."),
}

/**
 * Unlocking with a fingerprint or strong face unlock, once the user has
 * turned it on: the master password, sealed so that only the phone's
 * Keystore can open it, after the prompt, with the biometrics enrolled at
 * the time ([KeystoreSecretBox]). The prompt is not a yes/no answer this
 * code acts on: without it there is no password to unlock with.
 *
 * Here are the rules around it: the password is due 14 days after it was
 * last typed, and anything wrong with the key turns the feature off.
 * [now] is the wall clock. Thread-safe; pure, unit-tested.
 */
class BiometricUnlock(
    private val store: Store,
    private val box: SecretBox,
    private val now: () -> Long,
) {
    /** What is kept in the encrypted vault. */
    interface Store {
        fun read(key: String): String?
        /** Null removes the entry. */
        fun write(values: Map<String, String?>)
    }

    /** Seals without a prompt; opens only with a cipher the prompt unlocked. */
    interface SecretBox {
        /** A new key, in place of any earlier one, for the biometrics enrolled now. */
        fun createKey()
        fun seal(secret: ByteArray): ByteArray
        /** For the prompt to unlock. Throws [KeyInvalidatedException] once other biometrics are enrolled. */
        fun openingCipher(): Cipher
        fun open(cipher: Cipher, sealed: ByteArray): ByteArray
        /** Not an error when there is none. */
        fun deleteKey()
    }

    /** The biometrics changed since the key was made; it can never be used again. */
    class KeyInvalidatedException(cause: Throwable? = null) : Exception("Biometrics changed", cause)

    /**
     * The key wants biometrics and didn't get them for this use. After a
     * prompt that succeeded this happens on Android 16 when the sensor was
     * locked out: the prompt asks for the phone's PIN, goes on, and the
     * Keystore counts the PIN for this use, which the key doesn't accept.
     */
    class NotAuthenticatedException(cause: Throwable) : Exception("Not authenticated", cause)

    sealed class Release {
        class Password(val value: String) : Release()
        data object Refused : Release()
    }

    private val _enabled = MutableStateFlow(store.read(SEALED) != null)
    val enabled: StateFlow<Boolean> = _enabled.asStateFlow()

    /**
     * Why the lock screen wants the password, or, once unlocked, why this
     * was turned off. A reason for turning it off outlives a restart, until
     * the next master password.
     */
    private val _notice = MutableStateFlow(storedReason())
    val notice: StateFlow<BiometricNotice?> = _notice.asStateFlow()

    /**
     * Turn it on, with the master password the user has just typed for it.
     * [wallet] identifies the wallet the password opens. Throws, and stays
     * off, when the Keystore won't make or use the key.
     */
    fun enable(password: String, wallet: String) {
        val before = synchronized(this) { forgotten }
        try {
            // Seconds on a slow phone, so not under the lock: the wallet
            // takes it when it locks, on the main thread.
            box.createKey()
            synchronized(this) {
                check(forgotten == before) { "The wallet was reset" }
                seal(password, wallet)
                _notice.value = null
                _enabled.value = true
            }
        } catch (e: Exception) {
            forget()
            throw e
        }
    }

    /** How often [forget] ran, so that [enable] notices a reset in the middle. */
    private var forgotten = 0

    /** Turn it off, or the wallet is gone: delete everything stored for it. */
    @Synchronized fun forget() {
        forgotten++
        _enabled.value = false
        _notice.value = null
        store.write(mapOf(SEALED to null, TURNED_OFF to null, REFUSED to null))
        // Without the sealed password the key opens nothing, should a
        // failing Keystore keep it.
        try { box.deleteKey() } catch (_: Exception) {}
    }

    /**
     * The cipher the prompt has to unlock, or null when this is off, also
     * because looking showed that the key no longer works.
     */
    @Synchronized fun openingCipher(): Cipher? {
        if (!_enabled.value) return null
        return try {
            box.openingCipher()
        } catch (e: Exception) {
            turnOff(e)
            null
        }
    }

    /**
     * The master password, or [Release.Refused] when it has to be typed
     * ([notice] says why). [cipher] is the one the prompt unlocked.
     */
    @Synchronized fun release(cipher: Cipher, wallet: String): Release {
        // Turned off or reset while the prompt was up.
        if (!_enabled.value) return Release.Refused
        val secret = try {
            val sealed = checkNotNull(store.read(SEALED)) { "Nothing stored" }
            JSONObject(String(box.open(cipher, Base64.getDecoder().decode(sealed)), Charsets.UTF_8))
                // Another wallet's password (reset by a version that doesn't
                // know this entry) would only count as a wrong attempt here.
                .also { require(it.getString("wallet") == wallet) { "Another wallet" } }
        } catch (e: NotAuthenticatedException) {
            // Once can happen with a good key. Again, with no success in
            // between, is a phone where this doesn't work.
            if (store.read(REFUSED) != null) {
                turnOff(e)
            } else {
                store.write(mapOf(REFUSED to "1"))
                _notice.value = BiometricNotice.NOT_RECOGNIZED
            }
            return Release.Refused
        } catch (e: Exception) {
            turnOff(e)
            return Release.Refused
        }
        if (store.read(REFUSED) != null) store.write(mapOf(REFUSED to null))
        val age = now() - secret.getLong("enteredAt")
        val due = when {
            // A clock set back would stretch the 14 days.
            age < 0 -> BiometricNotice.CLOCK_SET_BACK
            age >= PASSWORD_INTERVAL_MS -> BiometricNotice.PASSWORD_DUE
            else -> null
        }
        _notice.value = due
        if (due != null) return Release.Refused
        return Release.Password(secret.getString("password"))
    }

    /**
     * The master password was just typed: start the 14 days over. Sealing
     * takes no prompt, and a key that changed biometrics invalidated stays
     * useless, so this never lets new ones in.
     */
    @Synchronized fun passwordTyped(password: String, wallet: String) {
        if (openingCipher() != null) {
            try {
                seal(password, wallet)
            } catch (e: Exception) {
                turnOff(e)
            }
        }
        // The reason has been read by now; Settings shows it until the next lock.
        if (!_enabled.value) store.write(mapOf(TURNED_OFF to null))
        if (_notice.value?.turnedOff != true) _notice.value = null
    }

    /** The prompt gave up after failed tries. No password attempt is counted. */
    @Synchronized fun notRecognized() {
        if (_enabled.value) _notice.value = BiometricNotice.NOT_RECOGNIZED
    }

    /** The wallet locked: only a reason that still stands shows on the lock screen. */
    @Synchronized fun locked() {
        _notice.value = storedReason()
    }

    private fun seal(password: String, wallet: String) {
        val secret = JSONObject()
            .put("password", password)
            .put("enteredAt", now())
            .put("wallet", wallet)
        val sealed = box.seal(secret.toString().toByteArray(Charsets.UTF_8))
        store.write(mapOf(SEALED to Base64.getEncoder().encodeToString(sealed), TURNED_OFF to null))
    }

    /** The key can't be used: delete it, and remember why until the next master password. */
    private fun turnOff(error: Exception) {
        val why = if (error is KeyInvalidatedException) BiometricNotice.CHANGED else BiometricNotice.FAILED
        _enabled.value = false
        _notice.value = why
        store.write(mapOf(SEALED to null, TURNED_OFF to why.name, REFUSED to null))
        try { box.deleteKey() } catch (_: Exception) {}
    }

    private fun storedReason(): BiometricNotice? =
        store.read(TURNED_OFF)?.let { name -> BiometricNotice.entries.firstOrNull { it.name == name } }

    companion object {
        /**
         * The master password can't be reset, and a backup or a new phone
         * needs it, so it is asked for at least this often.
         */
        const val PASSWORD_INTERVAL_MS = 14L * 24 * 60 * 60 * 1000

        const val SEALED = "biometric_unlock"
        const val TURNED_OFF = "biometric_unlock_off"
        const val REFUSED = "biometric_unlock_refused"

        /**
         * Why this phone can't unlock Byoky with biometrics, or null when it
         * can. [strong] and [weak] are `BiometricManager.canAuthenticate` for
         * strong and for any biometrics.
         */
        fun problem(strong: Int, weak: Int): String? = when (strong) {
            BiometricManager.BIOMETRIC_SUCCESS,
            // Older Android can't tell; making the key does.
            BiometricManager.BIOMETRIC_STATUS_UNKNOWN,
            -> null
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ->
                if (weak == BiometricManager.BIOMETRIC_SUCCESS) WEAK_ONLY else "Add a fingerprint in the phone's settings first."
            BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> "This needs a security update of your phone first."
            BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> "The fingerprint sensor isn't available right now."
            else -> if (weak == BiometricManager.BIOMETRIC_SUCCESS) WEAK_ONLY else "This phone has no fingerprint sensor or other secure biometrics."
        }

        private const val WEAK_ONLY = "Android rates this phone's face unlock as weak, so it can't protect your keys. A fingerprint can."
    }
}
