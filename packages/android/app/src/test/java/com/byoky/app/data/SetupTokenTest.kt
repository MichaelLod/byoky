package com.byoky.app.data

import com.byoky.app.ui.screens.importSummaryText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Claude setup tokens (openspec drop-claude-subscription); the wallet's part is in the instrumented SetupTokenWalletTest. */
class SetupTokenTest {
    @Test
    fun aSetupTokenIsKnownByItsStart() {
        assertTrue(SetupToken.matches("sk-ant-oat01-x"))
        assertTrue(SetupToken.matches(" \nsk-ant-oat02-x"))
        assertFalse(SetupToken.matches("sk-ant-api03-x"))
        assertFalse(SetupToken.matches(""))
    }

    @Test
    fun anImportSaysHowManyItLeftOut() {
        assertNull(SetupToken.leftOut(0))
        assertEquals("1 Claude setup token was left out: Byoky no longer supports Claude subscriptions.", SetupToken.leftOut(1))
        assertEquals(
            "Imported 3, skipped 2.\n2 Claude setup tokens were left out: Byoky no longer supports Claude subscriptions.",
            importSummaryText(WalletBackup.ImportSummary(imported = 3, duplicates = 0, unsupported = 0, setupTokens = 2)),
        )
        assertEquals("Imported 3, skipped 1.\n1 already in this wallet.", importSummaryText(WalletBackup.ImportSummary(3, 1, 0)))
    }

    @Test
    fun groupsMoveToTheNewKeyWithTheirPinAndTheirBackup() {
        val onToken = Group(id = "g1", name = "Plan", providerId = "anthropic", credentialId = "t1", backup = GroupBackup("openai", "o1", "gpt-5.5"))
        val backedByToken = Group(id = "g2", name = "Work", providerId = "openai", credentialId = "o1", backup = GroupBackup("anthropic", "t2"))
        val other = Group(id = "g3", name = "Other", providerId = "anthropic", credentialId = "a1")
        assertEquals(
            listOf(onToken.copy(credentialId = "new"), backedByToken.copy(backup = GroupBackup("anthropic", "new")), other, Group.makeDefault().copy(createdAt = 1)),
            movedToKey(listOf(onToken, backedByToken, other, Group.makeDefault().copy(createdAt = 1)), setOf("t1", "t2"), "new"),
        )
    }
}
