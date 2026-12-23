package com.byoky.app.ui.screens

import android.content.Context
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isOff
import androidx.compose.ui.test.isOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.Group
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.WalletStore
import com.byoky.app.proxy.KeyModels
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.testing.clearWalletState
import com.byoky.app.testing.openWithSetupToken
import com.byoky.app.ui.theme.ByokyTheme
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The group editor's backup: what it offers, asks for and saves (openspec key-fallback). */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class GroupEditorBackupTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        assumeTrue("no JavaScript sandbox on this device", TranslationEngine.get(context).isSupported)
        runBlocking {
            wallet.createPassword(PASSWORD)
            wallet.addCredential("ollama", "Mac", "", baseUrl = "http://127.0.0.1:9")
            wallet.addCredential("anthropic", "Work", "sk-ant-api03-work")
            wallet.addCredential("deepseek", "DS", "sk-ds")
        }
    }

    @After
    fun tearDown() {
        try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    private fun key(label: String) = wallet.credentials.value.first { it.label == label }.id

    private fun edit(group: Group) {
        compose.setContent {
            ByokyTheme { GroupEditorDialog(wallet, group, onDismiss = {}, keyModels = KeyModels(waitMs = 100)) }
        }
        compose.waitForIdle()
    }

    /** By semantics, not touch: the keyboard may cover what a finger would reach. */
    private fun press(what: SemanticsMatcher) {
        compose.waitUntilAtLeastOneExists(what, 10_000)
        compose.onAllNodes(what)[0].performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    private fun pick(option: String) {
        press(hasContentDescription("Backup key (optional)", substring = true) and hasClickAction())
        press(hasText(option) and hasClickAction())
    }

    private val save = hasContentDescription("Save") and hasClickAction()
    private fun saved(group: Group) = wallet.groups.value.first { it.id == group.id }.backup

    @Test
    fun aCloudBackupForALocalGroupNeedsAYes() {
        val group = wallet.createGroup("Local", "ollama", model = "llama3.3")
        edit(group)
        pick("Work · Anthropic")
        compose.waitUntilAtLeastOneExists(hasText("Leave empty for claude", substring = true), 10_000)
        compose.onNode(save).assertIsNotEnabled()
        compose.onNode(isToggleable() and hasText("prompts leave this device and go to Anthropic. I want that.", substring = true)).performScrollTo()
        press(isToggleable())
        compose.onNode(save).assertIsEnabled()
        press(save)
        assertEquals(GroupBackup("anthropic", key("Work")), saved(group))
    }

    @Test
    fun aProviderWithoutARoutingModelNeedsOne() {
        val group = wallet.createGroup("Claude", "anthropic", credentialId = key("Work"))
        edit(group)
        pick("DS · DeepSeek")
        compose.waitUntilAtLeastOneExists(hasText("DeepSeek needs to know which model to use.", substring = true), 10_000)
        compose.onNode(save).assertIsNotEnabled()
        compose.onNode(hasSetTextAction() and hasContentDescription("Backup model")).performScrollTo().performTextInput("deepseek-chat")
        press(save)
        assertEquals(GroupBackup("deepseek", key("DS"), "deepseek-chat"), saved(group))
    }

    /** The yes was about a local server's prompts: another provider asks again. */
    @Test
    fun anotherProviderClearsTheYes() {
        val group = wallet.createGroup("Local", "ollama", model = "llama3.3", backup = GroupBackup("anthropic", key("Work")))
        edit(group)
        compose.waitUntilAtLeastOneExists(isToggleable() and isOn(), 10_000)
        fun provider(name: String) {
            press(hasContentDescription("Provider, ", substring = true) and hasClickAction())
            press(hasText(name) and hasClickAction() and !hasContentDescription("Provider", substring = true))
        }
        provider("LM Studio (local)")
        compose.waitUntilAtLeastOneExists(isToggleable() and isOff(), 10_000)
        compose.onNode(save).assertIsNotEnabled()
        assertEquals(GroupBackup("anthropic", key("Work")), saved(group))
    }

    /** Another key of the group's provider answers with the group's model, and the hint says so. */
    @Test
    fun theHintNamesTheGroupsModel() {
        runBlocking { wallet.addCredential("anthropic", "Home", "sk-ant-api03-home") }
        edit(wallet.createGroup("Claude", "anthropic", credentialId = key("Work"), model = "claude-opus-4-1"))
        pick("Home · Anthropic")
        compose.waitUntilAtLeastOneExists(hasText("Leave empty for claude-opus-4-1.", substring = true), 10_000)
    }

    /** The group that was on a Claude setup token stays on what is left of it until the user picks something else. */
    @Test
    fun aGroupThatWasOnASetupTokenShowsItAndKeepsIt() {
        runBlocking { wallet.addCredential("anthropic", "Plan", "stands in for the token") }
        val group = wallet.createGroup("Plan", "anthropic", credentialId = key("Plan"))
        openWithSetupToken(context, wallet, "Plan", PASSWORD)
        edit(wallet.groups.value.first { it.id == group.id })
        compose.waitUntilAtLeastOneExists(hasContentDescription("Plan · No longer supported", substring = true), 10_000)
        press(save)
        assertEquals(key("Plan"), wallet.groups.value.first { it.id == group.id }.credentialId)
    }

    @Test
    fun noOtherGroupIsOfferedWhatIsLeftOfASetupToken() {
        runBlocking { wallet.addCredential("anthropic", "Plan", "stands in for the token") }
        openWithSetupToken(context, wallet, "Plan", PASSWORD)
        edit(wallet.createGroup("Claude", "anthropic", credentialId = key("Work")))
        val plan = hasText("Plan", substring = true) and hasClickAction()
        press(hasContentDescription("Credential, ", substring = true) and hasClickAction())
        compose.waitUntilAtLeastOneExists(hasText("Any Anthropic credential") and hasClickAction(), 10_000)
        compose.onNode(plan).assertDoesNotExist()
        press(hasText("Any Anthropic credential") and hasClickAction())
        press(hasContentDescription("Backup key (optional)", substring = true) and hasClickAction())
        compose.waitUntilAtLeastOneExists(hasText("DS · DeepSeek") and hasClickAction(), 10_000)
        compose.onNode(plan).assertDoesNotExist()
    }

    @Test
    fun aDeletedKeyIsNamedAndKeptUntilAnotherIsPicked() {
        val group = wallet.createGroup("Claude", "anthropic", credentialId = key("Work"), backup = GroupBackup("deepseek", key("DS"), "deepseek-chat"))
        wallet.removeCredential(wallet.credentials.value.first { it.label == "DS" })
        edit(wallet.groups.value.first { it.id == group.id })
        compose.waitUntilAtLeastOneExists(
            hasContentDescription("A key you have deleted, The backup key is no longer in your wallet. Pick another one.", substring = true), 10_000,
        )
        press(save)
        assertEquals("deepseek-chat", saved(group)?.model)
        pick("No backup")
        press(save)
        assertEquals(null, saved(group))
    }

    private companion object {
        const val PASSWORD = "GroupEditorBackup!long"
    }
}
