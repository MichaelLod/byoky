package com.byoky.app.proxy

import com.byoky.app.data.Provider
import com.byoky.app.data.WalletStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** A model the group editor offers. */
data class OfferedModel(val id: String, val displayName: String) {
    companion object {
        /** From core's `[{id, displayName}]`; empty when it isn't that. */
        fun decode(json: String?): List<OfferedModel> = try {
            val array = JSONArray(json ?: "[]")
            (0 until array.length()).map { i ->
                array.getJSONObject(i).let { OfferedModel(it.getString("id"), it.getString("displayName")) }
            }
        } catch (_: Exception) {
            emptyList()
        }

        /**
         * Those with [typed] in their id or name. All of them while nothing
         * is typed, once a model is picked, or when none fits.
         */
        fun matching(typed: String, models: List<OfferedModel>): List<OfferedModel> {
            val query = typed.trim()
            if (query.isEmpty() || models.any { it.id.equals(query, ignoreCase = true) }) return models
            return models
                .filter { it.id.contains(query, ignoreCase = true) || it.displayName.contains(query, ignoreCase = true) }
                .ifEmpty { models }
        }
    }
}

/**
 * The chat models a provider lists for the user's key, for the group editor.
 * Asked straight from the provider, by the wallet itself: not logged, not
 * counted, and no use of the key. Kept in memory for ten minutes, never
 * stored. The extension (`listKeyModels` in background.ts) and iOS do the
 * same.
 */
class KeyModels(waitMs: Long = 5_000, private val now: () -> Long = System::currentTimeMillis) {
    private class Kept(val at: Long, val models: List<OfferedModel>)

    private val lists = ConcurrentHashMap<String, Kept>()

    // The whole call, body included. Redirects aren't followed (newUpstreamClient).
    private val client: OkHttpClient =
        ProxyService.newUpstreamClient().newBuilder().callTimeout(waitMs, TimeUnit.MILLISECONDS).build()

    /**
     * The list for the pinned key, or else for the provider's first, which
     * is the one a group without a pin uses. Null when there is none (no
     * key, wallet locked, refused, or no answer in time); the editor then
     * shows Byoky's own.
     */
    suspend fun list(providerId: String, pin: String?, wallet: WalletStore, engine: TranslationEngine): List<OfferedModel>? =
        withContext(Dispatchers.IO) {
            val provider = Provider.find(providerId) ?: return@withContext null
            val credential = wallet.credentials.value
                .firstOrNull { it.providerId == providerId && (pin == null || it.id == pin) } ?: return@withContext null
            val listKey = "${credential.id} ${credential.baseUrl.orEmpty()}"
            lists[listKey]?.takeIf { now() - it.at < KEPT_MS }?.let { return@withContext it.models }
            try {
                val ask = JSONObject(engine.modelListRequest(providerId) ?: return@withContext null)
                val listed = (provider.baseUrl + ask.getString("path")).toHttpUrlOrNull() ?: return@withContext null
                // The key goes to its provider's host, or its own server, only.
                val url = UpstreamPolicy.rebase(provider, listed, credential.baseUrl) ?: listed
                if (UpstreamPolicy.target(provider, url, credential.baseUrl) !is UpstreamPolicy.Target.Allowed) return@withContext null

                val headers = mutableMapOf<String, String>()
                ask.optJSONObject("headers")?.let { h -> h.keys().forEach { headers[it.lowercase()] = h.getString(it) } }
                ProviderAuth.apply(headers, providerId, credential.authMethod, wallet.decryptKey(credential))
                val request = Request.Builder().url(url).apply { headers.forEach { (name, value) -> header(name, value) } }.build()
                val body = client.newCall(request).execute().use { if (it.code == 200) it.body?.string() else null }
                    ?: return@withContext null

                val models = OfferedModel.decode(engine.parseModelList(providerId, body))
                if (models.isEmpty()) return@withContext null
                lists[listKey] = Kept(now(), models)
                models
            } catch (_: Exception) {
                // Refused, too slow, locked meanwhile, or a key OkHttp can't send.
                null
            }
        }

    companion object {
        private const val KEPT_MS = 10 * 60 * 1000L
        val shared by lazy { KeyModels() }
    }
}
