package com.byoky.app.testing

import android.util.Log
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue

/**
 * The emulator's fingerprint sensor. Only the host can touch it, so tests
 * ask for that in the log, and scripts/android-fingerprint.sh (which also
 * enrolls finger 1 first) does it.
 */
object Fingerprints {
    private const val TAG = "ByokyFinger"

    /** Enrolled by the script. */
    const val ENROLLED = 1
    const val NOT_ENROLLED = 9

    /**
     * Skips the test on a device without an enrolled fingerprint. With the
     * argument `fingerprint=required`, as scripts/android-emulator-tests.sh
     * passes, that is a failure instead.
     */
    fun assumeEnrolled() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val enrolled = BiometricManager.from(context).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
        if (InstrumentationRegistry.getArguments().getString("fingerprint") == "required") {
            assertTrue("no fingerprint is enrolled", enrolled)
        }
        assumeTrue("needs an enrolled fingerprint: scripts/android-fingerprint.sh enroll", enrolled)
    }

    fun touch(finger: Int) {
        Log.i(TAG, "touch $finger")
    }

    /**
     * Presses Back, which leaves the prompt like its "Use password". Not
     * through UiAutomation: the script's walk through the settings needs
     * the only connection to it.
     */
    fun leavePrompt() {
        Log.i(TAG, "back")
    }

    /** Adds another finger in the phone's settings. Takes about 20 seconds; the caller waits for the effect. */
    fun enroll(finger: Int) {
        Log.i(TAG, "enroll $finger")
    }
}
