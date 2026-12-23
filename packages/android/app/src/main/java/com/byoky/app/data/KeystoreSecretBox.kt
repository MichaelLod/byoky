package com.byoky.app.data

import android.os.Build
import android.security.KeyStoreException
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/**
 * Seals a secret that only a biometric prompt can open again: an RSA key
 * pair in the Android Keystore whose private half never leaves the secure
 * hardware, needs strong biometrics for every single use, and is destroyed
 * when a fingerprint or face is added (or the last one removed).
 *
 * A key pair rather than one AES key, so that sealing takes no prompt: the
 * time of the last password entry sits inside the sealed secret and is
 * renewed whenever the user types the password. The secret itself is
 * AES-256-GCM encrypted under a fresh key, which RSA-OAEP wraps, as RSA
 * alone holds only 190 bytes.
 */
class KeystoreSecretBox(private val alias: String = ALIAS) : BiometricUnlock.SecretBox {

    override fun createKey() {
        deleteKey()
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(RSA_BITS)
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // 0 seconds: for one operation only.
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        } else {
            @Suppress("DEPRECATION")
            spec.setUserAuthenticationValidityDurationSeconds(-1)
        }
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, PROVIDER).run {
            initialize(spec.build())
            generateKeyPair()
        }
    }

    override fun seal(secret: ByteArray): ByteArray {
        val certificate = keyStore().getCertificate(alias) ?: throw IllegalStateException("No key")
        // As a plain public key: the Keystore's own object would ask for
        // authentication here too.
        val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(certificate.publicKey.encoded))
        val dataKey = KeyGenerator.getInstance("AES").run {
            init(256)
            generateKey()
        }
        val wrappedKey = Cipher.getInstance(RSA).run {
            init(Cipher.ENCRYPT_MODE, publicKey, OAEP)
            doFinal(dataKey.encoded)
        }
        val cipher = Cipher.getInstance(AES)
        cipher.init(Cipher.ENCRYPT_MODE, dataKey)
        return wrappedKey + cipher.iv + cipher.doFinal(secret)
    }

    override fun openingCipher(): Cipher = try {
        val key = keyStore().getKey(alias, null) as? PrivateKey ?: throw IllegalStateException("No key")
        Cipher.getInstance(RSA).apply { init(Cipher.DECRYPT_MODE, key, OAEP) }
    } catch (e: KeyPermanentlyInvalidatedException) {
        throw BiometricUnlock.KeyInvalidatedException(e)
    }

    override fun open(cipher: Cipher, sealed: ByteArray): ByteArray {
        require(sealed.size > WRAPPED_BYTES + IV_BYTES) { "Invalid sealed secret" }
        val dataKey = try {
            cipher.doFinal(sealed, 0, WRAPPED_BYTES)
        } catch (e: GeneralSecurityException) {
            throw if (isNotAuthenticated(e)) BiometricUnlock.NotAuthenticatedException(e) else e
        }
        try {
            return Cipher.getInstance(AES).run {
                init(
                    Cipher.DECRYPT_MODE,
                    SecretKeySpec(dataKey, "AES"),
                    GCMParameterSpec(128, sealed, WRAPPED_BYTES, IV_BYTES),
                )
                doFinal(sealed, WRAPPED_BYTES + IV_BYTES, sealed.size - WRAPPED_BYTES - IV_BYTES)
            }
        } finally {
            dataKey.fill(0)
        }
    }

    private fun isNotAuthenticated(error: Throwable): Boolean = generateSequence(error) { it.cause }.take(16).any {
        it is UserNotAuthenticatedException ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && it is KeyStoreException &&
                it.numericErrorCode == KeyStoreException.ERROR_USER_AUTHENTICATION_REQUIRED) ||
            // The class above is hidden before Android 13; its message was the same.
            it.message.orEmpty().contains("user not authenticated", ignoreCase = true)
    }

    override fun deleteKey() = keyStore().deleteEntry(alias)

    private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    companion object {
        const val ALIAS = "byoky_biometric_unlock"

        private const val PROVIDER = "AndroidKeyStore"
        private const val RSA = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
        private const val AES = "AES/GCM/NoPadding"
        private const val RSA_BITS = 2048
        private const val WRAPPED_BYTES = RSA_BITS / 8
        private const val IV_BYTES = 12

        /** Spelled out: the Keystore uses SHA-1 inside MGF1, other providers SHA-256. */
        private val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
    }
}
