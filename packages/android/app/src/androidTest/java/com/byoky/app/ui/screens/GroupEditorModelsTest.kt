package com.byoky.app.ui.screens

import android.content.Context
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.Group
import com.byoky.app.data.WalletStore
import com.byoky.app.proxy.KeyModels
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.testing.FakeServer
import com.byoky.app.testing.clearWalletState
import com.byoky.app.ui.theme.ByokyTheme
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The group editor offers the models the provider lists for the user's key ([KeyModels]). */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class GroupEditorModelsTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var context: Context
    private lateinit var wallet: WalletStore
    private lateinit var engine: TranslationEngine
    private lateinit var server: FakeServer

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        runBlocking { wallet.createPassword("GroupEditorModels!long") }
        engine = TranslationEngine.get(context)
        assumeTrue("no JavaScript sandbox on this device", engine.isSupported)
        server = FakeServer()
        list("nova-9", "text-embedding-nova")
        runBlocking { wallet.addCredential("lm_studio", "local", "sk-local", baseUrl = "${server.base}/v1") }
    }

    @After
    fun tearDown() {
        if (::server.isInitialized) server.close()
        try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    private fun list(vararg ids: String, status: Int = 200) {
        server.reply = FakeServer.Reply("application/json",
            """{"data":[${ids.joinToString(",") { """{"id":"$it"}""" }}]}""".toByteArray(), status = status)
    }

    private fun ask(models: KeyModels, provider: String = "lm_studio", pin: String? = null) =
        runBlocking { models.list(provider, pin, wallet, engine)?.map { it.id } }

    @Test
    fun asksTheKeysServerOnceInTenMinutes() {
        var now = 1_000L
        val models = KeyModels(now = { now })
        assertEquals(listOf("nova-9"), ask(models))
        assertEquals("GET /v1/models HTTP/1.1", server.requests.single().line)
        assertEquals("Bearer sk-local", server.requests.single().headers["authorization"])
        assertTrue("the wallet's own request was logged", wallet.requestLogs.value.isEmpty())

        ask(models)
        assertEquals(1, server.requests.size)
        now += 11 * 60_000
        ask(models)
        assertEquals(2, server.requests.size)
    }

    @Test
    fun asksWithThePinnedKey() {
        runBlocking { wallet.addCredential("lm_studio", "other", "sk-other", baseUrl = server.base) }
        val other = wallet.credentials.value.first { it.label == "other" }
        ask(KeyModels(), pin = other.id)
        assertEquals("Bearer sk-other", server.requests.single().headers["authorization"])
    }

    @Test
    fun hasNoListWhenRefusedSlowOrWithoutAKey() {
        val models = KeyModels(waitMs = 300)
        list("nova-9", status = 401)
        assertNull(ask(models))
        list()
        assertNull(ask(models))
        server.reply = FakeServer.Reply("application/json", ByteArray(0), hold = true)
        val started = System.nanoTime()
        assertNull(ask(models))
        assertTrue("waited too long", (System.nanoTime() - started) / 1_000_000 < 3_000)
        val asked = server.requests.size
        assertNull(ask(models, provider = "openai"))
        assertEquals(asked, server.requests.size)
    }

    /** A known model is never called unknown, not even while the engine is still being asked. */
    @Test
    fun knowsAModelWithASpaceAfterIt() {
        val group = wallet.createGroup("Claude", "anthropic", model = "claude-sonnet-5-5")
        compose.setContent {
            ByokyTheme { GroupEditorDialog(wallet, group, onDismiss = {}, keyModels = KeyModels()) }
        }
        compose.onAllNodes(hasText("Byoky doesn’t know", substring = true)).assertCountEquals(0)
        compose.onNode(hasSetTextAction() and hasContentDescription("Model (optional)")).performScrollTo().performTextInput(" ")
        compose.waitUntilAtLeastOneExists(hasText("Claude Sonnet 5.5: 1000K ctx", substring = true), 10_000)
        compose.onAllNodes(hasText("Byoky doesn’t know", substring = true)).assertCountEquals(0)
    }

    @Test
    fun offersAModelByokyDoesNotKnowAndSavesIt() {
        val group: Group = wallet.createGroup("Newest", "lm_studio")
        var dismissed = false
        compose.setContent {
            ByokyTheme { GroupEditorDialog(wallet, group, onDismiss = { dismissed = true }, keyModels = KeyModels()) }
        }
        compose.waitUntilAtLeastOneExists(hasText("nova-9"), 10_000)
        compose.onNode(hasSetTextAction() and hasContentDescription("Model (optional)")).performScrollTo().performTextInput("nova")
        compose.waitUntilAtLeastOneExists(hasText("Byoky doesn’t know this model yet", substring = true), 10_000)
        // The keyboard is up and may cover both, so no touch.
        compose.onAllNodes(hasText("nova-9") and hasClickAction())[0].performSemanticsAction(SemanticsActions.OnClick)
        compose.onNode(hasContentDescription("Save") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitUntil(5_000) { dismissed }
        assertEquals("nova-9", wallet.groups.value.first { it.id == group.id }.model)
    }
}
