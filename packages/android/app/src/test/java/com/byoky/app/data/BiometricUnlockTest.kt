package com.byoky.app.data

import androidx.biometric.BiometricManager
import com.byoky.app.data.BiometricUnlock.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.GeneralSecurityException
import javax.crypto.Cipher

class BiometricUnlockTest {

    private val password = "correct horse battery staple 42"
    private val wallet = "wallet-1"
    private val day = 24L * 60 * 60 * 1000

    private var clock = 1_800_000_000_000L
    private val stored = mutableMapOf<String, String>()
    private val box = FakeBox()

    private val store = object : BiometricUnlock.Store {
        override fun read(key: String) = stored[key]
        override fun write(values: Map<String, String?>) =
            values.forEach { (key, value) -> if (value == null) stored.remove(key) else stored[key] = value }
    }

    /** The app started again: the same storage, nothing in memory. */
    private fun relaunched() = BiometricUnlock(store, box) { clock }

    private val biometric = relaunched()

    /** Like the Keystore's: the key dies with the biometrics it was made for. */
    private class FakeBox : BiometricUnlock.SecretBox {
        var enrolled = 1
        var key: Int? = null
        var createError: Exception? = null
        var sealError: Exception? = null
        var useError: Exception? = null
        var whileCreating: () -> Unit = {}

        override fun createKey() {
            createError?.let { throw it }
            whileCreating()
            key = enrolled
        }

        override fun seal(secret: ByteArray): ByteArray {
            sealError?.let { throw it }
            checkNotNull(key) { "No key" }
            return secret.reversedArray()
        }

        override fun openingCipher(): Cipher {
            useError?.let { throw it }
            if (checkNotNull(key) { "No key" } != enrolled) throw BiometricUnlock.KeyInvalidatedException()
            return Cipher.getInstance("AES/GCM/NoPadding")
        }

        override fun open(cipher: Cipher, sealed: ByteArray): ByteArray {
            useError?.let { throw it }
            return sealed.reversedArray()
        }

        override fun deleteKey() { key = null }
    }

    /** What the lock screen does when the prompt succeeds. */
    private fun BiometricUnlock.unlock(wallet: String = this@BiometricUnlockTest.wallet): String? =
        openingCipher()?.let { (release(it, wallet) as? Release.Password)?.value }

    private fun assertNothingStored() {
        assertTrue("left: ${stored.keys}", stored.isEmpty())
        assertNull("the key is left", box.key)
    }

    // On and off

    @Test
    fun offUntilTheUserTurnsItOn() {
        assertFalse(biometric.enabled.value)
        assertNull(biometric.openingCipher())
        assertNull(biometric.notice.value)
        // Typing the password for something else doesn't turn it on.
        biometric.passwordTyped(password, wallet)
        assertFalse(biometric.enabled.value)
        assertNothingStored()
    }

    @Test
    fun releasesThePasswordOnceOnAlsoAfterARelaunch() {
        biometric.enable(password, wallet)
        assertTrue(biometric.enabled.value)
        assertEquals(password, biometric.unlock())
        assertTrue(relaunched().enabled.value)
        assertEquals(password, relaunched().unlock())
    }

    @Test
    fun staysOffWhenTheKeystoreRefuses() {
        box.createError = GeneralSecurityException("no biometrics enrolled")
        assertThrows(GeneralSecurityException::class.java) { biometric.enable(password, wallet) }
        assertFalse(biometric.enabled.value)
        assertNothingStored()

        box.createError = null
        box.sealError = GeneralSecurityException("broken")
        assertThrows(GeneralSecurityException::class.java) { biometric.enable(password, wallet) }
        assertFalse(biometric.enabled.value)
        assertNothingStored()
    }

    @Test
    fun forgetDeletesEverything() {
        biometric.enable(password, wallet)
        biometric.forget()
        assertFalse(biometric.enabled.value)
        assertNothingStored()
        assertNull(relaunched().unlock())
    }

