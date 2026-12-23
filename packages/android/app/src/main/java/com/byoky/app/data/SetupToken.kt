package com.byoky.app.data

/**
 * Claude setup tokens, which Byoky no longer takes: Anthropic's terms don't
 * allow other programs to use a subscription. Pure, unit-tested.
 */
object SetupToken {
    const val REFUSAL =
        "This is a Claude setup token. Byoky no longer supports Claude subscriptions, because Anthropic's terms don't allow it. Use an API key from platform.claude.com."

    /** The stored key is one: it is neither sent nor shown (see [WalletStore.decryptKey]). */
    class Stored : IllegalStateException(REFUSAL)

    fun matches(key: String): Boolean = key.trim().startsWith("sk-ant-oat")

    /** What an import says about those in the file; null without any. */
    fun leftOut(count: Int): String? =
        if (count > 0) "$count Claude setup token${if (count == 1) " was" else "s were"} left out: Byoky no longer supports Claude subscriptions." else null
}

/**
 * [groups] with the pins and backups that name one of [retired] moved to the
 * key [id]: a new Anthropic key takes the place of what is left of setup tokens.
 */
internal fun movedToKey(groups: List<Group>, retired: Set<String>, id: String): List<Group> = groups.map { group ->
    group.copy(
        credentialId = if (group.credentialId in retired) id else group.credentialId,
        backup = group.backup?.let { if (it.credentialId in retired) it.copy(credentialId = id) else it },
    )
}
