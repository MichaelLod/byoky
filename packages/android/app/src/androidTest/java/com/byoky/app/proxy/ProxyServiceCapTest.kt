package com.byoky.app.proxy

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.data.AuthMethod
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.RequestCost
import com.byoky.app.data.RequestPrice
import com.byoky.app.data.RequestPricing
import com.byoky.app.data.TokenAllowance
import com.byoky.app.data.UsageLedger
import com.byoky.app.data.UsageParser
import com.byoky.app.data.WalletStore
import com.byoky.app.testing.FakeServer
import com.byoky.app.testing.clearWalletState
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant

/**
 * Prices from the bundled core in the real sandbox, and the monthly dollar
 * cap in [ProxyService.forward]. No request leaves the emulator: one to a
 * provider's own host is refused before it is sent, or cancelled as it
 * starts ([Sink]). The rules themselves are in the JVM's CostTest.
 */
@RunWith(AndroidJUnit4::class)
class ProxyServiceCapTest {
    private lateinit var context: Context
    private lateinit var wallet: WalletStore
    private lateinit var proxy: ProxyService
    private lateinit var engine: TranslationEngine
    private lateinit var server: FakeServer

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        engine = TranslationEngine.get(context)
        assumeTrue("no JavaScript sandbox on this device", engine.isSupported)
        clearWalletState(context)
        wallet = WalletStore(context)
        proxy = ProxyService(wallet, context)
        server = FakeServer()
        runBlocking {
            wallet.createPassword("ProxyCapTest!long-pass")
            wallet.addCredential("openai", "OpenAI", "sk-not-a-real-key")
            wallet.addCredential("ollama", "Mac", "sk-local", baseUrl = server.base)
        }
    }

    @After
    fun tearDown() {
        if (::server.isInitialized) server.close()
        if (::wallet.isInitialized) try { wallet.lock() } catch (_: Throwable) {}
        clearWalletState(context)
    }

    // ── Core's prices ────────────────────────────────────────────────────

    private val vectors by lazy {
        JSONObject(javaClass.classLoader!!.getResourceAsStream("cost.json")!!.bufferedReader().use { it.readText() })
    }

    private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
    private fun JSONObject.text(name: String): String? = if (isNull(name)) null else getString(name)

    @Test
    fun sharedPricingVectors() {
        for (c in vectors.getJSONArray("pricing").objects()) {
            val encoded = c.getBoolean("encoded")
            val e = c.getJSONObject("expect")
            assertEquals(
                c.getString("name"), RequestPricing(e.text("model"), e.optBoolean("free"), e.text("unpriced")),
                engine.requestPricing(c.getString("method"), c.getString("url"), if (encoded) null else c.text("body"), encoded),
            )
        }
    }

    /** One photo is more than the engine takes at a time. */
    @Test
    fun aRequestWithAPhotoHasAPrice() {
        val photo = "x".repeat(3_000_000)
        fun pricing(options: String) = engine.requestPricing(
            "POST", "https://api.openai.com/v1/chat/completions",
            """{"model":"gpt-6-luna",$options"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,$photo"}}]}]}""", false,
        )
        assertEquals(RequestPricing("gpt-6-luna"), pricing(""))
        assertEquals("the \"priority\" service tier", pricing("\"service_tier\":\"priority\",").unpriced)
    }

    @Test
    fun sharedCostVectors() {
        for (c in vectors.getJSONArray("costs").objects()) {
            val u = c.getJSONObject("usage")
            val expected = c.optJSONObject("expect")?.let { RequestCost.fromJson(it.toString()) }
            assertEquals(
                c.getString("name"), expected,
                engine.costOf(
                    u.getLong("inputTokens"), u.getLong("outputTokens"),
                    UsageParser.CacheParts(u.optLong("cacheReadTokens"), u.optLong("cacheWriteTokens"), u.optLong("cacheWriteLongTokens")),
                    c.getString("providerId"), c.text("model"),
                    if (c.getString("authMethod") == "oauth") AuthMethod.OAUTH else AuthMethod.API_KEY, Instant.parse(c.getString("at")).toEpochMilli(),
                ),
            )
        }
    }

    // ── The cap ──────────────────────────────────────────────────────────

    /** Cancels a call to anything but this device as it starts, and notes where it was going. */
    private class Sink : ProxyService.ResponseSink {
        val hosts = mutableListOf<String>()
        var status = 0
        override fun onCall(call: Call) {
            hosts += call.request().url.host
            if (hosts.last() != "127.0.0.1") call.cancel()
        }
        override fun onMeta(status: Int, statusText: String, headers: Map<String, String>) { this.status = status }
        override fun onChunk(chunk: String) {}
        override fun onBytes(chunk: ByteArray) {}
        override fun onDone() {}
    }

    private fun cap(microDollars: Long) = wallet.setAllowance(TokenAllowance(APP, monthlyLimit = microDollars))

    /** Where the request went, or the text it was refused with for the cap. */
    private fun ask(body: String, provider: String = "openai", url: String = CHAT, binary: Boolean = false, sink: Sink = Sink()): Pair<String?, Sink> = try {
        proxy.forward(APP, provider, url, "POST", mapOf("content-type" to "application/json"), body.toByteArray(), sink, binary)
        null to sink
    } catch (e: ProxyService.ProxyError) {
        assertEquals("QUOTA_EXCEEDED", e.code)
        assertEquals(429, e.status)
        e.message to sink
    } catch (_: java.io.IOException) {
        null to sink // cancelled by the sink
    }

    private fun spend(microDollars: Long) {
        val usage = UsageLedger.Usage(1, 10, 0)
        val admitted = wallet.admitRequest(APP, "openai", usage) { RequestPrice(RequestCost(0)) } as UsageLedger.Admission.Allowed
        wallet.settleUsage(admitted.reservation, usage, RequestCost(microDollars))
    }

    @Test
    fun aReachedCapContactsNobody() {
        cap(20_000)
        spend(19_999)
        assertEquals(listOf("api.openai.com"), ask(ASK).second.hosts)
        spend(1)
        val (refusal, sink) = ask(ASK)
        assertTrue(refusal, refusal!!.startsWith("$APP has reached its cap of $0.02 for this month (estimated). It starts again on "))
        assertEquals(emptyList<String>(), sink.hosts)
    }

    @Test
    fun whatHasNoPriceIsRefusedUnderACapOnly() {
        // More than the engine takes at a time, as with a photo.
        fun huge(options: String) = """{"model":"gpt-6.1-terra",$options"messages":[{"role":"user","content":"${"x".repeat(2_200_000)}"}]}"""
        val cases = listOf(
            Triple(CHAT, """{"model":"gpt-99","messages":[]}""", "gpt-99"),
            Triple(CHAT, """{"messages":[]}""", "a request that names no model"),
            Triple(CHAT, """{"model":"gpt-6.1-terra","service_tier":"priority","messages":[]}""", "the \"priority\" service tier"),
            Triple("https://api.openai.com/v1/embeddings", """{"model":"text-embedding-3-small","input":"hi"}""", "this kind of request"),
            Triple(CHAT, huge("\"service_tier\":\"priority\","), "the \"priority\" service tier"),
        )
        for ((url, body, what) in cases) {
            cap(1_000_000)
            val (refusal, sink) = ask(body, url = url)
            assertEquals("$APP has a monthly dollar cap, and Byoky doesn't know the price of $what. Set a token limit instead to allow it.", refusal)
            assertEquals(what, emptyList<String>(), sink.hosts)
            wallet.removeAllowance(APP)
            assertEquals(what, listOf("api.openai.com"), ask(body, url = url).second.hosts)
        }
        cap(1_000_000)
        assertEquals(listOf("api.openai.com"), ask(huge("")).second.hosts)
        assertTrue(ask(ASK, binary = true).first!!.contains("a request it can't read"))
    }

    /** The user's own machine costs nothing, and is logged as that. */
    @Test
    fun aLocalServerIsAllowedAndCovered() {
        cap(1_000_000)
        server.reply = FakeServer.Reply("application/json", """{"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":5}}""".toByteArray())
        val (refusal, sink) = ask("""{"model":"llama3.1","messages":[]}""", "ollama", LOCAL_CHAT)
        assertNull(refusal)
        assertEquals(200, sink.status)
        val entry = wallet.requestLogs.value.first()
        assertEquals(RequestCost.Coverage.LOCAL, entry.covered)
        assertNull(entry.cost)
        assertEquals(0L, wallet.spentThisMonth(APP))
    }

    /** A free local server with a paid backup: the backup is only called when the cap has room for it. */
    @Test
    fun aBackupNeedsAPriceAndRoomUnderTheCap() {
        server.reply = FakeServer.Reply("application/json", """{"error":{"message":"down"}}""".toByteArray(), status = 500)
        val body = """{"model":"llama3.1","messages":[]}"""
        fun hosts(model: String): List<String> {
            wallet.groups.value.filter { it.name == "Local" }.forEach { wallet.deleteGroup(it.id) }
            val group = wallet.createGroup("Local", "ollama", model = "llama3.1", backup = GroupBackup("openai", model = model))
            wallet.setAppGroup(APP, group.id)
            return ask(body, "ollama", LOCAL_CHAT).second.hosts
        }
        val both = listOf("127.0.0.1", "api.openai.com")
        assertEquals(both, hosts("gpt-6.1-terra"))
        assertEquals("without a cap a price isn't needed", both, hosts("gpt-99"))
        cap(1_000_000)
        assertEquals(both, hosts("gpt-6.1-terra"))
        assertEquals(listOf("127.0.0.1"), hosts("gpt-99"))
        assertEquals("the app gets the first key's error", 500, wallet.requestLogs.value.first().statusCode)
    }

    private companion object {
        const val APP = "https://app.example"
        const val CHAT = "https://api.openai.com/v1/chat/completions"
        const val LOCAL_CHAT = "http://localhost:11434/v1/chat/completions"
        const val ASK = """{"model":"gpt-6.1-terra","messages":[{"role":"user","content":"hi"}]}"""
    }
}
