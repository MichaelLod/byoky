package com.byoky.app.ui.screens

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.byoky.app.data.BackupReason
import com.byoky.app.data.Credential
import com.byoky.app.data.RequestLog
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/**
 * A key's statistics count what answered (openspec usage-accounting): an
 * Anthropic app routed to OpenAI shows under the OpenAI key, with the model
 * it had asked for, and not under the Anthropic key. At twice the text size,
 * where the longer line has to wrap rather than be cut off.
 */
@RunWith(AndroidJUnit4::class)
class WalletStatsSheetTest {
    private val compose = createComposeRule()

    @get:Rule
    val rules: RuleChain = RuleChain.outerRule(DisplaySetup(fontScale = 2f, landscape = false)).around(compose)

    private val credentials = listOf(
        Credential(id = "o1", providerId = "openai", label = "Work"),
        Credential(id = "a1", providerId = "anthropic", label = "Personal"),
    )
    private val logs = List(3) {
        RequestLog(
            appOrigin = "https://app.example", providerId = "anthropic", method = "POST", url = "u", statusCode = 200,
            inputTokens = 1200, outputTokens = 300, model = "claude-haiku-5-5",
            actualProviderId = "openai", actualModel = "gpt-5.5",
        )
    }

    private fun show(credentialId: String, logs: List<RequestLog> = this.logs) {
        compose.setContent { WalletStatsSheet(credentialId, credentials, logs, onDismiss = {}) }
        compose.waitForIdle()
    }

    @Test
    fun aRoutedRequestShowsUnderTheKeyThatServedIt() {
        show("o1")
        compose.onNodeWithText("gpt-5.5").performScrollTo().assertExists()
        compose.onNodeWithText("3 requests · asked for claude-haiku-5-5").performScrollTo().assertExists()
    }

    @Test
    fun andNotUnderTheOneItWasMeantFor() {
        show("a1")
        compose.onNodeWithText("No usage in this period.").assertExists()
        compose.onNodeWithText("claude-haiku-5-5", substring = true).assertDoesNotExist()
    }

    /** Which key couldn't answer and why, under that key too (openspec key-fallback). */
    @Test
    fun aBackupSaysWhyItAnswered() {
        show("a1", logs.map { it.copy(credentialId = "o1", backupFor = BackupReason("a1", 429)) })
        compose.onNodeWithText("Answered by the backup (Work): Personal was over its limit").performScrollTo().assertExists()
        compose.onNodeWithText("3 requests, last ", substring = true).performScrollTo().assertExists()
    }
}
