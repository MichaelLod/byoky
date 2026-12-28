package com.byoky.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.byoky.app.data.WalletStore
import com.byoky.app.proxy.KeyModels
import com.byoky.app.proxy.OfferedModel
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.ui.components.RetroTextField
import com.byoky.app.ui.components.SectionLabel
import com.byoky.app.ui.theme.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A provider can list hundreds of models; typing finds the rest. */
private const val SHOWN_MODELS = 50

/**
 * The part of a form that names a model: typed, or picked from the models of
 * the key [keyId], or of the provider's first. Shared by the group editor and
 * the form that gives an app its own key and model. For a column that spaces
 * its children.
 */
@Composable
internal fun ModelFields(
    label: String,
    /** An example; null for the first of the suggested models. */
    placeholder: String?,
    providerId: String,
    keyId: String?,
    model: String,
    onChange: (String) -> Unit,
    /** What it says while no model is named. */
    emptyHint: String?,
    wallet: WalletStore,
    engine: TranslationEngine,
    keyModels: KeyModels,
) {
    // Engine calls block on the JS sandbox: they run on IO, and the results
    // show up when ready.
    // Byoky's own list, until the provider has sent its list for the key.
    var suggestedModels by remember { mutableStateOf(emptyList<OfferedModel>()) }
    LaunchedEffect(providerId, keyId, engine.isSupported) {
        suggestedModels = emptyList()
        if (!engine.isSupported) return@LaunchedEffect
        suggestedModels = withContext(Dispatchers.IO) { OfferedModel.decode(engine.getModelsForProvider(providerId)) }
        keyModels.list(providerId, keyId, wallet, engine)?.let { suggestedModels = it }
    }
    var modelInfo by remember { mutableStateOf<String?>(null) }
    // Set once the engine has said so, not while it is still being asked.
    var modelUnknown by remember { mutableStateOf(false) }
    LaunchedEffect(model, engine.isSupported) {
        modelInfo = null
        modelUnknown = false
        // Saving trims it too.
        val typed = model.trim()
        if (!engine.isSupported || typed.isEmpty()) return@LaunchedEffect
        val described = withContext(Dispatchers.IO) { engine.describeModel(typed) }
        modelUnknown = described == null
        modelInfo = withContext(Dispatchers.IO) {
            try {
                val raw = described ?: return@withContext null
                val parsed = org.json.JSONObject(raw)
                val caps = parsed.getJSONObject("capabilities")
                val bits = buildList {
                    if (caps.optBoolean("tools")) add("tools")
                    if (caps.optBoolean("vision")) add("vision")
                    if (caps.optBoolean("structuredOutput")) add("JSON schema")
                    if (caps.optBoolean("reasoning")) add("reasoning")
                }
                val display = parsed.optString("displayName", typed)
                val ctx = parsed.optInt("contextWindow", 0)
                val ctxK = if (ctx >= 1000) "${ctx / 1000}K" else "$ctx"
                "$display: $ctxK ctx · ${bits.joinToString(" · ")}"
            } catch (_: Throwable) { null }
        }
    }

    RetroTextField(
        value = model,
        onValueChange = onChange,
        label = label,
        placeholder = placeholder ?: suggestedModels.firstOrNull()?.let { "e.g. ${it.id}" },
        mono = true,
        modifier = Modifier.fillMaxWidth(),
    )

    val info = modelInfo
    if (!engine.isSupported) {
        RoutingUnsupportedNotice()
    } else if (info != null) {
        Text(info, color = Dim, style = MonoStyle.copy(fontSize = 11.sp))
    } else if (modelUnknown) {
        Text(
            "Byoky doesn’t know this model yet, so it can’t tell whether it supports tools or images. You can use it anyway.",
            color = Dim,
            fontSize = 11.sp,
        )
    } else if (model.isBlank() && emptyHint != null) {
        Text(emptyHint, color = Dim, fontSize = 11.sp)
    }

    if (suggestedModels.isNotEmpty()) {
        val offered = OfferedModel.matching(model, suggestedModels)
        SectionLabel("Suggested models")
        offered.take(SHOWN_MODELS).forEach { (id, displayName) ->
            Surface(
                onClick = { onChange(id) },
                color = Void,
                shape = RectangleShape,
                border = BorderStroke(1.dp, if (model == id) Violet else Seam),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(displayName, color = Bone, fontSize = 12.sp)
                    Text(
                        id,
                        color = Dim,
                        style = MonoStyle.copy(fontSize = 11.sp),
                    )
                }
            }
        }
        if (offered.size > SHOWN_MODELS) {
            Text(
                "${offered.size - SHOWN_MODELS} more. Type part of a name to find them.",
                color = Fog,
                fontSize = 11.sp,
            )
        }
    }
}
