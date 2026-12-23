package com.byoky.app.ui.screens

import android.text.format.DateUtils
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.byoky.app.data.BackupDraft
import com.byoky.app.data.CostSum
import com.byoky.app.data.DEFAULT_GROUP_ID
import com.byoky.app.data.Dollars
import com.byoky.app.data.Group
import com.byoky.app.data.Provider
import com.byoky.app.data.RequestLog
import com.byoky.app.data.Session
import com.byoky.app.data.SpendMonth
import com.byoky.app.data.TokenAllowance
import com.byoky.app.data.WalletStore
import com.byoky.app.data.CapabilityWarning
import com.byoky.app.data.capabilityWarning
import com.byoky.app.data.detectAppCapabilities
import com.byoky.app.data.formatTokens
import com.byoky.app.data.keys
import com.byoky.app.proxy.KeyModels
import com.byoky.app.proxy.OfferedModel
import com.byoky.app.proxy.TranslationEngine
import com.byoky.app.ui.components.CapsText
import com.byoky.app.ui.components.DialogButton
import com.byoky.app.ui.components.GhostButton
import com.byoky.app.ui.components.RetroBottomSheet
import com.byoky.app.ui.components.RetroDialog
import com.byoky.app.ui.components.RetroDropdownMenu
import com.byoky.app.ui.components.RetroTextField
import com.byoky.app.ui.components.RetroTopBar
import com.byoky.app.ui.components.SectionLabel
import com.byoky.app.ui.components.Tag
import com.byoky.app.ui.components.dotGrid
import com.byoky.app.ui.components.panel
import com.byoky.app.ui.theme.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The Connected tab — apps that connected to the wallet (from the in-wallet
 * browser), bucketed by group, with per-app routing
 * (assign an app to a group → its requests use that group's credential and,
 * when the group's destination is in a different family, get translated on
 * the fly). Mirrors the extension's `ConnectedApps.tsx` page; the mobile
 * gesture is tap → "Move to group" sheet rather than drag-and-drop since
 * touch drag is awkward for small targets.
 */
/**
 * Pending capability-gap confirmation. Set when the user has tapped a target
 * group whose model lacks features the app has been using, or may lack them;
 * we surface a confirmation dialog before committing the move so a misroute
 * doesn't silently start failing requests.
 */
