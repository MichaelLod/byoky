package com.byoky.app.proxy

import com.byoky.app.data.Credential
import com.byoky.app.data.Group
import com.byoky.app.data.Provider
import com.byoky.app.data.RoutingDecision
import com.byoky.app.data.RoutingTranslation
import com.byoky.app.data.keys
import okhttp3.HttpUrl
import org.json.JSONObject
import java.time.DateTimeException
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import kotlin.math.ceil

/**
 * Decides whether an incoming proxy request gets translated to a different
 * provider family, and if so, picks the destination credential.
 *
 * Mobile port of `resolveCrossFamilyRoute` from
 * `packages/extension/entrypoints/background.ts:2909`. Pure logic over
 * (group, requestedProviderId, credentials). Translation feasibility checks
 * (`shouldTranslate`) are delegated to the JS bridge so the family →
 * providers mapping stays in core, not duplicated across Swift + Kotlin.
 *
 * The group comes from `WalletStore.groupForOrigin(appOrigin)`: the in-wallet
 * browser passes each app's origin, so per-app group bindings apply.
 */
object RoutingResolver {
    const val RETIRED_MESSAGE =
        "This app used a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Add an Anthropic API key to your wallet."

    /**
     * Family questions answered by the bundled core (see [TranslationEngine]);
     * an interface so the resolver can be unit-tested without the sandbox.
     */
    interface Families {
        fun shouldTranslate(srcProviderId: String, dstProviderId: String): Boolean
        fun sameFamily(srcProviderId: String, dstProviderId: String): Boolean

        /**
         * The model routing names for [providerId] when nothing else does
         * (core `autoRouteModelFor`), or null when routing must skip it.
         */
        fun autoRouteModel(providerId: String): String?
    }

    /**
     * Resolve the routing decision for a request.
     *
     * Resolution order (matches the extension's background.ts):
     *   1. Cross-family translation (group binds to a different family)
     *   2. Same-family swap (group binds to a different openai-family
     *      provider with the same wire format)
     *   3. Direct credential for the provider the SDK called — unless the
     *      app's group binds another provider (see [pickDirect])
     *   4. Auto cross-family translation — opportunistic fallback when the
     *      user holds credentials only in other families and the app has no
     *      group binding. Skipped when a group is set (group intent wins).
     *
     * Returns null (signaling "no credential available") only when none of
     * the above yields a usable credential, or when the way leads to what is
     * left of a Claude setup token ([Credential.isRetired]). The app then
     * waits for the user, rather than running up a bill on another key.
     *
     * Without an [engine] (it needs an Android Context) only step 3 counts.
     *
     * A group's credential pin only counts when that key belongs to the
     * group's provider (core's `pinnedCredential`): groups aren't integrity
     * protected, and a pin to another provider's key must never send that
     * key to the group's provider.
     */
    fun resolve(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: List<Credential>,
        engine: Families?,
    ): RoutingDecision? = pick(requestedProviderId, requestedModel, group, credentials, engine)
        ?.takeUnless { it.credential.isRetired }

    /** Whether [resolve] found nothing because the way leads to a Claude setup token (core's `isRouteRetired`). */
    fun isRetired(requestedProviderId: String, group: Group?, credentials: List<Credential>, engine: Families?): Boolean =
        pick(requestedProviderId, null, group, credentials, engine)?.credential?.isRetired == true

    private fun pick(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: List<Credential>,
        engine: Families?,
    ): RoutingDecision? {
        if (engine == null) return pickDirect(requestedProviderId, group, credentials)

        // 1. Cross-family translation.
        val cross = tryCrossFamily(requestedProviderId, requestedModel, group, credentials, engine)
        if (cross != null) return cross

        // 2. Same-family swap.
        val swap = trySameFamilySwap(requestedProviderId, group, credentials, engine)
        if (swap != null) return swap

        // 3. Direct credential, honoring the group's pinned key and model.
        pickDirect(requestedProviderId, group, credentials)?.let { return it }

        // 4. Auto cross-family translation. Fires only when the app has no
        //    explicit group binding — the default sentinel group (empty
        //    providerId) counts as "no binding" because the user hasn't
        //    expressed routing intent. When the user HAS set a group, we
        //    never silently route around it; returning null here surfaces
        //    PROVIDER_UNAVAILABLE so the stale config gets noticed.
        val hasExplicitGroup = group != null && group.providerId.isNotEmpty()
        if (!hasExplicitGroup) {
            val auto = tryAutoCrossFamily(requestedProviderId, requestedModel, credentials, engine)
            if (auto != null) return auto
        }

        return null
    }

