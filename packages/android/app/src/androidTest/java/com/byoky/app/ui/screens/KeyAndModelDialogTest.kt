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
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.DEFAULT_GROUP_ID
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.WalletStore
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.testing.clearWalletState
import com.byoky.app.testing.openWithSetupToken
import com.byoky.app.ui.theme.ByokyTheme
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Choosing a key and model for an app, in the sheet that moves it to a group
 * (openspec choose-key-on-approval).
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class KeyAndModelDialogTest {
    /**
     * With this dispatcher the form goes on on the main thread once the
     * translation engine has answered, as in the app. By itself the rule goes on
     * on the thread that answered. An answer that came while the form was being
     * composed then got lost, and Save stayed disabled (8 of 38 runs on a slow
     * emulator).
     *
     * Only here: with it the group editor's tests never see the provider's
     * models or run out of memory, although the editor works in the app.
     */
    @get:Rule
    val compose = createComposeRule(StandardTestDispatcher())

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
            wallet.addCredential("anthropic", "Work", "sk-ant-api03-work")
            // Local servers nobody runs, so that no key goes anywhere for its models.
            wallet.addCredential("ollama", "Mac", "", baseUrl = "http://127.0.0.1:9")
            wallet.addCredential("lm_studio", "Studio", "", baseUrl = "http://127.0.0.1:9")
            wallet.addCredential("anthropic", "Plan", "stands in for the token")
        }
        openWithSetupToken(context, wallet, "Plan", PASSWORD)
        wallet.upsertSession(APP, listOf("anthropic"), requested = listOf("anthropic"))
    }

    @After
    fun tearDown() {
        File(context.applicationInfo.dataDir, "shared_prefs").setWritable(true)
        try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    private fun key(label: String) = wallet.credentials.value.first { it.label == label }.id

    /** By semantics, not touch: the keyboard may cover what a finger would reach. */
    private fun press(what: SemanticsMatcher) {
        compose.waitUntilAtLeastOneExists(what, 10_000)
        compose.onAllNodes(what)[0].performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    private val save = hasContentDescription("Save") and hasClickAction()
    private val picker = hasContentDescription("Key, ", substring = true) and hasClickAction()
    private val model = hasSetTextAction() and hasContentDescription("Model")
    private val missing = hasText("Choose a model: this provider has no default one.")

    /** From the app's card to the form. */
    private fun openForm() {
        press(hasText("chat.example.com", substring = true) and hasClickAction())
        press(hasText("A key and model…") and hasClickAction())
        compose.waitUntilAtLeastOneExists(picker, 10_000)
    }

    private fun pick(option: String) {
        press(picker)
        press(hasText(option) and hasClickAction())
    }

    private fun saveNow() {
        compose.waitUntil(10_000) { compose.onAllNodes(save and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        press(save)
    }

    @Test
    fun anAppGetsAKeyAndModelOfItsOwn() {
        compose.setContent { ByokyTheme { AppsScreen(wallet) } }
        openForm()
        compose.onNode(hasContentDescription("Key, Work · Anthropic", substring = true)).assertExists()

        // What is left of a setup token isn't offered.
        press(picker)
        compose.waitUntilAtLeastOneExists(hasText("Mac · Ollama (local)") and hasClickAction(), 10_000)
        compose.onNode(hasText("Plan", substring = true) and hasClickAction()).assertDoesNotExist()
        press(hasText("Mac · Ollama (local)") and hasClickAction())
        // The app speaks Anthropic's language, and routing has no model for Ollama.
        compose.waitUntilAtLeastOneExists(missing, 10_000)
        compose.onNode(save).assertIsNotEnabled()
        compose.onNode(model).performTextReplacement("llama3.3")
        compose.onNode(save).assertIsEnabled()
        press(save)
        compose.waitUntilDoesNotExist(picker, 10_000)

        // In its new group, named after it.
        val group = wallet.groups.value.single { it.id != DEFAULT_GROUP_ID }
        assertEquals(listOf("chat.example.com", "ollama", key("Mac"), "llama3.3"), listOf(group.name, group.providerId, group.credentialId, group.model))
        assertEquals(group.id, wallet.appGroups.value[APP])
        compose.waitUntilAtLeastOneExists(hasText("llama3.3", substring = true), 10_000)

        // The form starts with what the app has now.
        openForm()
        compose.onNode(hasContentDescription("Key, Mac · Ollama (local)", substring = true)).assertExists()
        compose.onNode(model and hasText("llama3.3")).assertExists()
    }

    @Test
    fun theFormSaysWhatBecomesOfTheBackup() {
        runBlocking { wallet.answerWithKey(APP, key("Mac"), "llama3.3") }
        wallet.updateGroup(wallet.appGroups.value.getValue(APP), backup = GroupBackup("anthropic", key("Work")))
        compose.setContent { ByokyTheme { KeyAndModelDialog(wallet, wallet.sessions.value.single(), onDismiss = {}) } }
        compose.waitUntilAtLeastOneExists(hasText("Backup: Work (Anthropic)"), 10_000)
        pick("Studio · LM Studio (local)")
        compose.waitUntilAtLeastOneExists(hasText("Its backup, Work (Anthropic), is removed, so that prompts stay on this device."), 10_000)
    }

    /** The app has used tools: a model Byoky doesn't know may lack them. */
    @Test
    fun aModelThatMayLackSomethingIsAskedAboutFirst() {
        // Off the main thread, as the proxy does: detecting asks the sandbox.
        wallet.logRequest(
            APP, "anthropic", "POST", "https://api.anthropic.com/v1/messages", 200, model = "claude-sonnet-4-6", usage = null,
            requestBody = """{"model":"claude-sonnet-4-6","max_tokens":10,"tools":[{"name":"t","input_schema":{"type":"object"}}],"messages":[{"role":"user","content":"hi"}]}""".toByteArray(),
        )
        assertEquals(true, wallet.requestLogs.value.single().usedCapabilities?.tools)
        compose.setContent { ByokyTheme { AppsScreen(wallet) } }
        openForm()
        pick("Mac · Ollama (local)")
        compose.onNode(model).performTextReplacement("nobody-knows-this")
        saveNow()
        compose.waitUntilAtLeastOneExists(hasText("doesn’t know nobody-knows-this in Mac yet", substring = true), 10_000)
        assertEquals("nothing changed yet", emptyMap<String, String>(), wallet.appGroups.value)
        press(hasContentDescription("Move anyway") and hasClickAction())
        compose.waitUntilDoesNotExist(picker, 10_000)
        assertEquals("nobody-knows-this", wallet.groupForOrigin(APP)?.model)
    }

    @Test
    fun aFailedSaveLeavesTheFormOpenWithTheReason() {
        compose.setContent { ByokyTheme { AppsScreen(wallet) } }
        openForm()
        val dir = File(context.applicationInfo.dataDir, "shared_prefs")
        dir.setWritable(false)
        saveNow()
        compose.waitUntilAtLeastOneExists(hasText("Your choice couldn't be saved. Try again."), 10_000)
        assertEquals(1, wallet.groups.value.size)
        dir.setWritable(true)
        saveNow()
        compose.waitUntilDoesNotExist(picker, 10_000)
        assertEquals("anthropic", wallet.groupForOrigin(APP)?.providerId)
    }

    private companion object {
        const val PASSWORD = "KeyAndModelDialogTest!long"
        const val APP = "https://chat.example.com"
    }
}