private data class PendingCapabilityMove(
    val origin: String,
    val groupId: String,
    val warning: CapabilityWarning,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppsScreen(wallet: WalletStore) {
    val sessions by wallet.sessions.collectAsState()
    val groups by wallet.groups.collectAsState()
    val appGroups by wallet.appGroups.collectAsState()
    val allowances by wallet.tokenAllowances.collectAsState()
    val requestLogs by wallet.requestLogs.collectAsState()
    val context = LocalContext.current
    val engine = remember { TranslationEngine.get(context) }
    val scope = rememberCoroutineScope()

    var movingApp by remember { mutableStateOf<Session?>(null) }
    var editingAllowanceFor by remember { mutableStateOf<Session?>(null) }
    var editingGroup by remember { mutableStateOf<Group?>(null) }
    var creatingGroup by remember { mutableStateOf(false) }
    var pendingMove by remember { mutableStateOf<PendingCapabilityMove?>(null) }
    // Destructive actions wait for a confirmation.
    var confirmDisconnect by remember { mutableStateOf<Session?>(null) }
    var confirmDisconnectAll by remember { mutableStateOf(false) }
    var confirmDeleteGroup by remember { mutableStateOf<Group?>(null) }
    var menuOpen by remember { mutableStateOf(false) }

    val orderedGroups = remember(groups) {
        val def = groups.filter { it.id == DEFAULT_GROUP_ID }
        val rest = groups.filter { it.id != DEFAULT_GROUP_ID }.sortedBy { it.createdAt }
        def + rest
    }

    Scaffold(
        modifier = Modifier
            .background(Void)
            .dotGrid(),
        topBar = {
            RetroTopBar(
                title = "Connected",
                actions = {
                    if (sessions.size > 1) {
                        Box {
                            IconButton(onClick = { menuOpen = true }) {
                                Icon(Icons.Default.MoreVert, "More options")
                            }
                            RetroDropdownMenu(
                                expanded = menuOpen,
                                onDismissRequest = { menuOpen = false },
                            ) {
                                DropdownMenuItem(
                                    text = { Text("Disconnect all", color = Alarm) },
                                    onClick = { menuOpen = false; confirmDisconnectAll = true },
                                    leadingIcon = { Icon(Icons.Default.LinkOff, null, tint = Alarm) },
                                )
                            }
                        }
                    }
                },
            )
        },
        containerColor = Color.Transparent,
    ) { padding ->
        LazyColumn(
            modifier = Modifier.padding(padding),
            // Room to scroll the last group out from under the add button,
            // which in the compact layout sits in the rail instead.
            contentPadding = PaddingValues(
                start = 20.dp,
                top = 16.dp,
                end = 20.dp,
                bottom = if (isCompactHeight()) 16.dp else 96.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                GhostButton(
                    "New group",
                    onClick = { creatingGroup = true },
                    icon = Icons.Default.Add,
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            items(orderedGroups, key = { it.id }) { group ->
                val groupSessions = sessions.filter { (appGroups[it.appOrigin] ?: DEFAULT_GROUP_ID) == group.id }
                GroupBucket(
                    group = group,
                    sessions = groupSessions,
                    allowances = allowances,
                    wallet = wallet,
                    onMove = { movingApp = it },
                    onEditAllowance = { editingAllowanceFor = it },
                    onEditGroup = { editingGroup = group },
                    onDeleteGroup = { confirmDeleteGroup = group },
                    onRevoke = { confirmDisconnect = it },
                )
            }

            if (sessions.isEmpty()) {
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 32.dp, bottom = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(64.dp)
                                .border(1.dp, SeamStrong),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Default.Link, null, tint = Phosphor, modifier = Modifier.size(28.dp))
                        }
                        Spacer(Modifier.height(18.dp))
                        CapsText("No Apps Connected", style = HeadingStyle, color = Bone)
                        Spacer(Modifier.height(8.dp))
                        Text(
                            "Apps you open from the Apps tab appear here once they connect. Group them, set token limits, and reroute their requests across providers.",
                            color = Fog,
                            textAlign = TextAlign.Center,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            modifier = Modifier.padding(horizontal = 16.dp),
                        )
                    }
                }
            }
        }
    }

    movingApp?.let { session ->
        MoveToGroupSheet(
            session = session,
            groups = orderedGroups,
            currentGroupId = appGroups[session.appOrigin] ?: DEFAULT_GROUP_ID,
            routingSupported = engine.isSupported,
            onSelect = { groupId ->
                val targetGroup = orderedGroups.firstOrNull { it.id == groupId }
                val logs = requestLogs
                movingApp = null
                scope.launch {
                    // describeModel blocks on the JS sandbox: off the main thread.
                    val pending = targetGroup?.let {
                        withContext(Dispatchers.IO) { capabilityPendingMove(session, it, logs, engine) }
                    }
                    if (pending != null) {
                        // Defer the move: the warning dialog takes over.
                        pendingMove = pending
                    } else {
                        try { wallet.setAppGroup(session.appOrigin, groupId) } catch (_: Throwable) {}
                    }
                }
            },
            onDismiss = { movingApp = null },
        )
    }

    pendingMove?.let { pending ->
        RetroDialog(
            onDismissRequest = { pendingMove = null },
            title = pending.warning.title,
            text = { Text(pending.warning.message) },
            confirmButton = {
                DialogButton(
                    "Move anyway",
                    onClick = {
                        try { wallet.setAppGroup(pending.origin, pending.groupId) } catch (_: Throwable) {}
                        pendingMove = null
                    },
                    color = if (pending.warning.isUnknownModel) Violet else Alarm,
                )
            },
            dismissButton = {
                DialogButton("Cancel", onClick = { pendingMove = null }, color = Fog)
            },
        )
    }

    confirmDisconnect?.let { session ->
        val host = displayHostOf(session.appOrigin)
        ConfirmDestructiveDialog(
            title = "Disconnect $host?",
            body = "It loses access to your keys. Open it again from the Apps tab to reconnect.",
            confirmLabel = "Disconnect",
            onConfirm = { wallet.revokeSession(session); confirmDisconnect = null },
            onDismiss = { confirmDisconnect = null },
        )
    }

    // Every app's session ended while the prompt was open: nothing is left
    // to disconnect, so it closes rather than asking about 0 apps.
    val disconnectAllPrompt = disconnectAllTitle(sessions.size)
    LaunchedEffect(disconnectAllPrompt == null) {
        if (disconnectAllPrompt == null) confirmDisconnectAll = false
    }
    if (confirmDisconnectAll && disconnectAllPrompt != null) {
        ConfirmDestructiveDialog(
            title = disconnectAllPrompt,
            body = "They lose access to your keys. Open an app again from the Apps tab to reconnect it.",
            confirmLabel = "Disconnect all",
            onConfirm = {
                sessions.forEach { wallet.revokeSession(it) }
                confirmDisconnectAll = false
            },
            onDismiss = { confirmDisconnectAll = false },
        )
    }

    confirmDeleteGroup?.let { group ->
        // The extension's wording.
        ConfirmDestructiveDialog(
            title = "Delete group \"${group.name}\"?",
            body = "Apps in this group will move back to Default.",
            confirmLabel = "Delete",
            onConfirm = {
                try { wallet.deleteGroup(group.id) } catch (_: Throwable) {}
                confirmDeleteGroup = null
            },
            onDismiss = { confirmDeleteGroup = null },
        )
    }

    editingAllowanceFor?.let { session ->
        val allowance = allowances.firstOrNull { it.origin == session.appOrigin }
        AllowanceDialog(
            origin = session.appOrigin,
            providers = session.providers,
            allowance = allowance,
            onSave = { wallet.setAllowance(it); editingAllowanceFor = null },
            onRemove = { wallet.removeAllowance(session.appOrigin); editingAllowanceFor = null },
            onDismiss = { editingAllowanceFor = null },
            canPrice = TranslationEngine.get(LocalContext.current).isSupported,
        )
    }

    if (creatingGroup) {
        GroupEditorDialog(
            wallet = wallet,
            existing = null,
            onDismiss = { creatingGroup = false },
        )
    }

    editingGroup?.let { group ->
        GroupEditorDialog(
            wallet = wallet,
            existing = group,
            onDismiss = { editingGroup = null },
        )
    }
}

