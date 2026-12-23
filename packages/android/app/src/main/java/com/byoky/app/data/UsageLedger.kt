package com.byoky.app.data

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Running token usage per app origin and provider, the numbers token
 * allowances are enforced against. Unlike the request log (capped at 500
 * entries for display), nothing ever falls out of it, so an app can't push
 * its expensive requests out of view with cheap ones.
 *
 * Usage is keyed by the provider the app named, which is what the user sets
 * limits on (the extension does the same for routed calls).
 *
 * Every admitted request holds a reservation until it settles, and
 * reservations count as used when the next request is admitted, so a burst
 * of parallel requests can't all start against the same remaining budget.
 * A request is admitted while used + reserved is below the limit; it may
 * overshoot by its own size, as before.
 *
 * Thread-safe. Persistence is the caller's: [toJson] / [fromJson].
 */
class UsageLedger {

    data class Usage(val requests: Long = 0, val inputTokens: Long = 0, val outputTokens: Long = 0) {
        val tokens: Long get() = inputTokens + outputTokens
        operator fun plus(other: Usage) = Usage(
            requests + other.requests,
            inputTokens + other.inputTokens,
            outputTokens + other.outputTokens,
        )
    }

    class Reservation internal constructor(
        val origin: String,
        val providerId: String,
        internal val tokens: Long,
        internal val epoch: Long,
        /** What the call that is running may cost; raised for a dearer backup. */
        internal var microDollars: Long,
    )

    sealed class Admission {
        data class Allowed(val reservation: Reservation) : Admission()
        data class Denied(val reason: String) : Admission()
    }

    private val lock = Any()
    /** Bumped by [clear]; reservations from before it settle to nothing. */
    private var epoch = 0L
    private val used = mutableMapOf<String, MutableMap<String, Usage>>()
    private val reserved = mutableMapOf<String, MutableMap<String, Long>>()
    /**
     * What each app has spent in [spendMonth] (`2026-12`), in millionths of a
     * dollar. Only the current month is kept: a total of another one counts
     * for nothing, and the next request replaces it.
     */
    private var spendMonth = ""
    private val spent = mutableMapOf<String, Long>()
    /** What running requests may still cost. */
    private val reservedSpend = mutableMapOf<String, Long>()

    /**
     * Admit one request of [origin] to [providerId] under [allowance], or
     * deny it. [estimate] (tokens to hold while it runs) and [price] are only
     * evaluated when there is an allowance to enforce. [now] is when.
     */
    fun admit(
        allowance: TokenAllowance?, origin: String, providerId: String,
        now: Long = System.currentTimeMillis(), price: () -> RequestPrice = { RequestPrice(RequestCost(0)) }, estimate: () -> Long,
    ): Admission {
        val hold = if (allowance == null) 0L else estimate().coerceAtLeast(0)
        val priced = if (allowance == null) null else price()
        synchronized(lock) {
            if (allowance != null) {
                val usedByProvider = used[origin].orEmpty()
                val heldByProvider = reserved[origin].orEmpty()
                val total = usedByProvider.values.sumOf { it.tokens } + heldByProvider.values.sum()
                if (allowance.totalLimit != null && total >= allowance.totalLimit) {
                    return Admission.Denied("Token allowance exceeded for ${allowance.origin}")
                }
                val providerLimit = allowance.providerLimits?.get(providerId)
                val forProvider = (usedByProvider[providerId]?.tokens ?: 0) + (heldByProvider[providerId] ?: 0)
                if (providerLimit != null && forProvider >= providerLimit) {
                    return Admission.Denied("Token allowance for $providerId exceeded")
                }
                overCap(allowance, priced!!, now)?.let { return Admission.Denied(it) }
            }
            val dollars = priced?.cost?.microDollars ?: 0
            if (dollars > 0) reservedSpend[origin] = (reservedSpend[origin] ?: 0) + dollars
            if (hold > 0) {
                val held = reserved.getOrPut(origin) { mutableMapOf() }
                held[providerId] = (held[providerId] ?: 0) + hold
            }
            return Admission.Allowed(Reservation(origin, providerId, hold, epoch, dollars))
        }
    }

