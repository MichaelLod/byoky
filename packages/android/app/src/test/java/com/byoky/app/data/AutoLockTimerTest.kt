package com.byoky.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoLockTimerTest {

    private var clock = 1_000L
    private val timer = AutoLockTimer(timeoutMs = 60_000) { clock }

    @Test
    fun locksAfterTheTimeoutWhileInTheForeground() {
        timer.reset()
        clock += 59_999
        assertFalse(timer.isExpired())
        clock += 1
        assertTrue(timer.isExpired())
    }

    @Test
    fun activityRestartsTheTimeout() {
        timer.reset()
        clock += 50_000
        timer.noteActivity()
        clock += 50_000
        assertFalse(timer.isExpired())
    }

    @Test
    fun activityInTheBackgroundDoesNotKeepTheWalletOpen() {
        timer.reset()
        timer.enterBackground()
        clock += 30_000
        timer.noteActivity()
        clock += 30_000
        assertTrue(timer.isExpired())
        assertTrue(timer.enterForeground())
    }

    @Test
    fun returningInTimeCountsAsInteraction() {
        timer.reset()
        clock += 50_000
        timer.enterBackground()
        clock += 5_000
        assertFalse(timer.enterForeground())
        clock += 50_000
        assertFalse(timer.isExpired())
    }

    // The user's choice of time

    @Test
    fun aShorterTimeCountsWhatHasPassed() {
        timer.reset()
        clock += 20_000
        timer.setTimeout(30_000)
        assertFalse(timer.isExpired())
        clock += 10_000
        assertTrue(timer.isExpired())
    }

    @Test
    fun aLongerTimeAppliesToTheRunningTimerAndInTheBackground() {
        timer.reset()
        timer.setTimeout(AutoLockTime.ONE_HOUR.millis)
        clock += 59 * 60_000
        assertFalse(timer.isExpired())
        timer.noteActivity()
        timer.enterBackground()
        clock += 60 * 60_000 - 1
        assertFalse(timer.isExpired())
        clock += 1
        assertTrue(timer.enterForeground())
    }

    @Test
    fun fiveMinutesLocksAfterFiveMinutes() {
        val chosen = AutoLockTimer(AutoLockTime.fromStored(5).millis) { clock }
        clock += 5 * 60_000 - 1
        assertFalse(chosen.isExpired())
        clock += 1
        assertTrue(chosen.isExpired())
    }

    @Test
    fun theDefaultIsWhatEveryWalletUsedBefore() {
        assertEquals(15 * 60_000L, AutoLockTime.fromStored(null).millis)
    }

    @Test
    fun aValueThatIsNotOfferedMeansTheDefault() {
        for (stored in listOf(0, -5, 1, 20, 241, 525_600, Int.MAX_VALUE)) {
            assertEquals(AutoLockTime.DEFAULT, AutoLockTime.fromStored(stored))
        }
        for (offered in AutoLockTime.entries) assertEquals(offered, AutoLockTime.fromStored(offered.minutes))
        assertEquals("nothing longer than four hours", 240, AutoLockTime.entries.maxOf { it.minutes })
    }
}