private fun displayHostOf(origin: String): String =
    try { java.net.URL(origin).host ?: origin } catch (_: Exception) { origin }

/**
 * A token limit field as it keeps it: digits only, so a separator, sign or
 * space typed on the number pad or pasted ("100,000", "1.000.000") is dropped
 * as it arrives and the field shows what will be saved.
 */
internal fun tokenLimitDigits(input: String): String = input.filter { it in '0'..'9' }

/**
 * What a token limit field holds: null when it has no digits (no limit),
 * otherwise the number, 0 blocking the app. TokenAllowance holds an Int, so
 * a limit past Int.MAX_VALUE is capped there rather than dropped as no limit.
 */
internal fun parseTokenLimit(field: String): Int? {
    val digits = tokenLimitDigits(field)
    if (digits.isEmpty()) return null
    val significant = digits.trimStart('0')
    if (significant.length > 10) return Int.MAX_VALUE
    return (significant.toLongOrNull() ?: 0L).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
}

/**
 * The allowance the dialog's fields describe, or null when every field is
 * empty: then there is nothing to limit, and no record should say otherwise.
 */
internal fun allowanceFromFields(
    origin: String,
    total: String,
    perProvider: Map<String, String>,
    /** The dollar field's amount ([Dollars.parse]). */
    monthlyLimit: Long? = null,
): TokenAllowance? {
    val totalLimit = parseTokenLimit(total)
    val providerLimits = perProvider
        .mapNotNull { (id, v) -> parseTokenLimit(v)?.let { id to it } }
        .toMap()
        .takeIf { it.isNotEmpty() }
    if (totalLimit == null && providerLimits == null && monthlyLimit == null) return null
    return TokenAllowance(origin = origin, totalLimit = totalLimit, providerLimits = providerLimits, monthlyLimit = monthlyLimit)
}

/** The Disconnect all prompt's title, or null when no app is left to disconnect. */
internal fun disconnectAllTitle(sessionCount: Int): String? = when {
    sessionCount <= 0 -> null
    sessionCount == 1 -> "Disconnect 1 app?"
    else -> "Disconnect $sessionCount apps?"
}

/** Asked before disconnecting apps or deleting a group. */
@Composable
private fun ConfirmDestructiveDialog(
    title: String,
    body: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    RetroDialog(
        onDismissRequest = onDismiss,
        title = title,
        text = { Text(body, fontSize = 13.sp) },
        confirmButton = { DialogButton(confirmLabel, onClick = onConfirm, color = Alarm) },
        dismissButton = { DialogButton("Cancel", onClick = onDismiss, color = Fog) },
    )
}

