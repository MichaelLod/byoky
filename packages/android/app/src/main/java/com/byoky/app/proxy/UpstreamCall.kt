package com.byoky.app.proxy

import com.byoky.app.data.BackupReason
import com.byoky.app.data.Credential
import com.byoky.app.data.LimitedKeys
import com.byoky.app.data.RequestPricing
import okhttp3.Request
import okhttp3.Response

/**
 * One call to a provider, ready to send: how an app's request becomes what
 * goes upstream, for the route its group decided. Mirrors `Upstream` in
 * `packages/extension/lib/upstream.ts`.
 */
internal class UpstreamCall(
    val credential: Credential,
    /** Who is called: the destination of a routed request, else the app's provider. */
    val providerId: String,
    /** The model the request names as it goes out, if any. */
    val model: String?,
    val request: Request,
    val url: String,
    /** Tool names to give back in the reply ([ClaudeCodeShaping]). */
    val toolNameMap: Map<String, String> = emptyMap(),
    /** Set when the reply has to be translated back. */
    val translation: Translation? = null,
    /** What the log says answered; null for the app's own provider and model. */
    val actualProviderId: String? = null,
    val actualModel: String? = null,
    /** What its price depends on. */
    val pricing: RequestPricing = RequestPricing.UNREADABLE,
) {
    class Translation(val contextJson: String, val isStreaming: Boolean)

    /** The call that answered, and its reply so far. */
    class Served(val call: UpstreamCall, val response: Response, val backupFor: BackupReason? = null)

    companion object {
        /**
         * Sends [first], and the backup's call when that key can't serve it.
         * The switch is made on the status, before anything has reached the
         * app, so the app sees one reply. When both fail it gets the first
         * one's. Throws what [send] threw for [first], or for the call that
         * was running when the app cancelled.
         *
         * [backup] gives the backup's call, or null when there is none or the
         * request can't go there.
         */
        fun fetch(
            first: UpstreamCall,
            backup: () -> UpstreamCall?,
            limited: LimitedKeys,
            isCancelled: () -> Boolean,
            send: (UpstreamCall) -> Response,
        ): Served {
            var backupTried = false
            fun tryBackup(status: Int): Served? {
                if (backupTried) return null
                backupTried = true
                if (isCancelled()) return null
                val call = backup() ?: return null
                if (limited.has(call.credential.id, call.model) || isCancelled()) return null
                val response = try {
                    send(call)
                } catch (e: Exception) {
                    // The app hung up while the backup worked: that is its request now.
                    if (isCancelled()) throw e
                    return null
                }
                limited.note(call, response)
                if (!response.isSuccessful) {
                    response.close()
                    return null
                }
                return Served(call, response, BackupReason(first.credential.id, status))
            }

            if (limited.has(first.credential.id, first.model)) tryBackup(429)?.let { return it }
            val response = try {
                send(first)
            } catch (e: Exception) {
                if (!isCancelled()) tryBackup(0)?.let { return it }
                throw e
            }
            limited.note(first, response)
            if (RoutingResolver.isBackupStatus(response.code)) {
                val served = try {
                    tryBackup(response.code)
                } catch (e: Exception) {
                    response.close()
                    throw e
                }
                if (served != null) {
                    response.close()
                    return served
                }
            }
            return Served(first, response)
        }

        private fun LimitedKeys.note(call: UpstreamCall, response: Response) {
            if (response.code != 429) return
            note(call.credential.id, call.model) { RoutingResolver.limitWaitMs(response.header("retry-after"), it) }
        }
    }
}
