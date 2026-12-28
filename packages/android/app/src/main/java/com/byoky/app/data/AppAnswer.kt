package com.byoky.app.data

/**
 * What choosing a key and a model for an app does to its group. The same
 * rules and texts as the extension's `app-answer.ts` and `AnswerFields.tsx`:
 * the wallet applies them, and the form shows them before the user saves.
 * Pure, unit-tested.
 */
object AppAnswer {
    const val MISSING_MODEL = "Choose a model: this provider has no default one."

    private val NUMBER = Regex(" [0-9]+$")

    /** An app's name for its group: its address without the scheme. */
    fun name(origin: String): String = origin.substringAfter("://").take(180)

    /**
     * The group an app has to itself, named after it: the one such a choice
     * changes instead of making another.
     */
    fun ownGroup(origin: String, groups: List<Group>, appGroups: Map<String, String>): Group? {
        val id = appGroups[origin] ?: return null
        if (id == DEFAULT_GROUP_ID || appGroups.any { (app, group) -> app != origin && group == id }) return null
        return groups.firstOrNull { it.id == id && it.name.replace(NUMBER, "") == name(origin) }
    }

    /** [name], with a number when a group has it already. */
    fun freeName(name: String, groups: List<Group>): String =
        (sequenceOf(name) + generateSequence(2) { it + 1 }.map { "$name $it" })
            .first { free -> groups.none { it.name.equals(free, ignoreCase = true) } }

    /**
     * Whether [group]'s backup would send elsewhere what [key] keeps on the
     * user's own machine. They agreed to that for another provider at most.
     */
    fun backupLeavesDevice(group: Group, key: Credential): Boolean {
        val backup = group.backup ?: return false
        return group.providerId != key.providerId && BackupDraft.leavesDevice(key.providerId, backup.providerId)
    }

    /** The backup [group] still has once [key] answers for it. */
    fun keptBackup(group: Group, key: Credential): GroupBackup? {
        val backup = group.backup ?: return null
        // A key can't step in for itself.
        if (backup.credentialId == key.id || backupLeavesDevice(group, key)) return null
        // One without a model used the group's, which is another provider's now.
        val wentByGroups = backup.model == null && backup.providerId == group.providerId && key.providerId != group.providerId
        return if (wentByGroups) backup.copy(model = group.model) else backup
    }

    /**
     * What steps in when [key] can't answer, which may cost money or send
     * prompts elsewhere, or why nothing does any more; null without a
     * backup. [own]: the group the choice would change.
     */
    fun backupNote(own: Group?, key: Credential, credentials: List<Credential>): String? {
        val backup = own?.backup ?: return null
        keptBackup(own, key)?.let { return BackupDraft.line(it, credentials) }
        if (!backupLeavesDevice(own, key)) return null
        val name = BackupDraft.name(backup, credentials)?.let { ", $it," }.orEmpty()
        return "Its backup$name is removed, so that prompts stay on this device."
    }

    /**
     * Whether an app that asked for [asked] has to be told which model of
     * [providerId] to use: it speaks another family's language, and routing
     * knows no model for this one.
     */
    fun needsModel(
        providerId: String,
        asked: List<String>,
        sameFamily: (String, String) -> Boolean,
        autoRouteModel: (String) -> String?,
    ): Boolean = asked.any { it != providerId && !sameFamily(it, providerId) } && autoRouteModel(providerId) == null
}

/** The key and model the form holds. */
data class AppAnswerDraft(val credentialId: String = "", val model: String = "") {
    companion object {
        /** What the app's [group] has now; the first key for one that has none. */
        fun of(group: Group?, credentials: List<Credential>): AppAnswerDraft {
            val own = credentials.keys.filter { it.providerId == group?.providerId }
            val key = own.firstOrNull { it.id == group?.credentialId } ?: own.firstOrNull()
                ?: return AppAnswerDraft(credentials.keys.firstOrNull()?.id.orEmpty())
            return AppAnswerDraft(key.id, group?.model.orEmpty())
        }
    }
}
