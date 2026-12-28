package com.byoky.app.data

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.ByokyApp
import com.byoky.app.MainActivity
import com.byoky.app.testing.Fingerprints
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyStore

/**
 * Fingerprint unlock in the app itself, with the system's prompt, the real
 * Keystore key and simulated fingers: turned on in Settings, then the lock
 * screen with the enrolled finger, with another one, and after a new
 * fingerprint was added to the phone.
 */
@RunWith(AndroidJUnit4::class)
class BiometricUnlockEmulatorTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val password = "BiometricUnlockEmulatorTest!long"
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val wallet: WalletStore by lazy {
        (instrumentation.targetContext.applicationContext as ByokyApp).walletStore!!
    }

    @Before
    fun setup() {
        Fingerprints.assumeEnrolled()
        instrumentation.runOnMainSync { wallet.resetWallet() }
        runBlocking { wallet.createPassword(password) }
    }

    @After
    fun tearDown() {
        instrumentation.runOnMainSync { wallet.resetWallet() }
    }

    private val switch = isToggleable() and hasText("Unlock with fingerprint or face")
    private val useFingerprint = hasContentDescription("Use fingerprint or face")
    private fun field(label: String) = hasSetTextAction() and hasContentDescription(label)

    private fun waitFor(what: String, timeout: Long = 10_000, condition: () -> Boolean) {
        val end = System.currentTimeMillis() + timeout
        while (!condition()) {
            assertTrue("waited for $what; notice: ${wallet.biometricNotice.value}", System.currentTimeMillis() < end)
            compose.waitForIdle()
            Thread.sleep(50)
        }
    }

    /** Settings: the switch, then the password. */
    private fun turnOn(password: String) {
        compose.onNodeWithContentDescription("Settings").performClick()
        compose.onNode(switch).performScrollTo().assertIsOff().performClick()
        compose.onNode(field("Wallet password")).performTextInput(password)
        compose.onNodeWithContentDescription("Turn on").performClick()
    }

    private fun turnOnAndLock() {
        turnOn(password)
        waitFor("the switch", 30_000) { wallet.biometricUnlock.value }
        compose.waitForIdle()
        compose.onNode(switch).assertIsOn()
        instrumentation.runOnMainSync { wallet.lock() }
        compose.waitUntil(10_000) { compose.onAllNodes(useFingerprint).fetchSemanticsNodes().isNotEmpty() }
    }

    /**
     * Presses the button until the prompt is up, which takes the focus from
     * the app's window. The lock screen comes up while the keyboard slides
     * away, still over the button: a tap then is lost, and the Back meant for
     * the prompt closes the app.
     */
    private fun openPrompt() = waitFor("the prompt", 30_000) {
        val button = compose.onNode(useFingerprint and isEnabled())
        if (button.isDisplayed()) button.performClick()
        val end = System.currentTimeMillis() + 2_000
        while (compose.activity.hasWindowFocus() && System.currentTimeMillis() < end) Thread.sleep(50)
        !compose.activity.hasWindowFocus()
    }

    /** Touches until [condition]: one before the prompt is up is lost. */
    private fun touchUntil(finger: Int, what: String, condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 30_000
        while (!condition()) {
            assertTrue("touched for $what; notice: ${wallet.biometricNotice.value}", System.currentTimeMillis() < end)
            Fingerprints.touch(finger)
            val next = System.currentTimeMillis() + 2_500
            while (!condition() && System.currentTimeMillis() < next) Thread.sleep(50)
        }
    }

    @Test
    fun theEnrolledFingerUnlocks() {
        turnOnAndLock()
        // Locked by hand: the prompt waits for the button.
        Fingerprints.touch(Fingerprints.ENROLLED)
        Thread.sleep(2_000)
        assertEquals(WalletStatus.LOCKED, wallet.status.value)

        openPrompt()
        touchUntil(Fingerprints.ENROLLED, "the unlock") { wallet.isUnlocked }
        // The recovered password is the real one: it encrypts and decrypts.
        runBlocking { wallet.addCredential("openai", "Work", "sk-biometric-emulator-test") }
        assertEquals("sk-biometric-emulator-test", wallet.decryptKey(wallet.credentials.value.single()))
    }

    @Test
    fun anotherFingerOpensNothingAndThePasswordStillWorks() {
        turnOnAndLock()
        openPrompt()
        Fingerprints.touch(Fingerprints.NOT_ENROLLED)
        Thread.sleep(1_500)
        Fingerprints.leavePrompt()
        // The button is back once the prompt is gone.
        compose.waitUntil(10_000) { compose.onAllNodes(useFingerprint and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        assertEquals("cancelling needs no explanation", null, wallet.biometricNotice.value)
        assertEquals(WalletStatus.LOCKED, wallet.status.value)

        assertEquals("a fingerprint counted as a password attempt", 0, attempts())
        assertTrue("a wrong finger turned it off", wallet.biometricUnlock.value)
        compose.onNode(field("Master password")).performScrollTo().performTextInput(password)
        compose.onNode(field("Master password")).performImeAction()
        waitFor("the unlock") { wallet.isUnlocked }

        // The right finger still works. It also clears the phone's own count
        // of wrong ones: at the fifth in a row Android 16 locks the phone.
        instrumentation.runOnMainSync { wallet.lock() }
        openPrompt()
        touchUntil(Fingerprints.ENROLLED, "the unlock") { wallet.isUnlocked }
    }

    @Test
    fun aWrongPasswordLeavesItOff() {
        turnOn("not the password")
        compose.waitUntil(10_000) { compose.onAllNodes(hasText("Wrong wallet password")).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(wallet.biometricUnlock.value)
        assertFalse(keyStore().containsAlias(KeystoreSecretBox.ALIAS))
        assertEquals("not counted towards the lockout", 1, attempts())
    }

    /** Someone who knows the phone's PIN adds their own finger: it doesn't open the wallet. */
    @Test
    fun aNewFingerprintTurnsItOff() {
        turnOnAndLock()
        Fingerprints.enroll(2)
        // What the lock screen looks at when it comes back.
        waitFor("the key to be invalidated", 90_000) {
            Thread.sleep(1_000)
            runBlocking { wallet.refreshBiometrics() }
            !wallet.biometricUnlock.value
        }
        assertEquals(BiometricNotice.CHANGED, wallet.biometricNotice.value)
        assertFalse(keyStore().containsAlias(KeystoreSecretBox.ALIAS))
        assertEquals(null, runBlocking { wallet.biometricCipher() })

        assertEquals(UnlockResult.Success, runBlocking { wallet.unlock(password) })
        assertFalse("the password alone turned it on again", wallet.biometricUnlock.value)
        assertEquals(UnlockResult.Success, runBlocking { wallet.enableBiometricUnlock(password) })
        assertTrue(wallet.biometricUnlock.value)
    }

    @Test
    fun resetDeletesTheKey() {
        turnOnAndLock()
        assertTrue(keyStore().containsAlias(KeystoreSecretBox.ALIAS))
        instrumentation.runOnMainSync { wallet.resetWallet() }
        assertFalse(wallet.biometricUnlock.value)
        assertFalse(keyStore().containsAlias(KeystoreSecretBox.ALIAS))
        runBlocking { wallet.createPassword("another password entirely 7") }
        instrumentation.runOnMainSync { wallet.lock() }
        assertEquals(null, runBlocking { wallet.biometricCipher() })
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun attempts() = instrumentation.targetContext
        .getSharedPreferences(VaultPrefs.PLAIN_STATE_FILE, 0).getInt(UnlockThrottle.ATTEMPTS, 0)
}
