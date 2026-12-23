package com.byoky.app.testing

import com.byoky.app.data.BiometricUnlock
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** Seals with a key anybody can use, for tests about what comes after the prompt. */
class FakeSecretBox : BiometricUnlock.SecretBox {
    private var key: SecretKey? = null

    override fun createKey() {
        key = KeyGenerator.getInstance("AES").generateKey()
    }

    override fun seal(secret: ByteArray): ByteArray =
        Cipher.getInstance("AES/ECB/PKCS5Padding").run { init(Cipher.ENCRYPT_MODE, key); doFinal(secret) }

    /** As if the prompt had unlocked it already. */
    override fun openingCipher(): Cipher = Cipher.getInstance("AES/ECB/PKCS5Padding").apply { init(Cipher.DECRYPT_MODE, key) }

    override fun open(cipher: Cipher, sealed: ByteArray): ByteArray = cipher.doFinal(sealed)

    override fun deleteKey() {
        key = null
    }
}
