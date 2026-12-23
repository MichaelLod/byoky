package com.byoky.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/**
 * Estimated costs: the monthly total, and how amounts are read and written.
 * The texts are the extension's (popup-cost.test.ts, popup-allowances.test.ts).
 * Core's prices are asked of the bundled engine in the emulator tests.
 */
class CostTest {
    private fun entry(cost: Long? = null, covered: RequestCost.Coverage? = null, tokens: Int? = 10) = RequestLog(
        appOrigin = "https://a.example", providerId = "openai", method = "POST", url = "u", statusCode = 200,
        inputTokens = tokens, outputTokens = tokens, cost = cost, covered = covered,
    )

    private fun text(vararg entries: RequestLog) = CostSum.of(entries.toList()).text

    @Test
    fun sumsSayWhenAPriceIsMissing() {
        val subscription = entry(covered = RequestCost.Coverage.SUBSCRIPTION)
        assertEquals("≈ $1.24", text(entry(1_000_000), entry(240_000)))
        assertEquals("≈ $1.00+", text(entry(1_000_000), entry()))
        assertEquals("no price", text(entry(), entry()))
        assertEquals("≈ $0.00", text(entry(0)))
        assertEquals("<$0.001", text(entry(3)))
        assertEquals("subscription", text(subscription))
        assertEquals("on your device", text(entry(covered = RequestCost.Coverage.LOCAL)))
        assertEquals("≈ $0.01", text(subscription, entry(10_000)))
        assertNull(text(entry(tokens = null)))
        assertEquals("≈ $0.01", text(entry(tokens = 0), entry(10_000)))
    }

    @Test
    fun theNoteSaysWhatTheEstimateLeavesOut() {
        val bill = "Worked out from list prices. The bill from OpenAI decides."
        fun note(vararg entries: RequestLog) = CostSum.of(entries.toList()).note("OpenAI")
        assertEquals(bill, note(entry(5)))
        assertEquals("1 request has no known price and isn’t included. $bill", note(entry(5), entry()))
        assertEquals("2 requests have no known price and aren’t included. $bill", note(entry(), entry()))
        assertEquals("Covered by the Claude subscription.", note(entry(covered = RequestCost.Coverage.SUBSCRIPTION)))
        assertEquals("Runs on your own machine.", note(entry(covered = RequestCost.Coverage.LOCAL)))
    }

    @Test
    fun costsAreCountedForTheModelThatAnswered() {
        val models = ModelUsage.from(listOf(
            entry(5_000).copy(model = "gpt-5.5", actualModel = "claude-haiku-5-5"), entry(5_000).copy(model = "claude-haiku-5-5"),
        ))
        assertEquals(listOf("claude-haiku-5-5" to "≈ $0.01"), models.map { it.model to it.cost.text })
    }

    @Test
    fun amounts() {
        assertEquals(
            listOf("$0.00", "<$0.001", "<$0.001", "$0.001", "$0.003", "$0.010", "$0.01", "$1.24", "$1,234.50", "$1,000,000.00"),
            listOf(0L, 1, 999, 1_000, 2_600, 9_999, 10_000, 1_240_000, 1_234_500_000, 1_000_000_000_000).map(Dollars::format),
        )
    }

    @Test
    fun aDollarFieldIsReadOrRefusedNeverGuessed() {
        val amounts = mapOf("5" to 5_000_000L, "2.50" to 2_500_000L, "2,5" to 2_500_000L, " $ 10 " to 10_000_000L, "0" to 0L, "0.07" to 70_000L, "19.99" to 19_990_000L)
        for ((field, amount) in amounts) assertEquals(field, Dollars.Field.Amount(amount), Dollars.parse(field))
        assertEquals(Dollars.Field.Amount(null), Dollars.parse("  "))
        for (field in listOf("1,000", "1.000", "1,000.50", "-5", "$", "five", "5.", ".5", "1e3", "12345678", "٥")) {
            assertEquals(field, Dollars.Field.Invalid, Dollars.parse(field))
        }
        assertEquals(listOf("", "5", "2.50", "0"), listOf(null, 5_000_000L, 2_500_000L, 0L).map(Dollars::field))
    }

    @Test
    fun coresAnswerIsReadStrictly() {
        assertEquals(RequestCost(519), RequestCost.fromJson("""{"microDollars":519}"""))
        assertEquals(RequestCost(0, RequestCost.Coverage.LOCAL), RequestCost.fromJson("""{"microDollars":0,"covered":"local"}"""))
        for (json in listOf("", "null", "{}", """{"microDollars":-1}""", """{"microDollars":0,"covered":"free"}""")) {
            assertNull(json, RequestCost.fromJson(json))
        }
    }

    // ── The month ────────────────────────────────────────────────────────

    @Test
    fun aMonthIsTheDevicesOwn() {
        val newYear = Instant.parse("2026-12-31T23:30:00Z").toEpochMilli()
        val vienna = ZoneId.of("Europe/Vienna")
        val la = ZoneId.of("America/Los_Angeles")
        assertEquals("2027-01", SpendMonth.of(newYear, vienna))
        assertEquals("2026-12", SpendMonth.of(newYear, la))
        assertEquals("January 1", SpendMonth.resetsOn(newYear, la))
        assertEquals("February 1", SpendMonth.resetsOn(newYear, vienna))
    }

    private fun UsageLedger.spend(origin: String, microDollars: Long, month: String) {
        val admitted = admit(null, origin, "openai") { 0 } as UsageLedger.Admission.Allowed
        settle(admitted.reservation, UsageLedger.Usage(1, 10, 5), microDollars, month)
    }

    @Test
    fun onlyTheCurrentMonthIsKept() {
        val ledger = UsageLedger()
        ledger.spend("a", 700, "2026-12")
        ledger.spend("a", 300, "2026-12")
        ledger.spend("b", 5, "2026-12")
        ledger.spend("c", 0, "2026-12")
        assertEquals(listOf(1_000L, 5L, 0L), listOf("a", "b", "c").map { ledger.spent(it, "2026-12") })
        assertEquals(0L, ledger.spent("a", "2027-01"))
        val stored = UsageLedger.fromJson(ledger.toJson())
        assertEquals(1_000L, stored.spent("a", "2026-12"))
        assertEquals(30L, stored.total("a").tokens)
        // The next month's first request replaces the old totals, a free one doesn't.
        stored.spend("b", 0, "2027-01")
        assertEquals(5L, stored.spent("b", "2026-12"))
        stored.spend("b", 9, "2027-01")
        assertEquals(9L, stored.spent("b", "2027-01"))
        assertEquals(0L, stored.spent("a", "2026-12"))
        stored.clear()
        assertEquals(0L, stored.spent("b", "2027-01"))
    }

    /** A ledger from before costs were counted keeps its tokens. */
    @Test
    fun anOlderLedgerLoads() {
        val ledger = UsageLedger.fromJson("""{"version":1,"usage":{"a":{"openai":[1,7,5]}}}""")
        assertEquals(12L, ledger.total("a").tokens)
        assertEquals(0L, ledger.spent("a", "2026-12"))
    }
}
