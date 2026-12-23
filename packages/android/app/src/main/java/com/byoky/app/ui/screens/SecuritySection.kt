package com.byoky.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.byoky.app.data.AutoLockTime
import com.byoky.app.data.BiometricNotice
import com.byoky.app.data.UnlockResult
import com.byoky.app.data.WalletStore
import com.byoky.app.ui.components.DialogButton
import com.byoky.app.ui.components.RetroDialog
import com.byoky.app.ui.components.RetroDropdownMenu
import com.byoky.app.ui.components.SecretDialogProperties
import com.byoky.app.ui.theme.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** How long the wallet stays open unused. A shorter time applies right away, a longer one takes the password. */
@Composable
internal fun AutoLockSetting(wallet: WalletStore) {
    val current by wallet.autoLockTime.collectAsState()
    val scope = rememberCoroutineScope()
    var choosing by remember { mutableStateOf(false) }
    var longer by remember { mutableStateOf<AutoLockTime?>(null) }

    Box {
        SettingsRow(
            icon = Icons.Default.Timer,
            title = "Lock after",
            subtitle = "${current.label} without use",
            onClick = { choosing = true },
        )
        RetroDropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
            for (time in AutoLockTime.entries) {
                DropdownMenuItem(
                    text = { Text(time.label, color = if (time == current) Phosphor else Bone) },
                    onClick = {
                        choosing = false
                        if (time > current) longer = time else scope.launch { wallet.setAutoLockTime(time) }
                    },
                )
            }
        }
    }

    longer?.let { time ->
        ConfirmPasswordDialog(
            title = "Lock later?",
            explanation = "Byoky will stay unlocked for ${time.label} without being used. Anyone holding this phone can use it until then.",
            action = "Save",
            onDismiss = { longer = null },
            onConfirm = { password -> wallet.setAutoLockTime(time, password) },
        )
    }
}

/** The switch for unlocking with a fingerprint or face. Off until the user turns it on with the password. */
@Composable
internal fun BiometricSetting(wallet: WalletStore) {
    val on by wallet.biometricUnlock.collectAsState()
    val problem by wallet.biometricProblem.collectAsState()
    val notice by wallet.biometricNotice.collectAsState()
    val scope = rememberCoroutineScope()
    var confirming by remember { mutableStateOf(false) }

    // Again on return from the phone's settings, where a fingerprint may have been added.
    LifecycleResumeEffect(Unit) {
        scope.launch { wallet.refreshBiometrics() }
        onPauseOrDispose { }
    }

    // Turning it off always works.
    val enabled = on || problem == null
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = on, enabled = enabled, role = Role.Switch) { turnOn ->
                if (turnOn) confirming = true else scope.launch { wallet.disableBiometricUnlock() }
            }
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Fingerprint, null, tint = if (enabled) Phosphor else Dim, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Text("Unlock with fingerprint or face", color = if (enabled) Bone else Dim, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(12.dp))
        Switch(checked = on, onCheckedChange = null, enabled = enabled)
    }
    Text(
        problem ?: when (notice) {
            BiometricNotice.CHANGED -> "The fingerprints or face on this phone changed, so this was turned off."
            BiometricNotice.FAILED -> "Unlocking this way stopped working and was turned off."
            else -> "Anyone whose fingerprint or face is set up on this phone can then unlock Byoky. Your password still works, and Byoky asks for it every two weeks, before an export and before a key's address changes."
        },
        color = Fog,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    )

    if (confirming) {
        ConfirmPasswordDialog(
            title = "Fingerprint or face",
            explanation = "Enter your wallet password. After this, a fingerprint or face can unlock Byoky too. Keep your password: Byoky still asks for it every two weeks, and nobody can reset it.",
            action = "Turn on",
            onDismiss = { confirming = false },
            onConfirm = wallet::enableBiometricUnlock,
        )
    }
}

/**
 * Asks for the wallet password, then makes a change that takes it. Stays
 * open with the reason when the change was refused.
 */
@Composable
private fun ConfirmPasswordDialog(
    title: String,
    explanation: String,
    action: String,
    onDismiss: () -> Unit,
    onConfirm: suspend (String) -> UnlockResult,
) {
    val scope = rememberCoroutineScope()
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }

    RetroDialog(
        onDismissRequest = { if (!working) onDismiss() },
        title = title,
        properties = SecretDialogProperties,
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(explanation, fontSize = 13.sp)
                PasswordField(password, { password = it; error = null }, "Wallet password", isError = error != null)
                error?.let { Text(it, color = Alarm, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            DialogButton(
                if (working) "Checking…" else action,
                onClick = {
                    working = true
                    scope.launch {
                        try {
                            when (val r = onConfirm(password)) {
                                is UnlockResult.Success -> onDismiss()
                                is UnlockResult.WrongPassword -> {
                                    error = "Wrong wallet password"
                                    password = ""
                                }
                                is UnlockResult.LockedOut -> {
                                    error = "Too many attempts. Try again in ${r.secondsRemaining}s"
                                    password = ""
                                }
                            }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            // The phone's Keystore refused; its messages are for developers.
                            error = "This phone couldn't set it up. Your password still works."
                        } finally {
                            working = false
                        }
                    }
                },
                enabled = password.isNotEmpty() && !working,
            )
        },
        dismissButton = {
            DialogButton("Cancel", onClick = onDismiss, color = Fog, enabled = !working)
        },
    )
}