    /** The wallet was reset while a slow phone was still making the key. */
    @Test
    fun aResetWhileTheKeyIsMadeWins() {
        box.whileCreating = { biometric.forget() }
        assertThrows(IllegalStateException::class.java) { biometric.enable(password, wallet) }
        assertFalse(biometric.enabled.value)
        assertNothingStored()
    }

    @Test
    fun aResetDuringThePromptWins() {
        biometric.enable(password, wallet)
        val cipher = biometric.openingCipher()!!
        biometric.forget()
        assertEquals(Release.Refused, biometric.release(cipher, wallet))
        assertNull(biometric.notice.value)
    }

    /** A sealed password that outlived its wallet is never tried on another. */
    @Test
    fun anotherWalletsPasswordIsRefused() {
        biometric.enable(password, wallet)
        assertNull(biometric.unlock(wallet = "wallet-2"))
        assertFalse(biometric.enabled.value)
        assertNull(stored[BiometricUnlock.SEALED])
        assertNull(box.key)
    }

    // The password every 14 days

    @Test
    fun thePasswordIsDueAfterFourteenDays() {
        biometric.enable(password, wallet)
        clock += 14 * day - 1
        assertEquals(password, biometric.unlock())

        // That unlock didn't start the time over.
        clock += 1
        assertNull(biometric.unlock())
        assertEquals(BiometricNotice.PASSWORD_DUE, biometric.notice.value)
        assertTrue("still on", biometric.enabled.value)

        // Typing the password does.
        biometric.passwordTyped(password, wallet)
        assertNull(biometric.notice.value)
        clock += 14 * day - 1
        assertEquals(password, biometric.unlock())
    }

    @Test
    fun aClockSetBackAsksForThePassword() {
        biometric.enable(password, wallet)
        clock -= 1
        assertNull(biometric.unlock())
        assertEquals(BiometricNotice.CLOCK_SET_BACK, biometric.notice.value)
        assertTrue(biometric.enabled.value)
        biometric.passwordTyped(password, wallet)
        assertEquals(password, biometric.unlock())
    }

    // Changed biometrics and broken hardware

    @Test
    fun changedBiometricsTurnItOffUntilTheUserTurnsItOnAgain() {
        biometric.enable(password, wallet)
        box.enrolled = 2

        assertNull(biometric.openingCipher())
        assertFalse(biometric.enabled.value)
        assertEquals(BiometricNotice.CHANGED, biometric.notice.value)
        assertNull("the password is still sealed", stored[BiometricUnlock.SEALED])
        assertNull(box.key)
        // The reason outlives a restart.
        assertEquals(BiometricNotice.CHANGED, relaunched().notice.value)

        // The password alone doesn't bring it back; it ends the notice.
        biometric.passwordTyped(password, wallet)
        assertFalse(biometric.enabled.value)
        assertEquals("Settings says why", BiometricNotice.CHANGED, biometric.notice.value)
        biometric.locked()
        assertNull(biometric.notice.value)
        assertNull(relaunched().notice.value)

        biometric.enable(password, wallet)
        assertEquals(password, biometric.unlock())
    }

    @Test
    fun typingThePasswordNoticesTheChangeToo() {
        biometric.enable(password, wallet)
        box.enrolled = 2
        biometric.passwordTyped(password, wallet)
        assertFalse(biometric.enabled.value)
        assertEquals(BiometricNotice.CHANGED, biometric.notice.value)
        assertNothingStored()
    }

