package com.byoky.app.testing

import android.content.Context
import com.byoky.app.data.VaultPrefs
import com.byoky.app.data.WalletStore
import kotlinx.coroutines.runBlocking
import org.json.JSONArray

/**
 * Make [wallet]'s key named [label] a Claude setup token as 1.2.0 stored it,
 * and open the wallet as after the update.
 */
fun openWithSetupToken(context: Context, wallet: WalletStore, label: String, password: String) {
    wallet.lock()
    val vault = VaultPrefs.open(context).prefs
    val stored = JSONArray(vault.getString("credentials", null))
    (0 until stored.length()).map { stored.getJSONObject(it) }.single { it.getString("label") == label }.put("authMethod", "OAUTH")
    vault.edit().putString("credentials", stored.toString()).commit()
    runBlocking { wallet.unlock(password) }
}
