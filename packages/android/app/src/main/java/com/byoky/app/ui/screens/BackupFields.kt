package com.byoky.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.byoky.app.data.BackupDraft
import com.byoky.app.data.Credential
import com.byoky.app.data.Provider
import com.byoky.app.ui.components.*
import com.byoky.app.ui.theme.*

/**
 * The part of the group editor that picks what serves requests the group's
 * own key can't. The same fields and texts as the extension's
 * `BackupFields.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BackupFields(
    providerId: String,
    /** The group's own key; null for any of the provider's. */
    ownKey: String?,
    /** The model the group pins, if any. */
    groupModel: String,
    credentials: List<Credential>,
    draft: BackupDraft,
    onChange: (BackupDraft) -> Unit,
    /** Whether this phone can send requests to another provider. */
    canRoute: Boolean,
    autoRouteModel: (String) -> String?,
) {
    if (BackupDraft.isOnSetupToken(providerId, ownKey, credentials)) {
        Text(
            "A group on a Claude setup token can’t have a backup. Backups work between API keys.",
            color = Dim,
            fontSize = 11.sp,
        )
        return
    }
    val keys = BackupDraft.choices(providerId, ownKey, credentials, canRoute)
    // The group's own key isn't offered: picking it above clears it here.
    val key = keys.firstOrNull { it.id == draft.credentialId }
    val gone = draft.credentialId.isNotEmpty() && credentials.none { it.id == draft.credentialId }
    fun name(id: String) = Provider.find(id)?.name ?: id
    var expanded by remember { mutableStateOf(false) }

    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = !expanded }) {
        RetroTextField(
            value = when {
                key != null -> "${key.label} · ${name(key.providerId)}"
                gone -> "A key you have deleted"
                else -> "No backup"
            },
            onValueChange = {},
            picker = true,
            label = "Backup key (optional)",
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
            fieldModifier = Modifier.menuAnchor(),
            supportingText = if (gone) {
                "The backup key is no longer in your wallet. Pick another one."
            } else {
                "Answers when the group’s own key is out of credit, over its limit or its provider is down. It costs what that key costs."
            },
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
            // Another key starts afresh: its model and the confirmation were about the old one.
            fun pick(id: String) {
                onChange(BackupDraft(credentialId = id))
                expanded = false
            }
            DropdownMenuItem(text = { Text("No backup", color = Bone) }, onClick = { pick("") })
            keys.forEach { k ->
                DropdownMenuItem(text = { Text("${k.label} · ${name(k.providerId)}", color = Bone) }, onClick = { pick(k.id) })
            }
        }
    }

    if (key == null) return
    val routingDefault = if (key.providerId != providerId) autoRouteModel(key.providerId) else null
    val required = BackupDraft.needsModel(key.providerId, providerId, autoRouteModel)
    RetroTextField(
        value = draft.model,
        onValueChange = { onChange(draft.copy(model = it)) },
        label = if (required) "Backup model" else "Backup model (optional)",
        mono = true,
        modifier = Modifier.fillMaxWidth(),
        supportingText = when {
            required -> "${name(key.providerId)} needs to know which model to use."
            routingDefault != null -> "Leave empty for $routingDefault."
            key.providerId == providerId && groupModel.isNotBlank() -> "Leave empty for ${groupModel.trim()}."
            else -> "Leave empty for the model the app asks for."
        },
    )

    if (BackupDraft.leavesDevice(providerId, key.providerId)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .panel(background = Void, border = Amber.copy(alpha = 0.5f))
                .toggleable(draft.leavesDevice, role = Role.Checkbox) { onChange(draft.copy(leavesDevice = it)) }
                .padding(10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Checkbox(
                checked = draft.leavesDevice,
                onCheckedChange = null,
                colors = CheckboxDefaults.colors(checkedColor = Violet, uncheckedColor = Amber),
            )
            Text(
                "When ${name(providerId)} doesn’t answer, prompts leave this device and go to ${name(key.providerId)}. I want that.",
                color = Bone,
                fontSize = 12.sp,
            )
        }
    }
}
