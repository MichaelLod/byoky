package com.byoky.app.proxy

import com.byoky.app.data.AuthMethod
import com.byoky.app.data.BackupDraft
import com.byoky.app.data.BackupReason
import com.byoky.app.data.BackupUse
import com.byoky.app.data.Credential
import com.byoky.app.data.Group
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.LimitedKeys
import com.byoky.app.data.RequestLog
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/**
 * A group's backup: the rules shared with core and iOS, and what the proxy
 * does with them. The same cases as the extension's background-backup.test.ts.
 */
class BackupTest {
    private val vectors = SharedVectors.load("routing.json")

    private val families = object : RoutingResolver.Families {
        private val table = vectors.getJSONObject("providers")
        private fun field(providerId: String, name: String): String? =
            table.optJSONObject(providerId)?.takeUnless { it.isNull(name) }?.getString(name)
        override fun shouldTranslate(srcProviderId: String, dstProviderId: String): Boolean {
            val a = field(srcProviderId, "family") ?: return false
            val b = field(dstProviderId, "family") ?: return false
            return a != b
        }
        override fun sameFamily(srcProviderId: String, dstProviderId: String): Boolean =
            field(srcProviderId, "family")?.let { it == field(dstProviderId, "family") } ?: false
        override fun autoRouteModel(providerId: String): String? = field(providerId, "autoRouteModel")
    }

    // ── Shared rules ─────────────────────────────────────────────────────

    private fun JSONObject.text(name: String): String? = if (isNull(name)) null else getString(name)

