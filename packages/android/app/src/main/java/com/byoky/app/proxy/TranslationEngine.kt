package com.byoky.app.proxy

import android.content.Context
import android.os.Looper
import androidx.javascriptengine.IsolateStartupParameters
import androidx.javascriptengine.IsolateTerminatedException
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import androidx.javascriptengine.SandboxDeadException
import com.byoky.app.data.AuthMethod
import com.byoky.app.data.RequestCost
import com.byoky.app.data.RequestPricing
import com.byoky.app.data.UsageParser
import com.google.common.util.concurrent.ListenableFuture
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/**
 * Bridges native code to the byoky cross-family translation layer.
 *
 * The translation layer lives in @byoky/core and is shipped as a self-contained
 * IIFE bundle (assets/mobile.js, built by tsup, synced via
 * scripts/sync-mobile-bundle.sh). On first use we create a JavaScriptSandbox
 * isolate, evaluate the bundle, and call into the global BYOKY_TRANSLATE
 * bridge object for every translation. There is no native port of the
 * translate layer, by design — one source of truth, no Kotlin/Swift/TS
 * divergence to debug.
 *
 * Why androidx.javascriptengine: Google-official, V8-backed, runs in an
 * isolated process for security. Even a JS sandbox RCE can't reach the
 * credentials in the main process. Adds ~1 MB to the APK and requires
 * Android WebView ≥ 110 (Android 12L practically; we throw on unsupported
 * devices and Phase 2 routing checks isSupported() before activating).
 *
 * Threading: JavaScriptSandbox is asynchronous (returns ListenableFuture).
 * We expose blocking methods because the proxy pipeline is already on
 * background threads (OkHttp call queue) and the translation step is a
 * single fast call. Internal sync uses kotlinx.coroutines runBlocking to
 * await the futures inside the bridge methods. The sandbox's connect
 * callback arrives on the main thread, so a cold engine never warms up from
 * there: main-thread calls before [warmUp] finished throw
 * [EngineException.NotReady] instead of deadlocking.
 *
 * Stream translators are stateful so we can't expose them as Kotlin objects.
 * The JS side holds them in a handle table; we pass integer handles back
 * and forth.
 */
class TranslationEngine private constructor(private val appContext: Context) {

    /**
     * Engine errors surfaced to native callers. JS exceptions thrown inside
     * the bundle (e.g. TranslationError for unrepresentable features) are
     * wrapped in [TranslationFailed].
     */
    sealed class EngineException(message: String) : RuntimeException(message) {
        class NotSupported(msg: String) : EngineException(msg)
        class BundleLoadFailed(msg: String) : EngineException(msg)
        class BridgeNotInitialized : EngineException("BYOKY_TRANSLATE global not exposed by bundle")
        class TranslationFailed(msg: String) : EngineException(msg)
        class InvalidResult : EngineException("bridge returned an invalid result")
        /** Called on the main thread before [warmUp] finished; see [evalSync]. */
        class NotReady : EngineException("translation engine is not loaded yet")
        /** Input too large for the isolate's heap; rejected before it reaches the sandbox. */
        class TooLarge : EngineException("input too large for the translation engine")
    }

    private val initMutex = Mutex()
    private val sandboxRef = AtomicReference<JavaScriptSandbox?>(null)
    private val isolateRef = AtomicReference<JavaScriptIsolate?>(null)
    @Volatile private var loaded = false

    /**
     * True if the device supports JavaScriptSandbox (WebView ≥ M110).
     * Phase 2 routing must check this before activating cross-family
     * translation; Phase 1b ships without consumers.
     */
    val isSupported: Boolean
        get() = JavaScriptSandbox.isSupported()