    @Test
    fun anyKeystoreErrorTurnsItOff() {
        // Before the prompt.
        biometric.enable(password, wallet)
        box.useError = java.security.ProviderException("Keystore operation failed")
        assertNull(biometric.openingCipher())
        assertFalse(biometric.enabled.value)
        assertEquals(BiometricNotice.FAILED, biometric.notice.value)
        assertNull(box.key)

        // After it.
        box.useError = null
        biometric.enable(password, wallet)
        val cipher = biometric.openingCipher()!!
        box.useError = GeneralSecurityException("not unlocked")
        assertEquals(Release.Refused, biometric.release(cipher, wallet))
        assertFalse(biometric.enabled.value)
        assertEquals(BiometricNotice.FAILED, biometric.notice.value)
        assertNull(stored[BiometricUnlock.SEALED])

        // While renewing the time.
        box.useError = null
        biometric.enable(password, wallet)
        box.sealError = GeneralSecurityException("broken")
        biometric.passwordTyped(password, wallet)
        assertFalse(biometric.enabled.value)
        assertNothingStored()
    }

    /**
     * The key refused although the prompt succeeded, as after a detour over
     * the phone's PIN: the password this time, and off when it goes on.
     */
    @Test
    fun oneRefusalAfterThePromptIsForgivenTwoTurnItOff() {
        val refused = BiometricUnlock.NotAuthenticatedException(GeneralSecurityException())
        fun BiometricUnlock.unlockRefused() {
            val cipher = openingCipher()!!
            box.useError = refused
            assertEquals(Release.Refused, release(cipher, wallet))
            box.useError = null
        }
        biometric.enable(password, wallet)
        biometric.unlockRefused()
        assertTrue("one refusal turned it off", biometric.enabled.value)
        assertEquals(BiometricNotice.NOT_RECOGNIZED, biometric.notice.value)
        biometric.passwordTyped(password, wallet)
        assertNull(biometric.notice.value)

        // A success in between starts over.
        assertEquals(password, biometric.unlock())
        biometric.unlockRefused()
        assertTrue(biometric.enabled.value)

        // The password doesn't, nor does a restart: broken hardware stays broken.
        biometric.passwordTyped(password, wallet)
        val again = relaunched()
        again.unlockRefused()
        assertFalse(again.enabled.value)
        assertEquals(BiometricNotice.FAILED, again.notice.value)
        again.passwordTyped(password, wallet)
        assertNothingStored()
    }

    @Test
    fun aDamagedEntryTurnsItOff() {
        for (damaged in listOf("", "not base64!", "bm90IGpzb24=")) {
            biometric.enable(password, wallet)
            stored[BiometricUnlock.SEALED] = damaged
            assertNull(biometric.unlock())
            assertFalse(biometric.enabled.value)
            assertEquals(BiometricNotice.FAILED, biometric.notice.value)
        }
    }

    // A prompt that didn't work out

    @Test
    fun aFailedPromptLeavesItOn() {
        biometric.enable(password, wallet)
        biometric.notRecognized()
        assertEquals(BiometricNotice.NOT_RECOGNIZED, biometric.notice.value)
        assertTrue(biometric.enabled.value)
        // The notice is for this visit to the lock screen.
        biometric.passwordTyped(password, wallet)
        assertNull(biometric.notice.value)
        assertEquals(password, biometric.unlock())
    }

    // Which phones can use it

    @Test
    fun onlyStrongBiometricsWillDo() {
        val ok = BiometricManager.BIOMETRIC_SUCCESS
        val none = BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
        val noHardware = BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
        assertNull(BiometricUnlock.problem(strong = ok, weak = ok))
        assertNull(BiometricUnlock.problem(strong = BiometricManager.BIOMETRIC_STATUS_UNKNOWN, weak = ok))
        val weakOnly = BiometricUnlock.problem(strong = noHardware, weak = ok)
        assertTrue(weakOnly, weakOnly!!.contains("weak"))
        assertEquals("a weak face next to an unused sensor", weakOnly, BiometricUnlock.problem(strong = none, weak = ok))
        assertTrue(BiometricUnlock.problem(strong = none, weak = none)!!.contains("settings"))
        assertNotNull(BiometricUnlock.problem(strong = noHardware, weak = noHardware))
        assertNotNull(BiometricUnlock.problem(strong = BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE, weak = ok))
        assertNotNull(BiometricUnlock.problem(strong = BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED, weak = ok))
    }
}
