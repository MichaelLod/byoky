package com.byoky.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.testing.FakeSecretBox
import com.byoky.app.testing.Fingerprints
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyPairGenerator
import java.security.KeyStore

/**
 * VaultKeystoreFaultTest's biometric cases: whatever goes wrong with the key
 * behind fingerprint unlock turns that off and leaves the password, and the
 * wallet itself untouched. (A key invalidated by a new fingerprint:
 * BiometricUnlockEmulatorTest.)
 */
@RunWith(AndroidJUnit4::class)
class BiometricKeystoreFaultTest {
    private lateinit var context: Context
    private val password = "BiometricKeystoreFaultTest!long"
    private val keyStore: KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState()
    }

    @After
    fun tearDown() = clearWalletState()

    /** A locked wallet with fingerprint unlock on, opened again with the real Keystore. */
    private fun lockedWallet(box: BiometricUnlock.SecretBox): WalletStore {
        val wallet = WalletStore(context, box)
        runBlocking {
            wallet.createPassword(password)
            wallet.addCredential("openai", "Work", "sk-biometric-fault-test")
            assertEquals(UnlockResult.Success, wallet.enableBiometricUnlock(password))
        }
        wallet.lock()
        assertTrue(wallet.awaitLaunchCleanup())
        return WalletStore(context).also { assertTrue(it.biometricUnlock.value) }
    }

    private fun assertTurnedOffButThePasswordWorks(wallet: WalletStore) = runBlocking {
        assertNull(wallet.biometricCipher())
        assertFalse(wallet.biometricUnlock.value)
        assertEquals(BiometricNotice.FAILED, wallet.biometricNotice.value)
        assertFalse("the key is left", keyStore.containsAlias(KeystoreSecretBox.ALIAS))
        assertEquals("the reason is lost on a restart", BiometricNotice.FAILED, WalletStore(context).biometricNotice.value)

        assertEquals(UnlockResult.Success, wallet.unlock(password))
        assertEquals("sk-biometric-fault-test", wallet.decryptKey(wallet.credentials.value.single()))
        assertFalse(wallet.biometricUnlock.value)
    }

    /** The Keystore lost the key, as some phones do after an update. */
    @Test
    fun aMissingKeyTurnsItOff() = assertTurnedOffButThePasswordWorks(lockedWallet(FakeSecretBox()))

    /** Same alias, a key the Keystore refuses to decrypt with. */
    @Test
    fun anUnusableKeyTurnsItOff() {
        val wallet = lockedWallet(FakeSecretBox())
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").run {
            initialize(
                KeyGenParameterSpec.Builder(KeystoreSecretBox.ALIAS, KeyProperties.PURPOSE_SIGN)
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                    .build(),
            )
            generateKeyPair()
        }
        assertTurnedOffButThePasswordWorks(wallet)
    }

    /**
     * The real key, never unlocked by the prompt: it opens nothing. Once
     * costs a password, as that also happens to a good key; twice in a row
     * turns it off.
     */
    @Test
    fun aKeyThatWasNotUnlockedOpensNothingAndTurnsItOffTheSecondTime() {
        Fingerprints.assumeEnrolled()
        val wallet = lockedWallet(KeystoreSecretBox())
        runBlocking {
            assertNull(wallet.unlockWithBiometrics(wallet.biometricCipher()!!))
            assertEquals(WalletStatus.LOCKED, wallet.status.value)
            assertTrue(wallet.biometricUnlock.value)
            assertEquals(BiometricNotice.NOT_RECOGNIZED, wallet.biometricNotice.value)

            assertNull(wallet.unlockWithBiometrics(wallet.biometricCipher()!!))
            assertEquals(WalletStatus.LOCKED, wallet.status.value)
        }
        assertTurnedOffButThePasswordWorks(wallet)
    }

    @Test
    fun resetDeletesTheKeyAndTheSealedPassword() {
        Fingerprints.assumeEnrolled()
        val wallet = lockedWallet(KeystoreSecretBox())
        assertTrue(keyStore.containsAlias(KeystoreSecretBox.ALIAS))

        InstrumentationRegistry.getInstrumentation().runOnMainSync { wallet.resetWallet() }

        assertFalse(wallet.biometricUnlock.value)
        assertFalse("the key is left", keyStore.containsAlias(KeystoreSecretBox.ALIAS))
        assertNothingSealed()
        runBlocking { wallet.createPassword("another password entirely 7") }
        wallet.lock()
        assertFalse(WalletStore(context).biometricUnlock.value)
        assertNull(runBlocking { wallet.biometricCipher() })
    }

    @Test
    fun turningItOffDeletesTheKeyAndTheSealedPassword() {
        Fingerprints.assumeEnrolled()
        val wallet = lockedWallet(KeystoreSecretBox())
        runBlocking { wallet.disableBiometricUnlock() }
        assertFalse(wallet.biometricUnlock.value)
        assertFalse(keyStore.containsAlias(KeystoreSecretBox.ALIAS))
        assertNothingSealed()
    }

    /** A vault set aside takes the fingerprint key along: its sealed password was in there. */
    @Test
    fun startingFreshDeletesTheKey() {
        Fingerprints.assumeEnrolled()
        lockedWallet(KeystoreSecretBox())
        VaultPrefs.startFresh(context)
        assertFalse(keyStore.containsAlias(KeystoreSecretBox.ALIAS))
        assertFalse(WalletStore(context).biometricUnlock.value)
    }

    private fun assertNothingSealed() {
        val vault = VaultPrefs.open(context).prefs
        assertFalse(vault.contains(BiometricUnlock.SEALED))
        assertFalse(vault.contains(BiometricUnlock.TURNED_OFF))
    }

    private fun clearWalletState() {
        context.getSharedPreferences(VaultPrefs.PLAIN_STATE_FILE, Context.MODE_PRIVATE).edit().clear().commit()
        context.deleteSharedPreferences(VaultPrefs.FILE)
        try { keyStore.deleteEntry(KeystoreSecretBox.ALIAS) } catch (_: Exception) {}
    }
}