    /**
     * Lazily create the sandbox + isolate and evaluate the bundle. Idempotent.
     * After the isolate was lost (see [evalSync]) this builds a fresh one,
     * reusing the sandbox when it is still alive. Must not be awaited on the
     * main thread: the sandbox delivers its connect callback there.
     */
    suspend fun warmUp() {
        if (loaded) return
        initMutex.withLock {
            if (loaded) return
            if (!JavaScriptSandbox.isSupported()) {
                throw EngineException.NotSupported(
                    "JavaScriptSandbox unavailable on this device (requires WebView ≥ 110)"
                )
            }
            val sandbox: JavaScriptSandbox = sandboxRef.get() ?: connectSandbox().also { sandboxRef.set(it) }

            val isolate: JavaScriptIsolate = try {
                val params = IsolateStartupParameters().apply {
                    // Generous heap for translation; bundle is ~100 KB but
                    // request bodies can include base64 images.
                    maxHeapSizeBytes = ISOLATE_HEAP_BYTES
                }
                sandbox.createIsolate(params)
            } catch (t: Throwable) {
                // A sandbox that can't create isolates is gone: reconnect next time.
                if (sandboxRef.compareAndSet(sandbox, null)) closeQuietly(sandbox)
                throw EngineException.BundleLoadFailed("isolate create failed: ${t.message}")
            }

            try {
                loadBundle(isolate)
            } catch (t: Throwable) {
                closeQuietly(isolate)
                if (t is SandboxDeadException && sandboxRef.compareAndSet(sandbox, null)) closeQuietly(sandbox)
                throw t as? EngineException ?: EngineException.BundleLoadFailed("bundle load failed: ${t.message}")
            }
            isolateRef.set(isolate)
            loaded = true
        }
    }

    private suspend fun connectSandbox(): JavaScriptSandbox = try {
        JavaScriptSandbox.createConnectedInstanceAsync(appContext).await()
    } catch (t: Throwable) {
        throw EngineException.BundleLoadFailed("sandbox connect failed: ${t.message}")
    }

    /**
     * Evaluate assets/mobile.js in [isolate]. The IIFE assigns
     * globalThis.BYOKY_TRANSLATE; a tiny probe script confirms it.
     */
    private suspend fun loadBundle(isolate: JavaScriptIsolate) {
        val bundleSource = appContext.assets.open("mobile.js").bufferedReader().use { it.readText() }
        isolate.evaluateJavaScriptAsync(bundleSource).await()
        val probe: String? = isolate.evaluateJavaScriptAsync(
            "typeof BYOKY_TRANSLATE === 'object' && typeof BYOKY_TRANSLATE.translateRequest === 'function' ? BYOKY_TRANSLATE.version : ''"
        ).await()
        if (probe.isNullOrEmpty()) throw EngineException.BridgeNotInitialized()
    }

    // ──────────────────────────────────────────────────────────────────────
    // Translation API
    //
    // The JavaScriptSandbox bridge only ferries strings, so we build small
    // JS expressions that call the bridge with literal-encoded arguments and
    // stringify the result. Inputs are JSON-encoded on the Kotlin side via
    // jsLiteral() to defeat any string-injection edge cases (the alternative
    // is provideNamedData(), which requires more setup for marginal benefit
    // at this call rate).
    // ──────────────────────────────────────────────────────────────────────

    /** Translate a request body from src to dst dialect. */
    fun translateRequest(contextJson: String, body: String): String =
        callStringMethod("translateRequest", listOf(contextJson, body))

    /** Translate a non-streaming response body from dst back to src dialect. */
    fun translateResponse(contextJson: String, body: String): String =
        callStringMethod("translateResponse", listOf(contextJson, body))