/**
 * One group with its assigned apps. Header shows the group name + provider/model
 * pin, body lists the connected apps, footer is empty placeholder when nothing's
 * assigned. Tap an app to move it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupBucket(
    group: Group,
    sessions: List<Session>,
    allowances: List<TokenAllowance>,
    wallet: WalletStore,
    onMove: (Session) -> Unit,
    onEditAllowance: (Session) -> Unit,
    onEditGroup: () -> Unit,
    onDeleteGroup: () -> Unit,
    onRevoke: (Session) -> Unit,
) {
    val isDefault = group.id == DEFAULT_GROUP_ID
    val provider = Provider.find(group.providerId)
    val pinnedCred = group.credentialId?.let { id ->
        wallet.credentials.value.firstOrNull { it.id == id }
    }
    var menuOpen by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .panel()
            .padding(start = 16.dp, top = 12.dp, end = 4.dp, bottom = 16.dp),
    ) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                // The name and the pinned model are what this screen is for:
                // each gets the full width and wraps, instead of sharing one
                // line with the provider and ending up as a few letters.
                CapsText(
                    group.name,
                    style = HeadingStyle.copy(fontSize = 16.sp),
                    color = Bone,
                    maxLines = 3,
                )
                if (group.providerId.isNotEmpty() || !group.model.isNullOrEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (group.providerId.isNotEmpty()) {
                            Tag(provider?.name ?: group.providerId)
                        }
                        if (!group.model.isNullOrEmpty()) {
                            Text(
                                group.model!!,
                                color = Fog,
                                style = MonoStyle.copy(fontSize = 10.sp),
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier
                                    .border(1.dp, Seam)
                                    .padding(horizontal = 6.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    when {
                        group.providerId.isEmpty() -> "No routing — apps use the provider they request"
                        pinnedCred?.isRetired == true -> "${pinnedCred.label} · No longer supported"
                        pinnedCred != null -> "Using ${pinnedCred.label}"
                        else -> "Any ${provider?.name ?: group.providerId} credential"
                    },
                    color = Dim,
                    style = MonoStyle.copy(fontSize = 11.sp),
                )
                group.backup?.let {
                    Text(
                        BackupDraft.line(it, wallet.credentials.value),
                        color = Dim,
                        style = MonoStyle.copy(fontSize = 11.sp),
                    )
                }
            }
            // The default group stays routing-neutral (ensureDefaultGroup
            // resets it), so it has nothing to edit or delete.
            if (!isDefault) {
                Box {
                    IconButton(onClick = { menuOpen = true }) {
                        Icon(
                            Icons.Default.MoreVert,
                            "Group menu",
                            tint = Phosphor,
                        )
                    }
                    RetroDropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false },
                    ) {
                        DropdownMenuItem(
                            text = { Text("Edit", color = Bone) },
                            onClick = { menuOpen = false; onEditGroup() },
                            leadingIcon = { Icon(Icons.Default.Edit, null, tint = Phosphor) },
                        )
                        DropdownMenuItem(
                            text = { Text("Delete", color = Alarm) },
                            onClick = { menuOpen = false; onDeleteGroup() },
                            leadingIcon = { Icon(Icons.Default.Delete, null, tint = Alarm) },
                        )
                    }
                }
            } else {
                Spacer(Modifier.width(12.dp))
            }
        }

        Spacer(Modifier.height(12.dp))

        if (sessions.isEmpty()) {
            Text(
                if (isDefault) "Apps without an assigned group land here."
                else "Tap an app and pick this group to move it here.",
                color = Dim,
                fontSize = 12.sp,
                modifier = Modifier
                    .padding(end = 12.dp)
                    .fillMaxWidth()
                    .border(1.dp, Seam)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            )
        } else {
            Column(
                modifier = Modifier.padding(end = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                sessions.forEach { session ->
                    AppSessionCard(
                        session = session,
                        allowance = allowances.firstOrNull { it.origin == session.appOrigin },
                        tokensUsed = wallet.tokenUsage(session.appOrigin),
                        spent = wallet.spentThisMonth(session.appOrigin),
                        hasUnpriced = hasUnpricedRequests(wallet, session.appOrigin),
                        onMove = { onMove(session) },
                        onEditAllowance = { onEditAllowance(session) },
                        onRevoke = { onRevoke(session) },
                    )
                }
            }
        }
    }
}

/** Whether [origin] made requests this month that Byoky knows no price for. */
private fun hasUnpricedRequests(wallet: WalletStore, origin: String): Boolean {
    val month = SpendMonth.of(wallet.now())
    return CostSum.of(wallet.requestLogs.value.filter { it.appOrigin == origin && SpendMonth.of(it.timestamp) == month }).unpriced > 0
}

/**
 * Connected app card. Tap = move to group; trailing icons = set limit, revoke.
 * Same content as the old SessionsScreen card but tighter and group-aware.
 */
