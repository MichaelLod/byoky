package com.byoky.app.data

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.crypto.CryptoService
import com.byoky.app.proxy.ProxyService
import com.byoky.app.proxy.RoutingResolver
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.testing.FakeServer
import com.byoky.app.testing.clearWalletState
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * What becomes of the Claude setup tokens that 1.2.0 stored (openspec
 * drop-claude-subscription). The routing rule itself is in the JVM's
 * RoutingResolverTest and BackupTest, from the shared vectors.
 */
@RunWith(AndroidJUnit4::class)
class SetupTokenWalletTest {
    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        runBlocking { wallet.createPassword(PASSWORD) }
    }

    @After
    fun tearDown() {
        prefsDir().setWritable(true)
        wallet.lock()
        clearWalletState(context)
    }

    private fun prefsDir() = File(context.applicationInfo.dataDir, "shared_prefs")
    private fun vaultFile() = File(prefsDir(), "${VaultPrefs.FILE}.xml").readText()

    /** The names in the vault, encrypted, as its file has them. */
    private fun storedNames(): Set<String> = context.getSharedPreferences(VaultPrefs.FILE, Context.MODE_PRIVATE).all.keys.toSet()

    private fun secret(plaintext: String) = CryptoService.encrypt(plaintext, PASSWORD)

    /** Store the key of [id]; returns the name it has in the file. */
    private fun storeSecret(id: String, plaintext: String): String {
        val vault = VaultPrefs.open(context).prefs
        vault.edit().remove("key_$id").commit()
        val before = storedNames()
        vault.edit().putString("key_$id", secret(plaintext)).commit()
        return (storedNames() - before).single()
    }

    /**
     * The vault as 1.2.0 left it, byte for byte its JSON: a setup token that
     * a group and an app use, then an Anthropic and an OpenAI key. The wallet
     * stays locked. Returns the name the token is stored under.
     */
    private fun storeWalletOf120(backupServer: String = "http://127.0.0.1:9"): String {
        assertTrue(wallet.awaitLaunchCleanup())
        wallet.lock()
        val vault = VaultPrefs.open(context).prefs
        vault.edit()
            .putString("credentials", """[
                {"id":"T1","providerId":"anthropic","label":"Claude Max","authMethod":"OAUTH","createdAt":1761000000001},
                {"id":"A1","providerId":"anthropic","label":"Old key","authMethod":"API_KEY","createdAt":1761000000002},
                {"id":"O1","providerId":"openai","label":"OpenAI","authMethod":"API_KEY","createdAt":1761000000003},
                {"id":"L1","providerId":"ollama","label":"Mac","authMethod":"API_KEY","createdAt":1761000000004,"baseUrl":"$backupServer"}]""")
            .putString("key_A1", secret("sk-ant-api03-old"))
            .putString("key_O1", secret("sk-openai"))
            .putString("groups", """[
                {"id":"default","name":"Default","providerId":"","createdAt":1761000000001},
                {"id":"G1","name":"Plan","providerId":"anthropic","credentialId":"T1","createdAt":1761000000005,
                 "backup":{"providerId":"ollama","credentialId":"L1","model":"llama3.3"}},
                {"id":"G2","name":"Work","providerId":"openai","credentialId":"O1","createdAt":1761000000006,
                 "backup":{"providerId":"anthropic","credentialId":"T1"}}]""")
            .putString("requestLogs", """[
                {"id":"L1","appOrigin":"$APP","providerId":"anthropic","method":"POST","url":"https://api.anthropic.com/v1/messages",
                 "statusCode":200,"timestamp":1761000000007,"inputTokens":7,"outputTokens":3,"credentialId":"T1","cost":0,"covered":"subscription"}]""")
            .commit()
        return storeSecret("T1", "sk-ant-oat01-not-a-real-token")
    }

    private fun unlock() = runBlocking { assertEquals(UnlockResult.Success, wallet.unlock(PASSWORD)) }
    private fun credential(id: String) = wallet.credentials.value.first { it.id == id }
    private fun group(id: String) = wallet.groups.value.first { it.id == id }
    private fun labels() = wallet.credentials.value.map { it.label }
    private fun add(providerId: String, label: String, key: String) = runBlocking { wallet.addCredential(providerId, label, key) }

    // ── The update ───────────────────────────────────────────────────────

    @Test
    fun theFirstUnlockDeletesTheTokenAndKeepsItsEntry() {
        val token = storeWalletOf120()
        assertTrue(token in vaultFile())

        for (unlock in listOf("first", "second")) {
            if (unlock == "second") wallet.lock()
            unlock()
            assertFalse(unlock, token in vaultFile())
            assertFalse(unlock, wallet.hasSecret("T1"))
            assertEquals(unlock, listOf("T1", "A1", "O1", "L1"), wallet.credentials.value.map { it.id })
            assertTrue(unlock, credential("T1").isRetired)
            assertThrows(IllegalStateException::class.java) { wallet.decryptKey(credential("T1")) }
            // Its groups stay on it, or they would use the other keys.
            assertEquals(unlock, "T1", group("G1").credentialId)
            assertEquals(unlock, "T1", group("G2").backup?.credentialId)
            // Everything else is as it was, the history too.
            assertEquals(unlock, "sk-ant-api03-old", wallet.decryptKey(credential("A1")))
            assertEquals(unlock, "sk-openai", wallet.decryptKey(credential("O1")))
            assertEquals(unlock, RequestCost.Coverage.SUBSCRIPTION, wallet.requestLogs.value.single().covered)
        }
    }

    @Test
    fun aWriteThatFailsIsTriedAgain() {
        val token = storeWalletOf120()
        assertTrue(prefsDir().setWritable(false))
        unlock()
        assertEquals(WalletStatus.UNLOCKED, wallet.status.value)
        assertTrue(credential("T1").isRetired)
        assertThrows(IllegalStateException::class.java) { wallet.decryptKey(credential("T1")) }
        assertTrue("the write was meant to fail", token in vaultFile())

        wallet.lock()
        assertTrue(prefsDir().setWritable(true))
        unlock()
        assertFalse(token in vaultFile())
        assertTrue(credential("T1").isRetired)
    }

    /** 1.2.0 took one in the API key field too. */
    @Test
    fun aTokenStoredAsAnApiKeyBecomesAnEntryToo() {
        storeWalletOf120()
        val token = storeSecret("A1", "sk-ant-oat01-saved-as-a-key")
        assertTrue(prefsDir().setWritable(false))
        for (unlock in listOf("first, which can't write", "second", "third")) {
            if (unlock == "second") assertTrue(prefsDir().setWritable(true))
            wallet.lock()
            unlock()
            assertEquals(unlock, listOf("T1", "A1"), wallet.credentials.value.filter { it.isRetired }.map { it.id })
            assertEquals(unlock, unlock.startsWith("first"), token in vaultFile())
            assertEquals(unlock, "sk-openai", wallet.decryptKey(credential("O1")))
        }
        // Another start of the app reads the same.
        wallet.lock()
        wallet = WalletStore(context)
        unlock()
        assertTrue(credential("A1").isRetired)
        add("anthropic", "New", "sk-ant-api03-new")
        assertEquals(listOf("New", "OpenAI", "Mac"), labels())
    }

    // ── Adding a key ─────────────────────────────────────────────────────

    @Test
    fun noSetupTokenCanBeAdded() {
        for ((provider, key) in listOf("anthropic" to "sk-ant-oat01-x", "anthropic" to " \nsk-ant-oat01-x", "openai" to "sk-ant-oat02-x")) {
            val refusal = assertThrows(IllegalArgumentException::class.java) { add(provider, "Plan", key) }
            assertEquals("This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Use an API key from platform.claude.com.", refusal.message)
        }
        assertEquals(emptyList<Credential>(), wallet.credentials.value)
    }

    /** In its groups and in the list: an app without a group uses its provider's first key, and an older one mustn't get ahead of it. */
    @Test
    fun anAnthropicKeyTakesThePlaceOfTheEntry() {
        storeWalletOf120()
        unlock()
        add("anthropic", "New", "sk-ant-api03-new")
        for (when_ in listOf("now", "after an unlock")) {
            if (when_ != "now") {
                wallet.lock()
                wallet = WalletStore(context)
                unlock()
            }
            assertEquals(when_, listOf("New", "Old key", "OpenAI", "Mac"), labels())
            val new = wallet.credentials.value.first()
            assertFalse(when_, new.isRetired)
            assertEquals(when_, "sk-ant-api03-new", wallet.decryptKey(new))
            assertEquals(when_, new.id, group("G1").credentialId)
            assertEquals(when_, GroupBackup("ollama", "L1", "llama3.3"), group("G1").backup)
            assertEquals(when_, "O1", group("G2").credentialId)
            assertEquals(when_, GroupBackup("anthropic", new.id), group("G2").backup)
        }
    }

    @Test
    fun anotherProvidersKeyChangesNothing() {
        storeWalletOf120()
        unlock()
        val groups = wallet.groups.value
        add("gemini", "Gemini", "AIza-x")
        assertEquals(listOf("Claude Max", "Old key", "OpenAI", "Mac", "Gemini"), labels())
        assertEquals(groups, wallet.groups.value)
    }

    // ── Groups and the entry itself ──────────────────────────────────────

    @Test
    fun aGroupMayStayOnAnEntryButNoneIsMovedToOne() {
        storeWalletOf120()
        unlock()
        fun refusal(change: () -> Unit) = try { change(); null } catch (e: WalletStore.GroupError) { e.message }
        val retired = "Claude setup tokens are no longer supported. Pick an API key."
        assertEquals(retired, refusal { wallet.createGroup("New", "anthropic", credentialId = "T1") })
        val other = wallet.createGroup("New", "anthropic", credentialId = "A1")
        assertEquals(retired, refusal { wallet.updateGroup(other.id, credentialId = "T1") })
        assertEquals("A backup has to be an API key", refusal { wallet.updateGroup(other.id, backup = GroupBackup("anthropic", "T1")) })
        assertNull(refusal { wallet.updateGroup("G1", name = "Renamed", providerId = "anthropic", credentialId = "T1") })
        assertEquals("T1", group("G1").credentialId)
    }

    @Test
    fun deletingTheEntryWorksLikeDeletingAKey() {
        storeWalletOf120()
        unlock()
        wallet.removeCredential(credential("T1"))
        assertEquals(listOf("Old key", "OpenAI", "Mac"), labels())
        assertNull(group("G1").credentialId)
    }

    // ── Backup files ─────────────────────────────────────────────────────

    @Test
    fun anExportLeavesTheEntryOut() {
        storeWalletOf120()
        unlock()
        val file = runBlocking { WalletBackup(wallet).export("pw") }
        assertEquals(listOf("Old key", "OpenAI", "Mac"), BackupFile.decode(file, "pw").map { it.label })
    }

    /** The others are added, and none takes the place of the entry. */
    @Test
    fun anImportLeavesTokensOutAndReplacesNoEntry() {
        storeWalletOf120()
        unlock()
        val groups = wallet.groups.value
        fun entry(label: String, secret: String, method: String = "api_key", field: String = "encryptedKey") = JSONObject()
            .put("providerId", "anthropic").put("label", label).put("authMethod", method).put("createdAt", 1761000000000)
            .put(field, CryptoService.encrypt(secret, "pw"))
        val payload = JSONObject().put("version", 2).put("credentials", JSONArray()
            .put(entry("Max", "sk-ant-oat01-a", "oauth", "encryptedAccessToken"))
            .put(entry("Saved as a key", "sk-ant-oat01-b"))
            .put(entry("Same", "sk-ant-api03-old"))
            .put(entry("Fresh", "sk-ant-api03-fresh")))
        val summary = runBlocking { WalletBackup(wallet).import(CryptoService.encrypt(payload.toString(), "pw"), "pw") }
        assertEquals(WalletBackup.ImportSummary(imported = 1, duplicates = 1, unsupported = 0, setupTokens = 2), summary)
        assertEquals(listOf("Claude Max", "Old key", "OpenAI", "Mac", "Fresh"), labels())
        assertEquals(groups, wallet.groups.value)
    }

    /** Automatic routing takes a provider's newest key: one from a file must not get the token's apps, however new it is. */
    @Test
    fun anImportedKeyDoesNotTakeOverTheTokensApps() {
        storeWalletOf120()
        unlock()
        listOf("A1", "O1", "L1").forEach { wallet.removeCredential(credential(it)) }
        val proxy = ProxyService(wallet, context)
        assumeTrue("no JavaScript sandbox on this device", TranslationEngine.get(context).isSupported)
        fun refusal() = assertThrows(ProxyService.ProxyError::class.java) {
            proxy.forward(APP, "openai", "https://api.openai.com/v1/chat/completions", "POST", mapOf("content-type" to "application/json"),
                """{"model":"gpt-5.5","messages":[{"role":"user","content":"hi"}]}""".toByteArray(), Sink())
        }.message
        assertEquals(RoutingResolver.RETIRED_MESSAGE, refusal())

        val newer = 1766000000000
        val file = runBlocking {
            BackupFile.encode(listOf(
                BackupFile.PlainCredential("anthropic", "Newer", newer, null, "sk-ant-api03-a"),
                BackupFile.PlainCredential("anthropic", "Older", 1700000000000, null, "sk-ant-api03-b"),
                BackupFile.PlainCredential("gemini", "Gemini", newer, null, "AIza-c"),
            ), "pw")
        }
        assertEquals(3, runBlocking { WalletBackup(wallet).import(file, "pw") }.imported)
        assertEquals(listOf("Claude Max", "Newer", "Older", "Gemini"), labels())
        assertEquals(RoutingResolver.RETIRED_MESSAGE, refusal())
        assertEquals(listOf(1761000000001, 1761000000000, 1700000000000, newer), wallet.credentials.value.map { it.createdAt })

        // The user's own decision: the entry goes, and the app gets a key.
        wallet.removeCredential(credential("T1"))
        assertEquals("Newer", proxy.canServe(APP, "openai")?.label)
    }

    // ── An app that used the token ───────────────────────────────────────

    /** Notes the key a call would have gone out with, and cancels it: nothing reaches a provider. */
    private class Sink : ProxyService.ResponseSink {
        var key: String? = null
        override fun onCall(call: Call) {
            key = call.request().header("x-api-key")
            call.cancel()
        }
        override fun onMeta(status: Int, statusText: String, headers: Map<String, String>) = error("answered")
        override fun onChunk(chunk: String) {}
        override fun onBytes(chunk: ByteArray) {}
        override fun onDone() {}
    }

    /**
     * It gets no answer and the reason, whatever other keys there are and
     * whatever its group's backup, until the user adds an API key.
     */
    @Test
    fun itsAppIsRefusedUntilAnApiKeyIsAdded() {
        FakeServer().use { server ->
            storeWalletOf120(backupServer = server.base)
            unlock()
            val proxy = ProxyService(wallet, context)
            fun ask(): Pair<String?, Exception?> {
                val sink = Sink()
                val error = try {
                    proxy.forward(APP, "anthropic", "https://api.anthropic.com/v1/messages", "POST", mapOf("content-type" to "application/json"),
                        """{"model":"claude-sonnet-4-6","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}""".toByteArray(), sink)
                    null
                } catch (e: Exception) { e }
                return sink.key to error
            }
            val logged = wallet.requestLogs.value
            for (groupId in listOf(DEFAULT_GROUP_ID, "G1")) {
                wallet.setAppGroup(APP, groupId)
                assertNull(groupId, proxy.canServe(APP, "anthropic"))
                val (key, error) = ask()
                assertNull(groupId, key)
                error as ProxyService.ProxyError
                assertEquals(groupId, "PROVIDER_UNAVAILABLE", error.code)
                assertEquals(groupId, 403, error.status)
                assertEquals(groupId, "This app used a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Add an Anthropic API key to your wallet.", error.message)
            }
            assertEquals(0, server.requests.size)
            assertEquals(logged, wallet.requestLogs.value)

            add("anthropic", "New", "sk-ant-api03-new")
            for (groupId in listOf(DEFAULT_GROUP_ID, "G1")) {
                wallet.setAppGroup(APP, groupId)
                assertEquals(groupId, "sk-ant-api03-new", ask().first)
            }
            assertEquals(0, server.requests.size)
        }
    }

    /** One that no unlock has made an entry of, since the check runs once per wallet. */
    @Test
    fun aTokenStoredAsAnApiKeyIsNeitherSentNorExported() {
        storeWalletOf120()
        unlock()
        wallet.removeCredential(credential("T1"))
        storeSecret("A1", "sk-ant-oat01-saved-as-a-key")
        wallet.lock()
        unlock()
        assertFalse(credential("A1").isRetired)

        assertThrows(IllegalStateException::class.java) { wallet.decryptKey(credential("A1")) }
        val sink = Sink()
        val error = assertThrows(ProxyService.ProxyError::class.java) {
            ProxyService(wallet, context).forward(APP, "anthropic", "https://api.anthropic.com/v1/messages", "POST",
                mapOf("content-type" to "application/json"), """{"model":"claude-sonnet-4-6","messages":[]}""".toByteArray(), sink)
        }
        assertEquals(listOf("PROVIDER_UNAVAILABLE", RoutingResolver.RETIRED_MESSAGE), listOf(error.code, error.message))
        assertNull(sink.key)
        val file = runBlocking { WalletBackup(wallet).export("pw") }
        assertEquals(listOf("OpenAI", "Mac"), BackupFile.decode(file, "pw").map { it.label })
    }

    private companion object {
        const val PASSWORD = "SetupTokenWalletTest!long"
        const val APP = "https://app.example"
    }
}
