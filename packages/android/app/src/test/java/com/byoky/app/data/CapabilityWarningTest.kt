package com.byoky.app.data

import com.byoky.app.proxy.OfferedModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CapabilityWarningTest {
    private val tools = CapabilitySet(tools = true, vision = false, structuredOutput = false, reasoning = false)
    private val none = tools.copy(tools = false)

    private fun warning(used: CapabilitySet, capabilities: Map<String, Boolean>?) =
        capabilityWarning("a.example", "New", "gpt-9-nova", used, capabilities)

    @Test
    fun saysWhatAKnownModelLacks() {
        assertNull(warning(tools, mapOf("tools" to true)))
        assertEquals(
            CapabilityWarning(
                "Capability mismatch",
                "a.example has used tool calling in past requests, but gpt-9-nova in New does not support it. " +
                    "Requests using that feature will fail until you switch back.",
                isUnknownModel = false,
            ),
            warning(tools, mapOf("tools" to false)),
        )
    }

    @Test
    fun saysThatItCantTellForAnUnknownModel() {
        // Only text so far: nothing to ask about.
        assertNull(warning(none, null))
        assertEquals(
            CapabilityWarning(
                "Unknown model",
                "a.example has used tool calling in past requests. Byoky doesn’t know gpt-9-nova in New yet, so it can’t tell " +
                    "whether the model supports that. If it doesn’t, those requests fail until you switch back.",
                isUnknownModel = true,
            ),
            warning(tools, null),
        )
        assertTrue("tool calling, image inputs" in warning(tools.copy(vision = true), null)!!.message)
    }

    @Test
    fun typingNarrowsTheOfferedModels() {
        val models = listOf(OfferedModel("gpt-5.5", "GPT-5.5"), OfferedModel("claude-opus-5-6", "Claude Opus 5.6"))
        fun ids(typed: String) = OfferedModel.matching(typed, models).map { it.id }
        assertEquals(2, ids("").size)
        assertEquals(listOf("claude-opus-5-6"), ids(" Opus 5"))
        assertEquals(listOf("gpt-5.5"), ids("GPT"))
        // Picked, or nothing like it: the whole list stays.
        assertEquals(2, ids("gpt-5.5").size)
        assertEquals(2, ids("my-own-model").size)
    }
}
