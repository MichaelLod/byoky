package com.byoky.app.data

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.proxy.ProxyService
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.testing.FakeServer
import com.byoky.app.testing.clearWalletState
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * What the wallet stores for an app that gets a key and model of its own,
 * and where its requests go then (openspec choose-key-on-approval). The
 * rules themselves are in the JVM's AppAnswerTest.
 */
@RunWith(AndroidJUnit4::class)
class AppAnswerWalletTest {
    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        assertTrue(wallet.awaitLaunchCleanup())
        runBlocking {
            wallet.createPassword(PASSWORD)
            for ((provider, label) in listOf("anthropic" to "A1", "openai" to "O1", "openai" to "O2", "ollama" to "Mac")) {
                wallet.addCredential(provider, label, "sk-not-a-real-key-$label", baseUrl = "http://127.0.0.1:9".takeIf { Provider.isLocal(provider) })
            }
        }
    }

    @After
    fun tearDown() {
        prefsDir().setWritable(true)
        wallet.lock()
        clearWalletState(context)
    }

    private fun prefsDir() = File(context.applicationInfo.dataDir, "shared_prefs")
    private fun key(label: String) = wallet.credentials.value.first { it.label == label }.id
    private fun pick(label: String, model: String? = null) = runBlocking { wallet.answerWithKey(APP, key(label), model) }
    private fun refusal(change: () -> Unit) = try { change(); null } catch (e: WalletStore.GroupError) { e.message }
    private val made get() = wallet.groups.value.filter { it.id != DEFAULT_GROUP_ID }
    private val current get() = checkNotNull(wallet.groupForOrigin(APP))

    /** The wallet as the next start of the app reads it. */
    private fun reopen() {
        wallet.lock()
        wallet = WalletStore(context)
        runBlocking { assertEquals(UnlockResult.Success, wallet.unlock(PASSWORD)) }
    }

    @Test
    fun aPickMakesAGroupNamedAfterTheAppAndTheNextOneChangesIt() {
        pick("O1", " gpt-5.5 ")
        val first = made.single()
        assertEquals(listOf("app.example", "openai", key("O1"), "gpt-5.5"), listOf(first.name, first.providerId, first.credentialId, first.model))
        assertEquals(mapOf(APP to first.id), wallet.appGroups.value)
        reopen()
        assertEquals(first, current)

        wallet.updateGroup(first.id, backup = GroupBackup("openai", key("O2")))
        pick("A1")
        reopen()
        assertEquals(first.copy(providerId = "anthropic", credentialId = key("A1"), model = null, backup = GroupBackup("openai", key("O2"), "gpt-5.5")), made.single())
        assertEquals(made.single(), current)
    }

    @Test
    fun aGroupThatIsNotItsOwnIsLeftAlone() {
        for ((what, name, apps) in listOf(
            Triple("shared", "app.example", listOf(APP, "https://other.example")),
            Triple("another name", "Work", listOf(APP)),
            Triple("not in it", "app.example", emptyList()),
        )) {
            val group = wallet.createGroup(name, "openai", credentialId = key("O1"), model = "gpt-5.5")
            apps.forEach { wallet.setAppGroup(it, group.id) }
            pick("A1")
            assertEquals(what, group, made.first())
            assertEquals(what, listOf(name, if (name == "Work") "app.example" else "app.example 2"), made.map { it.name })
            assertEquals(what, made.last(), current)
            // And that one is its own from now on.
            pick("O2", "gpt-5.5")
            assertEquals(what, 2, made.size)
            assertEquals(what, key("O2"), current.credentialId)
            made.forEach { wallet.deleteGroup(it.id) }
        }
    }

    @Test
    fun aBackupElsewhereGoesWithALocalPick() {
        pick("O1", "gpt-5.5")
        wallet.updateGroup(current.id, backup = GroupBackup("anthropic", key("A1")))
        pick("Mac", "llama3.3")
        assertNull(current.backup)
        reopen()
        assertNull(current.backup)
    }

    @Test
    fun aFailedSaveChangesNothing() {
        val work = wallet.createGroup("Work", "openai")
        wallet.setAppGroup(APP, work.id)
        reopen()
        val before = wallet.groups.value to wallet.appGroups.value
        assertTrue(prefsDir().setWritable(false))
        assertEquals("Your choice couldn't be saved. Try again.", refusal { pick("A1") })
        assertEquals(before, wallet.groups.value to wallet.appGroups.value)

        // Nor does the next change of anything write it.
        assertTrue(prefsDir().setWritable(true))
        wallet.setAllowance(TokenAllowance(APP, totalLimit = 12))
        reopen()
        assertEquals(before, wallet.groups.value to wallet.appGroups.value)
        pick("A1")
        assertEquals("app.example", current.name)
    }

    @Test
    fun aPickThatCannotBeIsRefused() {
        assertEquals("Credential not found", refusal { runBlocking { wallet.answerWithKey(APP, "gone", null) } })
        assertEquals("Model names have at most 200 characters", refusal { pick("O1", "m".repeat(201)) })
        assertEquals(emptyList<Group>(), made)
    }

    /** Everything the app asked for counts, also what no key served. */
    @Test
    fun aSessionKnowsWhatTheAppAskedFor() {
        wallet.upsertSession(APP, listOf("openai"), requested = listOf("openai", "cohere"))
        wallet.upsertSession(APP, listOf("anthropic"), requested = listOf("anthropic", "openai"))
        reopen()
        assertEquals(listOf("anthropic"), wallet.sessions.value.single().providers)
        assertEquals(listOf("openai", "cohere", "anthropic"), wallet.sessions.value.single().asked)

        // As 1.2.0 stored it.
        wallet.lock()
        val vault = VaultPrefs.open(context).prefs
        vault.edit().putString("sessions", """[{"id":"1","appOrigin":"$APP","sessionKey":"k","providers":["gemini"],"createdAt":1,"expiresAt":${Long.MAX_VALUE}}]""").commit()
        reopen()
        assertEquals(listOf("gemini"), wallet.sessions.value.single().asked)
    }

    /** With a real server for each key. The app only knows OpenAI's address. */
    @Test
    fun theNextRequestGoesToThePickedKey() {
        assumeTrue("no JavaScript sandbox on this device", TranslationEngine.get(context).isSupported)
        FakeServer().use { first ->
            FakeServer().use { second ->
                runBlocking {
                    wallet.addCredential("lm_studio", "First", "sk-first", baseUrl = first.base)
                    wallet.addCredential("lm_studio", "Second", "sk-second", baseUrl = second.base)
                }
                wallet.upsertSession(APP, listOf("openai"), requested = listOf("openai"))
                val proxy = ProxyService(wallet, context)
                val sink = object : ProxyService.ResponseSink {
                    override fun onMeta(status: Int, statusText: String, headers: Map<String, String>) = assertEquals(200, status)
                    override fun onChunk(chunk: String) {}
                    override fun onBytes(chunk: ByteArray) {}
                    override fun onDone() {}
                }
                for ((label, server) in listOf("First" to first, "Second" to second)) {
                    pick(label, "model-of-$label")
                    proxy.forward(APP, "openai", "https://api.openai.com/v1/chat/completions", "POST", mapOf("content-type" to "application/json"),
                        """{"model":"gpt-5.5","messages":[{"role":"user","content":"hi"}]}""".toByteArray(), sink)
                    val request = server.requests.last()
                    assertEquals("Bearer sk-${label.lowercase()}", request.headers["authorization"])
                    assertEquals("model-of-$label", JSONObject(String(request.body)).getString("model"))
                    assertEquals(key(label), wallet.requestLogs.value.first().credentialId)
                }
                assertEquals(listOf(1, 1), listOf(first.requests.size, second.requests.size))
                assertEquals(1, made.size)
            }
        }
    }

    private companion object {
        const val PASSWORD = "AppAnswerWalletTest!long"
        const val APP = "https://app.example"
    }
}
