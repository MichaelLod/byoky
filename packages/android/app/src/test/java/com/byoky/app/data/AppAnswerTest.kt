package com.byoky.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a key and model of its own do to an app's group: the rules of the
 * extension's `app-answer.ts` (openspec choose-key-on-approval). iOS's
 * AppAnswerTests has the same cases; what is stored is in the instrumented
 * AppAnswerWalletTest.
 */
class AppAnswerTest {
    private fun key(id: String, providerId: String) = Credential(id = id, providerId = providerId, label = id)
    private val a1 = key("A1", "anthropic")
    private val o1 = key("O1", "openai")
    private val o2 = key("O2", "openai")
    private val mac = key("Mac", "ollama")
    private val nas = key("NAS", "ollama")
    private val studio = key("Studio", "lm_studio")
    private val token = Credential(id = "T1", providerId = "anthropic", label = "Plan", authMethod = AuthMethod.OAUTH)
    private val keys = listOf(token, a1, o1, o2, mac, nas, studio)

    /** The app's own group, on O1 and gpt-5.5. */
    private fun own(backup: GroupBackup? = null, on: Credential = o1) =
        Group(id = "g", name = "app.example", providerId = on.providerId, credentialId = on.id, model = "gpt-5.5", backup = backup, createdAt = 1)

    private fun note(group: Group?, key: Credential, credentials: List<Credential> = keys) = AppAnswer.backupNote(group, key, credentials)

    // ── The app's group ──────────────────────────────────────────────────

    @Test
    fun itsOwnGroupHasItsNameAndNoOtherApp() {
        fun owned(group: Group, vararg apps: String) = AppAnswer.ownGroup(APP, listOf(Group.makeDefault(), group), apps.associateWith { group.id })
        assertEquals(own(), owned(own(), APP))
        assertEquals("app.example 2", owned(own().copy(name = "app.example 2"), APP)?.name)
        assertNull("shared", owned(own(), APP, OTHER))
        assertNull("another name", owned(own().copy(name = "Work"), APP))
        assertNull("not in it", owned(own()))
        assertNull("the default one", AppAnswer.ownGroup(APP, listOf(own().copy(id = DEFAULT_GROUP_ID)), mapOf(APP to DEFAULT_GROUP_ID)))
    }

    @Test
    fun aTakenNameGetsTheNextNumber() {
        fun free(vararg taken: String) = AppAnswer.freeName("app.example", taken.map { Group(id = it, name = it, providerId = "openai") })
        assertEquals("app.example", free("Work"))
        assertEquals("app.example 2", free("App.Example"))
        assertEquals("app.example 3", free("app.example", "APP.example 2"))
        assertEquals("localhost:3000", AppAnswer.name("http://localhost:3000"))
        assertEquals(180, AppAnswer.name("https://" + "a".repeat(300)).length)
    }

    // ── Its backup ───────────────────────────────────────────────────────

    @Test
    fun theBackupStays() {
        val backup = GroupBackup("openai", "O2", "gpt-5.4-mini")
        assertEquals(backup, AppAnswer.keptBackup(own(backup), a1))
        assertEquals("Backup: O2 (gpt-5.4-mini)", note(own(backup), a1))
        assertNull(note(own(), a1))
        assertNull(note(null, a1))
    }

    @Test
    fun aBackupWithoutAModelKeepsTheOneItWentBy() {
        val backup = GroupBackup("openai", "O2")
        // Another model of the same provider: the backup goes along.
        assertEquals(backup, AppAnswer.keptBackup(own(backup), o1))
        assertEquals(backup.copy(model = "gpt-5.5"), AppAnswer.keptBackup(own(backup), a1))
        assertEquals("Backup: O2 (gpt-5.5)", note(own(backup), a1))
        // One at a third provider went by routing's default, and still does.
        val third = GroupBackup("gemini", "G1")
        assertEquals(third, AppAnswer.keptBackup(own(third), a1))
    }

    @Test
    fun aBackupThatIsThePickedKeyGoes() {
        val group = own(GroupBackup("anthropic", "A1"))
        assertNull(AppAnswer.keptBackup(group, a1))
        assertNull(note(group, a1))
    }

    /** The group editor asks before a local group gets such a backup. */
    @Test
    fun aLocalPickRemovesABackupElsewhere() {
        val backup = GroupBackup("anthropic", "A1", "claude-opus-4-8")
        for (from in listOf(o1, studio)) {
            assertNull(AppAnswer.keptBackup(own(backup, on = from), mac))
            assertEquals("Its backup, A1 (claude-opus-4-8), is removed, so that prompts stay on this device.", note(own(backup, on = from), mac))
        }
        assertEquals("Its backup, A1 (Anthropic), is removed, so that prompts stay on this device.", note(own(backup.copy(model = null)), mac))
        // With its key deleted there is no name to give.
        assertEquals("Its backup is removed, so that prompts stay on this device.", note(own(backup), mac, keys - a1))
    }

    @Test
    fun aLocalPickKeepsALocalBackupAndOneTheUserAgreedTo() {
        val local = GroupBackup("lm_studio", "Studio", "gemma")
        assertEquals(local, AppAnswer.keptBackup(own(local), mac))
        val agreed = GroupBackup("anthropic", "A1", "claude-opus-4-8")
        assertEquals(agreed, AppAnswer.keptBackup(own(agreed, on = mac), nas))
        assertEquals("Backup: A1 (claude-opus-4-8)", note(own(agreed, on = mac), nas))
    }

    // ── The form ─────────────────────────────────────────────────────────

    @Test
    fun itStartsWithWhatTheAppHas() {
        fun draft(group: Group?) = AppAnswerDraft.of(group, keys)
        assertEquals(AppAnswerDraft("A1"), draft(Group.makeDefault()))
        assertEquals(AppAnswerDraft("O2", "m"), draft(Group(id = "g", name = "G", providerId = "openai", credentialId = "O2", model = "m")))
        // Any key of its provider: the one that answers now.
        assertEquals(AppAnswerDraft("O1", "m"), draft(Group(id = "g", name = "G", providerId = "openai", model = "m")))
        assertEquals(AppAnswerDraft("A1"), draft(Group(id = "g", name = "G", providerId = "mistral", model = "m")))
        assertEquals(AppAnswerDraft(), AppAnswerDraft.of(null, listOf(token)))
    }

    @Test
    fun anotherFamilysAppNeedsAModelWhereRoutingHasNone() {
        // As core has it: DeepSeek speaks OpenAI's language, and has no model for routing.
        val openAi = setOf("openai", "deepseek")
        fun needsModel(providerId: String, vararg asked: String) = AppAnswer.needsModel(
            providerId, asked.toList(), { a, b -> a in openAi && b in openAi }, { if (it == "deepseek") null else "a-model" },
        )
        assertTrue(needsModel("deepseek", "anthropic"))
        assertTrue(needsModel("deepseek", "deepseek", "anthropic"))
        assertFalse(needsModel("deepseek", "deepseek"))
        assertFalse(needsModel("deepseek", "openai"))
        assertFalse(needsModel("openai", "anthropic"))
        assertFalse(needsModel("deepseek"))
    }

    private companion object {
        const val APP = "https://app.example"
        const val OTHER = "https://other.example"
    }
}
