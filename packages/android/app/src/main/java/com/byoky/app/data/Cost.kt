package com.byoky.app.data

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.TextStyle
import java.util.Locale

/**
 * What a request cost, estimated from list prices by core (`costOf`, see
 * `TranslationEngine.costOf`), in whole millionths of a dollar. No value at
 * all means that the wallet knows no price, which is not zero. [covered]:
 * nothing on top of what the user pays anyway.
 */
data class RequestCost(val microDollars: Long, val covered: Coverage? = null) {
    enum class Coverage(val id: String) {
        /** A Claude setup token. Only in logs from before 1.3.0. */
        SUBSCRIPTION("subscription"),

        /** A server on the user's own machine. */
        LOCAL("local");

        companion object {
            fun of(id: String): Coverage? = entries.firstOrNull { it.id == id }
        }
    }

    companion object {
        /** From core's JSON: `{"microDollars":N}`, with `covered` when it cost nothing extra. */
        fun fromJson(json: String): RequestCost? = try {
            val parsed = JSONObject(json)
            val amount = parsed.getLong("microDollars")
            val covered = if (parsed.has("covered")) Coverage.of(parsed.getString("covered")) else null
            if (amount < 0 || (parsed.has("covered") && covered == null)) null else RequestCost(amount, covered)
        } catch (_: Exception) {
            null
        }
    }
}

/** What a request's price depends on, as core's `requestPricing` reads it. */
data class RequestPricing(
    val model: String? = null,
    /** A model list or a token count: no provider charges for these. */
    val free: Boolean = false,
    /** Why it has no known price whatever its model: "Byoky doesn't know the price of ...". */
    val unpriced: String? = null,
) {
    companion object {
        private const val LONG_BODY = 100_000
        private const val LONG_TEXT = 1_000

        /**
         * A long [body] cut down to what a price is read from, the plain
         * values at its top: the engine takes 2 MB at a time, which one photo
         * can fill. What was cut is left empty, not out, so nothing that costs
         * extra gets lost. One that is no JSON object stays as it is.
         */
        fun shortened(body: String): String {
            if (body.length <= LONG_BODY) return body
            return try {
                val whole = JSONObject(body)
                val short = JSONObject()
                for (name in whole.keys()) {
                    short.put(name, when (val value = whole.get(name)) {
                        is JSONObject -> JSONObject()
                        is JSONArray -> JSONArray()
                        is String -> value.take(LONG_TEXT)
                        else -> value
                    })
                }
                short.toString()
            } catch (_: Exception) {
                body
            }
        }

        /** For a request core couldn't be asked about: no engine, or a body too large for it. */
        val UNREADABLE = RequestPricing(unpriced = "a request it can't read")

        fun fromJson(json: String): RequestPricing? = try {
            val parsed = JSONObject(json)
            fun text(name: String) = if (parsed.isNull(name)) null else parsed.getString(name)
            RequestPricing(text("model"), parsed.optBoolean("free"), text("unpriced"))
        } catch (_: Exception) {
            null
        }
    }
}

/**
 * What a request may cost, for the check of a dollar cap: [cost] is null when
 * it has no known price, and [unpriced] says what has none then.
 */
data class RequestPrice(val cost: RequestCost?, val unpriced: String = "this request")

/**
 * What requests cost together, as far as the wallet knows. The same rules
 * and texts as the extension's `popup/utils/cost.ts`.
 */
