package com.byoky.app.data

/**
 * What the group editor holds of a backup. The same rules and texts as the
 * extension's `BackupFields.tsx`.
 */
data class BackupDraft(
    /** The backup key's id; empty for none. */
    val credentialId: String = "",
    val model: String = "",
    /** The user has read that a local group's prompts will leave the device. */
    val leavesDevice: Boolean = false,
) {
    sealed class Result {
        /** What to save; null for no backup. */
        data class Backup(val backup: GroupBackup?) : Result()

        /** It can't be saved yet. */
        data object MissingModel : Result()
        data object MissingConfirmation : Result()
    }

    /** Why the draft can't be saved for a group on [providerId], or what to save. */
    fun read(
        providerId: String,
        group: Group?,
        credentials: List<Credential>,
        autoRouteModel: (String) -> String?,
    ): Result {
        if (credentialId.isEmpty()) return Result.Backup(null)
        // Deleted meanwhile: kept as it was until the user picks another.
        val key = credentials.firstOrNull { it.id == credentialId } ?: return Result.Backup(group?.backup)
        val model = model.trim().ifEmpty { null }
        if (model == null && needsModel(key.providerId, providerId, autoRouteModel)) return Result.MissingModel
        if (leavesDevice(providerId, key.providerId) && !leavesDevice) return Result.MissingConfirmation
        return Result.Backup(GroupBackup(key.providerId, key.id, model))
    }

    companion object {
        fun of(group: Group?, credentials: List<Credential>): BackupDraft {
            val backup = group?.backup ?: return BackupDraft()
            return BackupDraft(
                credentialId = backup.credentialId
                    ?: credentials.firstOrNull { it.providerId == backup.providerId && it.authMethod == AuthMethod.API_KEY }?.id
                    ?: "",
                model = backup.model.orEmpty(),
                // Confirmed when it was saved, but only for a group that was local then.
                leavesDevice = leavesDevice(group.providerId, backup.providerId),
            )
        }

        /** Another provider has to be told which model to use, unless routing knows one for it. */
        fun needsModel(backupProvider: String, providerId: String, autoRouteModel: (String) -> String?): Boolean =
            backupProvider != providerId && autoRouteModel(backupProvider) == null

        /** Whether prompts meant for the user's own machine would go to a provider. */
        fun leavesDevice(providerId: String, backupProvider: String): Boolean =
            Provider.isLocal(providerId) && !Provider.isLocal(backupProvider)

        /**
         * Keys that can be the backup of a group on [providerId] that uses
         * the key [own]. The same provider's first: their answers are the
         * most alike. Only those when this phone can't route ([canRoute]).
         */
        fun choices(providerId: String, own: String?, credentials: List<Credential>, canRoute: Boolean = true): List<Credential> {
            val (same, others) = credentials
                .filter { it.authMethod == AuthMethod.API_KEY && it.id != own }
                .partition { it.providerId == providerId }
            return if (canRoute) same + others else same
        }

        /** Whether the group's own key is a Claude setup token, which takes no backup. */
        fun isOnSetupToken(providerId: String, own: String?, credentials: List<Credential>): Boolean {
            val keys = credentials.filter { it.providerId == providerId }
            return (keys.firstOrNull { it.id == own } ?: keys.firstOrNull())?.authMethod == AuthMethod.OAUTH
        }

        /** A group's backup in one line, also when its key is gone. */
        fun line(backup: GroupBackup, credentials: List<Credential>): String {
            val key = credentials.firstOrNull { if (backup.credentialId != null) it.id == backup.credentialId else it.providerId == backup.providerId }
                ?: return "Backup: its key is no longer in your wallet"
            return "Backup: ${key.label} (${backup.model ?: Provider.find(key.providerId)?.name ?: key.providerId})"
        }
    }
}
