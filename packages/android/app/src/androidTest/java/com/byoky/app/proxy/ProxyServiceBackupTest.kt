package com.byoky.app.proxy

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.BackupReason
import com.byoky.app.data.Group
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.TokenAllowance
import com.byoky.app.data.WalletStore
import com.byoky.app.testing.FakeServer
import com.byoky.app.testing.clearWalletState
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.concurrent.thread

/**
 * [ProxyService.forward] for a group whose key has a backup, with a real
 * server for each: Ollama for the group's own key, LM Studio (another
 * provider of the same family) for the backup. The rules themselves are in
 * the JVM's BackupTest.
 */
@RunWith(AndroidJUnit4::class)
class ProxyServiceBackupTest {
    private lateinit var context: Context
    private lateinit var wallet: WalletStore
    private lateinit var proxy: ProxyService
    private lateinit var first: FakeServer
    private lateinit var second: FakeServer
    private lateinit var group: Group

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        runBlocking { wallet.createPassword(PASSWORD) }
        proxy = ProxyService(wallet, context)
        first = FakeServer()
        second = FakeServer()
        runBlocking {
            wallet.addCredential("ollama", "First", "sk-first", baseUrl = first.base)
            wallet.addCredential("ollama", "Second", "sk-second", baseUrl = second.base)
            wallet.addCredential("lm_studio", "Studio", "sk-studio", baseUrl = second.base)
        }
        use(GroupBackup("ollama", key("Second")))
        first.reply = refusal(429)
        second.reply = json(OK)
    }

    @After
    fun tearDown() {
        first.close()
        second.close()
        try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    private fun key(label: String) = wallet.credentials.value.first { it.label == label }.id

    private fun use(backup: GroupBackup) {
        if (::group.isInitialized) wallet.deleteGroup(group.id)
        group = wallet.createGroup("Local", "ollama", credentialId = key("First"), backup = backup)
        wallet.setAppGroup(APP, group.id)
    }

    private fun json(body: String, status: Int = 200) = FakeServer.Reply("application/json", body.toByteArray(), status)
    private fun refusal(status: Int) = json("""{"error":{"message":"failed $status"}}""", status)

    private class Sink : ProxyService.ResponseSink {
        val statuses = mutableListOf<Int>()
        val text = StringBuilder()
        @Volatile var call: Call? = null
        var done = false
        override fun onCall(call: Call) { this.call = call }
        override fun onMeta(status: Int, statusText: String, headers: Map<String, String>) { statuses += status }
        override fun onChunk(chunk: String) { text.append(chunk) }
        override fun onBytes(chunk: ByteArray) {}
        override fun onDone() { done = true }
    }

    private fun ask(sink: Sink = Sink()): Sink {
        // The app knows only the server's placeholder address.
        proxy.forward(APP, "ollama", "http://localhost:11434/v1/chat/completions", "POST",
            mapOf("content-type" to "application/json"), ASK.toByteArray(), sink)
        return sink
    }

    @Test
    fun theBackupAnswersOnceAndIsLogged() {
        val sink = ask()
        assertEquals(listOf(200), sink.statuses)
        assertTrue(sink.text.contains("from the backup"))
        assertTrue(sink.done)
        assertEquals("Bearer sk-first", first.requests.single().headers["authorization"])
        assertEquals("Bearer sk-second", second.requests.single().headers["authorization"])
        val entry = wallet.requestLogs.value.single()
        assertEquals(200, entry.statusCode)
        assertEquals(key("Second"), entry.credentialId)
        assertEquals(BackupReason(key("First"), 429), entry.backupFor)
        assertEquals(12, wallet.tokenUsage(APP))

        // The first key is left alone now, until the group is edited.
        ask()
        assertEquals(1, first.requests.size)
        assertEquals(2, second.requests.size)
        wallet.updateGroup(group.id, name = "Renamed")
        ask()
        assertEquals(2, first.requests.size)
    }

    @Test
    fun aHostThatIsDownIsServedByTheBackup() {
        first.close()
        assertEquals(listOf(200), ask().statuses)
        assertEquals(BackupReason(key("First"), 0), wallet.requestLogs.value.single().backupFor)
    }

    @Test
    fun bothFailingGivesTheAppTheFirstError() {
        second.reply = refusal(500)
        val sink = ask()
        assertEquals(listOf(429), sink.statuses)
        assertTrue(sink.text.contains("failed 429"))
        assertNull(wallet.requestLogs.value.single().backupFor)
        assertEquals(0, wallet.tokenUsage(APP))
    }

    @Test
    fun anotherProviderGetsTheAppsRequestWithItsModel() {
        assumeTrue("no JavaScript sandbox on this device", TranslationEngine.get(context).isSupported)
        use(GroupBackup("lm_studio", key("Studio"), "qwen-3"))
        assertEquals(listOf(200), ask().statuses)
        val sent = second.requests.single()
        assertEquals("POST /v1/chat/completions HTTP/1.1", sent.line)
        assertEquals("Bearer sk-studio", sent.headers["authorization"])
        assertEquals("qwen-3", JSONObject(String(sent.body)).getString("model"))
        val entry = wallet.requestLogs.value.single()
        assertEquals(listOf("ollama", "lm_studio", "llama3.1", "qwen-3"), listOf(entry.providerId, entry.actualProviderId, entry.model, entry.actualModel))
    }

    /** Cancelled while the first key works: no backup, and the first key is charged. */
    @Test
    fun aCancelledRequestNeverUsesTheBackup() {
        first.reply = FakeServer.Reply("application/json", ByteArray(0), hold = true)
        val sink = Sink()
        val asking = thread { try { ask(sink) } catch (_: Exception) {} }
        waitFor { first.requests.size == 1 }
        sink.call!!.cancel()
        asking.join(5_000)
        assertFalse(asking.isAlive)
        assertEquals(0, second.requests.size)
        val entry = wallet.requestLogs.value.single()
        assertEquals(499, entry.statusCode)
        assertEquals(key("First"), entry.credentialId)
    }

    /** Cancelled while the backup works: that is the call the provider bills. */
    @Test
    fun aRequestCancelledInTheBackupIsLoggedAsTheBackups() {
        second.reply = FakeServer.Reply("application/json", ByteArray(0), hold = true)
        val sink = Sink()
        val asking = thread { try { ask(sink) } catch (_: Exception) {} }
        waitFor { second.requests.size == 1 }
        sink.call!!.cancel()
        asking.join(5_000)
        val entry = wallet.requestLogs.value.single()
        assertEquals(499, entry.statusCode)
        assertEquals(key("Second"), entry.credentialId)
        assertEquals(emptyList<Int>(), sink.statuses)
    }

    @Test
    fun anAppAtItsLimitContactsNobody() {
        wallet.setAllowance(TokenAllowance(APP, totalLimit = 12))
        ask()
        first.requests.clear()
        second.requests.clear()
        val error = try { ask(); null } catch (e: ProxyService.ProxyError) { e }
        assertEquals("QUOTA_EXCEEDED", error?.code)
        assertEquals(0, first.requests.size + second.requests.size)
    }

    /** Backups and their log entries survive a restart; what can't work is refused. */
    @Test
    fun aBackupIsStoredAndChecked() {
        ask()
        wallet.lock()
        val again = WalletStore(context)
        runBlocking { again.unlock(PASSWORD) }
        assertEquals(GroupBackup("ollama", key("Second", again)), again.groups.value.first { it.id == group.id }.backup)
        assertEquals(BackupReason(key("First", again), 429), again.requestLogs.value.single().backupFor)

        fun refusal(id: String, backup: GroupBackup) = try { again.updateGroup(id, backup = backup); null } catch (e: WalletStore.GroupError) { e.message }
        assertEquals("Backup key not found", refusal(group.id, GroupBackup("ollama", "gone")))
        assertEquals("Backup key does not match its provider", refusal(group.id, GroupBackup("openai", key("Second", again))))
        assertEquals("Invalid backup provider", refusal(group.id, GroupBackup("nope")))
        assertEquals("The default group has no key of its own, so it can't have a backup", refusal("default", GroupBackup("ollama")))
        // A deleted key stays in the group, so that it can say so.
        again.removeCredential(again.credentials.value.first { it.label == "Second" })
        assertEquals("ollama", again.groups.value.first { it.id == group.id }.backup?.providerId)
        assertNull(again.updateGroup(group.id, unsetBackup = true).backup)
        again.lock()
    }

    private fun key(label: String, wallet: WalletStore) = wallet.credentials.value.first { it.label == label }.id

    private fun waitFor(condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!condition()) {
            assertTrue("timed out", System.currentTimeMillis() < end)
            Thread.sleep(20)
        }
    }

    private companion object {
        const val APP = "https://app.example"
        const val PASSWORD = "ProxyBackupTest!long-pass"
        const val ASK = """{"model":"llama3.1","messages":[{"role":"user","content":"hi"}]}"""
        const val OK = """{"choices":[{"message":{"role":"assistant","content":"from the backup"}}],"usage":{"prompt_tokens":7,"completion_tokens":5}}"""
    }
}
