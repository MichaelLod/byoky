package com.byoky.app.data

/**
 * Keys that answered 429, and until when they are left alone when there is a
 * backup. By key and model, since providers limit each model by itself. In
 * memory only: a restart costs one more refused request at most. Thread-safe.
 */
class LimitedKeys(private val now: () -> Long = System::currentTimeMillis) {
    private val until = HashMap<Pair<String, String?>, Long>()

    @Synchronized
    fun has(credentialId: String, model: String?): Boolean {
        val end = until[credentialId to model] ?: return false
        if (now() < end) return true
        until.remove(credentialId to model)
        return false
    }

    /** The key was refused; [waitMs] is asked with the time it happened. */
    @Synchronized
    fun note(credentialId: String, model: String?, waitMs: (Long) -> Long) {
        val at = now()
        until[credentialId to model] = at + waitMs(at)
    }

    /** A key or group was changed: a limit noted before may no longer hold. */
    @Synchronized
    fun clear() = until.clear()
}
