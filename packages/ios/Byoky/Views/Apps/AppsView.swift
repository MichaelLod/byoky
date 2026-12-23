import SwiftUI

/// The Connected Apps screen — connected apps bucketed by group, with per-app routing
/// (assign an app to a group → its requests use that group's credential and,
/// when the group's destination is in a different family, get translated on
/// the fly). Mirrors the extension's `ConnectedApps.tsx` page; tapping an app
/// opens a "Move to group" sheet rather than drag-and-drop since touch drag
/// is awkward for small targets. Each app also shows Set limit and
/// Disconnect buttons, as on Android and in the extension.
struct AppsView: View {
    @EnvironmentObject var wallet: WalletStore

    @State private var movingApp: Session?
    @State private var editingAllowanceFor: Session?
    @State private var editingGroup: Group?
    @State private var showCreateGroup = false
    @State private var deletingGroup: Group?
    @State private var disconnectingApp: Session?
    @State private var confirmDisconnectAll = false

    private var orderedGroups: [Group] {
        let def = wallet.groups.filter { $0.id == defaultGroupId }
        let rest = wallet.groups
            .filter { $0.id != defaultGroupId }
            .sorted { $0.createdAt < $1.createdAt }
        return def + rest
    }

    private func sessionsInGroup(_ groupId: String) -> [Session] {
        wallet.sessions.filter { (wallet.appGroups[$0.appOrigin] ?? defaultGroupId) == groupId }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ScreenHeader(
                        title: "Connected",
                        status: "\(wallet.sessions.count) app\(wallet.sessions.count == 1 ? "" : "s") connected",
                        statusColor: wallet.sessions.isEmpty ? Theme.dim : Theme.signal
                    )
                    .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 4, trailing: 16))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                }

                Section {
                    Button {
                        showCreateGroup = true
                    } label: {
                        Label("New group", systemImage: "plus")
                            .font(.callout.weight(.medium))
                            .foregroundStyle(Theme.phosphor)
                    }
                    .accessibilityIdentifier("groups.create")
                }
                .retroRow()

                ForEach(orderedGroups) { group in
                    groupSection(group)
                }

                if wallet.sessions.isEmpty {
                    emptyState
                }
            }
            .retroList()
            .contentMargins(.bottom, FloatingActionMenu.clearance, for: .scrollContent)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                if wallet.sessions.count > 1 {
                    ToolbarItem(placement: .topBarLeading) {
                        Menu {
                            Button(role: .destructive) {
                                confirmDisconnectAll = true
                            } label: {
                                Label("Disconnect all", systemImage: "xmark.circle")
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                    }
                }
            }
            .sheet(item: $movingApp) { session in
                MoveToGroupSheet(session: session)
                    .environmentObject(wallet)
            }
            .sheet(item: $editingAllowanceFor) { session in
                AllowanceFormView(
                    origin: session.appOrigin,
                    providers: session.providers,
                    allowance: wallet.tokenAllowances.first { $0.origin == session.appOrigin }
                )
                .environmentObject(wallet)
            }
            .sheet(isPresented: $showCreateGroup) {
                GroupEditorSheet(mode: .create)
                    .environmentObject(wallet)
            }
            .sheet(item: $editingGroup) { group in
                GroupEditorSheet(mode: .edit(group))
                    .environmentObject(wallet)
            }
            .alert(
                deletingGroup.map { "Delete group \"\($0.name)\"?" } ?? "",
                isPresented: Binding(
                    get: { deletingGroup != nil },
                    set: { if !$0 { deletingGroup = nil } }
                ),
                presenting: deletingGroup
            ) { group in
                Button("Delete", role: .destructive) {
                    try? wallet.deleteGroup(id: group.id)
                    deletingGroup = nil
                }
                Button("Cancel", role: .cancel) {
                    deletingGroup = nil
                }
            } message: { _ in
                Text("Apps in this group move back to Default.")
            }
            .alert(
                disconnectingApp.map { "Disconnect \($0.displayHost)?" } ?? "",
                isPresented: Binding(
                    get: { disconnectingApp != nil },
                    set: { if !$0 { disconnectingApp = nil } }
                ),
                presenting: disconnectingApp
            ) { session in
                Button("Disconnect", role: .destructive) {
                    try? wallet.revokeSession(session)
                    disconnectingApp = nil
                }
                Button("Cancel", role: .cancel) {
                    disconnectingApp = nil
                }
            } message: { _ in
                Text("It loses access to your keys until you open it again and reconnect.")
            }
            .alert("Disconnect all apps?", isPresented: $confirmDisconnectAll) {
                Button("Disconnect all", role: .destructive) {
                    for session in wallet.sessions {
                        try? wallet.revokeSession(session)
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Every connected app loses access to your keys until you open it again and reconnect.")
            }
        }
    }

    @ViewBuilder
    private func groupSection(_ group: Group) -> some View {
        let groupSessions = sessionsInGroup(group.id)
        let provider = Provider.find(group.providerId)
        let isDefault = group.id == defaultGroupId
        let pinnedCred = group.credentialId.flatMap { id in
            wallet.credentials.first { $0.id == id }
        }

        Section {
            if groupSessions.isEmpty {
                Text(isDefault
                     ? "Apps without an assigned group land here."
                     : "Tap an app and pick this group to move it here.")
                    .font(.caption)
                    .foregroundStyle(Theme.dim)
                    .italic()
                    .padding(.vertical, 4)
            } else {
                ForEach(groupSessions) { session in
                    AppSessionRow(
                        session: session,
                        onMove: { movingApp = session },
                        onSetLimit: { editingAllowanceFor = session },
                        onDisconnect: { disconnectingApp = session }
                    )
                        .environmentObject(wallet)
                        .contentShape(Rectangle())
                        .contextMenu {
                            Button {
                                movingApp = session
                            } label: {
                                Label("Move to group", systemImage: "arrow.right.square")
                            }
                            Button {
                                editingAllowanceFor = session
                            } label: {
                                Label("Set limits", systemImage: "gauge.with.dots.needle.33percent")
                            }
                            Button(role: .destructive) {
                                try? wallet.revokeSession(session)
                            } label: {
                                Label("Disconnect", systemImage: "xmark.circle")
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                try? wallet.revokeSession(session)
                            } label: {
                                Label("Disconnect", systemImage: "xmark.circle")
                            }
                            // The tab view's lilac tint would win over the
                            // destructive red.
                            .tint(Theme.alarm)
                        }
                        .swipeActions(edge: .leading) {
                            Button {
                                movingApp = session
                            } label: {
                                Label("Move", systemImage: "arrow.right.square")
                            }
                            .tint(Theme.violet)
                        }
                }
            }
        } header: {
            HStack(spacing: 6) {
                // Name and pills on one line when they fit; otherwise the
                // pills go under the name, and under each other, rather than
                // breaking a word or a model id mid-way.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 6) {
                        groupName(group)
                        groupPills(group, provider: provider)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        groupName(group)
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 6) { groupPills(group, provider: provider) }
                            VStack(alignment: .leading, spacing: 4) { groupPills(group, provider: provider) }
                        }
                    }
                }
                .padding(.vertical, 4)
                .layoutPriority(1)
                Spacer(minLength: 0)
                // The default group stays routing-neutral (ensureDefaultGroup
                // resets it on unlock), so it has nothing to edit or delete.
                if !isDefault {
                    Menu {
                        Button {
                            editingGroup = group
                        } label: {
                            Label("Edit", systemImage: "pencil")
                        }
                        Button(role: .destructive) {
                            deletingGroup = group
                        } label: {
                            Label("Delete", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                            .font(.callout)
                            .foregroundStyle(Theme.phosphor)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Options for \(group.name)")
                    // The glyph keeps its place at the card's edge.
                    .padding(.trailing, -12)
                }
            }
            // Every header is as tall as the 44pt options button, so the
            // Default group's lines up with the others.
            .frame(minHeight: 44)
            .listRowInsets(EdgeInsets(top: 4, leading: RetroRowBackground.inset, bottom: 0, trailing: RetroRowBackground.inset))
        } footer: {
            ListFooter {
                VStack(alignment: .leading, spacing: 2) {
                    if group.providerId.isEmpty {
                        Text("No routing — apps use the provider they request")
                    } else if let pinnedCred {
                        Text(pinnedCred.isRetired ? "\(pinnedCred.label) · No longer supported" : "Using \(pinnedCred.label)")
                    } else {
                        Text("Any \(provider?.name ?? group.providerId) credential")
                    }
                    if let backup = group.backup {
                        Text(BackupDraft.line(backup, credentials: wallet.credentials))
                    }
                }
            }
        }
        .retroRow()
    }

    private func groupName(_ group: Group) -> some View {
        Text(group.name)
            .uppercaseDisplay()
            .font(.mono(12, weight: .medium, relativeTo: .callout))
            .tracking(1.4)
            .foregroundStyle(Theme.bone)
            .lineLimit(3)
    }

    /// The group's provider and pinned model.
    @ViewBuilder
    private func groupPills(_ group: Group, provider: Provider?) -> some View {
        if !group.providerId.isEmpty {
            Text(provider?.name ?? group.providerId)
                .uppercaseDisplay()
                .font(.mono(10, relativeTo: .caption2))
                .tracking(0.8)
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(Theme.violetSoft)
                .foregroundStyle(Theme.lilac)
                .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        }
        if let model = group.model, !model.isEmpty {
            // VoiceOver reads the whole id even when the middle is cut.
            Text(model)
                .font(.mono(10, relativeTo: .caption2))
                .lineLimit(1)
                .truncationMode(.middle)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .foregroundStyle(Theme.fog)
                .overlay(Rectangle().strokeBorder(Theme.seamStrong, lineWidth: 1))
        }
    }

    private var emptyState: some View {
        Section {
            VStack(spacing: 14) {
                PromptLine("No apps connected")

                Text("Apps you open from the Apps tab appear here once they connect. Group them, set token limits, and reroute their requests across providers.")
                    .font(.callout)
                    .foregroundStyle(Theme.fog)
                    .multilineTextAlignment(.center)
            }
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity)
        }
        .retroRow()
    }
}