    /**
     * Direct credential for the provider the app called. Mirrors step 3 of
     * `resolveRoute` in packages/core/src/routing.ts: when the app's group
     * binds this same provider and pins a key, that key is used, and a pin
     * whose key is gone gives null rather than silently switching to another
     * key (pins are for cost attribution). Otherwise the first key of the
     * provider. A model the group pins is surfaced as `modelOverride`: the
     * group is the strongest routing force, stronger than the app's choice.
     *
     * A group bound to another provider gets null, never the app's own key:
     * the user routed this app away from it (e.g. onto a local server), and
     * when translation or a swap can't serve the group (no model to
     * translate with, its key deleted, a stale pin, no translation engine)
     * the request must fail rather than go to the provider it was routed
     * away from. The empty providerId is the default group, which binds
     * nothing.
     */
    private fun pickDirect(requestedProviderId: String, group: Group?, credentials: List<Credential>): RoutingDecision? {
        if (group != null && group.providerId.isNotEmpty() && group.providerId != requestedProviderId) return null
        val bindsProvider = group != null && group.providerId == requestedProviderId
        val override = if (bindsProvider) group?.model?.takeIf { it.isNotEmpty() } else null
        val pin = if (bindsProvider) group?.credentialId else null
        val credential = if (pin != null) {
            credentials.firstOrNull { it.id == pin && it.providerId == requestedProviderId }
        } else {
            credentials.firstOrNull { it.providerId == requestedProviderId }
        } ?: return null
        return RoutingDecision(credential, translation = null, modelOverride = override)
    }

    /**
     * The route a request takes when its group's own key can't serve it, or
     * null without a usable backup. The backup is decided by the same rules
     * as a group of its own. One that leads to the same key and model is no
     * backup. Core's `resolveBackupRoute`.
     */
    fun resolveBackup(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: List<Credential>,
        engine: Families?,
    ): RoutingDecision? {
        if (group == null || group.providerId.isEmpty()) return null
        val backup = group.backup?.takeIf { it.providerId.isNotEmpty() } ?: return null
        fun route(g: Group) = resolve(requestedProviderId, requestedModel, g, credentials, engine)
        // A group whose own key is gone is shown as broken, not papered over.
        val first = route(group) ?: return null
        // Another key of the group's provider answers with the group's model, not the app's.
        val model = backup.model?.ifEmpty { null } ?: group.model.takeIf { backup.providerId == group.providerId }
        val decision = route(
            group.copy(providerId = backup.providerId, credentialId = backup.credentialId, model = model, backup = null),
        ) ?: return null
        val same = decision.credential.id == first.credential.id && decision.routedModel == first.routedModel
        return if (same) null else decision
    }

    /**
     * Whether a provider's answer means its key or service can't serve the
     * request, so that a backup should: a refused or empty key (401, 402,
     * 403), a limit (429) or a fault of the provider's (5xx). Anything else
     * is about the request itself, which another key wouldn't change.
     */
    fun isBackupStatus(status: Int): Boolean = status in setOf(401, 402, 403, 429) || status in 500..599