@Composable
internal fun AppSessionCard(
    session: Session,
    allowance: TokenAllowance?,
    tokensUsed: Int,
    /** Estimated, this month, in millionths of a dollar. */
    spent: Long,
    /** Some of this month's requests have no known price. */
    hasUnpriced: Boolean,
    onMove: () -> Unit,
    onEditAllowance: () -> Unit,
    onRevoke: () -> Unit,
) {
    val displayHost = remember(session.appOrigin) {
        try { java.net.URL(session.appOrigin).host ?: session.appOrigin }
        catch (_: Exception) { session.appOrigin }
    }

    Surface(
        onClick = onMove,
        color = Ash,
        shape = RectangleShape,
        border = BorderStroke(1.dp, Seam),
    ) {
        Column(modifier = Modifier.padding(start = 12.dp, top = 8.dp, end = 4.dp, bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .border(1.dp, SeamStrong),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        displayHost.firstOrNull()?.uppercase() ?: "?",
                        color = Lilac,
                        style = MonoStyle.copy(fontSize = 13.sp),
                    )
                }
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        displayHost,
                        color = Bone,
                        style = MonoStyle.copy(fontSize = 14.sp, lineHeight = 19.sp),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        DateUtils.getRelativeTimeSpanString(
                            session.createdAt,
                            System.currentTimeMillis(),
                            DateUtils.MINUTE_IN_MILLIS,
                        ).toString(),
                        color = Dim,
                        style = MonoStyle.copy(fontSize = 11.sp),
                    )
                }
                IconButton(onClick = onEditAllowance) {
                    Icon(
                        Icons.Default.Speed,
                        "Set limit",
                        tint = Phosphor,
                        modifier = Modifier.size(18.dp),
                    )
                }
                IconButton(onClick = onRevoke) {
                    Icon(
                        Icons.Default.Close,
                        "Disconnect",
                        tint = Alarm,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            Spacer(Modifier.height(6.dp))

            if (allowance?.totalLimit != null) {
                val limit = allowance.totalLimit!!
                // A limit of 0 blocks the app: full, not 0/0.
                val progress = if (limit <= 0) 1f else (tokensUsed.toFloat() / limit).coerceIn(0f, 1f)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    LinearProgressIndicator(
                        progress = { progress },
                        modifier = Modifier.weight(1f).height(4.dp),
                        color = if (progress >= 0.8f) Amber else Violet,
                        trackColor = Seam,
                        strokeCap = StrokeCap.Butt,
                        gapSize = 0.dp,
                        drawStopIndicator = {},
                    )
                    Text(
                        "${formatTokens(tokensUsed)} / ${formatTokens(limit)}",
                        style = MonoStyle.copy(fontSize = 10.sp),
                        color = Dim,
                        modifier = Modifier.padding(end = 8.dp),
                    )
                }
            } else {
                Text(
                    "${formatTokens(tokensUsed)} tokens used",
                    style = MonoStyle.copy(fontSize = 11.sp),
                    color = Dim,
                )
            }

            val cap = allowance?.monthlyLimit
            if (spent > 0 || cap != null) {
                Spacer(Modifier.height(4.dp))
                Text(
                    "${Dollars.estimated(spent)} this month" + (cap?.let { " / ${Dollars.format(it)}" } ?: ""),
                    style = MonoStyle.copy(fontSize = 11.sp),
                    color = if (cap != null && spent >= cap) Amber else Dim,
                    modifier = Modifier.padding(end = 8.dp),
                )
                if (cap != null) {
                    // A cap of 0 blocks the app: full, not 0/0.
                    val used = if (cap <= 0) 1f else (spent.toFloat() / cap).coerceIn(0f, 1f)
                    Spacer(Modifier.height(4.dp))
                    LinearProgressIndicator(
                        progress = { used },
                        modifier = Modifier.fillMaxWidth().padding(end = 8.dp).height(4.dp),
                        color = if (used >= 0.8f) Amber else Violet,
                        trackColor = Seam,
                        strokeCap = StrokeCap.Butt,
                        gapSize = 0.dp,
                        drawStopIndicator = {},
                    )
                }
                if (hasUnpriced) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Without some of this month’s requests: Byoky doesn’t know their price.",
                        color = Dim,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(end = 8.dp),
                    )
                }
            }
        }
    }
}

/**
 * Diff the app's used-capability union against a candidate group's destination
 * model. Returns null when there is no gap (the move is safe to commit
 * directly), or a [PendingCapabilityMove] describing the gap when we need to
 * ask the user to confirm. Skipped entirely when the group has no pinned
 * model — pass-through groups can't introduce a capability mismatch.
 */
private fun capabilityPendingMove(
    session: Session,
    target: Group,
    requestLogs: List<RequestLog>,
    engine: TranslationEngine,
): PendingCapabilityMove? {
    val model = target.model
    if (model.isNullOrEmpty()) return null
    if (!engine.isSupported) return null
    // Null: a model Byoky doesn't know.
    val caps: Map<String, Boolean>? = try {
        engine.describeModel(model)?.let { org.json.JSONObject(it).getJSONObject("capabilities") }?.let { parsed ->
            listOf("tools", "vision", "structuredOutput", "reasoning").associateWith { parsed.optBoolean(it) }
        }
    } catch (_: Throwable) { null }
    val appEntries = requestLogs.filter { it.appOrigin == session.appOrigin }
    val displayHost = try { java.net.URL(session.appOrigin).host ?: session.appOrigin }
        catch (_: Exception) { session.appOrigin }
    val warning = capabilityWarning(displayHost, target.name, model, detectAppCapabilities(appEntries), caps) ?: return null
    return PendingCapabilityMove(session.appOrigin, target.id, warning)
}