// MARK: - Session row

private extension Session {
    var displayHost: String {
        if let url = URL(string: appOrigin), let host = url.host { return host }
        return appOrigin
    }
}

/// A connected app. Tapping it moves it to another group (as on Android);
/// the trailing buttons set its token limit and disconnect it.
private struct AppSessionRow: View {
    @EnvironmentObject var wallet: WalletStore
    let session: Session
    let onMove: () -> Void
    let onSetLimit: () -> Void
    let onDisconnect: () -> Void

    /// At accessibility text sizes the buttons go under the app's details
    /// instead of squeezing them.
    @Environment(\.dynamicTypeSize) private var typeSize

    private var allowance: TokenAllowance? {
        wallet.tokenAllowances.first { $0.origin == session.appOrigin }
    }

    private var tokensUsed: Int {
        wallet.tokenUsage(for: session.appOrigin)
    }

    private var displayHost: String { session.displayHost }

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 0) {
                moveButton
                HStack(spacing: 8) {
                    limitButton
                    disconnectButton
                }
                .padding(.leading, -10)
            }
        } else {
            HStack(spacing: 0) {
                moveButton
                limitButton
                disconnectButton
                    // The glyph keeps its place at the card's edge.
                    .padding(.trailing, -10)
            }
        }
    }

    // List rows fire every default-style button on any tap; plain and
    // borderless buttons only fire on their own.
    private var moveButton: some View {
        Button(action: onMove) {
            HStack(alignment: .top, spacing: 10) {
                faviconBadge
                details
                Spacer(minLength: 0)
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Moves it to another group")
        .accessibilityIdentifier("session.move")
    }

    private var limitButton: some View {
        Button(action: onSetLimit) {
            Image(systemName: "gauge.with.dots.needle.33percent")
                .font(.callout)
                .foregroundStyle(Theme.phosphor)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Set limits for \(displayHost)")
        .accessibilityIdentifier("session.setLimit")
    }

    private var disconnectButton: some View {
        Button(action: onDisconnect) {
            Image(systemName: "xmark.circle")
                .font(.callout)
                .foregroundStyle(Theme.alarm)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Disconnect \(displayHost)")
        .accessibilityIdentifier("session.disconnect")
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(displayHost)
                .font(.mono(15, relativeTo: .body))
                .foregroundStyle(Theme.bone)
                .lineLimit(1)

            Text("Connected \(session.createdAt, format: .relative(presentation: .named))")
                .font(.caption2)
                .foregroundStyle(Theme.fog)

            if let allowance, let limit = allowance.totalLimit {
                // A limit of 0 blocks the app: full, not 0/0.
                let used = limit > 0 ? min(Double(tokensUsed) / Double(limit), 1.0) : 1.0
                HStack(spacing: 8) {
                    ProgressView(value: used)
                        .tint(used >= 0.8 ? Theme.amber : Theme.violet)
                    Text("\(formatTokenCount(tokensUsed)) / \(formatTokenCount(limit))")
                        .font(.mono(11, relativeTo: .caption2))
                        .foregroundStyle(Theme.fog)
                }
            } else {
                Text("\(formatTokenCount(tokensUsed)) tokens used")
                    .font(.mono(11, relativeTo: .caption2))
                    .foregroundStyle(Theme.dim)
            }
            spending
        }
    }

    /// What the app has spent this month, against its cap if it has one.
    @ViewBuilder
    private var spending: some View {
        let spent = wallet.spentThisMonth(origin: session.appOrigin)
        let cap = allowance?.monthlyLimit
        if spent > 0 || cap != nil {
            Text("\(Dollars.estimated(spent)) this month\(cap.map { " / " + Dollars.format($0) } ?? "")")
                // Wraps at large sizes; an amount must never be cut off.
                .fixedSize(horizontal: false, vertical: true)
                .font(.mono(11, relativeTo: .caption2))
                .foregroundStyle(cap.map { spent >= $0 } == true ? Theme.amber : Theme.fog)
            if let cap {
                // A cap of 0 blocks the app: full, not 0/0.
                let used = cap > 0 ? min(Double(spent) / Double(cap), 1) : 1
                ProgressView(value: used)
                    .tint(used >= 0.8 ? Theme.amber : Theme.violet)
                    .accessibilityLabel("Spent of this month’s cap")
            }
            if hasUnpricedRequests {
                Text("Without some of this month’s requests: Byoky doesn’t know their price.")
                    .font(.caption2)
                    .foregroundStyle(Theme.fog)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var hasUnpricedRequests: Bool {
        let month = MonthlySpend.month(of: wallet.now)
        return CostSum(wallet.requestLogs.filter {
            $0.appOrigin == session.appOrigin && MonthlySpend.month(of: $0.timestamp) == month
        }).unpriced > 0
    }

    private var faviconBadge: some View {
        Text(displayHost.first.map { String($0).uppercased() } ?? "?")
            // A fixed size: it has to fit its tile.
            .font(.custom(Theme.FontName.displayBold, fixedSize: 17))
            .foregroundStyle(Theme.lilac)
            .frame(width: 34, height: 34)
            .background(Theme.violetSoft)
            .overlay(Rectangle().strokeBorder(Theme.seamStrong, lineWidth: 1))
            // The host is read right after it.
            .accessibilityHidden(true)
    }
}

// MARK: - Move to group sheet

private struct MoveToGroupSheet: View {
    @EnvironmentObject var wallet: WalletStore
    @Environment(\.dismiss) var dismiss
    let session: Session

    /// Pending capability-gap confirmation. When set, the user has tapped a
    /// group whose model lacks features the app has been using, or may lack
    /// them; we surface a confirmation alert before committing the move so a
    /// misroute doesn't silently start failing requests.
    @State private var pendingMove: PendingMove?

    private struct PendingMove: Identifiable {
        let id = UUID()
        let groupId: String
        let warning: CapabilityWarning
    }

    private var orderedGroups: [Group] {
        let def = wallet.groups.filter { $0.id == defaultGroupId }
        let rest = wallet.groups
            .filter { $0.id != defaultGroupId }
            .sorted { $0.createdAt < $1.createdAt }
        return def + rest
    }

    private var currentGroupId: String {
        wallet.appGroups[session.appOrigin] ?? defaultGroupId
    }

    private var displayHost: String {
        if let url = URL(string: session.appOrigin), let host = url.host { return host }
        return session.appOrigin
    }

    /// Diff the app's used-capability union against the group's destination
    /// model. Returns nil when there's no gap (the move is safe to commit
    /// directly), or a PendingMove describing the gap when we need to ask
    /// the user to confirm. Skipped entirely when the group has no pinned
    /// model — pass-through groups can't introduce a capability mismatch.
    private func gapsFor(group: Group) -> PendingMove? {
        guard let model = group.model, !model.isEmpty else { return nil }
        let described = TranslationEngine.shared.describeModel(model)
            .flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
        let appEntries = wallet.requestLogs.filter { $0.appOrigin == session.appOrigin }
        return CapabilityWarning(
            host: displayHost, groupName: group.name, model: model,
            used: detectAppCapabilities(appEntries), capabilities: described?["capabilities"] as? [String: Bool]
        ).map { PendingMove(groupId: group.id, warning: $0) }
    }

    private func commitMove(to groupId: String) {
        try? wallet.setAppGroup(origin: session.appOrigin, groupId: groupId)
        dismiss()
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(displayHost)
                        .font(.mono(14, weight: .medium, relativeTo: .callout))
                        .foregroundStyle(Theme.bone)
                } header: {
                    ListHeader("App")
                }
                .retroRow()

                Section {
                    ForEach(orderedGroups) { group in
                        Button {
                            if group.id == currentGroupId {
                                dismiss()
                                return
                            }
                            if let pending = gapsFor(group: group) {
                                pendingMove = pending
                            } else {
                                commitMove(to: group.id)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(group.name)
                                        .font(.body.weight(.medium))
                                        .foregroundStyle(Theme.bone)
                                        .accessibilityIdentifier("moveApp.group.\(group.id)")
                                    HStack(spacing: 6) {
                                        Text(group.providerId.isEmpty
                                             ? "No routing"
                                             : (Provider.find(group.providerId)?.name ?? group.providerId))
                                            .font(.caption)
                                            .foregroundStyle(Theme.fog)
                                        if let model = group.model, !model.isEmpty {
                                            Text("·")
                                                .font(.caption)
                                                .foregroundStyle(Theme.fog)
                                            Text(model)
                                                .font(.mono(11, relativeTo: .caption))
                                                .foregroundStyle(Theme.fog)
                                        }
                                    }
                                }
                                Spacer()
                                if group.id == currentGroupId {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(Theme.phosphor)
                                }
                            }
                        }
                    }
                } header: {
                    ListHeader("Move to group")
                } footer: {
                    ListFooter("The next request from this app will use the group's credential. Cross-family requests are translated on the fly.")
                }
                .retroRow()
            }
            .retroList()
            .retroNavigationTitle("Move app")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .alert(item: $pendingMove) { pending in
                Alert(
                    title: Text(pending.warning.title),
                    message: Text(pending.warning.message),
                    primaryButton: pending.warning.isUnknownModel
                        ? .default(Text("Move anyway")) { commitMove(to: pending.groupId) }
                        : .destructive(Text("Move anyway")) { commitMove(to: pending.groupId) },
                    secondaryButton: .cancel()
                )
            }
        }
    }
}

// MARK: - Group editor sheet (create + edit)

/// Create a new routing group, or edit an existing one. The default group can
/// be edited but not renamed or deleted. The model field is optional — leave
/// empty to pass through whatever model the app requested; set it to override
/// (e.g. drag a Claude app here and pin to gpt-5.5 for cross-family translation).
struct GroupEditorSheet: View {
    enum Mode {
        case create
        case edit(Group)

        var isDefault: Bool {
            if case .edit(let g) = self, g.id == defaultGroupId { return true }
            return false
        }

        var existingGroup: Group? {
            if case .edit(let g) = self { return g }
            return nil
        }
    }

    @EnvironmentObject var wallet: WalletStore
    @Environment(\.dismiss) var dismiss
    let mode: Mode

    @State private var name: String = ""
    @State private var providerId: String = "anthropic"
    /// Pinned credential id; `""` means any credential of the provider.
    @State private var pinValue: String = ""
    @State private var model: String = ""
    @State private var backup = BackupDraft()
    @State private var error: String?
    /// Byoky's own list for the provider, and the provider's for the key
    /// this group would use, once it is there.
    @State private var suggestedModels: [OfferedModel] = []
    @State private var keyModels: [OfferedModel]?
    @State private var selectedModelInfo: String?

    private var matchingCredentials: [Credential] {
        wallet.credentials.keys.filter { $0.providerId == providerId }
    }

    /// The group is on what is left of a setup token. It may stay there, and
    /// its apps without a key, but that isn't offered to any other group.
    private var retiredPin: Credential? {
        wallet.credentials.first { $0.id == pinValue && $0.isRetired }
    }

    /// A provider can list hundreds; typing finds the rest.
    private static let shownModels = 50

    private var offeredModels: [OfferedModel] {
        OfferedModel.matching(model, in: keyModels ?? suggestedModels)
    }

    private var navTitle: String {
        switch mode {
        case .create: return "New Group"
        case .edit: return mode.isDefault ? "Default Group" : "Edit Group"
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if !mode.isDefault {
                    Section {
                        TextField("Group name", text: $name)
                            .autocapitalization(.words)
                            .accessibilityIdentifier("groupEditor.name")
                    } header: {
                        ListHeader("Name")
                    } footer: {
                        ListFooter("Pick something meaningful — \"Coding\", \"Vision tasks\", \"Cheap models\".")
                    }
                    .retroRow()
                }

                Section {
                    Picker("Provider", selection: pickedProvider) {
                        ForEach(Provider.all, id: \.id) { provider in
                            Text(provider.name).tag(provider.id)
                        }
                    }
                    .accessibilityIdentifier("groupEditor.provider")
                    .onChange(of: providerId) { _, newValue in
                        // A pin to another provider's key no longer applies.
                        // Loading an existing group also lands here (its
                        // provider replaces the default), and its own pin
                        // must survive that.
                        if !wallet.credentials.contains(where: { $0.id == pinValue && $0.providerId == newValue }) {
                            pinValue = ""
                        }
                        loadSuggestedModels(for: newValue)
                    }

                    if !matchingCredentials.isEmpty || retiredPin != nil {
                        Picker("Credential", selection: $pinValue) {
                            Text("Any \(Provider.find(providerId)?.name ?? providerId) credential").tag("")
                            if let retiredPin { Text("\(retiredPin.label) · No longer supported").tag(retiredPin.id) }
                            ForEach(matchingCredentials, id: \.id) { c in
                                Text(c.label).tag(c.id)
                            }
                        }
                        .accessibilityIdentifier("groupEditor.credential")
                    }
                    if matchingCredentials.isEmpty {
                        // Inline warning when the chosen provider has no
                        // credentials. The save still goes through
                        // (permissive mode) but the user is told up front
                        // that this group won't actually work until a
                        // credential is added.
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(Theme.amber)
                                .imageScale(.medium)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("No \(Provider.find(providerId)?.name ?? providerId) credential")
                                    .font(.subheadline)
                                    .fontWeight(.medium)
                                    .foregroundStyle(Theme.bone)
                                Text("This group can be saved, but apps using it will fail until you add a \(Provider.find(providerId)?.name ?? providerId) key.")
                                    .font(.caption)
                                    .foregroundStyle(Theme.fog)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                } header: {
                    ListHeader("Destination")
                } footer: {
                    ListFooter("Apps assigned to this group will route their requests through this provider. Pin a credential to lock the choice; leave it as \"Any\" to use any credential of that provider.")
                }
                .retroRow()

                Section {
                    TextField("e.g. claude-sonnet-5-5", text: $model)
                        .font(.mono(15))
                        .autocapitalization(.none)
                        .disableAutocorrection(true)
                        .onChange(of: model) { _, new in
                            updateModelInfo(for: new)
                        }
                        .accessibilityIdentifier("groupEditor.model")

                    if !offeredModels.isEmpty {
                        ForEach(offeredModels.prefix(Self.shownModels), id: \.id) { entry in
                            Button {
                                model = entry.id
                                updateModelInfo(for: entry.id)
                            } label: {
                                HStack {
                                    Text(entry.displayName)
                                        .font(.callout)
                                        .foregroundStyle(Theme.bone)
                                    Spacer()
                                    Text(entry.id)
                                        .font(.mono(11, relativeTo: .caption))
                                        .foregroundStyle(Theme.dim)
                                }
                            }
                            .accessibilityIdentifier("groupEditor.offered.\(entry.id)")
                        }
                        if offeredModels.count > Self.shownModels {
                            Text("\(offeredModels.count - Self.shownModels) more. Type part of a name to find them.")
                                .font(.caption)
                                .foregroundStyle(Theme.fog)
                        }
                    }
                } header: {
                    ListHeader("Model (optional)")
                } footer: {
                    ListFooter {
                        if let info = selectedModelInfo {
                            Text(info).font(.mono(11, relativeTo: .caption))
                        } else if !model.trimmingCharacters(in: .whitespaces).isEmpty {
                            Text("Byoky doesn’t know this model yet, so it can’t tell whether it supports tools or images. You can use it anyway.")
                        } else {
                            Text("Leave empty to pass through whatever model the app requested. Apps routed here from another provider family then get the provider's default model (Anthropic, OpenAI, Gemini, Cohere and OpenRouter have one); other providers need a model set here.")
                        }
                    }
                }
                .retroRow()

                if !mode.isDefault {
                    BackupFields(providerId: providerId, ownKey: pinValue, groupModel: model, draft: $backup)
                }

                if let error {
                    Section {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(Theme.alarm)
                    }
                    .retroRow(border: Theme.alarm)
                }
            }
            .retroList()
            .retroNavigationTitle(navTitle)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("groupEditor.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(!canSave)
                        .accessibilityIdentifier("groupEditor.save")
                }
            }
            .onAppear {
                if let existing = mode.existingGroup {
                    name = existing.name
                    providerId = existing.providerId
                    pinValue = existing.credentialId ?? ""
                    model = existing.model ?? ""
                    backup = BackupDraft(group: existing, credentials: wallet.credentials)
                }
                loadSuggestedModels(for: providerId)
                if !model.isEmpty { updateModelInfo(for: model) }
            }
            .task(id: "\(providerId) \(pinValue)") {
                keyModels = nil
                let listed = await KeyModels.shared.list(providerId: providerId, pin: pinValue.nilIfEmpty, wallet: wallet)
                if !Task.isCancelled { keyModels = listed }
            }
        }
    }

    /// Pull the @byoky/core registry's known models for this provider, via
    /// the JS bridge. Empty list means the registry has no entries — the
    /// user can still type a custom model name.
    private func loadSuggestedModels(for provider: String) {
        suggestedModels = OfferedModel.decode(TranslationEngine.shared.getModelsForProvider(provider))
    }

    /// Look up the chosen model in the registry and produce a one-line
    /// capability summary for the footer. Empty when the model isn't in
    /// the registry — that's fine, the user can still type custom names.
    private func updateModelInfo(for typed: String) {
        // Saving trims it too.
        let modelId = typed.trimmingCharacters(in: .whitespaces)
        guard let json = TranslationEngine.shared.describeModel(modelId),
              let data = json.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let caps = parsed["capabilities"] as? [String: Any] else {
            selectedModelInfo = nil
            return
        }
        var bits: [String] = []
        if caps["tools"] as? Bool == true { bits.append("tools") }
        if caps["vision"] as? Bool == true { bits.append("vision") }
        if caps["structuredOutput"] as? Bool == true { bits.append("JSON schema") }
        if caps["reasoning"] as? Bool == true { bits.append("reasoning") }
        let context = parsed["contextWindow"] as? Int ?? 0
        let display = parsed["displayName"] as? String ?? modelId
        let contextK = context >= 1000 ? "\(context / 1000)K" : "\(context)"
        selectedModelInfo = "\(display): \(contextK) ctx · " + bits.joined(separator: " · ")
    }

    /// The provider as the user picks it: what they agreed to for a local
    /// server's prompts was about the one before.
    private var pickedProvider: Binding<String> {
        Binding(get: { providerId }, set: { new in
            if new != providerId { backup.leavesDevice = false }
            providerId = new
        })
    }

    private var pickedBackup: BackupDraft.Result {
        backup.read(providerId: providerId, group: mode.existingGroup, credentials: wallet.credentials,
                    autoRouteModel: { TranslationEngine.shared.autoRouteModel(for: $0) })
    }

    private var canSave: Bool {
        if mode.isDefault { return true }
        guard case .backup = pickedBackup else { return false }
        return !name.trimmingCharacters(in: .whitespaces).isEmpty
    }

    private func save() {
        guard case .backup(let picked) = pickedBackup else { return }
        do {
            let credentialPin: String? = pinValue.nilIfEmpty
            switch mode {
            case .create:
                try wallet.createGroup(
                    name: name,
                    providerId: providerId,
                    credentialId: credentialPin,
                    model: model.nilIfEmpty,
                    backup: picked
                )
            case .edit(let g):
                try wallet.updateGroup(
                    id: g.id,
                    name: mode.isDefault ? nil : name,
                    providerId: providerId,
                    credentialId: .some(credentialPin),
                    model: .some(model.nilIfEmpty),
                    // Only when changed: one whose key is gone would be refused.
                    backup: mode.isDefault || picked == g.backup ? nil : .some(picked)
                )
            }
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Allowance form (ported from old SessionsView)

struct AllowanceFormView: View {
    @EnvironmentObject var wallet: WalletStore
    @Environment(\.dismiss) var dismiss

    let origin: String
    let providers: [String]
    let allowance: TokenAllowance?

    @State private var monthlyLimit: String = ""
    @State private var totalLimit: String = ""
    @State private var providerLimits: [String: String] = [:]

    private var monthlyIsInvalid: Bool { Dollars.parse(monthlyLimit) == .invalid }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(origin)
                        .font(.mono(14, weight: .medium, relativeTo: .callout))
                        .foregroundStyle(Theme.bone)
                } header: {
                    ListHeader("App")
                }
                .retroRow()

                Section {
                    TextField("No cap", text: $monthlyLimit)
                        .font(.mono(15))
                        .keyboardType(.decimalPad)
                        .accessibilityLabel("Monthly cap in US dollars")
                        .accessibilityIdentifier("allowance.monthly")
                } header: {
                    ListHeader("Monthly cap in US dollars")
                } footer: {
                    ListFooter {
                        VStack(alignment: .leading, spacing: 4) {
                            if monthlyIsInvalid {
                                Text("Enter dollars like 5 or 2.50, without a thousands separator, or leave it empty for no cap.")
                                    .foregroundStyle(Theme.alarm)
                                    .accessibilityIdentifier("allowance.monthly.error")
                            }
                            Text("Estimated from list prices, and starts again each month. Models without a known price are refused.")
                        }
                    }
                }
                .retroRow(border: monthlyIsInvalid ? Theme.alarm : Theme.seam)

                Section {
                    TextField("Unlimited", text: $totalLimit)
                        .font(.mono(15))
                        .keyboardType(.numberPad)
                        // The number pad has digits only; a paste or a
                        // hardware keyboard doesn't.
                        .onChange(of: totalLimit) { _, new in
                            let digits = TokenAllowance.limitDigits(new)
                            if digits != new { totalLimit = digits }
                        }
                } header: {
                    ListHeader("Total token limit")
                } footer: {
                    ListFooter("Leave empty for unlimited. 0 blocks the app.")
                }
                .retroRow()

                if !providers.isEmpty {
                    Section {
                        ForEach(providers, id: \.self) { providerId in
                            HStack {
                                Text(Provider.find(providerId)?.name ?? providerId)
                                    .font(.callout)
                                    .foregroundStyle(Theme.bone)
                                Spacer()
                                TextField("Unlimited", text: binding(for: providerId))
                                    .font(.mono(15))
                                    .keyboardType(.numberPad)
                                    .multilineTextAlignment(.trailing)
                                    .frame(width: 120)
                            }
                        }
                    } header: {
                        ListHeader("Per provider")
                    }
                    .retroRow()
                }
            }
            .retroList()
            .retroNavigationTitle("Limits")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(monthlyIsInvalid)
                        .accessibilityIdentifier("allowance.save")
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .bottomBar) {
                    if allowance != nil {
                        Button("Remove Limits", role: .destructive) {
                            wallet.removeAllowance(origin: origin)
                            dismiss()
                        }
                        .foregroundStyle(Theme.alarm)
                    }
                    Spacer()
                }
            }
        }
        .onAppear {
            if let allowance {
                monthlyLimit = Dollars.field(allowance.monthlyLimit)
                if let limit = allowance.totalLimit {
                    totalLimit = String(limit)
                }
                for (id, limit) in allowance.providerLimits ?? [:] {
                    providerLimits[id] = String(limit)
                }
            }
        }
    }

    private func binding(for providerId: String) -> Binding<String> {
        Binding(
            get: { providerLimits[providerId] ?? "" },
            set: { providerLimits[providerId] = TokenAllowance.limitDigits($0) }
        )
    }

    private func save() {
        guard case .amount(let cap) = Dollars.parse(monthlyLimit) else { return }
        // Every field emptied: no allowance record that limits nothing.
        if let edited = TokenAllowance.fromFields(origin: origin, total: totalLimit, perProvider: providerLimits, monthlyLimit: cap) {
            wallet.setAllowance(edited)
        } else if allowance != nil {
            wallet.removeAllowance(origin: origin)
        }
        dismiss()
    }
}
