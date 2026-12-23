package com.byoky.app.proxy

import com.byoky.app.data.AuthMethod
import com.byoky.app.data.Credential
import com.byoky.app.data.DEFAULT_GROUP_ID
import com.byoky.app.data.Group
import com.byoky.app.data.GroupBackup
import com.byoky.app.data.Provider
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RoutingResolverTest {

    /**
     * Shared routing vectors (packages/core/tests/vectors/routing.json),
     * written from core by scripts/gen-routing-vectors.mjs.
     */
    private val vectors = SharedVectors.load("routing.json")

    /**
     * Core's answers to the family questions (translate/families.ts and
     * autoRouteModelFor in routing.ts), from the vectors' provider table: the
     * JVM tests can't run the bundled core that answers them on a phone.
     */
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

    private val key1 = Credential(id = "k1", providerId = "anthropic", label = "key #1", createdAt = 2)
    private val key2 = Credential(id = "k2", providerId = "anthropic", label = "key #2", createdAt = 1)
    private val openai = Credential(id = "o1", providerId = "openai", label = "openai", createdAt = 1)

    @Test
    fun aGroupsPinnedKeyIsUsedWhenTheAppCallsTheGroupsOwnProvider() {
        val group = Group(id = "g", name = "Work", providerId = "anthropic", credentialId = "k2", model = "claude-x")
        val decision = RoutingResolver.resolve("anthropic", "claude-y", group, listOf(key1, key2), families)!!
        assertEquals("k2", decision.credential.id)
        assertEquals("claude-x", decision.modelOverride)
    }

    @Test
    fun aStalePinNeverFallsBackToAnotherKey() {
        val group = Group(id = "g", name = "Work", providerId = "anthropic", credentialId = "gone")
        assertNull(RoutingResolver.resolve("anthropic", "claude-y", group, listOf(key1, key2), families))
        assertNull(RoutingResolver.resolve("anthropic", null, group, listOf(key1, key2), null))
    }

    @Test
    fun withoutAPinTheFirstKeyOfTheProviderIsUsed() {
        val decision = RoutingResolver.resolve("anthropic", "m", Group.makeDefault(), listOf(key1, key2), families)!!
        assertEquals("k1", decision.credential.id)
        assertNull(decision.modelOverride)
    }

    @Test
    fun geminiAppsAreTranslatedUsingTheModelFromTheUrl() {
        val url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse".toHttpUrl()
        val body = "{\"contents\":[]}".toByteArray()
        val model = RoutingResolver.requestModel(url, body)
        assertEquals("gemini-2.5-pro", model)

        val group = Group(id = "g", name = "To OpenAI", providerId = "openai", model = "gpt-5.4")
        val routed = RoutingResolver.resolve("gemini", model, group, listOf(openai), families)!!
        assertEquals("gemini", routed.translation?.srcProviderId)
        assertEquals("gemini-2.5-pro", routed.translation?.srcModel)

        // Auto-routing too: no Gemini key, no group.
        val auto = RoutingResolver.resolve("gemini", model, null, listOf(key1), families)!!
        assertEquals("anthropic", auto.translation?.dstProviderId)
    }

    @Test
    fun geminiStreamingIsReadFromTheUrl() {
        val stream = "https://generativelanguage.googleapis.com/v1beta/models/g:streamGenerateContent?alt=sse".toHttpUrl()
        val plain = "https://generativelanguage.googleapis.com/v1beta/models/g:generateContent".toHttpUrl()
        assertTrue(RoutingResolver.isStreamingRequest("gemini", stream, "{}".toByteArray()))
        assertFalse(RoutingResolver.isStreamingRequest("gemini", plain, "{\"stream\":true}".toByteArray()))
        val openaiUrl = "https://api.openai.com/v1/chat/completions".toHttpUrl()
        assertTrue(RoutingResolver.isStreamingRequest("openai", openaiUrl, "{\"stream\":true}".toByteArray()))
        assertFalse(RoutingResolver.isStreamingRequest("openai", openaiUrl, "{}".toByteArray()))
    }

    /** Gemini goes by the URL, whatever the body says, escaped or not. */
    @Test
    fun aModelInTheUrlWinsOverTheBodys() {
        val base = "https://generativelanguage.googleapis.com/v1beta"
        val named = "{\"model\":\"from-body\"}".toByteArray()
        assertEquals("from-url", RoutingResolver.requestModel("$base/models/from-url:generateContent".toHttpUrl(), named))
        assertEquals("from-url", RoutingResolver.requestModel("$base/models/from-url%3AgenerateContent".toHttpUrl(), named))
        assertEquals("from-body", RoutingResolver.requestModel("$base/openai/chat/completions".toHttpUrl(), named))
        assertNull(RoutingResolver.requestModel("$base/models/:generateContent".toHttpUrl(), null))
        assertNull(RoutingResolver.requestModel("https://api.openai.com/v1/models/gpt-4o".toHttpUrl(), null))
    }

    // ── Pins must belong to the group's provider (F010) ──────────────────

    @Test
    fun aPinToAnotherProvidersKeyIsNeverUsed() {
        // Cross-family: group binds anthropic but pins the OpenAI key.
        val cross = Group(id = "g", name = "Tampered", providerId = "anthropic", credentialId = "o1", model = "claude-x")
        assertNull(RoutingResolver.resolve("gemini", "gemini-2.5-pro", cross, listOf(key1, openai), families))

        // Same-family swap: group binds groq but pins the OpenAI key. The
        // swap is refused, and the app's own key doesn't stand in for the
        // group either (F002).
        val swap = Group(id = "g", name = "Tampered", providerId = "groq", credentialId = "o1")
        assertNull(RoutingResolver.resolve("openai", "gpt-5.5", swap, listOf(openai), families))

        // Direct: group binds openai but pins an Anthropic key.
        val direct = Group(id = "g", name = "Tampered", providerId = "openai", credentialId = "k1")
        assertNull(RoutingResolver.resolve("openai", "gpt-5.5", direct, listOf(key1, openai), families))
        assertNull(RoutingResolver.resolve("openai", null, direct, listOf(key1, openai), null))
    }

    // ── A group bound elsewhere never falls back to the app's key (F002) ─

    @Test
    fun aGroupBoundToAnotherProviderNeverFallsBackToTheAppsOwnKey() {
        val deepseek = Credential(id = "d1", providerId = "deepseek", label = "ds", createdAt = 1)
        val ollama = Credential(id = "l1", providerId = "ollama", label = "local", createdAt = 1, baseUrl = "http://localhost:11434")
        val gemini = Credential(id = "gm", providerId = "gemini", label = "gemini", createdAt = 1)
        // No model, and DeepSeek has no routing default.
        val toDeepSeek = Group(id = "g", name = "DeepSeek", providerId = "deepseek")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", toDeepSeek, listOf(key1, deepseek), families))
        // A local-server group without a model.
        val localNoModel = Group(id = "g", name = "Local", providerId = "ollama")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", localNoModel, listOf(key1, ollama), families))
        // A local-server group whose key was deleted, cross-family and same-family.
        val local = Group(id = "g", name = "Local", providerId = "ollama", model = "llama3.3")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", local, listOf(key1), families))
        assertNull(RoutingResolver.resolve("openai", "gpt-5.5", local, listOf(openai), families))
        assertNull(RoutingResolver.canServe("openai", local, listOf(openai), families))
        // A stale pin.
        val stalePin = Group(id = "g", name = "Gemini", providerId = "gemini", credentialId = "removed")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", stalePin, listOf(key1, gemini), families))
        // Without the translation engine, only the app's own provider counts.
        assertNull(RoutingResolver.resolve("openai", null, local, listOf(openai), null))
        assertNull(RoutingResolver.resolve("anthropic", null, toDeepSeek, listOf(key1), null))
        // The default group binds nothing: the app's own key serves it.
        assertEquals("k1", RoutingResolver.resolve("anthropic", null, Group.makeDefault(), listOf(key1), null)?.credential?.id)
    }

    // ── Requests that name no model are routed too (F041) ────────────────

    /**
     * A GET or a multipart upload names no model. The group still routes it
     * (ProxyService then refuses it as not a chat request), as core does; it
     * doesn't go out on the key the group routes this app away from.
     */
    @Test
    fun aRequestWithoutAModelIsRoutedByItsGroup() {
        val toClaude = Group(id = "g", name = "Claude", providerId = "anthropic", model = "claude-sonnet-4-6")
        val routed = RoutingResolver.resolve("openai", null, toClaude, listOf(key1, openai), families)!!
        assertEquals("k1", routed.credential.id)
        assertEquals("anthropic", routed.translation?.dstProviderId)
        assertEquals("", routed.translation?.srcModel)
        // Auto-routing doesn't depend on the model either.
        val auto = RoutingResolver.resolve("anthropic", null, null, listOf(openai), families)!!
        assertEquals("o1", auto.credential.id)
        assertEquals("gpt-5.5", auto.translation?.dstModel)
    }

    // ── Phones that can't route (no JavaScriptSandbox) (F047) ────────────

    /** What TranslationEngine answers on a phone without JavaScriptSandbox: every call fails. */
    private val noSandbox = object : RoutingResolver.Families {
        override fun shouldTranslate(srcProviderId: String, dstProviderId: String) = false
        override fun sameFamily(srcProviderId: String, dstProviderId: String) = false
        override fun autoRouteModel(providerId: String): String? = null
    }

    @Test
    fun withoutTheSandboxAGroupBoundElsewhereServesNothing() {
        val ollama = Credential(id = "l1", providerId = "ollama", label = "local", createdAt = 1, baseUrl = "http://localhost:11434")
        val local = Group(id = "g", name = "Local", providerId = "ollama", model = "llama3.2")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", local, listOf(key1, ollama), noSandbox))
        assertNull(RoutingResolver.resolve("openai", "gpt-5.5", local, listOf(openai, ollama), noSandbox))
        assertNull(RoutingResolver.canServe("anthropic", local, listOf(key1, ollama), noSandbox))
        // A group on the app's own provider still works.
        val own = Group(id = "g", name = "Claude", providerId = "anthropic")
        assertEquals("k1", RoutingResolver.resolve("anthropic", "m", own, listOf(key1), noSandbox)?.credential?.id)
    }

    @Test
    fun withoutTheSandboxTheMessageSaysRoutingIsUnavailableNotThatAKeyIsMissing() {
        val ollama = Credential(id = "l1", providerId = "ollama", label = "local", createdAt = 1, baseUrl = "http://localhost:11434")
        val local = Group(id = "g", name = "Local", providerId = "ollama", model = "llama3.2")
        val message = RoutingResolver.noCredentialMessage("anthropic", listOf(ollama), local, noSandbox, routingSupported = false)
        assertEquals(
            "This phone can't route requests to another provider: that needs Android System WebView 110 or newer. " +
                "Update Android System WebView from the Play Store, or move this app out of the group \"Local\", " +
                "which routes it to Ollama (local).",
            message,
        )
        // No group, keys only for other providers: only this provider's key helps.
        val noGroup = RoutingResolver.noCredentialMessage("anthropic", listOf(openai), null, noSandbox, routingSupported = false)
        assertTrue(noGroup, noGroup.startsWith("No API key for Anthropic found. This phone can't route"))
        // Where the phone can route, the group's missing key or model is named as before.
        assertEquals(
            "No API key for Ollama (local) found. Add one to your wallet, or assign this app to a provider you already have a key for.",
            RoutingResolver.noCredentialMessage("anthropic", listOf(key1), local, families, routingSupported = true),
        )
        assertEquals(
            "No API key for Anthropic found. You have keys for: Google Gemini, OpenAI. Add one, or assign this app to one of those providers.",
            RoutingResolver.noCredentialMessage(
                "anthropic", listOf(openai, Credential(id = "gm", providerId = "gemini", label = "g", createdAt = 1)), null, families, routingSupported = true,
            ),
        )
        val deepseek = Credential(id = "d1", providerId = "deepseek", label = "ds", createdAt = 1)
        assertEquals(
            "This app's group routes it to DeepSeek, which needs a model to translate Anthropic requests. Set a model on the group.",
            RoutingResolver.noCredentialMessage("anthropic", listOf(deepseek), Group(id = "g", name = "DS", providerId = "deepseek"), families, routingSupported = true),
        )
        // A pin to a key that's gone is named first.
        val stale = Group(id = "g", name = "Work", providerId = "anthropic", credentialId = "gone")
        assertTrue(RoutingResolver.noCredentialMessage("anthropic", listOf(key1), stale, families, routingSupported = true)
            .startsWith("The key this app's group \"Work\" is pinned to"))
    }

    // ── Model-less cross-family groups (F099) ────────────────────────────

    @Test
    fun aCrossFamilyGroupWithoutAModelUsesTheProvidersRoutingModel() {
        val group = Group(id = "g", name = "To OpenAI", providerId = "openai")
        val decision = RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", group, listOf(key1, openai), families)!!
        assertEquals("o1", decision.credential.id)
        assertEquals("gpt-5.5", decision.translation?.dstModel)
    }

    @Test
    fun aCrossFamilyGroupWithoutAModelOrRoutingDefaultIsNotRouted() {
        val deepseek = Credential(id = "d1", providerId = "deepseek", label = "ds", createdAt = 1)
        val group = Group(id = "g", name = "To DeepSeek", providerId = "deepseek")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", group, listOf(deepseek), families))
    }

    // ── Auto-routing uses core's per-provider model (F015, F100) ─────────

    @Test
    fun autoRoutingTakesTheModelFromCore() {
        val auto = RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", null, listOf(openai), families)!!
        assertEquals("o1", auto.credential.id)
        assertEquals("gpt-5.5", auto.translation?.dstModel)
    }

    @Test
    fun autoRoutingSkipsProvidersWithoutARoutingModel() {
        val deepseek = Credential(id = "d1", providerId = "deepseek", label = "ds", createdAt = 9)
        val ollama = Credential(id = "l1", providerId = "ollama", label = "local", createdAt = 9, baseUrl = "http://localhost:11434")
        assertNull(RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", null, listOf(deepseek, ollama), families))
        val decision = RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", null, listOf(deepseek, ollama, openai), families)!!
        assertEquals("o1", decision.credential.id)
    }

    // ── Local servers route as openai-family destinations (F032) ─────────

    @Test
    fun groupsBoundToALocalServerRoute() {
        val ollama = Credential(id = "l1", providerId = "ollama", label = "local", createdAt = 1, baseUrl = "http://localhost:11434")
        val group = Group(id = "g", name = "Local", providerId = "ollama", model = "llama3.1")
        val swap = RoutingResolver.resolve("openai", "gpt-5.5", group, listOf(ollama, openai), families)!!
        assertEquals("ollama", swap.swapToProviderId)
        assertEquals("llama3.1", swap.swapDstModel)
        val translated = RoutingResolver.resolve("anthropic", "claude-sonnet-4-6", group, listOf(ollama), families)!!
        assertEquals("ollama", translated.translation?.dstProviderId)
        assertEquals("llama3.1", translated.translation?.dstModel)
    }

    /** A request meant for a local server never goes to a cloud key unless a group says so (R2-01). */
    @Test
    fun aRequestForALocalServerIsNeverAutoRoutedToACloudKey() {
        val gemini = Credential(id = "gm", providerId = "gemini", label = "gemini", createdAt = 1)
        val cohere = Credential(id = "co", providerId = "cohere", label = "cohere", createdAt = 1)
        for (local in listOf("ollama", "lm_studio")) {
            assertNull(RoutingResolver.resolve(local, "llama3.1", null, listOf(key1, gemini, cohere), families))
            assertNull(RoutingResolver.resolve(local, "llama3.1", Group.makeDefault(), listOf(key1, gemini, cohere), families))
            assertNull(RoutingResolver.canServe(local, null, listOf(key1, gemini, cohere), families))
        }
        // A group the user set still routes it.
        val toClaude = Group(id = "g", name = "Claude", providerId = "anthropic", model = "claude-sonnet-4-6")
        val routed = RoutingResolver.resolve("ollama", "llama3.1", toClaude, listOf(key1), families)!!
        assertEquals("k1", routed.credential.id)
        assertEquals("anthropic", routed.translation?.dstProviderId)
    }

    // ── Shared routing vectors (F092) ────────────────────────────────────

    /** Every provider of the wallet is in the vectors' table, and no other. */
    @Test
    fun theVectorsCoverEveryProvider() {
        val table = vectors.getJSONObject("providers")
        assertEquals(Provider.all.map { it.id }.sorted(), table.keys().asSequence().toList().sorted())
    }

    /** The routing decisions every wallet makes the same way. */
    @Test
    fun sharedRoutingVectors() {
        val cases = vectors.getJSONArray("cases")
        assertTrue(cases.length() > 40)
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val name = c.getString("name")
            val requested = c.getString("requested")
            val model = if (c.isNull("model")) null else c.getString("model")
            val group = c.optJSONObject("group")?.let { g ->
                val providerId = g.getString("providerId")
                Group(
                    id = if (providerId.isEmpty()) DEFAULT_GROUP_ID else "g",
                    name = "Group",
                    providerId = providerId,
                    credentialId = if (g.isNull("credentialId")) null else g.getString("credentialId"),
                    model = if (g.isNull("model")) null else g.getString("model"),
                )
            }
            val keys = c.getJSONArray("credentials")
            val credentials = (0 until keys.length()).map { k ->
                val key = keys.getJSONObject(k)
                Credential(
                    id = key.getString("id"), providerId = key.getString("providerId"), label = "key",
                    authMethod = SharedVectors.authMethod(key), createdAt = key.getLong("createdAt"),
                )
            }

            val decision = RoutingResolver.resolve(requested, model, group, credentials, families)
            // Connect availability is the same decision without a model.
            assertEquals(name, decision?.credential?.id, RoutingResolver.canServe(requested, group, credentials, families)?.id)
            // And the message says why, exactly where a setup token is the reason.
            val retired = name.startsWith("retired:") && decision == null
            assertEquals(name, retired, RoutingResolver.isRetired(requested, group, credentials, families))
            assertEquals(name, retired, message(requested, group, credentials) == RETIRED)
            val expect = c.optJSONObject("expect")
            if (expect == null) {
                assertNull(name, decision)
                continue
            }
            assertNotNull(name, decision)
            decision!!
            assertEquals(name, expect.getString("credential"), decision.credential.id)
            val translation = expect.optJSONObject("translation")
            assertEquals(name, translation?.getString("dstProviderId"), decision.translation?.dstProviderId)
            assertEquals(name, translation?.getString("dstModel"), decision.translation?.dstModel)
            decision.translation?.let {
                assertEquals(name, requested, it.srcProviderId)
                assertEquals(name, model.orEmpty(), it.srcModel)
            }
            val swap = expect.optJSONObject("swap")
            assertEquals(name, swap?.getString("dstProviderId"), decision.swapToProviderId)
            assertEquals(name, swap?.takeUnless { it.isNull("dstModel") }?.getString("dstModel"), decision.swapDstModel)
            assertEquals(name, if (expect.isNull("modelOverride")) null else expect.getString("modelOverride"), decision.modelOverride)
        }
    }

    private fun message(requested: String, group: Group?, credentials: List<Credential>, engine: RoutingResolver.Families? = families) =
        RoutingResolver.noCredentialMessage(requested, credentials, group, engine, routingSupported = true)

    /** Without the translation engine too, and in no message it counts as a key. */
    @Test
    fun whatIsLeftOfASetupTokenIsNoKey() {
        val token = Credential(id = "t1", providerId = "anthropic", label = "Plan", authMethod = AuthMethod.OAUTH, createdAt = 0)
        assertNull(RoutingResolver.resolve("anthropic", "m", null, listOf(token, key1), null))
        assertEquals(RETIRED, message("anthropic", null, listOf(token, key1), engine = null))
        assertEquals("k1", RoutingResolver.resolve("anthropic", "m", null, listOf(key1, token), null)?.credential?.id)

        val group = Group(id = "g", name = "G", providerId = "anthropic", credentialId = "k1", backup = GroupBackup("anthropic", "t1"))
        assertNull(RoutingResolver.resolveBackup("anthropic", "m", group, listOf(key1, token), null))
        assertEquals(
            "No API key for Ollama (local) found. You have keys for: OpenAI. Add one, or assign this app to one of those providers.",
            message("ollama", null, listOf(token, openai)),
        )
        assertEquals("No API keys in your wallet. Add a key for any provider to get started.", message("ollama", null, listOf(token)))
    }

    // ── Connect availability (F101) ──────────────────────────────────────

    @Test
    fun canServeIsModelAgnosticAndFollowsRouting() {
        // OpenAI key only, no group: an anthropic app is auto-routed.
        assertEquals("o1", RoutingResolver.canServe("anthropic", null, listOf(openai), families)?.id)
        // A group pinned to a key that's gone can't serve its provider.
        val stale = Group(id = "g", name = "Work", providerId = "openai", credentialId = "gone")
        assertNull(RoutingResolver.canServe("openai", stale, listOf(openai), families))
        // Same dialect as the only key, but no group swaps to it: unavailable.
        assertNull(RoutingResolver.canServe("mistral", null, listOf(openai), families))
        // A cross-family app is auto-routed; Cohere has no key, so it's served by OpenAI.
        assertEquals("o1", RoutingResolver.canServe("cohere", null, listOf(openai), families)?.id)
    }

    // R4-03: Gemini takes the model from the URL and ignores a body `model`,
    // so a group's pinned model has to go into the URL.
    @Test
    fun geminiUrlNamesThePinnedModel() {
        val base = "https://generativelanguage.googleapis.com/v1beta/models/"
        assertEquals(
            base + "gemini-3.8-flash:generateContent",
            RoutingResolver.geminiUrl((base + "gemini-2.5-flash:generateContent").toHttpUrl(), "gemini-3.8-flash").toString(),
        )
        assertEquals(
            base + "gemini-3.8-flash:streamGenerateContent?alt=sse",
            RoutingResolver.geminiUrl((base + "gemini-2.5-flash:streamGenerateContent?alt=sse").toHttpUrl(), "gemini-3.8-flash").toString(),
        )
        assertEquals(
            base + "tuned%20model:countTokens",
            RoutingResolver.geminiUrl((base + "gemini-2.5-pro:countTokens").toHttpUrl(), "tuned model").toString(),
        )
        assertNull(RoutingResolver.geminiUrl((base + "text-embedding-004:embedContent").toHttpUrl(), "gemini-3.8-flash"))
        assertNull(RoutingResolver.geminiUrl("https://generativelanguage.googleapis.com/v1beta/models".toHttpUrl(), "gemini-3.8-flash"))
        assertNull(RoutingResolver.geminiUrl((base + ":generateContent").toHttpUrl(), "gemini-3.8-flash"))
        // The OpenAI-compatible endpoint names the model in the body: the pin goes there.
        assertNull(RoutingResolver.geminiUrl("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions".toHttpUrl(), "gemini-3.8-flash"))
    }

    private companion object {
        /** Core's buildNoCredentialMessage for a route that leads to a setup token. */
        const val RETIRED = "This app used a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Add an Anthropic API key to your wallet."
    }
}
