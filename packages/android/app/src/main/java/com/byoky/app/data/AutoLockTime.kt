package com.byoky.app.data

/**
 * How long the unlocked wallet may sit unused before it locks. The user
 * picks one of these; there is no "never", and 4 hours is the most.
 */
enum class AutoLockTime(val minutes: Int, val label: String) {
    FIVE_MINUTES(5, "5 minutes"),
    FIFTEEN_MINUTES(15, "15 minutes"),
    ONE_HOUR(60, "1 hour"),
    FOUR_HOURS(240, "4 hours");

    val millis: Long get() = minutes * 60_000L

    companion object {
        /** What every wallet used before there was a choice. */
        val DEFAULT = FIFTEEN_MINUTES

        /** The stored choice; anything that isn't one of the offered times means the default. */
        fun fromStored(minutes: Int?): AutoLockTime = entries.firstOrNull { it.minutes == minutes } ?: DEFAULT
    }
}