    /**
     * A provider's error body (a non-2xx reply to a translated request) in
     * the app's dialect, via core's `translateErrorResponse`, with the app
     * dialect's error type for [status] (the HTTP status, which the app gets
     * unchanged). Null when the
     * body isn't an error core can parse (an HTML gateway page, say), on any
     * failure, and when the bundle predates that export: the caller then
     * passes the body on as sent.
     */
    fun translateErrorResponse(contextJson: String, body: String, status: Int? = null): String? {
        return try {
            val statusArg = status?.let { ", $it" } ?: ""
            val expr = "(function(){var b=BYOKY_TRANSLATE;if(typeof b.translateErrorResponse!=='function')return '';" +
                "var r=b.translateErrorResponse(${jsLiteral(contextJson)}, ${jsLiteral(body)}$statusArg);return r==null?'':String(r);})()"
            evalSync(expr).ifEmpty { null }
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * Open a stateful stream translator. Returns an integer handle that
     * must be passed to [processStreamChunk] / [flushStreamTranslator] and
     * eventually released via either flush (which releases) or
     * [releaseStreamTranslator] (which discards without flushing).
     */
    fun createStreamTranslator(contextJson: String): Int {
        val expr = "String(BYOKY_TRANSLATE.createStreamTranslator(${jsLiteral(contextJson)}))"
        val result = evalSync(expr)
        return result.toIntOrNull() ?: throw EngineException.InvalidResult()
    }

    /** Process one upstream SSE chunk through a stream handle. */
    fun processStreamChunk(handle: Int, chunk: String): String {
        val expr = "BYOKY_TRANSLATE.processStreamChunk($handle, ${jsLiteral(chunk)})"
        return evalSync(expr)
    }

    /** Flush any buffered output for a stream handle and release it. */
    fun flushStreamTranslator(handle: Int): String {
        val expr = "BYOKY_TRANSLATE.flushStreamTranslator($handle)"
        return evalSync(expr)
    }

    /** Release a stream handle without flushing (e.g. on cancellation). */
    fun releaseStreamTranslator(handle: Int) {
        val expr = "(BYOKY_TRANSLATE.releaseStreamTranslator($handle), '')"
        try { evalSync(expr) } catch (_: Throwable) { /* swallow — cleanup is best-effort */ }
    }

    /** Bundle version, for debug surfaces. */
    fun bundleVersion(): String? = try {
        evalSync("String(BYOKY_TRANSLATE.version || '')").ifEmpty { null }
    } catch (_: Throwable) { null }

    // ──────────────────────────────────────────────────────────────────────
    // Routing helpers
    //
    // Wrappers around bridge functions used by RoutingResolver. The native
    // side intentionally does not duplicate the family→providers mapping —
    // it lives in core. These thin wrappers are the only place mobile asks
    // "is this pair translatable?" and "what's the destination URL?"
    // ──────────────────────────────────────────────────────────────────────

    /**
     * True iff a request from `srcProviderId` should be translated to
     * `dstProviderId`. False on errors / unknown providers — caller treats
     * false as "no translation, use direct credential lookup".
     */
    fun shouldTranslate(srcProviderId: String, dstProviderId: String): Boolean {
        return try {
            val expr = "BYOKY_TRANSLATE.shouldTranslate(${jsLiteral(srcProviderId)}, ${jsLiteral(dstProviderId)}) ? '1' : '0'"
            evalSync(expr) == "1"
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * True iff both providers belong to the same known family — i.e. the
     * routing resolver can perform a *same-family swap* (different provider
     * id and credential, identical wire format). Distinct from
     * [shouldTranslate], which is only true for *cross*-family pairs.
     */
    fun sameFamily(srcProviderId: String, dstProviderId: String): Boolean {
        return try {
            val expr = "BYOKY_TRANSLATE.sameFamily(${jsLiteral(srcProviderId)}, ${jsLiteral(dstProviderId)}) ? '1' : '0'"
            evalSync(expr) == "1"
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * The model routing names for [providerId] when nothing else does: the
     * auto cross-family fallback and a cross-family group saved without a
     * model (core `autoRouteModelFor`). Null when routing must skip the
     * provider, and on errors (including a bundle without the export).
     */
    fun autoRouteModelFor(providerId: String): String? {
        return try {
            val expr = "(function(){var b=BYOKY_TRANSLATE;if(typeof b.autoRouteModelFor!=='function')return '';" +
                "var m=b.autoRouteModelFor(${jsLiteral(providerId)});return m==null?'':String(m);})()"
            evalSync(expr).ifEmpty { null }
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * What a request that used [input] and [output] tokens, [cached] of the
     * input from or into the provider's cache, cost at the list prices of
     * [at] (core `costOf`: one price table and one formula for every wallet).
     * Null when no price is known, and without an engine to ask.
     */
    fun costOf(
        input: Long, output: Long, cached: UsageParser.CacheParts,
        providerId: String, model: String?, authMethod: AuthMethod, at: Long,
    ): RequestCost? {
        return try {
            val usage = JSONObject().put("inputTokens", input).put("outputTokens", output)
                .put("cacheReadTokens", cached.read).put("cacheWriteTokens", cached.write).put("cacheWriteLongTokens", cached.writeLong)
            val method = if (authMethod == AuthMethod.OAUTH) "oauth" else "api_key"
            val expr = "(function(){var b=BYOKY_TRANSLATE;if(typeof b.costOf!=='function')return '';" +
                "return b.costOf(${jsLiteral(usage.toString())},${jsLiteral(providerId)}," +
                "${model?.let(::jsLiteral) ?: "null"},'$method',$at)||'';})()"
            RequestCost.fromJson(evalSync(expr))
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * What the price of a request depends on, read by core (`requestPricing`)
     * from the request as it goes to the provider. [body] is null for one
     * that isn't plain text, with [encoded] true. A body too large for the
     * sandbox can't be read, and has no known price then.
     */
    fun requestPricing(method: String, url: String, body: String?, encoded: Boolean): RequestPricing {
        return try {
            val expr = "(function(){var b=BYOKY_TRANSLATE;if(typeof b.requestPricing!=='function')return '';" +
                "return b.requestPricing(${jsLiteral(method)},${jsLiteral(url)},${body?.let(::jsLiteral) ?: "null"},$encoded);})()"
            RequestPricing.fromJson(evalSync(expr))
        } catch (_: Throwable) {
            null
        } ?: RequestPricing.UNREADABLE
    }

    /**
     * Point a request at the model a group pins within the app's own family
     * and fit it to that model's request rules (core `rewriteRequestModel`).
     * Null on errors, including a bundle without the export: the caller then
     * only renames the model.
     */
    fun rewriteRequestModel(dstProviderId: String, url: String, body: String, model: String): ModelRewrite? {
        return try {
            val expr = "(function(){var b=BYOKY_TRANSLATE;if(typeof b.rewriteRequestModel!=='function')return '';" +
                "return String(b.rewriteRequestModel(${jsLiteral(dstProviderId)}, ${jsLiteral(url)}, ${jsLiteral(body)}, ${jsLiteral(model)}));})()"
            ModelRewrite.parse(evalSync(expr))
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * True iff `url` is the chat endpoint of `providerId`'s family, the only
     * request shape translation and same-family swaps can route. False on
     * errors / unknown providers.
     */
    fun isChatEndpoint(providerId: String, url: String): Boolean {
        return try {
            val expr = "BYOKY_TRANSLATE.isChatEndpoint(${jsLiteral(providerId)}, ${jsLiteral(url)}) ? '1' : '0'"
            evalSync(expr) == "1"
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Build a JSON-encoded TranslationContext for use with translateRequest /
     * translateResponse / createStreamTranslator. Throws if either provider
     * is outside a known family — caller is expected to gate on
     * shouldTranslate or needsTranslation first. `body` is the app's request
     * and `url` the one it called: core reads from them which of OpenAI's two
     * APIs each side speaks, and what the reply has to know of the request.
     */
    fun buildTranslationContext(
        srcProviderId: String,
        dstProviderId: String,
        srcModel: String,
        dstModel: String,
        isStreaming: Boolean,
        requestId: String,
        body: String = "",
        url: String = "",
    ): String {
        val args = listOf(
            jsLiteral(srcProviderId),
            jsLiteral(dstProviderId),
            jsLiteral(srcModel),
            jsLiteral(dstModel),
            if (isStreaming) "true" else "false",
            jsLiteral(requestId),
            jsLiteral(body),
            jsLiteral(url),
        ).joinToString(", ")
        return evalSync("BYOKY_TRANSLATE.buildTranslationContext($args)")
    }

    /**
     * Whether a request that stays in its provider family has to be
     * translated all the same, because one side speaks OpenAI's Responses API
     * and the other Chat Completions (core `needsTranslation`). `url` and
     * `body` are the app's. False on errors.
     */
    fun needsTranslation(srcProviderId: String, dstProviderId: String, dstModel: String, url: String, body: String): Boolean {
        return try {
            val args = listOf(srcProviderId, dstProviderId, dstModel, url, body).joinToString(", ") { jsLiteral(it) }
            evalSync("BYOKY_TRANSLATE.needsTranslation($args) ? '1' : '0'") == "1"
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * [translateRequest], with a request the destination can't serve told
     * apart from a failure: [ModelRewrite.Refused] has a message for the app.
     */
    fun tryTranslateRequest(contextJson: String, body: String): ModelRewrite? =
        ModelRewrite.parse(callStringMethod("tryTranslateRequest", listOf(contextJson, body)))

    /** The URL a translated request goes to, on the API its context says. */
    fun rewriteTranslatedUrl(contextJson: String, overrideBaseUrl: String? = null): String? =
        optionalString("rewriteTranslatedUrl(${jsLiteral(contextJson)}, ${jsLiteral(overrideBaseUrl ?: "")})")

    /** The URL for a same-family swap, on the API the app called at `url`. */
    fun rewriteSwappedUrl(
        srcProviderId: String, url: String, dstProviderId: String, model: String, stream: Boolean, overrideBaseUrl: String? = null,
    ): String? = optionalString(
        "rewriteSwappedUrl(${jsLiteral(srcProviderId)}, ${jsLiteral(url)}, ${jsLiteral(dstProviderId)}, ${jsLiteral(model)}, $stream, ${jsLiteral(overrideBaseUrl ?: "")})",
    )

    /**
     * Return JSON-encoded list of model entries for a provider, or "[]"
     * if the registry has no entries. Used by the routing editor to suggest
     * destination models.
     */
    fun getModelsForProvider(providerId: String): String {
        return try {
            evalSync("BYOKY_TRANSLATE.getModelsForProvider(${jsLiteral(providerId)})")
        } catch (_: Throwable) {
            "[]"
        }
    }

    /**
     * How to ask a provider which models a key can use: `{path, headers}` as
     * JSON, or null when there is nothing to ask. See mobile-entry.ts.
     */
    fun modelListRequest(providerId: String): String? =
        optionalString("modelListRequest(${jsLiteral(providerId)})")

    /**
     * The chat models in a provider's answer as a JSON array of
     * `{id, displayName}`, or null when it holds none.
     */
    fun parseModelList(providerId: String, body: String): String? =
        optionalString("parseModelList(${jsLiteral(providerId)},${jsLiteral(body)})")

    /**
     * Return a JSON-encoded summary for a single model id, or null if the
     * registry doesn't have it.
     */
    fun describeModel(modelId: String): String? = optionalString("describeModel(${jsLiteral(modelId)})")

    /** Evaluate a bundle call that returns a string or null. */
    private fun optionalString(call: String): String? = try {
        evalSync("(function(){var d=BYOKY_TRANSLATE.$call;return d==null?'':String(d);})()").ifEmpty { null }
    } catch (_: Throwable) {
        null
    }

    /**
     * Inspect a request body and return the capability fingerprint it uses
     * (tools / vision / structured output / extended reasoning) as a JSON
     * string. The caller decodes it into a [CapabilitySet]. Native call sites
     * use this from `WalletStore.logRequest` so each entry's `usedCapabilities`
     * is populated at log time. Returns "{}" on any error — capability
     * detection is best-effort, never fatal.
     */
    fun detectRequestCapabilities(body: String?): String {
        if (body.isNullOrEmpty()) return "{}"
        return try {
            evalSync("BYOKY_TRANSLATE.detectRequestCapabilities(${jsLiteral(body)})")
        } catch (_: Throwable) {
            "{}"
        }
    }

    /**
     * Apply Claude-Code request-shape compatibility transforms to an
     * Anthropic OAuth request body. Returns the rewritten body and the
     * alias → original-name map (empty when no tool-name rewriting was
     * needed). The caller must thread the map through the response path
     * (SSE rewriter or JSON body rewriter) so upstream frameworks see their
     * original tool names.
     */
    data class ClaudeCodeBody(val body: String, val toolNameMap: Map<String, String>)

    fun prepareClaudeCodeBody(body: String): ClaudeCodeBody {
        val raw = evalSync("BYOKY_TRANSLATE.prepareClaudeCodeBody(${jsLiteral(body)})")
        return try {
            val obj = org.json.JSONObject(raw)
            val rewritten = obj.optString("body", body)
            val mapObj = obj.optJSONObject("toolNameMap")
            val map = mutableMapOf<String, String>()
            if (mapObj != null) {
                val keys = mapObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    map[k] = mapObj.optString(k, "")
                }
            }
            ClaudeCodeBody(rewritten, map)
        } catch (_: Throwable) {
            ClaudeCodeBody(body, emptyMap())
        }
    }

    /**
     * Open a stateful Claude-Code SSE rewriter. Empty `toolNameMap` → the
     * rewriter is a no-op passthrough. Returns a handle passed to
     * [processClaudeCodeSSE] / [flushClaudeCodeSSE] and released via flush
     * or [releaseClaudeCodeSSE].
     */
    fun createClaudeCodeSSERewriter(toolNameMap: Map<String, String>): Int {
        val mapJson = org.json.JSONObject(toolNameMap as Map<*, *>).toString()
        val expr = "String(BYOKY_TRANSLATE.createClaudeCodeSSERewriter(${jsLiteral(mapJson)}))"
        val result = evalSync(expr)
        return result.toIntOrNull() ?: throw EngineException.InvalidResult()
    }

    /** Process one upstream SSE chunk through a Claude Code rewriter handle. */
    fun processClaudeCodeSSE(handle: Int, chunk: String): String {
        val expr = "BYOKY_TRANSLATE.processClaudeCodeSSE($handle, ${jsLiteral(chunk)})"
        return evalSync(expr)
    }

    /** Flush any buffered output for a Claude Code rewriter handle and release it. */
    fun flushClaudeCodeSSE(handle: Int): String {
        val expr = "BYOKY_TRANSLATE.flushClaudeCodeSSE($handle)"
        return evalSync(expr)
    }

    /** Release a Claude Code rewriter handle without flushing. */
    fun releaseClaudeCodeSSE(handle: Int) {
        val expr = "(BYOKY_TRANSLATE.releaseClaudeCodeSSE($handle), '')"
        try { evalSync(expr) } catch (_: Throwable) { /* best-effort */ }
    }

    /**
     * Rewrite `tool_use.name` in a non-streaming Anthropic Messages JSON
     * response body using the alias → original map. Empty map or unparseable
     * body → input returned unchanged.
     */
    fun rewriteClaudeCodeJSONBody(toolNameMap: Map<String, String>, body: String): String {
        val mapJson = org.json.JSONObject(toolNameMap as Map<*, *>).toString()
        return evalSync(
            "BYOKY_TRANSLATE.rewriteClaudeCodeJSONBody(${jsLiteral(mapJson)}, ${jsLiteral(body)})"
        )
    }

    /**
     * Rewrite an upstream URL when routing cross-family. Returns null when
     * the destination has no adapter or can't build a URL.
     */
    fun rewriteProxyUrl(dstProviderId: String, model: String, stream: Boolean, overrideBaseUrl: String? = null): String? {
        return try {
            val overrideArg = jsLiteral(overrideBaseUrl ?: "")
            val expr =
                "(function(){var u=BYOKY_TRANSLATE.rewriteProxyUrl(${jsLiteral(dstProviderId)},${jsLiteral(model)},${if (stream) "true" else "false"},$overrideArg);return u==null?'':String(u);})()"
            val result = evalSync(expr)
            result.ifEmpty { null }
        } catch (_: Throwable) {
            null
        }
    }

    // ──────────────────────────────────────────────────────────────────────
    // Internals
    // ──────────────────────────────────────────────────────────────────────

    private fun callStringMethod(method: String, args: List<String>): String {
        val argsJs = args.joinToString(", ") { jsLiteral(it) }
        return evalSync("BYOKY_TRANSLATE.$method($argsJs)")
    }

    /**
     * Encode an arbitrary string as a JavaScript string literal. We can't use
     * JSON.stringify on the Kotlin side because the string may contain non-
     * BMP characters that need surrogate-safe escaping; building a literal
     * with explicit \uXXXX for control chars and quote escaping avoids the
     * trip through org.json (which mangles some sequences).
     */
    private fun jsLiteral(s: String): String {
        val sb = StringBuilder(s.length + 2)
        sb.append('"')
        for (c in s) {
            when (c) {
                '\\' -> sb.append("\\\\")
                '"' -> sb.append("\\\"")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                '\u2028' -> sb.append("\\u2028")
                '\u2029' -> sb.append("\\u2029")
                else -> if (c.code < 0x20) {
                    sb.append("\\u%04x".format(c.code))
                } else {
                    sb.append(c)
                }
            }
        }
        sb.append('"')
        return sb.toString()
    }

    private fun evalSync(expr: String): String {
        // Oversized input would exhaust the isolate's heap and terminate it.
        if (expr.length > MAX_EXPRESSION_CHARS) throw EngineException.TooLarge()
        if (!loaded) {
            // warmUp() waits for a callback delivered on the main looper, so
            // blocking the main thread on it would never return.
            if (Looper.myLooper() == Looper.getMainLooper()) throw EngineException.NotReady()
            runBlocking { warmUp() }
        }
        val isolate = isolateRef.get() ?: throw EngineException.BridgeNotInitialized()
        return try {
            runBlocking { isolate.evaluateJavaScriptAsync(expr).await() ?: "" }
        } catch (t: IsolateTerminatedException) {
            // Heap limit hit or sandbox process gone: every later call on this
            // isolate would fail too. Drop it so the next call warms up anew.
            discard(isolate, sandboxDead = t is SandboxDeadException)
            throw EngineException.TranslationFailed("translation engine stopped and will restart on the next request")
        } catch (t: Throwable) {
            throw EngineException.TranslationFailed(t.message ?: "unknown JS error")
        }
    }

    /**
     * Forget a terminated [isolate] (and its sandbox when that died too).
     * Only the caller that still finds [isolate] current does this, so a
     * fresh isolate built in the meantime is never torn down. Lock-free on
     * purpose: [initMutex] can be held by a warmUp() waiting on the main
     * thread.
     */
    private fun discard(isolate: JavaScriptIsolate, sandboxDead: Boolean) {
        if (!isolateRef.compareAndSet(isolate, null)) return
        loaded = false
        closeQuietly(isolate)
        if (sandboxDead) closeQuietly(sandboxRef.getAndSet(null))
    }

    private fun closeQuietly(closeable: AutoCloseable?) {
        try { closeable?.close() } catch (_: Throwable) {}
    }

    /** Tear down the sandbox. App lifecycle should call this on full shutdown. */
    fun shutdown() {
        loaded = false
        closeQuietly(isolateRef.getAndSet(null))
        closeQuietly(sandboxRef.getAndSet(null))
    }

    // ──────────────────────────────────────────────────────────────────────
    // Self-test — debug surface for verifying the bundle loads + round-trips.
    // Phase 1b ships without an instrumented test target; this method gives
    // a hook for a Settings debug screen to call. Phase 1c will scaffold real
    // androidTest infrastructure.
    // ──────────────────────────────────────────────────────────────────────

    fun runSelfTest(): String {
        val lines = mutableListOf<String>()
        try {
            if (!isSupported) {
                return "✗ JavaScriptSandbox not supported on this device"
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                return "✗ self-test must run off the main thread"
            }
            runBlocking { warmUp() }
            lines += "✓ bundle loaded"
            bundleVersion()?.let { lines += "  bundle version: $it" }

            val ctxJson = """
                {"srcFamily":"anthropic","dstFamily":"openai",
                 "srcProviderId":"anthropic","dstProviderId":"openai",
                 "srcModel":"claude-sonnet-5-5","dstModel":"gpt-5.5"}
            """.trimIndent().replace("\n", "")
            val reqBody = """
                {"model":"claude-sonnet-5-5","max_tokens":100,
                 "messages":[{"role":"user","content":"hi"}]}
            """.trimIndent().replace("\n", "")

            val translated = translateRequest(ctxJson, reqBody)
            lines += "✓ translateRequest round-trip"
            lines += "  output: ${translated.take(120)}..."

            val handle = createStreamTranslator(ctxJson)
            lines += "✓ createStreamTranslator → handle $handle"
            releaseStreamTranslator(handle)
            lines += "✓ releaseStreamTranslator"

            lines += "--- self-test passed ---"
        } catch (t: Throwable) {
            lines += "✗ self-test failed: ${t.message}"
        }
        return lines.joinToString("\n")
    }

    companion object {
        @Volatile private var instance: TranslationEngine? = null

        private const val ISOLATE_HEAP_BYTES = 32L * 1024 * 1024

        /**
         * Longest script evalSync hands to the isolate. The body is inlined
         * as a string literal and then parsed, copied and re-serialized
         * inside the 32 MiB isolate heap, so a few MiB of input can exhaust
         * it and terminate the isolate.
         */
        private const val MAX_EXPRESSION_CHARS = 2 * 1024 * 1024

        /** Acquire the process-wide TranslationEngine. App context only. */
        fun get(context: Context): TranslationEngine {
            return instance ?: synchronized(this) {
                instance ?: TranslationEngine(context.applicationContext).also { instance = it }
            }
        }
    }
}
