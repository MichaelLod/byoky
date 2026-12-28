package com.byoky.app.ui.screens

import android.content.Context
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.RequestCost
import com.byoky.app.data.RequestPrice
import com.byoky.app.data.TokenAllowance
import com.byoky.app.data.UsageLedger
import com.byoky.app.data.VaultPrefs
import com.byoky.app.data.WalletStore
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The Token Limit dialog end to end (F015): a total typed as Gboard's number
 * pad allows ("100,000") or past Int.MAX_VALUE used to be stored as no limit.
 */
@RunWith(AndroidJUnit4::class)
class AllowanceDialogTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clear()
        wallet = WalletStore(context)
        runBlocking { wallet.createPassword("AllowanceDialogTest!long-pass") }
        wallet.upsertSession("https://app.example", listOf("anthropic"), requested = listOf("anthropic"))
    }

    @After
    fun tearDown() {
        try { wallet.lock() } catch (_: Throwable) {}
        clear()
    }

    private fun clear() {
        context.getSharedPreferences(VaultPrefs.PLAIN_STATE_FILE, Context.MODE_PRIVATE).edit().clear().commit()
        try { context.deleteSharedPreferences(WalletStore.ENCRYPTED_PREFS_FILE) } catch (_: Throwable) {}
    }

    /** Types `input` into the total field of a fresh dialog and saves. */
    private fun saveTotal(input: String): TokenAllowance? {
        compose.setContent { AppsScreen(wallet) }
        compose.onNodeWithContentDescription("Set limit").performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction() and hasContentDescription("Total token limit")).performTextInput(input)
        compose.onNodeWithText("Save", substring = true, ignoreCase = true).performClick()
        compose.waitForIdle()
        return wallet.tokenAllowances.value.firstOrNull()
    }

    private val cap = hasSetTextAction() and hasContentDescription("Monthly cap in US dollars")
    private val save = hasContentDescription("Save") and hasClickAction()

    /** A dollar cap is stored in millionths, and shown again as it was typed. */
    @Test
    fun aDollarCapIsKept() {
        compose.setContent { AppsScreen(wallet) }
        compose.onNodeWithContentDescription("Set limit").performClick()
        compose.onNode(cap).performTextInput("2,50")
        compose.onNode(save).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        assertEquals(TokenAllowance("https://app.example", monthlyLimit = 2_500_000), wallet.tokenAllowances.value.single())
        compose.onNodeWithText("≈ $0.00 this month / $2.50").assertExists()
        compose.onNodeWithContentDescription("Set limit").performClick()
        compose.onNode(cap and hasText("2.50")).assertExists()

        // Kept over a restart, with what was spent.
        val admitted = wallet.admitRequest("https://app.example", "openai", UsageLedger.Usage(1, 10, 5)) { RequestPrice(RequestCost(1)) }
        wallet.settleUsage((admitted as UsageLedger.Admission.Allowed).reservation, UsageLedger.Usage(1, 10, 5), RequestCost(1_234_567))
        val again = WalletStore(context)
        runBlocking { again.unlock("AllowanceDialogTest!long-pass") }
        assertEquals(2_500_000L, again.tokenAllowances.value.single().monthlyLimit)
        assertEquals(1_234_567L, again.spentThisMonth("https://app.example"))
        again.lock()
    }

    /** "1,000" is a thousand dollars to some and one to others: refused, not guessed. */
    @Test
    fun aThousandsSeparatorInTheDollarFieldIsRefused() {
        compose.setContent { AppsScreen(wallet) }
        compose.onNodeWithContentDescription("Set limit").performClick()
        compose.onNode(cap).performTextInput("1,000")
        compose.onNodeWithText("Enter dollars like 5 or 2.50, without a thousands separator, or leave it empty for no cap.").assertExists()
        compose.onNode(save).assertIsNotEnabled()
        assertEquals(emptyList<TokenAllowance>(), wallet.tokenAllowances.value)
    }

    /** Without the engine nothing has a price, so there is no cap to offer. */
    @Test
    fun aPhoneThatKnowsNoPricesOffersNoCap() {
        compose.setContent { AllowanceDialog("https://app.example", emptyList(), null, {}, {}, {}, canPrice = false) }
        compose.onNode(cap).assertDoesNotExist()
        compose.onNode(hasSetTextAction() and hasContentDescription("Total token limit")).assertExists()
    }

    @Test
    fun aThousandsSeparatorIsDroppedNotTheLimit() {
        assertEquals(100_000, saveTotal("100,000")?.totalLimit)
    }

    @Test
    fun aLimitPastIntMaxIsCappedNotDropped() {
        assertEquals(Int.MAX_VALUE, saveTotal("3000000000")?.totalLimit)
    }

    @Test
    fun zeroBlocksTheApp() {
        assertEquals(0, saveTotal("0")?.totalLimit)
    }

    @Test
    fun savingNothingStoresNoAllowance() {
        assertNull(saveTotal("abc"))
    }
}