/**
 * Bottom sheet for assigning a connected app to a group. Tap a group → bind →
 * dismiss. Current group has a checkmark. The next request will route through
 * the chosen group's credential.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoveToGroupSheet(
    session: Session,
    groups: List<Group>,
    currentGroupId: String,
    routingSupported: Boolean,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState()
    val displayHost = remember(session.appOrigin) {
        try { java.net.URL(session.appOrigin).host ?: session.appOrigin }
        catch (_: Exception) { session.appOrigin }
    }

    RetroBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
    ) {
        Column(modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
            CapsText(
                "Move app",
                style = HeadingStyle.copy(fontSize = 20.sp, lineHeight = 26.sp),
                color = Bone,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                displayHost,
                color = Fog,
                style = MonoStyle.copy(fontSize = 13.sp),
            )
            Spacer(Modifier.height(16.dp))
            SectionLabel("Move to group")
            Spacer(Modifier.height(8.dp))
            // A radio choice, so TalkBack announces the app's current group.
            Column(Modifier.selectableGroup()) {
                groups.forEach { group ->
                    val provider = Provider.find(group.providerId)
                    val current = group.id == currentGroupId
                    Surface(
                        selected = current,
                        onClick = { onSelect(group.id) },
                        color = if (current) VioletSoft else Color.Transparent,
                        shape = RectangleShape,
                        border = BorderStroke(1.dp, if (current) Violet else Seam),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 3.dp)
                            .semantics { role = Role.RadioButton },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    group.name,
                                    fontWeight = FontWeight.Medium,
                                    color = Bone,
                                    fontSize = 14.sp,
                                )
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        if (group.providerId.isEmpty()) "No routing"
                                        else provider?.name ?: group.providerId,
                                        color = Fog,
                                        fontSize = 12.sp,
                                    )
                                    if (!group.model.isNullOrEmpty()) {
                                        Text(" · ", color = Fog, fontSize = 12.sp)
                                        Text(
                                            group.model!!,
                                            color = Fog,
                                            style = MonoStyle,
                                        )
                                    }
                                }
                            }
                            if (current) {
                                Icon(Icons.Default.Check, null, tint = Phosphor)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            if (routingSupported) {
                Text(
                    "The next request from this app will use the group's credential. Cross-family requests are translated on the fly.",
                    color = Dim,
                    fontSize = 12.sp,
                )
            } else {
                RoutingUnsupportedNotice()
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

/**
 * Shown instead of the routing hints on a phone without JavaScriptSandbox
 * (Android System WebView older than 110): a group can only serve apps that
 * call its own provider there, since translation and swaps run in it.
 */
@Composable
private fun RoutingUnsupportedNotice() {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .panel(background = Void, border = Amber.copy(alpha = 0.5f))
            .padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(Icons.Default.Warning, null, tint = Amber, modifier = Modifier.size(16.dp))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "Routing needs a newer Android System WebView",
                color = Amber,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
            )
            Text(
                "This phone can't send an app's requests to another provider. Apps in a group only work when they call the group's own provider. Update Android System WebView from the Play Store to route them.",
                color = Fog,
                fontSize = 11.sp,
            )
        }
    }
}

