package com.byoky.app.proxy

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Header parity with core `buildHeaders` (packages/core/src/proxy-utils.ts). */
class ProviderAuthTest {

    private fun apply(providerId: String, key: String, vararg incoming: Pair<String, String>) =
        mutableMapOf(*incoming).also { ProviderAuth.apply(it, providerId, key) }

    /** packages/core/tests/vectors/anthropic-headers.json: core buildHeaders' output. */
    @Test
    fun anthropicMatchesTheSharedVectors() {
        val vectors = SharedVectors.load("anthropic-headers.json").getJSONArray("headers")
        assertTrue(vectors.length() > 0)
        for (i in 0 until vectors.length()) {
            val v = vectors.getJSONObject(i)
            val input = v.getJSONObject("headers").let { h -> h.keys().asSequence().map { it to h.getString(it) }.toList() }
            val expected = v.getJSONObject("expected").let { h -> h.keys().asSequence().associateWith { h.getString(it) } }
            assertEquals(v.getString("name"), expected, apply("anthropic", v.getString("apiKey"), *input.toTypedArray()))
        }
    }

    @Test
    fun otherProviders() {
        assertEquals(mapOf("api-key" to "az"), apply("azure_openai", "az"))
        assertEquals(mapOf("x-goog-api-key" to "AIza"), apply("gemini", "AIza"))
        assertEquals(mapOf("authorization" to "Bearer sk"), apply("openai", "sk"))
        assertEquals(mapOf("authorization" to "Bearer lm"), apply("lm_studio", "lm"))
        assertFalse(apply("ollama", "").containsKey("authorization"))
    }
}
