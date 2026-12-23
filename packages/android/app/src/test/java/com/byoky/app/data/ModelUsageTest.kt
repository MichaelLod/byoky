package com.byoky.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A key's statistics count what answered, like the extension's and iOS's. */
class ModelUsageTest {

    private fun log(provider: String, model: String?, tokens: Int = 10, actualProvider: String? = null, actualModel: String? = null) =
        RequestLog(appOrigin = "https://app.example", providerId = provider, method = "POST", url = "u", statusCode = 200,
            inputTokens = tokens, model = model, actualProviderId = actualProvider, actualModel = actualModel)

    @Test
    fun routedRequestsCountForWhatAnsweredThem() {
        val logs = listOf(
            log("anthropic", "claude-haiku-5-5", actualProvider = "openai", actualModel = "gpt-5.5"), // translated
            log("anthropic", "claude-haiku-5-5", actualProvider = "openai", actualModel = "gpt-5.5"),
            log("openai", "gpt-5.5"),                                                  // direct
            log("groq", "llama-3.3-70b-versatile", tokens = 5, actualProvider = "openai"), // swapped, no model pinned
            log("openai", "gpt-5.4", tokens = 7, actualModel = "gpt-6-luna"),          // the group pins a model
            log("openai", null),                                                       // no model known
        )

        assertEquals(List(6) { "openai" }, logs.map { it.servedProviderId })
        assertEquals(
            listOf(
                ModelUsage("gpt-5.5", requests = 3, tokens = 30, askedFor = listOf("claude-haiku-5-5"), cost = CostSum(unpriced = 3)),
                ModelUsage("gpt-6-luna", requests = 1, tokens = 7, askedFor = listOf("gpt-5.4"), cost = CostSum(unpriced = 1)),
                ModelUsage("llama-3.3-70b-versatile", requests = 1, tokens = 5, cost = CostSum(unpriced = 1)),
            ),
            ModelUsage.from(logs),
        )
    }

    @Test
    fun askedForTextNamesTwoModels() {
        assertNull(ModelUsage("m").askedForText)
        assertEquals("asked for a", ModelUsage("m", askedFor = listOf("a")).askedForText)
        assertEquals("asked for a, b", ModelUsage("m", askedFor = listOf("a", "b")).askedForText)
        assertEquals("asked for a, b and 2 more", ModelUsage("m", askedFor = listOf("a", "b", "c", "d")).askedForText)
    }
}
