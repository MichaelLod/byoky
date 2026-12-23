package com.byoky.app.data

import com.byoky.app.proxy.RoutingResolver
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject

/**
 * Token usage in provider responses. Mirrors `parseUsage` /
 * `extractUsageFromParsed` in packages/core/src/proxy-utils.ts, including
 * Anthropic prompt-cache tokens as input, embeddings (prompt tokens only)
 * and the Responses API. Streams are read incrementally by [UsageMeter].
 */
object UsageParser {

    /**
     * The parts of a prompt that were read from the provider's cache or
     * written to it: [write] for the short time, [writeLong] for the long
     * one. Only the price depends on them.
     */
    data class CacheParts(val read: Long = 0, val write: Long = 0, val writeLong: Long = 0) {
        /** Never more parts than there is prompt, whatever a provider reports. */
        fun within(input: Long): CacheParts {
            val r = read.coerceIn(0, input)
            val w = write.coerceIn(0, input - r)
            return CacheParts(r, w, writeLong.coerceIn(0, input - r - w))
        }
    }

    /** [inputTokens] is the whole prompt, cached or not: what limits count. */
    data class TokenUsage(val inputTokens: Int, val outputTokens: Int, val cached: CacheParts = CacheParts())

    fun parseModel(body: ByteArray?): String? {
        if (body == null || body.size > 10_485_760) return null
        return try {
            val json = JSONObject(String(body, Charsets.UTF_8))
            json.optString("model", "").ifEmpty { null }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * The model a logged request names: its body's, or for Gemini, which
     * names it in the path (`…/models/{model}:generateContent`), its URL's,
     * as the extension logs it (F066).
     */
    fun loggedModel(providerId: String, url: String, body: ByteArray?): String? =
        parseModel(body) ?: if (providerId == "gemini") url.toHttpUrlOrNull()?.let { RoutingResolver.geminiModel(it) } else null

    /** Usage in a complete response body (JSON or SSE), or null. */
    fun parseUsage(providerId: String, body: String): TokenUsage? {
        val meter = UsageMeter(providerId)
        meter.onText(body)
        return meter.usage()
    }

    /** Usage in one parsed response object or stream frame, or null. */
    fun extractUsage(providerId: String, parsed: JSONObject): TokenUsage? {
        // Anthropic: { usage: { input_tokens, output_tokens, cache_*_input_tokens } }
        if (providerId == "anthropic") {
            val usage = parsed.optJSONObject("usage")
            anthropicUsage(usage)?.let { (input, output) ->
                if (input != null && output != null) return sanitize(input, output, anthropicCacheParts(usage!!))
            }
        }

        // Gemini: { usageMetadata: { promptTokenCount, candidatesTokenCount, thoughtsTokenCount } }
        if (providerId == "gemini") {
            val meta = parsed.optJSONObject("usageMetadata")
            if (meta != null && meta.has("promptTokenCount")) {
                // Thinking tokens are billed as output.
                val output = meta.optLong("candidatesTokenCount", 0) + meta.optLong("thoughtsTokenCount", 0)
                return sanitize(meta.optLong("promptTokenCount", 0), output, CacheParts(read = meta.optLong("cachedContentTokenCount", 0)))
            }
        }

        // Cohere v2: { usage: { tokens: { input_tokens, output_tokens } } }
        if (providerId == "cohere") {
            cohereTokens(parsed.optJSONObject("usage"))?.let { return it }
        }

        // Groq streaming: usage under x_groq.usage instead of top-level usage.
        if (providerId == "groq") {
            val groq = parsed.optJSONObject("x_groq")?.optJSONObject("usage")
            if (groq != null && groq.has("prompt_tokens") && groq.has("completion_tokens")) {
                return sanitize(groq.optLong("prompt_tokens"), groq.optLong("completion_tokens"))
            }
        }

        // OpenAI-compatible: { usage: { prompt_tokens, completion_tokens } }
        val usage = parsed.optJSONObject("usage")
        if (usage != null && usage.has("prompt_tokens") && usage.has("completion_tokens")) {
            return sanitize(usage.optLong("prompt_tokens"), usage.optLong("completion_tokens"), openAICacheParts(usage.optJSONObject("prompt_tokens_details")))
        }
        // Embeddings report prompt tokens only.
        if (usage != null && usage.has("prompt_tokens") && !usage.has("completion_tokens") && !usage.has("input_tokens")) {
            return sanitize(usage.optLong("prompt_tokens"), 0)
        }

        // Responses API: { usage: { input_tokens, output_tokens } }; in streams the
        // last event (response.completed, or response.incomplete for a reply
        // cut off at its limit) carries the whole response.
        val responses = if (parsed.optString("type") in setOf("response.completed", "response.incomplete", "response.failed")) {
            parsed.optJSONObject("response")?.optJSONObject("usage")
        } else usage
        if (responses != null && responses.has("input_tokens") && responses.has("output_tokens")) {
            return sanitize(responses.optLong("input_tokens"), responses.optLong("output_tokens"), openAICacheParts(responses.optJSONObject("input_tokens_details")))
        }
        return null
    }

    /** Input (with cache tokens) and output of an Anthropic usage object; either may be missing. */
    internal fun anthropicUsage(usage: JSONObject?): Pair<Long?, Long?>? {
        if (usage == null) return null
        val input = if (usage.has("input_tokens")) {
            usage.optLong("input_tokens") +
                usage.optLong("cache_creation_input_tokens", 0) +
                usage.optLong("cache_read_input_tokens", 0)
        } else null
        val output = if (usage.has("output_tokens")) usage.optLong("output_tokens") else null
        return input to output
    }

    /** Anthropic: the cached parts next to `input_tokens`, writes split by how long they last. */
    internal fun anthropicCacheParts(usage: JSONObject): CacheParts {
        val long = usage.optJSONObject("cache_creation")?.optLong("ephemeral_1h_input_tokens", 0) ?: 0
        return CacheParts(
            read = usage.optLong("cache_read_input_tokens", 0),
            write = usage.optLong("cache_creation_input_tokens", 0) - long,
            writeLong = long,
        )
    }

    /** OpenAI, both APIs: the cached parts, which its prompt count includes. */
    private fun openAICacheParts(details: JSONObject?): CacheParts {
        if (details == null) return CacheParts()
        val long = details.optJSONObject("cache_write_tokens_details")?.optLong("ttl_12h_tokens", 0) ?: 0
        return CacheParts(
            read = details.optLong("cached_tokens", 0),
            write = details.optLong("cache_write_tokens", 0) - long,
            writeLong = long,
        )
    }

    internal fun cohereTokens(usage: JSONObject?): TokenUsage? {
        val tokens = usage?.optJSONObject("tokens") ?: return null
        if (!tokens.has("input_tokens") || !tokens.has("output_tokens")) return null
        return sanitize(tokens.optLong("input_tokens"), tokens.optLong("output_tokens"))
    }

    internal fun sanitize(input: Long, output: Long, cached: CacheParts = CacheParts()): TokenUsage {
        val i = input.coerceIn(0, Int.MAX_VALUE.toLong())
        return TokenUsage(i.toInt(), output.coerceIn(0, Int.MAX_VALUE.toLong()).toInt(), cached.within(i))
    }
}