    @Test
    fun sharedBackupVectors() {
        val cases = vectors.getJSONArray("backups")
        assertTrue(cases.length() > 12)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val name = c.getString("name")
            val g = c.getJSONObject("group")
            val group = Group(
                id = "g", name = "Group", providerId = g.getString("providerId"),
                credentialId = g.text("credentialId"), model = g.text("model"),
                backup = g.optJSONObject("backup")?.let { GroupBackup(it.getString("providerId"), it.text("credentialId"), it.text("model")) },
            )
            val keys = c.getJSONArray("credentials").let { a ->
                (0 until a.length()).map { a.getJSONObject(it) }
                    .map { Credential(id = it.getString("id"), providerId = it.getString("providerId"), label = "key", createdAt = it.getLong("createdAt")) }
            }
            val decision = RoutingResolver.resolveBackup(c.getString("requested"), "m", group, keys, families)
            val expect = c.optJSONObject("expect")
            if (expect == null) {
                assertNull(name, decision)
                continue
            }
            assertNotNull(name, decision)
            assertEquals(name, expect.getString("credential"), decision!!.credential.id)
            val translation = expect.optJSONObject("translation")
            assertEquals(name, translation?.getString("dstProviderId"), decision.translation?.dstProviderId)
            assertEquals(name, translation?.getString("dstModel"), decision.translation?.dstModel)
            val swap = expect.optJSONObject("swap")
            assertEquals(name, swap?.getString("dstProviderId"), decision.swapToProviderId)
            assertEquals(name, swap?.text("dstModel"), decision.swapDstModel)
            assertEquals(name, expect.text("modelOverride"), decision.modelOverride)
        }
    }

    @Test
    fun sharedBackupStatuses() {
        val statuses = vectors.getJSONObject("backupStatuses")
        assertTrue(statuses.length() > 20)
        for (status in statuses.keys()) {
            assertEquals(status, statuses.getBoolean(status), RoutingResolver.isBackupStatus(status.toInt()))
        }
    }

    @Test
    fun sharedLimitWaits() {
        val waits = vectors.getJSONObject("limitWaits")
        val now = waits.getLong("now")
        val cases = waits.getJSONArray("cases")
        assertTrue(cases.length() > 10)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val header = c.text("retryAfter")
            assertEquals("retry-after: $header", c.getLong("waitMs"), RoutingResolver.limitWaitMs(header, now))
        }
    }

    /** Another key of the group's provider answers with the group's model; another provider doesn't. */
    @Test
    fun anotherKeyOfTheProviderUsesTheGroupsModel() {
        fun model(backup: GroupBackup) = RoutingResolver.resolveBackup(
            "anthropic", "app-model",
            Group(id = "g", name = "G", providerId = "anthropic", credentialId = "a1", model = "group-model", backup = backup),
            listOf(claude, claude2, gpt), families,
        )?.routedModel
        assertEquals("group-model", model(GroupBackup("anthropic", "a2")))
        assertEquals("own-model", model(GroupBackup("anthropic", "a2", "own-model")))
        assertEquals(families.autoRouteModel("openai"), model(GroupBackup("openai", "o1")))
    }

    /** Without the translation engine only the app's own provider can be the backup. */
    @Test
    fun withoutAnEngineABackupIsAnotherKeyOfTheAppsProvider() {
        val keys = listOf(claude, claude2, gpt)
        fun resolve(backup: GroupBackup) = RoutingResolver.resolveBackup(
            "anthropic", "m", Group(id = "g", name = "G", providerId = "anthropic", credentialId = "a1", backup = backup), keys, null,
        )
        assertEquals("a2", resolve(GroupBackup("anthropic", "a2"))?.credential?.id)
        assertNull(resolve(GroupBackup("openai", "o1", "gpt-5.5")))
    }

    // ── The editor ───────────────────────────────────────────────────────

    private val claude = Credential(id = "a1", providerId = "anthropic", label = "Work")
    private val claude2 = Credential(id = "a2", providerId = "anthropic", label = "Home")
    private val token = Credential(id = "oat", providerId = "anthropic", label = "Plan", authMethod = AuthMethod.OAUTH)
    private val gpt = Credential(id = "o1", providerId = "openai", label = "GPT")
    private val deepseek = Credential(id = "d1", providerId = "deepseek", label = "DS")
    private val local = Credential(id = "l1", providerId = "ollama", label = "Mac")
    private val all = listOf(gpt, claude, deepseek, token, claude2, local)

    private fun BackupDraft.on(providerId: String, group: Group? = null) =
        read(providerId, group, all) { if (it == "openai") "gpt-default" else null }

    private fun saves(providerId: String, credentialId: String, model: String? = null) =
        BackupDraft.Result.Backup(GroupBackup(providerId, credentialId, model))

    @Test
    fun choicesAreApiKeysWithTheGroupsProviderFirst() {
        assertEquals(listOf("a2", "o1", "d1", "l1"), BackupDraft.choices("anthropic", "a1", all).map { it.id })
        assertEquals(listOf("a2"), BackupDraft.choices("anthropic", "a1", all, canRoute = false).map { it.id })
    }

    @Test
    fun aSetupTokenTakesNoBackup() {
        assertTrue(BackupDraft.isOnSetupToken("anthropic", "oat", all))
        assertFalse(BackupDraft.isOnSetupToken("anthropic", null, all))
        assertTrue(BackupDraft.isOnSetupToken("anthropic", null, listOf(token, claude)))
        assertFalse(BackupDraft.isOnSetupToken("openai", null, all))
    }

    @Test
    fun anotherProviderNeedsAModelUnlessRoutingHasOne() {
        assertEquals(BackupDraft.Result.MissingModel, BackupDraft("d1").on("anthropic"))
        assertEquals(saves("deepseek", "d1", "deepseek-chat"), BackupDraft("d1", " deepseek-chat ").on("anthropic"))
        assertEquals(saves("openai", "o1"), BackupDraft("o1").on("anthropic"))
        assertEquals(saves("anthropic", "a2"), BackupDraft("a2").on("anthropic"))
        assertEquals(BackupDraft.Result.Backup(null), BackupDraft().on("anthropic"))
    }

    @Test
    fun aLocalGroupsPromptsLeaveTheDeviceOnlyWithAYes() {
        assertEquals(BackupDraft.Result.MissingConfirmation, BackupDraft("o1").on("ollama"))
        assertEquals(saves("openai", "o1"), BackupDraft("o1", leavesDevice = true).on("ollama"))
        assertEquals(saves("ollama", "l1", "llama3.3"), BackupDraft("l1", "llama3.3").on("lm_studio"))
    }

    /** A backup saved for a cloud group was never confirmed for a local one. */
    @Test
    fun movingAGroupToALocalServerAsksAgain() {
        val cloud = Group(id = "g", name = "G", providerId = "anthropic", backup = GroupBackup("openai", "o1"))
        assertEquals(BackupDraft.Result.MissingConfirmation, BackupDraft.of(cloud, all).on("ollama", cloud))
        val onOllama = cloud.copy(providerId = "ollama")
        assertEquals(saves("openai", "o1"), BackupDraft.of(onOllama, all).on("ollama", onOllama))
    }

    @Test
    fun aDeletedBackupKeyIsKeptAndNamed() {
        val backup = GroupBackup("openai", "gone", "gpt-5.5")
        val group = Group(id = "g", name = "G", providerId = "anthropic", backup = backup)
        assertEquals(BackupDraft.Result.Backup(backup), BackupDraft.of(group, all).on("anthropic", group))
        assertEquals("Backup: its key is no longer in your wallet", BackupDraft.line(backup, all))
        assertEquals("Backup: GPT (gpt-5.5)", BackupDraft.line(GroupBackup("openai", "o1", "gpt-5.5"), all))
        assertEquals("Backup: GPT (OpenAI)", BackupDraft.line(GroupBackup("openai"), all))
    }

    // ── Statistics ───────────────────────────────────────────────────────

    @Test
    fun whyABackupAnsweredInWords() {
        fun text(status: Int) = BackupReason("a1", status).text(all)
        assertEquals("Work couldn’t be reached", text(0))
        assertEquals("Work was over its limit", text(429))
        assertEquals("Work was out of credit", text(402))
        assertEquals("Work was refused (401)", text(401))
        assertEquals("Work’s provider had a problem (503)", text(503))
        assertEquals("A deleted key was over its limit", BackupReason("gone", 429).text(all))
    }

    @Test
    fun backupUsesShowOnBothKeys() {
        fun entry(served: Credential, status: Int?) = RequestLog(
            appOrigin = "https://a.example", providerId = "anthropic", method = "POST", url = "u", statusCode = 200,
            actualProviderId = served.providerId.takeIf { it != "anthropic" },
            credentialId = served.id, backupFor = status?.let { BackupReason("a1", it) },
        )
        val logs = listOf(entry(gpt, 429), entry(claude, null), entry(gpt, 429), entry(gpt, 0))
        for (key in listOf(claude, gpt)) {
            assertEquals(
                listOf("Answered by the backup (GPT): Work was over its limit" to 2, "Answered by the backup (GPT): Work couldn’t be reached" to 1),
                BackupUse.from(logs, key, all).map { it.text to it.requests },
            )
        }
        assertTrue(BackupUse.from(logs, deepseek, all).isEmpty())
    }

    // ── Sending ──────────────────────────────────────────────────────────

    private fun call(credential: Credential, model: String? = "m") = UpstreamCall(
        credential, credential.providerId, model, Request.Builder().url("https://upstream.example/").build(), "https://upstream.example/",
    )

    private val first = call(claude)
    private val second = call(claude2)
    private var now = 1_000_000L
    private val limited = LimitedKeys { now }
    private val answers = mutableMapOf<String, () -> Response>()
    private val called = mutableListOf<String>()
    private var cancelled = false

    private fun answer(status: Int, retryAfter: String? = null): () -> Response = {
        Response.Builder().request(first.request).protocol(Protocol.HTTP_1_1).code(status).message("m")
            .apply { retryAfter?.let { header("Retry-After", it) } }
            .body("answer $status".toResponseBody()).build()
    }

    private fun fetch(first: UpstreamCall = this.first, backup: UpstreamCall? = second) =
        UpstreamCall.fetch(first, { backup }, limited, { cancelled }) {
            called += it.credential.id
            answers.getValue(it.credential.id)()
        }

    @Test
    fun theBackupAnswersWhenTheGroupsKeyCannot() {
        answers["a2"] = answer(200)
        for (status in listOf(401, 402, 403, 429, 500, 503, 529)) {
            limited.clear()
            called.clear()
            answers["a1"] = answer(status)
            val served = fetch()
            assertEquals(listOf("a1", "a2"), called)
            assertEquals("answer 200", served.response.body!!.string())
            assertEquals("a2", served.call.credential.id)
            assertEquals(BackupReason("a1", status), served.backupFor)
        }
    }

    @Test
    fun theBackupAnswersWhenTheProviderCannotBeReached() {
        answers["a1"] = { throw IOException("down") }
        answers["a2"] = answer(200)
        assertEquals(BackupReason("a1", 0), fetch().backupFor)
    }

    @Test
    fun otherErrorsArePassedOn() {
        for (status in listOf(400, 404, 413, 422)) {
            called.clear()
            answers["a1"] = answer(status)
            val served = fetch()
            assertEquals(status, served.response.code)
            assertNull(served.backupFor)
            assertEquals(listOf("a1"), called)
        }
    }

    @Test
    fun bothFailingGivesTheFirstErrorUnread() {
        answers["a1"] = answer(503)
        for (backup in listOf(answer(500), answer(400), { throw IOException("down") })) {
            answers["a2"] = backup
            val served = fetch()
            assertEquals("answer 503", served.response.body!!.string())
            assertEquals("a1", served.call.credential.id)
            assertNull(served.backupFor)
        }
        answers["a1"] = { throw IOException("first") }
        assertEquals("first", assertThrows(IOException::class.java) { fetch() }.message)
    }

    @Test
    fun withoutABackupALimitedKeyIsStillAsked() {
        answers["a1"] = answer(429, "600")
        repeat(2) { assertEquals(429, fetch(backup = null).response.code) }
        assertEquals(listOf("a1", "a1"), called)
    }

    @Test
    fun aCancelledRequestNeverUsesTheBackup() {
        answers["a2"] = answer(200)
        answers["a1"] = { cancelled = true; throw IOException("Canceled") }
        assertThrows(IOException::class.java) { fetch() }
        cancelled = false
        answers["a1"] = { cancelled = true; answer(500)() }
        assertEquals(500, fetch().response.code)
        assertEquals(listOf("a1", "a1"), called)
    }

    @Test
    fun aRequestCancelledInTheBackupEndsThere() {
        answers["a1"] = answer(500)
        answers["a2"] = { cancelled = true; throw IOException("Canceled") }
        assertEquals("Canceled", assertThrows(IOException::class.java) { fetch() }.message)
    }

    @Test
    fun aLimitedKeyIsLeftAloneAsLongAsAsked() {
        answers["a1"] = answer(429, "600")
        answers["a2"] = answer(200)
        fetch()
        called.clear()
        now += 599_000
        assertEquals(BackupReason("a1", 429), fetch().backupFor)
        assertEquals(listOf("a2"), called)
        // Another model has a limit of its own.
        fetch(first = call(claude, "other"))
        assertEquals(listOf("a2", "a1", "a2"), called)
        now += 1_000
        fetch()
        assertEquals(listOf("a2", "a1", "a2", "a1", "a2"), called)
    }

    @Test
    fun aLimitedKeyIsAskedOnceMoreWhenTheBackupFails() {
        answers["a1"] = answer(429, "600")
        answers["a2"] = answer(500)
        fetch()
        called.clear()
        assertEquals(429, fetch().response.code)
        assertEquals(listOf("a2", "a1"), called)
    }

    /** Both at their limit: only the first is asked, and its answer is the app's. */
    @Test
    fun aLimitedBackupIsNotAsked() {
        answers["a1"] = answer(429, "600")
        answers["a2"] = answer(429, "600")
        fetch()
        called.clear()
        assertEquals("a1", fetch().call.credential.id)
        assertEquals(listOf("a1"), called)
    }
}
