package com.byoky.app.ui.screens

import org.junit.Assert.assertEquals
import org.junit.Test

/** What a wallet card says a credential is. */
class CredentialTypeLabelTest {

    @Test
    fun aLocalServerAddedWithoutAKeyHasNoAuth() {
        assertEquals("No auth", credentialTypeLabel("ollama", hasKey = false))
        assertEquals("No auth", credentialTypeLabel("lm_studio", hasKey = false))
    }

    @Test
    fun everythingElseIsAnApiKey() {
        assertEquals("API Key", credentialTypeLabel("ollama", hasKey = true))
        assertEquals("API Key", credentialTypeLabel("openai", hasKey = true))
        // A cloud key always has a key; a missing one is not "no auth".
        assertEquals("API Key", credentialTypeLabel("openai", hasKey = false))
    }
}