/**
 * Create or edit a routing group. Default group can be edited but not renamed
 * or deleted. Model is optional — leave empty to pass through whatever model
 * the app requested; set to override. Cross-family routing without one uses
 * the provider's routing default, which only some providers have.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GroupEditorDialog(
    wallet: WalletStore,
    existing: Group?,
    onDismiss: () -> Unit,
    keyModels: KeyModels = KeyModels.shared,
) {
    val context = LocalContext.current
    val credentials by wallet.credentials.collectAsState()
    val isDefault = existing?.id == DEFAULT_GROUP_ID

    var name by remember { mutableStateOf(existing?.name ?: "") }
    var providerId by remember { mutableStateOf(existing?.providerId ?: "anthropic") }
    // Pinned credential id, or null for "any credential of the provider".
    var pinnedCredentialId by remember { mutableStateOf(existing?.credentialId) }
    var model by remember { mutableStateOf(existing?.model ?: "") }
    var backup by remember { mutableStateOf(BackupDraft.of(existing, credentials)) }
    var error by remember { mutableStateOf<String?>(null) }
    var providerExpanded by remember { mutableStateOf(false) }
    var credentialExpanded by remember { mutableStateOf(false) }

    val matchingCreds = credentials.keys.filter { it.providerId == providerId }
    // The group is on what is left of a setup token. It may stay there, and
    // its apps without a key, but that isn't offered to any other group.
    val retiredPin = credentials.firstOrNull { it.id == pinnedCredentialId && it.isRetired }
    val providerName = Provider.find(providerId)?.name ?: providerId

    // Resolve the current pin to a display label for the dropdown anchor.
    val pinnedLabel: String = remember(pinnedCredentialId, matchingCreds, retiredPin) {
        matchingCreds.firstOrNull { it.id == pinnedCredentialId }?.label
            ?: retiredPin?.let { "${it.label} · No longer supported" }
            ?: "Any $providerName credential"
    }

    // Engine calls block on the JS sandbox, whose first connect is delivered
    // on the main thread: they run on IO, and the results show up when ready.
    val engine = remember { TranslationEngine.get(context) }
    // Byoky's own list, until the provider has sent its list for the key this
    // group would use.
    var suggestedModels by remember { mutableStateOf(emptyList<OfferedModel>()) }
    LaunchedEffect(providerId, pinnedCredentialId, engine.isSupported) {
        suggestedModels = emptyList()
        if (!engine.isSupported) return@LaunchedEffect
        suggestedModels = withContext(Dispatchers.IO) { OfferedModel.decode(engine.getModelsForProvider(providerId)) }
        keyModels.list(providerId, pinnedCredentialId, wallet, engine)?.let { suggestedModels = it }
    }
    // The model routing names for each key's provider, once the engine has
    // said so; null until then, when nothing with a backup elsewhere is saved.
    var autoRouteModels by remember { mutableStateOf<Map<String, String?>?>(null) }
    LaunchedEffect(credentials, engine.isSupported) {
        val providers = credentials.map { it.providerId }.distinct()
        autoRouteModels = if (!engine.isSupported) emptyMap() else withContext(Dispatchers.IO) {
            providers.associateWith { engine.autoRouteModelFor(it) }
        }
    }
    val pickedBackup = backup.read(providerId, existing, credentials) { autoRouteModels?.get(it) }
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

    RetroDialog(
        onDismissRequest = onDismiss,
        title = when {
            existing == null -> "New Group"
            isDefault -> "Default Group"
            else -> "Edit Group"
        },
        text = {
            // RetroDialog scrolls this.
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!isDefault) {
                    RetroTextField(
                        value = name,
                        onValueChange = { name = it },
                        label = "Group name",
                        placeholder = "e.g. Coding",
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                ExposedDropdownMenuBox(
                    expanded = providerExpanded,
                    onExpandedChange = { providerExpanded = !providerExpanded },
                ) {
                    RetroTextField(
                        value = providerName,
                        onValueChange = {},
                        picker = true,
                        label = "Provider",
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = providerExpanded) },
                        fieldModifier = Modifier.menuAnchor(),
                    )
                    ExposedDropdownMenu(
                        expanded = providerExpanded,
                        onDismissRequest = { providerExpanded = false },
                        shape = RectangleShape,
                        containerColor = Crypt,
                        tonalElevation = 0.dp,
                        shadowElevation = 0.dp,
                        border = BorderStroke(1.dp, SeamStrong),
                    ) {
                        Provider.all.forEach { provider ->
                            DropdownMenuItem(
                                text = { Text(provider.name, color = Bone) },
                                onClick = {
                                    // What the user agreed to for a local server's prompts was about the one before.
                                    if (provider.id != providerId) backup = backup.copy(leavesDevice = false)
                                    providerId = provider.id
                                    pinnedCredentialId = null  // provider change invalidates any pin
                                    providerExpanded = false
                                },
                            )
                        }
                    }
                }

                if (matchingCreds.isNotEmpty() || retiredPin != null) {
                    ExposedDropdownMenuBox(
                        expanded = credentialExpanded,
                        onExpandedChange = { credentialExpanded = !credentialExpanded },
                    ) {
                        RetroTextField(
                            value = pinnedLabel,
                            onValueChange = {},
                            picker = true,
                            label = "Credential",
                            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = credentialExpanded) },
                            fieldModifier = Modifier.menuAnchor(),
                        )
                        ExposedDropdownMenu(
                            expanded = credentialExpanded,
                            onDismissRequest = { credentialExpanded = false },
                            shape = RectangleShape,
                            containerColor = Crypt,
                            tonalElevation = 0.dp,
                            shadowElevation = 0.dp,
                            border = BorderStroke(1.dp, SeamStrong),
                        ) {
                            DropdownMenuItem(
                                text = { Text("Any $providerName credential", color = Bone) },
                                onClick = {
                                    pinnedCredentialId = null
                                    credentialExpanded = false
                                },
                            )
                            matchingCreds.forEach { c ->
                                DropdownMenuItem(
                                    text = { Text(c.label, color = Bone) },
                                    onClick = {
                                        pinnedCredentialId = c.id
                                        credentialExpanded = false
                                    },
                                )
                            }
                        }
                    }
                }
                if (matchingCreds.isEmpty()) {
                    // Inline warning when the chosen provider has no
                    // credential. The save still goes through (permissive
                    // mode) but the user is told up front that this group
                    // won't work until a matching key is added.
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .panel(background = Void, border = Amber.copy(alpha = 0.5f))
                            .padding(10.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Icon(Icons.Default.Warning, null, tint = Amber, modifier = Modifier.size(16.dp))
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                "No $providerName credential",
                                color = Amber,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                "This group can be saved, but apps using it will fail until you add a $providerName key.",
                                color = Fog,
                                fontSize = 11.sp,
                            )
                        }
                    }
                }

                RetroTextField(
                    value = model,
                    onValueChange = { model = it },
                    label = "Model (optional)",
                    placeholder = "e.g. claude-sonnet-5-5",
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
                } else if (model.isBlank()) {
                    Text(
                        "Leave empty to pass through. Cross-family routing then uses the provider's default model (Anthropic, OpenAI, Gemini, Cohere, OpenRouter); other providers need one set here.",
                        color = Dim,
                        fontSize = 11.sp,
                    )
                }

                if (suggestedModels.isNotEmpty()) {
                    val offered = OfferedModel.matching(model, suggestedModels)
                    SectionLabel("Suggested models")
                    offered.take(SHOWN_MODELS).forEach { (id, displayName) ->
                        Surface(
                            onClick = { model = id },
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

                if (!isDefault) {
                    BackupFields(
                        providerId = providerId,
                        ownKey = pinnedCredentialId,
                        groupModel = model,
                        credentials = credentials,
                        draft = backup,
                        onChange = { backup = it },
                        canRoute = engine.isSupported,
                        autoRouteModel = { autoRouteModels?.get(it) },
                    )
                }

                error?.let {
                    Text(it, color = Alarm, fontSize = 12.sp)
                }
            }
        },
        confirmButton = {
            DialogButton(
                "Save",
                onClick = {
                    try {
                        val picked = (pickedBackup as? BackupDraft.Result.Backup)?.backup
                        val credentialPin = pinnedCredentialId?.takeIf { id -> retiredPin != null || matchingCreds.any { it.id == id } }
                        if (existing == null) {
                            wallet.createGroup(
                                name = name,
                                providerId = providerId,
                                credentialId = credentialPin,
                                model = model.ifEmpty { null },
                                backup = picked,
                            )
                        } else {
                            wallet.updateGroup(
                                id = existing.id,
                                name = if (isDefault) null else name,
                                providerId = providerId,
                                credentialId = credentialPin,
                                unsetCredentialId = credentialPin == null,
                                model = model.ifEmpty { null },
                                unsetModel = model.isEmpty(),
                                // Only when changed: one whose key is gone would be refused.
                                backup = picked.takeIf { it != existing.backup },
                                unsetBackup = picked == null,
                            )
                        }
                        onDismiss()
                    } catch (t: Throwable) {
                        error = t.message ?: "Failed to save group"
                    }
                },
                enabled = isDefault || (name.isNotBlank() && pickedBackup is BackupDraft.Result.Backup),
            )
        },
        dismissButton = {
            DialogButton("Cancel", onClick = onDismiss, color = Fog)
        },
    )
}

/** A provider can list hundreds of models; typing finds the rest. */
private const val SHOWN_MODELS = 50