    /** Why [allowance]'s dollar cap refuses a request at [price], or null. Core's texts (`computeAllowanceCheck`). */
    private fun overCap(allowance: TokenAllowance, price: RequestPrice, now: Long): String? {
        val cap = allowance.monthlyLimit ?: return null
        val origin = allowance.origin
        if (price.cost == null) {
            return "$origin has a monthly dollar cap, and Byoky doesn't know the price of ${price.unpriced}. Set a token limit instead to allow it."
        }
        if (spent(origin, SpendMonth.of(now)) + (reservedSpend[origin] ?: 0) < cap) return null
        val amount = String.format(Locale.US, "%d.%02d", cap / 1_000_000, cap / 10_000 % 100)
        return "$origin has reached its cap of $$amount for this month (estimated). It starts again on ${SpendMonth.resetsOn(now)}."
    }

    /**
     * Hold what the group's backup may cost, if that is more: the first key
     * may have cost nothing. The check and the hold are one step. False when
     * the app's cap leaves no room, or can't be kept because the call has no
     * known price; then it mustn't run.
     */
    fun cover(reservation: Reservation, allowance: TokenAllowance?, price: RequestPrice, now: Long): Boolean = synchronized(lock) {
        if (reservation.epoch != epoch) return@synchronized false
        val held = reservedSpend[reservation.origin] ?: 0
        val cap = allowance?.monthlyLimit
        if (cap != null) {
            val others = held - reservation.microDollars
            if (price.cost == null || spent(reservation.origin, SpendMonth.of(now)) + others >= cap) return@synchronized false
        }
        val more = (price.cost?.microDollars ?: 0) - reservation.microDollars
        if (more > 0) {
            reservedSpend[reservation.origin] = held + more
            reservation.microDollars += more
        }
        true
    }

    /**
     * Release [reservation] and add what the request actually [counted]
     * (null: nothing, e.g. it never reached the provider) and what that cost
     * in [month] ([SpendMonth]). Returns whether the totals changed. Call it
     * exactly once per admitted request.
     */
    fun settle(reservation: Reservation, counted: Usage?, microDollars: Long = 0, month: String = ""): Boolean = synchronized(lock) {
        // Admitted before the totals were cleared (wallet reset): drop it.
        if (reservation.epoch != epoch) return@synchronized false
        if (reservation.tokens > 0) {
            val held = reserved[reservation.origin]
            if (held != null) {
                val left = (held[reservation.providerId] ?: 0) - reservation.tokens
                if (left > 0) held[reservation.providerId] = left else held.remove(reservation.providerId)
                if (held.isEmpty()) reserved.remove(reservation.origin)
            }
        }
        if (reservation.microDollars > 0) {
            val left = (reservedSpend[reservation.origin] ?: 0) - reservation.microDollars
            if (left > 0) reservedSpend[reservation.origin] = left else reservedSpend.remove(reservation.origin)
        }
        if (counted == null) return@synchronized false
        val byProvider = used.getOrPut(reservation.origin) { mutableMapOf() }
        byProvider[reservation.providerId] = (byProvider[reservation.providerId] ?: Usage()) + counted
        if (microDollars > 0) {
            if (spendMonth != month) {
                spendMonth = month
                spent.clear()
            }
            spent[reservation.origin] = (spent[reservation.origin] ?: 0) + microDollars
        }
        true
    }

    /** What [origin] has spent in [month], in millionths of a dollar. */
    fun spent(origin: String, month: String): Long = synchronized(lock) {
        if (spendMonth == month) spent[origin] ?: 0 else 0
    }

    /** Everything [origin] has used, all providers together. */
    fun total(origin: String): Usage = synchronized(lock) {
        used[origin].orEmpty().values.fold(Usage()) { acc, u -> acc + u }
    }

    fun byProvider(origin: String): Map<String, Usage> = synchronized(lock) {
        used[origin].orEmpty().toMap()
    }

    fun clear() = synchronized(lock) {
        used.clear()
        reserved.clear()
        spent.clear()
        reservedSpend.clear()
        epoch++
    }

