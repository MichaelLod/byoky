package com.byoky.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.byoky.app.data.AppAnswer
import com.byoky.app.data.AppAnswerDraft
import com.byoky.app.data.CapabilityWarning
import com.byoky.app.data.Provider
import com.byoky.app.data.Session
import com.byoky.app.data.WalletStore
import com.byoky.app.data.keys
import com.byoky.app.proxy.KeyModels
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.ui.components.DialogButton
import com.byoky.app.ui.components.RetroDialog
import com.byoky.app.ui.components.RetroTextField
import com.byoky.app.ui.theme.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Gives an app a key and model of its own, in a group with its name
 * ([WalletStore.answerWithKey]). The same fields, texts and rules as the
 * extension's `AnswerForm` in `ConnectedApps.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun KeyAndModelDialog(
    wallet: WalletStore,
    session: Session,
    onDismiss: () -> Unit,
    keyModels: KeyModels = KeyModels.shared,
) {
    val context = LocalContext.current
    val engine = remember { TranslationEngine.get(context) }
    val scope = rememberCoroutineScope()
    val credentials by wallet.credentials.collectAsState()
    val groups by wallet.groups.collectAsState()
    val appGroups by wallet.appGroups.collectAsState()

    var draft by remember { mutableStateOf(AppAnswerDraft.of(wallet.groupForOrigin(session.appOrigin), credentials)) }
    var expanded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var warning by remember { mutableStateOf<CapabilityWarning?>(null) }
    var saving by remember { mutableStateOf(false) }

    val key = credentials.keys.firstOrNull { it.id == draft.credentialId }
    val model = draft.model.trim().ifEmpty { null }
    // Null until the engine has said so. Without one this phone can't route,
    // which ModelFields says; a model wouldn't help then.
    var needsModel by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(key?.providerId, session.asked, engine.isSupported) {
        needsModel = null
        val providerId = key?.providerId ?: return@LaunchedEffect
        needsModel = engine.isSupported && withContext(Dispatchers.IO) {
            AppAnswer.needsModel(providerId, session.asked, engine::sameFamily, engine::autoRouteModelFor)
        }
    }

    fun save() {
        val id = key?.id ?: return
        warning = null
        saving = true
        scope.launch {
            try {
                wallet.answerWithKey(session.appOrigin, id, model)
                onDismiss()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message
            } finally {
                saving = false
            }
        }
    }

    RetroDialog(
        onDismissRequest = onDismiss,
        title = "Key and model",
        text = {
            // RetroDialog scrolls this.
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(displayHostOf(session.appOrigin), color = Fog, style = MonoStyle.copy(fontSize = 13.sp))

                fun name(providerId: String) = Provider.find(providerId)?.name ?: providerId
                ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = !expanded }) {
                    RetroTextField(
                        value = key?.let { "${it.label} · ${name(it.providerId)}" }.orEmpty(),
                        onValueChange = {},
                        picker = true,
                        label = "Key",
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
                        fieldModifier = Modifier.menuAnchor(),
                    )
                    ExposedDropdownMenu(
                        expanded = expanded,
                        onDismissRequest = { expanded = false },
                        shape = RectangleShape,
                        containerColor = Crypt,
                        tonalElevation = 0.dp,
                        shadowElevation = 0.dp,
                        border = BorderStroke(1.dp, SeamStrong),
                    ) {
                        credentials.keys.forEach { k ->
                            DropdownMenuItem(
                                text = { Text("${k.label} · ${name(k.providerId)}", color = Bone) },
                                onClick = {
                                    // Another key starts afresh: the model was the old one's.
                                    draft = AppAnswerDraft(k.id)
                                    expanded = false
                                },
                            )
                        }
                    }
                }

                if (key != null) {
                    ModelFields(
                        label = "Model",
                        placeholder = null,
                        providerId = key.providerId,
                        keyId = key.id,
                        model = draft.model,
                        onChange = { draft = draft.copy(model = it) },
                        emptyHint = if (needsModel == true) AppAnswer.MISSING_MODEL else null,
                        wallet = wallet,
                        engine = engine,
                        keyModels = keyModels,
                    )
                    AppAnswer.backupNote(AppAnswer.ownGroup(session.appOrigin, groups, appGroups), key, credentials)?.let {
                        Text(it, color = Fog, fontSize = 12.sp)
                    }
                }

                error?.let { Text(it, color = Alarm, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            DialogButton(
                "Save",
                onClick = {
                    val target = key?.label ?: return@DialogButton
                    val logs = wallet.requestLogs.value
                    saving = true
                    scope.launch {
                        // Asks the JS sandbox: off the main thread.
                        val asks = withContext(Dispatchers.IO) { capabilityWarningFor(session, target, model, logs, engine) }
                        saving = false
                        if (asks == null) save() else warning = asks
                    }
                },
                enabled = key != null && !saving && (model != null || needsModel == false),
            )
        },
        dismissButton = { DialogButton("Cancel", onClick = onDismiss, color = Fog) },
    )

    warning?.let { CapabilityWarningDialog(it, onMove = ::save, onDismiss = { warning = null }) }
}