/**
 * Per-app token allowance editor (ported from old SessionsScreen). Total cap
 * + optional per-provider caps. The proxy enforces these on every request.
 */
@Composable
internal fun AllowanceDialog(
    origin: String,
    providers: List<String>,
    allowance: TokenAllowance?,
    onSave: (TokenAllowance) -> Unit,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
    /** Whether this phone knows prices: without the engine there is nothing to hold a cap to. */
    canPrice: Boolean = true,
) {
    var monthlyLimit by remember { mutableStateOf(Dollars.field(allowance?.monthlyLimit)) }
    val monthly = Dollars.parse(monthlyLimit)
    // One set earlier stays visible, so that it can be removed.
    val showsMonthly = canPrice || allowance?.monthlyLimit != null
    var totalLimit by remember { mutableStateOf(allowance?.totalLimit?.toString() ?: "") }
    var providerLimits by remember {
        mutableStateOf(
            providers.associateWith { id ->
                allowance?.providerLimits?.get(id)?.toString() ?: ""
            }
        )
    }

    RetroDialog(
        onDismissRequest = onDismiss,
        title = if (showsMonthly) "Limits" else "Token Limit",
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(origin, color = Fog, style = MonoStyle.copy(fontSize = 13.sp))

                if (showsMonthly) {
                    RetroTextField(
                        value = monthlyLimit,
                        onValueChange = { monthlyLimit = it },
                        label = "Monthly cap in US dollars",
                        placeholder = "No cap",
                        mono = true,
                        modifier = Modifier.fillMaxWidth(),
                        isError = monthly is Dollars.Field.Invalid,
                        supportingText = if (monthly is Dollars.Field.Invalid) {
                            "Enter dollars like 5 or 2.50, without a thousands separator, or leave it empty for no cap."
                        } else {
                            "Estimated from list prices, and starts again each month. Models without a known price are refused."
                        },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    )
                }

                RetroTextField(
                    value = totalLimit,
                    onValueChange = { totalLimit = tokenLimitDigits(it) },
                    label = "Total token limit",
                    placeholder = "Unlimited",
                    mono = true,
                    modifier = Modifier.fillMaxWidth(),
                    supportingText = "Empty means no limit; 0 blocks the app.",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )

                if (providers.isNotEmpty()) {
                    SectionLabel("Per provider")
                    providers.forEach { id ->
                        RetroTextField(
                            value = providerLimits[id] ?: "",
                            onValueChange = { providerLimits = providerLimits + (id to tokenLimitDigits(it)) },
                            label = Provider.find(id)?.name ?: id,
                            placeholder = "Unlimited",
                            mono = true,
                            modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        )
                    }
                }
            }
        },
        confirmButton = {
            DialogButton("Save", enabled = monthly is Dollars.Field.Amount, onClick = {
                val cap = (monthly as? Dollars.Field.Amount)?.microDollars
                val edited = allowanceFromFields(origin, totalLimit, providerLimits, cap)
                when {
                    edited != null -> onSave(edited)
                    allowance != null -> onRemove()
                    else -> onDismiss()
                }
            })
        },
        dismissButton = {
            Row {
                if (allowance != null) {
                    DialogButton("Remove", onClick = onRemove, color = Alarm)
                }
                DialogButton("Cancel", onClick = onDismiss, color = Fog)
            }
        },
    )
}
