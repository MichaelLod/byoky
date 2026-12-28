package com.byoky.app.data

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.byoky.app.testing.clearWalletState
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.concurrent.thread

/**
 * The wallet locks, which empties its lists in memory, while a change is
 * still being worked out: what is stored must not lose anything else.
 */
@RunWith(AndroidJUnit4::class)
class WalletLockRaceTest {
    private lateinit var context: Context
    private lateinit var wallet: WalletStore

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        clearWalletState(context)
        wallet = WalletStore(context)
        runBlocking {
            wallet.createPassword(PASSWORD)
            wallet.addCredential("openai", "First", "sk-first")
            wallet.addCredential("ollama", "Mac", "sk-mac", baseUrl = "http://127.0.0.1:9")
        }
        wallet.createGroup("Work", "openai", credentialId = key("First"))
    }

    @After
    fun tearDown() {
        wallet.lock()
        clearWalletState(context)
    }

    private fun key(label: String) = wallet.credentials.value.first { it.label == label }.id
    private fun labels() = wallet.credentials.value.map { it.label }

    /** Locks [after] ms into [change], and opens the wallet again. */
    private fun lockDuring(after: Long, change: suspend () -> Unit) {
        val changing = thread { runBlocking { try { change() } catch (_: Exception) {} } }
        Thread.sleep(after)
        wallet.lock()
        changing.join(30_000)
        runBlocking { assertEquals(UnlockResult.Success, wallet.unlock(PASSWORD)) }
    }

    /** Each derives a key first, for most of a second. */
    @Test
    fun noKeyIsLost() {
        lockDuring(200) { wallet.addCredential("gemini", "New", "AIza-new") }
        assertEquals(listOf("First", "Mac"), labels())
        lockDuring(200) {
            wallet.addImportedCredentials(listOf(BackupFile.PlainCredential("gemini", "Imported", 1L, null, "AIza-imported")))
        }
        assertEquals(listOf("First", "Mac"), labels())
        val mac = key("Mac")
        lockDuring(200) { wallet.updateCredentialEndpoint(mac, "http://127.0.0.1:10", PASSWORD) }
        assertEquals(listOf("First", "Mac"), labels())
        assertEquals("sk-first", wallet.decryptKey(wallet.credentials.value.first()))
    }

    @Test
    fun noGroupIsLost() {
        val id = key("First")
        for (after in 0L..9L) {
            lockDuring(after) { wallet.answerWithKey("https://app$after.example", id, null) }
            val names = wallet.groups.value.map { it.name }
            assertTrue("after $after ms: $names", names.containsAll(listOf("Default", "Work")))
            // The app is in its group, or nothing happened.
            val made = names.any { it == "app$after.example" }
            assertEquals("after $after ms", made, wallet.appGroups.value.containsKey("https://app$after.example"))
        }
    }

    private companion object {
        const val PASSWORD = "WalletLockRaceTest!long"
    }
}
