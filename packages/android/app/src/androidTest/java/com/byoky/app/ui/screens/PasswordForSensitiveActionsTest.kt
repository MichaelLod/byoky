package com.byoky.app.ui.screens

import android.content.Context
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.AutoLockTime
import com.byoky.app.data.UnlockResult
import com.byoky.app.data.VaultPrefs
import com.byoky.app.data.WalletStore
import com.byoky.app.testing.FakeSecretBox
import com.byoky.app.ui.theme.ByokyTheme
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Unlocked with a fingerprint, the wallet still wants the master password
 * for an export, for another address of a key and for a longer auto-lock
 * time. The auto-lock setting itself is covered here too.
 */
@RunWith(AndroidJUnit4::class)
class PasswordForSensitiveActionsTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var context: Context
    private lateinit var wallet: WalletStore
    private val password = "PasswordForSensitiveActions!long"
    private val azure = "https://contoso.openai.azure.com"

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState()
        wallet = WalletStore(context, FakeSecretBox())
        runBlocking {
            wallet.createPassword(password)
            wallet.addCredential("azure_openai", "Azure", "azure-sensitive-actions-test", baseUrl = azure)
            assertEquals(UnlockResult.Success, wallet.enableBiometricUnlock(password))
            wallet.lock()
            assertEquals(UnlockResult.Success, wallet.unlockWithBiometrics(wallet.biometricCipher()!!))
        }
        assertTrue(wallet.isUnlocked)
    }

    @After
    fun tearDown() {
        wallet.lock()
        clearWalletState()
    }

    private fun field(label: String) = hasSetTextAction() and hasContentDescription(label)

    private fun waitForText(text: String) =
        compose.waitUntil(20_000) { compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty() }

    @Test
    fun exportTakesThePassword() {
        val exports = mutableListOf<String>()
        compose.setContent {
            ByokyTheme { ExportPasswordDialog(wallet, onDismiss = {}, onConfirm = { exports += it }) }
        }
        val exportPassword = "Export-Passw0rd-42"
        for (label in listOf("Export password", "Confirm password")) {
            compose.onNode(field(label)).performScrollTo().performTextInput(exportPassword)
        }
        // Nothing to press without the wallet password.
        compose.onNodeWithContentDescription("Choose location").assertIsNotEnabled()

        compose.onNode(field("Wallet password")).performScrollTo().performTextInput("not the password")
        compose.onNodeWithContentDescription("Choose location").performClick()
        waitForText("Wrong wallet password")
        assertEquals(emptyList<String>(), exports)

        compose.onNode(field("Wallet password")).performScrollTo().performTextReplacement(password)
        compose.onNodeWithContentDescription("Choose location").performClick()
        compose.waitUntil(20_000) { exports.isNotEmpty() }
        assertEquals(listOf(exportPassword), exports)
    }

    @Test
    fun anotherAddressTakesThePassword() = runBlocking {
        val id = wallet.credentials.value.single().id
        assertEquals(UnlockResult.WrongPassword, wallet.updateCredentialEndpoint(id, "https://attacker.example", "not the password"))
        assertEquals(azure, wallet.credentials.value.single().baseUrl)
        assertEquals(UnlockResult.Success, wallet.updateCredentialEndpoint(id, "https://fabrikam.openai.azure.com", password))
        assertEquals("https://fabrikam.openai.azure.com", wallet.credentials.value.single().baseUrl)
    }

    // The auto-lock time

    @Test
    fun aLongerTimeTakesThePasswordAShorterOneDoesNot() {
        compose.setContent { ByokyTheme { AutoLockSetting(wallet) } }
        fun choose(time: String) {
            compose.onNodeWithText("Lock after").performClick()
            compose.onNodeWithText(time).performClick()
        }
        waitForText("15 minutes without use")

        choose("4 hours")
        compose.onNode(field("Wallet password")).performTextInput("not the password")
        compose.onNodeWithContentDescription("Save").performClick()
        waitForText("Wrong wallet password")
        assertEquals(AutoLockTime.FIFTEEN_MINUTES, wallet.autoLockTime.value)
        compose.onNode(field("Wallet password")).performTextInput(password)
        compose.onNodeWithContentDescription("Save").performClick()
        waitForText("4 hours without use")

        choose("5 minutes")
        waitForText("5 minutes without use")
        assertEquals(AutoLockTime.FIVE_MINUTES, WalletStore(context).autoLockTime.value)
    }

    @Test
    fun aStoredTimeThatIsNotOfferedMeansTheDefault() {
        val vault = VaultPrefs.open(context).prefs
        for (minutes in listOf(0, -1, 60 * 24 * 365)) {
            vault.edit().putInt("autoLockMinutes", minutes).commit()
            assertEquals(AutoLockTime.DEFAULT, WalletStore(context).autoLockTime.value)
        }
        vault.edit().putString("autoLockMinutes", "240").commit()
        assertEquals(AutoLockTime.DEFAULT, WalletStore(context).autoLockTime.value)
        vault.edit().putInt("autoLockMinutes", 240).commit()
        assertEquals(AutoLockTime.FOUR_HOURS, WalletStore(context).autoLockTime.value)
    }

    @Test
    fun aResetBringsTheDefaultBack() {
        runBlocking { assertEquals(UnlockResult.Success, wallet.setAutoLockTime(AutoLockTime.FOUR_HOURS, password)) }
        InstrumentationRegistry.getInstrumentation().runOnMainSync { wallet.resetWallet() }
        assertEquals(AutoLockTime.DEFAULT, wallet.autoLockTime.value)
        assertEquals(AutoLockTime.DEFAULT, WalletStore(context).autoLockTime.value)
    }

    private fun clearWalletState() {
        context.getSharedPreferences(VaultPrefs.PLAIN_STATE_FILE, Context.MODE_PRIVATE).edit().clear().commit()
        try { context.deleteSharedPreferences(WalletStore.ENCRYPTED_PREFS_FILE) } catch (_: Throwable) {}
    }
}
