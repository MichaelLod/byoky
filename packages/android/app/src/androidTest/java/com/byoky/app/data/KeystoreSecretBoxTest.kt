package com.byoky.app.data

import android.os.Build
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.byoky.app.testing.Fingerprints
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyStore
import java.security.PrivateKey

/**
 * The real Keystore key behind fingerprint unlock: it opens nothing without
 * the prompt. (With the prompt: BiometricUnlockEmulatorTest.)
 */
@RunWith(AndroidJUnit4::class)
class KeystoreSecretBoxTest {
    private val alias = "byoky_test_secret_box"
    private val box = KeystoreSecretBox(alias)
    private val secret = "a master password that is quite a bit longer than usual ".repeat(8).toByteArray()
    private val keyStore: KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    @Before
    fun setup() {
        Fingerprints.assumeEnrolled()
        box.createKey()
    }

    @After
    fun tearDown() = box.deleteKey()

    @Test
    fun openingWithoutThePromptFails() {
        // Sealing works without one, more than once.
        box.seal(secret)
        val sealed = box.seal(secret)

        val cipher = box.openingCipher()
        val error = assertThrows(GeneralSecurityException::class.java) { box.open(cipher, sealed) }

        val chain = generateSequence<Throwable>(error) { it.cause }.joinToString(" / ")
        assertTrue(chain, chain.contains("not authenticated", ignoreCase = true))
    }

    @Test
    fun theKeyTakesStrongBiometricsForEveryUse() {
        val key = keyStore.getKey(alias, null) as PrivateKey
        assertEquals("the key can be taken out of the Keystore", null, key.encoded)
        val info = KeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java)
        assertTrue(info.isUserAuthenticationRequired)
        assertTrue("survives a new fingerprint", info.isInvalidatedByBiometricEnrollment)
        assertEquals(KeyProperties.PURPOSE_DECRYPT, info.purposes)
        assertTrue("usable for a while after the prompt", info.userAuthenticationValidityDurationSeconds <= 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            assertEquals("the screen lock opens it too", KeyProperties.AUTH_BIOMETRIC_STRONG, info.userAuthenticationType)
        }
    }

    @Test
    fun creatingAKeyReplacesTheOldOne() {
        val before = keyStore.getCertificate(alias).publicKey.encoded
        box.createKey()
        assertFalse(before.contentEquals(keyStore.getCertificate(alias).publicKey.encoded))
    }

    @Test
    fun deletingLeavesNoKey() {
        box.deleteKey()
        assertFalse(keyStore.containsAlias(alias))
        assertThrows(IllegalStateException::class.java) { box.seal(secret) }
        assertThrows(IllegalStateException::class.java) { box.openingCipher() }
        box.deleteKey()
    }

    @Test
    fun aSealedSecretThatIsTooShortIsRefused() {
        assertThrows(IllegalArgumentException::class.java) { box.open(box.openingCipher(), ByteArray(200)) }
    }
}