    /** Persisted form of the totals (reservations are in-flight state and never saved). */
    fun toJson(): String = synchronized(lock) {
        val root = JSONObject()
        for ((origin, byProvider) in used) {
            val o = JSONObject()
            for ((providerId, u) in byProvider) {
                o.put(providerId, JSONArray().put(u.requests).put(u.inputTokens).put(u.outputTokens))
            }
            root.put(origin, o)
        }
        val json = JSONObject().put("version", 1).put("usage", root)
        if (spent.isNotEmpty()) {
            json.put("spend", JSONObject().put("month", spendMonth).put("apps", JSONObject(spent.toMap())))
        }
        json.toString()
    }

    companion object {
        /** Totals from [toJson]; malformed or missing input gives an empty ledger. */
        fun fromJson(json: String?): UsageLedger {
            val ledger = UsageLedger()
            if (json.isNullOrEmpty()) return ledger
            try {
                val stored = JSONObject(json)
                stored.optJSONObject("spend")?.let { spend ->
                    ledger.spendMonth = spend.optString("month")
                    val apps = spend.optJSONObject("apps") ?: JSONObject()
                    for (origin in apps.keys()) apps.optLong(origin).takeIf { it > 0 }?.let { ledger.spent[origin] = it }
                }
                val root = stored.optJSONObject("usage") ?: return ledger
                for (origin in root.keys()) {
                    val o = root.optJSONObject(origin) ?: continue
                    val byProvider = mutableMapOf<String, Usage>()
                    for (providerId in o.keys()) {
                        val a = o.optJSONArray(providerId) ?: continue
                        byProvider[providerId] = Usage(
                            a.optLong(0).coerceAtLeast(0),
                            a.optLong(1).coerceAtLeast(0),
                            a.optLong(2).coerceAtLeast(0),
                        )
                    }
                    if (byProvider.isNotEmpty()) ledger.used[origin] = byProvider
                }
            } catch (_: Exception) {
                ledger.used.clear()
                ledger.spent.clear()
            }
            return ledger
        }

        /** Starting totals for installs that predate the ledger: the successful entries still in the log. */
        fun fromLog(entries: List<RequestLog>): UsageLedger {
            val ledger = UsageLedger()
            for (e in entries) {
                if (e.statusCode >= 400) continue
                val byProvider = ledger.used.getOrPut(e.appOrigin) { mutableMapOf() }
                byProvider[e.providerId] = (byProvider[e.providerId] ?: Usage()) +
                    Usage(1, (e.inputTokens ?: 0).toLong(), (e.outputTokens ?: 0).toLong())
            }
            return ledger
        }

        /**
         * Rough upper bound for a request: about a token per 4 bytes of
         * prompt, plus the largest output limit it names (0 if none). 0 for
         * requests without a JSON body (GETs, binary uploads). The
         * extension's `estimateRequestTokens`.
         */
        fun estimate(body: ByteArray?, binaryBody: Boolean = false): Long = estimatedUsage(body, binaryBody).tokens

        /** [estimate] as the usage of one request, for its price. */
        fun estimatedUsage(body: ByteArray?, binaryBody: Boolean = false): Usage =
            if (body == null || body.isEmpty() || binaryBody) Usage(1) else Usage(1, promptTokens(body), maxOutputTokens(body))

        /** About a token per 4 bytes of prompt, rounded up. */
        fun promptTokens(body: ByteArray): Long = (body.size + 3L) / 4

        private fun maxOutputTokens(body: ByteArray): Long {
            if (body.size > MAX_PARSED_BODY) return 0
            return try {
                val parsed = JSONObject(String(body, Charsets.UTF_8))
                val values = listOf(
                    parsed.opt("max_tokens"),
                    parsed.opt("max_completion_tokens"),
                    parsed.opt("max_output_tokens"),
                    parsed.optJSONObject("generationConfig")?.opt("maxOutputTokens"),
                )
                values.maxOf { (it as? Number)?.toLong()?.coerceIn(0, MAX_OUTPUT_HOLD) ?: 0 }
            } catch (_: Exception) {
                0
            }
        }

        private const val MAX_OUTPUT_HOLD = 1_000_000L
        private const val MAX_PARSED_BODY = 10 * 1024 * 1024
    }
}
