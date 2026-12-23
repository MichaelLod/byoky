package com.byoky.app.ui.screens

import android.content.Context
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.WalletStore
import com.byoky.app.testing.clearWalletState
import com.byoky.app.testing.openWithSetupToken
import com.byoky.app.ui.theme.ByokyTheme
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The wallet list after the update of a wallet with a Claude setup token:
 * what is left of it, and the ways on (openspec drop-claude-subscription).
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class SetupTokenCardTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        runBlocking {
            wallet.createPassword(PASSWORD)
            wallet.addCredential("anthropic", "Plan", "stands in for the token")
        }
    }

    @After
    fun tearDown() {
        try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    private fun show(vararg others: Pair<String, String>) {
        runBlocking { others.forEach { (provider, label) -> wallet.addCredential(provider, label, "sk-not-a-real-key") } }
        openWithSetupToken(context, wallet, "Plan", PASSWORD)
        compose.setContent { ByokyTheme { WalletScreen(wallet) } }
        compose.waitUntilAtLeastOneExists(addKey, 10_000)
    }

    private val addKey = hasContentDescription("Add API key") and hasClickAction()

    /** By semantics, not touch: the keyboard may cover what a finger would reach. */
    private fun press(what: SemanticsMatcher) {
        compose.waitUntilAtLeastOneExists(what, 10_000)
        compose.onAllNodes(what)[0].performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    @Test
    fun theEntrySaysWhyAndAnApiKeyTakesItsPlace() {
        show("openai" to "GPT")
        compose.onNode(hasContentDescription("No longer supported")).assertExists()
        compose.onNode(hasText("Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. The token has been deleted here. Add an Anthropic API key to go on.")).assertExists()
        // GPT's: the entry is no key, and has nothing to count or rename.
        compose.onNode(hasContentDescription("Unlocked · 1 key")).assertExists()
        compose.onNode(hasContentDescription("1 credential")).assertExists()
        compose.onAllNodes(hasContentDescription("Rename")).assertCountEquals(1)

        press(addKey)
        // Anthropic is chosen: its key field is there.
        val key = hasSetTextAction() and hasContentDescription("API Key")
        compose.waitUntilAtLeastOneExists(key, 10_000)
        compose.onNode(hasText("only sent to Anthropic.", substring = true)).assertExists()
        compose.onNode(key).performTextReplacement("sk-ant-oat01-not-a-real-token")
        press(hasContentDescription("Save") and hasClickAction())
        compose.waitUntilAtLeastOneExists(hasText("This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Use an API key from platform.claude.com."), 10_000)
        compose.onNode(key).performTextReplacement("sk-ant-api03-not-a-real-key")
        press(hasContentDescription("Save") and hasClickAction())
        compose.waitUntilDoesNotExist(addKey, 20_000)
        assertEquals(listOf("Anthropic", "GPT"), wallet.credentials.value.map { it.label })
    }

    private fun remove() = press(hasContentDescription("Remove") and hasClickAction())
    private val question = hasContentDescription("Remove Plan?")
    private val warning = hasText("Apps that used it will use the other keys in this wallet, which may cost money.")

    @Test
    fun deletingTheEntrySaysWhatItsAppsUseThen() {
        show("openai" to "GPT")
        remove()
        compose.waitUntilAtLeastOneExists(question, 10_000)
        compose.onNode(warning).assertExists()
        press(hasContentDescription("Cancel") and hasClickAction())
        assertEquals(2, wallet.credentials.value.size)
    }

    /** Without another key there is nothing they would use. */
    @Test
    fun deletingTheOnlyEntryJustAsks() {
        show()
        remove()
        compose.waitUntilAtLeastOneExists(question, 10_000)
        compose.onNode(warning).assertDoesNotExist()
        // The dialog's, over the card's.
        compose.onAllNodes(hasContentDescription("Remove") and hasClickAction()).let { nodes ->
            nodes[nodes.fetchSemanticsNodes().size - 1].performSemanticsAction(SemanticsActions.OnClick)
        }
        compose.waitUntilDoesNotExist(addKey, 10_000)
        assertEquals(emptyList<Any>(), wallet.credentials.value)
    }

    private companion object {
        const val PASSWORD = "SetupTokenCardTest!long"
    }
}