data class CostSum(
    val microDollars: Long = 0,
    val priced: Int = 0,
    /** Requests that used tokens, but whose model has no known price. */
    val unpriced: Int = 0,
    /** Requests on a subscription or on the user's own machine. */
    val covered: Set<RequestCost.Coverage> = emptySet(),
) {
    operator fun plus(entry: RequestLog): CostSum = when {
        entry.covered != null -> copy(covered = covered + entry.covered)
        entry.cost != null -> copy(microDollars = microDollars + entry.cost, priced = priced + 1)
        (entry.inputTokens ?: 0) > 0 || (entry.outputTokens ?: 0) > 0 -> copy(unpriced = unpriced + 1)
        else -> this
    }

    /**
     * In a few characters: `≈ $1.24`, `≈ $1.24+` when part of it has no
     * price, `no price`, `subscription`, `on your device`; null for nothing.
     */
    val text: String?
        get() = when {
            priced > 0 -> Dollars.estimated(microDollars) + if (unpriced > 0) "+" else ""
            unpriced > 0 -> "no price"
            RequestCost.Coverage.SUBSCRIPTION in covered -> "subscription"
            RequestCost.Coverage.LOCAL in covered -> "on your device"
            else -> null
        }

    /** What the estimate is, and what it leaves out. */
    fun note(provider: String): String {
        if (priced == 0 && unpriced == 0) {
            if (RequestCost.Coverage.SUBSCRIPTION in covered) return "Covered by the Claude subscription."
            if (RequestCost.Coverage.LOCAL in covered) return "Runs on your own machine."
        }
        val missing = when (unpriced) {
            0 -> ""
            1 -> "1 request has no known price and isn’t included. "
            else -> "$unpriced requests have no known price and aren’t included. "
        }
        return "${missing}Worked out from list prices. The bill from $provider decides."
    }

    companion object {
        fun of(entries: List<RequestLog>): CostSum = entries.fold(CostSum()) { sum, entry -> sum + entry }
    }
}

/** Dollar amounts, kept in whole millionths. */
object Dollars {
    /** `$1.24`, `$0.003`, `<$0.001`: enough digits to tell small amounts apart. Core's `formatDollars`. */
    fun format(microDollars: Long): String = when (microDollars) {
        in 1 until 1_000 -> "<$0.001"
        in 1_000 until 10_000 -> String.format(Locale.US, "$0.%03d", (microDollars + 500) / 1_000)
        else -> ((microDollars + 5_000) / 10_000).let { cents -> String.format(Locale.US, "$%,d.%02d", cents / 100, cents % 100) }
    }

    /** An estimated amount: `≈ $1.24`, or `<$0.001`. */
    fun estimated(microDollars: Long): String = format(microDollars).let { if (it.startsWith("<")) it else "≈ $it" }

    sealed class Field {
        /** What the field holds; null when it is empty (no cap). */
        data class Amount(val microDollars: Long?) : Field()
        data object Invalid : Field()
    }

    /**
     * What a dollar field holds. One separator with one or two digits after
     * it is the decimal one, a comma too. A thousands separator is refused
     * rather than guessed: "1,000" is a thousand dollars to some and one to
     * others.
     */
    fun parse(field: String): Field {
        val raw = field.trim()
        if (raw.isEmpty()) return Field.Amount(null)
        val match = AMOUNT.matchEntire(raw.removePrefix("$").trim()) ?: return Field.Invalid
        val (whole, fraction) = match.destructured
        return Field.Amount((whole.toLong() * 100 + fraction.padEnd(2, '0').toLong()) * 10_000)
    }

    private val AMOUNT = Regex("([0-9]{1,7})(?:[.,]([0-9]{1,2}))?")

    /** A stored cap as its field shows it: `5`, `2.50`. */
    fun field(microDollars: Long?): String {
        val cents = (microDollars ?: return "") / 10_000
        return if (cents % 100 == 0L) "${cents / 100}" else String.format(Locale.US, "%d.%02d", cents / 100, cents % 100)
    }
}

/** Calendar months a dollar cap counts for, in the device's time zone. */
object SpendMonth {
    /** `2026-12` */
    fun of(at: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        local(at, zone).let { String.format(Locale.US, "%04d-%02d", it.year, it.monthValue) }

    /** The first day of the next month, as core's message names it: "January 1". */
    fun resetsOn(at: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        "${local(at, zone).month.plus(1).getDisplayName(TextStyle.FULL, Locale.US)} 1"

    private fun local(at: Long, zone: ZoneId): ZonedDateTime = Instant.ofEpochMilli(at).atZone(zone)
}