    /**
     * How long a key that answered 429 is left alone: what the provider
     * asked for in `retry-after` (seconds or an HTTP date), a minute if it
     * named nothing readable, and an hour at most.
     */
    fun limitWaitMs(retryAfter: String?, now: Long): Long {
        val text = retryAfter.orEmpty().trim()
        val asked = when {
            Regex("[0-9]+(\\.[0-9]+)?").matches(text) -> text.toDouble() * 1000
            text.endsWith("GMT") -> try {
                (ZonedDateTime.parse(text, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() - now).toDouble()
            } catch (_: DateTimeException) {
                0.0
            }
            else -> 0.0
        }
        return if (asked > 0) ceil(asked).coerceAtMost(3_600_000.0).toLong() else 60_000
    }

    /**
     * Whether a request for [providerId] from an app in [group] can be
     * served at all, and with which key. A connect request names no model,
     * and routing doesn't depend on one. Used for the connect response's
     * per-provider `available` flags.
     */
    fun canServe(providerId: String, group: Group?, credentials: List<Credential>, engine: Families?): Credential? =
        resolve(providerId, null, group, credentials, engine)?.credential

    /**
     * Auto cross-family fallback — mirrors `resolveAutoCrossFamilyRoute` in
     * `packages/core/src/routing.ts`. Picks a translatable credential from
     * the user's wallet when the app asks for a provider they don't hold.
     *
     * Candidate ordering (`Credential` on Android has no `lastUsedAt` yet, so
     * MRU degrades to family order + createdAt):
     *   1. Family preference: anthropic > openai > gemini > cohere > other
     *   2. Tiebreak by `createdAt` desc (newest credential first)
     *
     * The destination model is core's `autoRouteModelFor` for the
     * candidate's provider; providers it names none for (OpenAI-compatible
     * hosts other than OpenAI and OpenRouter, Azure, Ollama, LM Studio) are
     * skipped. `srcModel` is the inbound request's model, empty when it
     * names none: like core, routing doesn't depend on it (`forward`
     * refuses a request that isn't chat).
     *
     * A request meant for a local server (Ollama, LM Studio) is never
     * auto-routed: the app asked for a model on the user's own machine, so
     * its prompts must not silently go to a paid cloud key. A group can
     * still route it (core's `resolveAutoCrossFamilyRoute` does the same).
     */
    private fun tryAutoCrossFamily(
        requestedProviderId: String,
        requestedModel: String?,
        credentials: List<Credential>,
        engine: Families,
    ): RoutingDecision? {
        // Defensive: the direct-match branch above would have taken it, but
        // guard for callers invoking this method in isolation.
        if (credentials.any { it.providerId == requestedProviderId }) return null
        if (Provider.isLocal(requestedProviderId)) return null

        for (cred in autoCandidateOrder(credentials)) {
            if (!engine.shouldTranslate(requestedProviderId, cred.providerId)) continue
            val dstModel = engine.autoRouteModel(cred.providerId)?.takeIf { it.isNotEmpty() } ?: continue
            return RoutingDecision(
                credential = cred,
                translation = RoutingTranslation(
                    srcProviderId = requestedProviderId,
                    dstProviderId = cred.providerId,
                    srcModel = requestedModel.orEmpty(),
                    dstModel = dstModel,
                )
            )
        }
        return null
    }

    /**
     * Auto cross-family candidate order: family preference, then newest
     * first. `createdAt` values in the future are treated as "now", so a
     * credential with a forged timestamp (for example from an imported file)
     * can't jump the queue.
     */
    internal fun autoCandidateOrder(credentials: List<Credential>, now: Long = System.currentTimeMillis()): List<Credential> =
        credentials.sortedWith(
            compareBy<Credential> { familyOrder(it.providerId) }
                .thenByDescending { minOf(it.createdAt, now) }
        )

    /**
     * Family preference index for tiebreaking auto cross-family candidate
     * ordering. Mirrors `FAMILY_ORDER` in routing.ts — keep in lockstep.
     * Ollama and LM Studio (openai family in core) stay at 99: auto-routing
     * never picks them, as there is no model it could name for them.
     */
    private fun familyOrder(providerId: String): Int = when (providerId) {
        "anthropic" -> 0
        "openai", "azure_openai", "groq", "together", "deepseek",
        "xai", "perplexity", "fireworks", "openrouter", "mistral" -> 1
        "gemini" -> 2
        "cohere" -> 3
        else -> 99
    }

    /**
     * Cross-family resolution. Returns null if any precondition fails.
     * Mirrors `resolveCrossFamilyRoute`: the destination model is the
     * group's, or else core's routing default for the group's provider.
     * The request's own model doesn't matter: a request without one (a GET,
     * a multipart upload) is still routed by the group, and `forward` then
     * refuses it as not a chat request rather than sending it to the
     * provider the group routes this app away from. `srcModel` is empty
     * then.
     */
    private fun tryCrossFamily(
        requestedProviderId: String,
        requestedModel: String?,
        group: Group?,
        credentials: List<Credential>,
        engine: Families,
    ): RoutingDecision? {
        if (group == null) return null
        if (group.providerId == requestedProviderId) return null
        val dstModel = group.model?.takeIf { it.isNotEmpty() }
            ?: engine.autoRouteModel(group.providerId)?.takeIf { it.isNotEmpty() }
            ?: return null

        // Family compatibility check via the JS bridge — single source of truth.
        if (!engine.shouldTranslate(requestedProviderId, group.providerId)) return null

        // Pin enforcement: when a pin is set we honor it strictly. A stale
        // pin returns null rather than silently swapping to a different
        // credential of the destination provider — that would mask the
        // user's cost-attribution intent. A pin to another provider's key
        // counts as stale.
        val cred = if (group.credentialId != null) {
            credentials.firstOrNull { it.id == group.credentialId && it.providerId == group.providerId } ?: return null
        } else {
            credentials.firstOrNull { it.providerId == group.providerId } ?: return null
        }

        return RoutingDecision(
            credential = cred,
            translation = RoutingTranslation(
                srcProviderId = requestedProviderId,
                dstProviderId = group.providerId,
                srcModel = requestedModel.orEmpty(),
                dstModel = dstModel,
            )
        )
    }

    /**
     * Same-family swap resolution. Two providers in the same family (e.g.
     * Groq and OpenAI, both in the openai family) speak identical wire
     * protocols, so "routing" collapses to: swap credentials, rewrite the
     * destination URL, and optionally override the body's model field.
     *
     * Preconditions (all must hold):
     *   - a group exists
     *   - the group targets a *different* provider than what the SDK called
     *   - both providers are in the same family (per the JS bridge)
     *   - a credential is available for the destination
     *
     * Notably, `group.model` is *not* required here — a swap works even
     * when the group has no model pinned (we just forward the SDK's model).
     * If the group does pin a model, we pass it along as `swapDstModel`
     * so the caller can substitute it into the request body.
     */
    private fun trySameFamilySwap(
        requestedProviderId: String,
        group: Group?,
        credentials: List<Credential>,
        engine: Families,
    ): RoutingDecision? {
        if (group == null) return null
        if (group.providerId == requestedProviderId) return null

        // Must be same family AND not a no-op.
        if (!engine.sameFamily(requestedProviderId, group.providerId)) return null

        // Strict pin enforcement: stale pin → null, no silent fallback to a
        // different credential of the destination provider. A pin to another
        // provider's key counts as stale.
        val cred = if (group.credentialId != null) {
            credentials.firstOrNull { it.id == group.credentialId && it.providerId == group.providerId } ?: return null
        } else {
            credentials.firstOrNull { it.providerId == group.providerId } ?: return null
        }

        return RoutingDecision(
            credential = cred,
            swapToProviderId = group.providerId,
            swapDstModel = group.model?.takeIf { it.isNotEmpty() },
        )
    }

    /**
     * Actionable message for the PROVIDER_UNAVAILABLE error when [resolve]
     * gives null (core `buildNoCredentialMessage`, plus two cases of its own).
     * A Claude setup token that served the app ([isRetired]) comes first; what
     * is left of one doesn't count as a key in the others:
     *   1. The group's pinned key is gone (or isn't one of its provider's).
     *   2. The group binds another provider and this phone can't route
     *      ([routingSupported] false: no JavaScriptSandbox, which needs
     *      Android System WebView 110 or newer). The group's key may well be
     *      in the wallet, so naming a missing key would mislead.
     *   3. The app's group routes to a provider with no key → name it; with
     *      a key but no model to translate with → ask for a model.
     *   4. The wallet has keys, just not for this provider → list them;
     *      where the phone can't route, only this provider's key helps.
     *   5. The wallet is empty → ask for any key.
     */
    fun noCredentialMessage(
        providerId: String,
        credentials: List<Credential>,
        group: Group?,
        engine: Families?,
        routingSupported: Boolean,
    ): String {
        if (isRetired(providerId, group, credentials, engine)) return RETIRED_MESSAGE
        val pin = group?.credentialId
        if (group != null && pin != null && credentials.none { it.id == pin && it.providerId == group.providerId }) {
            return "The key this app's group \"${group.name}\" is pinned to is no longer in your wallet. Edit the group and pick another key."
        }
        // An empty providerId is the default sentinel group: no routing.
        val groupBinding = group?.providerId?.takeIf { it.isNotEmpty() }
        if (group != null && groupBinding != null && groupBinding != providerId) {
            if (!routingSupported) {
                return "This phone can't route requests to another provider: that needs Android System WebView 110 or newer. " +
                    "Update Android System WebView from the Play Store, or move this app out of the group \"${group.name}\", " +
                    "which routes it to ${providerName(groupBinding)}."
            }
            val modelMissing = group.model.isNullOrEmpty() && engine?.autoRouteModel(groupBinding) == null
            if (modelMissing && engine != null && credentials.keys.any { it.providerId == groupBinding } &&
                engine.shouldTranslate(providerId, groupBinding)
            ) {
                return "This app's group routes it to ${providerName(groupBinding)}, which needs a model to translate " +
                    "${providerName(providerId)} requests. Set a model on the group."
            }
            return "No API key for ${providerName(groupBinding)} found. Add one to your wallet, or assign this app to a provider you already have a key for."
        }
        val held = credentials.keys.map { it.providerId }.distinct().sorted()
        if (held.isNotEmpty() && !routingSupported) {
            val name = providerName(providerId)
            return "No API key for $name found. This phone can't route requests to another provider's key: that needs " +
                "Android System WebView 110 or newer. Add a key for $name, or update Android System WebView from the Play Store."
        }
        if (held.isNotEmpty()) {
            return "No API key for ${providerName(providerId)} found. You have keys for: ${held.joinToString(", ") { providerName(it) }}. " +
                "Add one, or assign this app to one of those providers."
        }
        return "No API keys in your wallet. Add a key for any provider to get started."
    }

    /** A provider's display name ("Ollama (local)"), or its id when unknown. */
    private fun providerName(providerId: String): String = Provider.find(providerId)?.name ?: providerId

    /**
     * Best-effort `model` extraction from a JSON request body. Returns null
     * for malformed bodies or when `model` is absent.
     */
    fun parseModel(body: ByteArray?): String? {
        if (body == null || body.isEmpty()) return null
        return try {
            val parsed = JSONObject(String(body, Charsets.UTF_8))
            parsed.optString("model", "").takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * The model a request is for. Gemini's own API names it in the path
     * (`/v1beta/models/{model}:generateContent`) and goes by that, whatever
     * the body says; the others name it in the body. Core's `requestedModel`.
     */
    fun requestModel(url: HttpUrl, body: ByteArray?): String? =
        MODEL_IN_PATH.find(EndpointPolicy.decodedPath(url))?.groupValues?.get(1) ?: parseModel(body)

    private val MODEL_IN_PATH = Regex("/([^/:]+):[A-Za-z]+$")

    /**
     * [url] naming [model] instead of the app's in a Gemini generateContent,
     * streamGenerateContent or countTokens call (`…/models/{model}:{method}`).
     * Gemini takes the model from the path and ignores a `model` in the body,
     * so a group's pinned model goes here. Null for any other URL. Mirrors
     * core `rewriteRequestUrl`.
     */
    fun geminiUrl(url: HttpUrl, model: String): HttpUrl? {
        val segments = url.pathSegments
        if (segments.size < 2 || segments[segments.size - 2] != "models") return null
        val last = segments.last()
        val colon = last.indexOf(':')
        if (colon <= 0) return null
        val method = last.substring(colon + 1)
        if (method !in GEMINI_MODEL_METHODS) return null
        return url.newBuilder().setPathSegment(segments.size - 1, "$model:$method").build()
    }

    private val GEMINI_MODEL_METHODS = setOf("generateContent", "streamGenerateContent", "countTokens")

    /**
     * Whether the app asked for a streaming response. Gemini says so in the
     * URL (`:streamGenerateContent`, usually with `?alt=sse`); everyone else
     * with `"stream": true` in the body.
     */
    fun isStreamingRequest(providerId: String, url: HttpUrl, body: ByteArray?): Boolean {
        if (providerId == "gemini") {
            return url.pathSegments.lastOrNull()?.substringAfterLast(':', "") == "streamGenerateContent"
        }
        return isStreamingRequest(body)
    }

    /**
     * Detect whether a JSON request body asked for a streaming response.
     */
    fun isStreamingRequest(body: ByteArray?): Boolean {
        if (body == null) return false
        return try {
            val parsed = JSONObject(String(body, Charsets.UTF_8))
            parsed.optBoolean("stream", false)
        } catch (_: Exception) {
            false
        }
    }
}
