package com.byoky.app.ui.components

import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import javax.crypto.Cipher
import kotlin.coroutines.resume

sealed class BiometricResult {
    /** [cipher] works now, once. */
    class Unlocked(val cipher: Cipher) : BiometricResult()
    /** The user cancelled or chose the password, or the system took the prompt away. */
    data object Cancelled : BiometricResult()
    /** The system gave up after too many failed tries. */
    data object NotRecognized : BiometricResult()
}

/**
 * Shows the system's prompt, for strong biometrics only, and returns
 * [cipher] unlocked. The prompt stays up through single failed tries; its
 * own button leads to the password.
 */
suspend fun FragmentActivity.showBiometricPrompt(cipher: Cipher): BiometricResult =
    withContext(Dispatchers.Main) { prompt(cipher) }

private suspend fun FragmentActivity.prompt(cipher: Cipher): BiometricResult = suspendCancellableCoroutine { continuation ->
    fun finish(result: BiometricResult) {
        if (continuation.isActive) continuation.resume(result)
    }
    val prompt = BiometricPrompt(
        this,
        ContextCompat.getMainExecutor(this),
        object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                val unlocked = result.cryptoObject?.cipher
                finish(if (unlocked != null) BiometricResult.Unlocked(unlocked) else BiometricResult.Cancelled)
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                finish(
                    when (errorCode) {
                        BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> BiometricResult.NotRecognized
                        else -> BiometricResult.Cancelled
                    },
                )
            }
        },
    )
    prompt.authenticate(
        BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock your wallet")
            .setNegativeButtonText("Use password")
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            // Face unlock would otherwise need a tap to confirm on top.
            .setConfirmationRequired(false)
            .build(),
        BiometricPrompt.CryptoObject(cipher),
    )
    continuation.invokeOnCancellation { prompt.cancelAuthentication() }
}
