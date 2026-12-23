import SwiftUI

/// The part of the group editor that picks what serves requests the group's
/// own key can't. The same fields and texts as the extension's
/// `BackupFields.tsx`.
struct BackupFields: View {
    @EnvironmentObject var wallet: WalletStore
    let providerId: String
    /// The group's own key; empty for any of the provider's.
    let ownKey: String
    /// The model the group pins, if any.
    let groupModel: String
    @Binding var draft: BackupDraft

    private var keys: [Credential] { BackupDraft.choices(providerId: providerId, own: ownKey, credentials: wallet.credentials) }
    private var key: Credential? { keys.first { $0.id == draft.credentialId } }
    private var isGone: Bool { !draft.credentialId.isEmpty && !wallet.credentials.contains { $0.id == draft.credentialId } }

    var body: some View {
        if BackupDraft.isOnSetupToken(providerId: providerId, own: ownKey, credentials: wallet.credentials) {
            Section {
                Text("A group on a Claude setup token can’t have a backup. Backups work between API keys.")
                    .font(.caption)
                    .foregroundStyle(Theme.fog)
            } header: {
                ListHeader("Backup key (optional)")
            }
            .retroRow()
        } else {
            picker
            if let key { modelField(key) }
            if let key, BackupDraft.leavesDevice(from: providerId, to: key.providerId) {
                Section {
                    Toggle(isOn: $draft.leavesDevice) {
                        Text("When \(name(providerId)) doesn’t answer, prompts leave this device and go to \(name(key.providerId)). I want that.")
                            .font(.callout)
                            .foregroundStyle(Theme.bone)
                    }
                    .tint(Theme.violet)
                    .accessibilityIdentifier("groupEditor.backup.leavesDevice")
                }
                .retroRow(border: Theme.amber)
            }
        }
    }

    private var picker: some View {
        Section {
            Picker("Key", selection: selection) {
                Text("No backup").tag("")
                if isGone { Text("A key you have deleted").tag(draft.credentialId) }
                ForEach(keys, id: \.id) { key in
                    Text("\(key.label) · \(name(key.providerId))").tag(key.id)
                }
            }
            .accessibilityIdentifier("groupEditor.backup")
        } header: {
            ListHeader("Backup key (optional)")
        } footer: {
            ListFooter(isGone
                ? "The backup key is no longer in your wallet. Pick another one."
                : "Answers when the group’s own key is out of credit, over its limit or its provider is down. It costs what that key costs.")
        }
        .retroRow()
    }

    private func modelField(_ key: Credential) -> some View {
        let autoRouteModel = TranslationEngine.shared.autoRouteModel(for: key.providerId)
        let required = key.providerId != providerId && autoRouteModel == nil
        let hint = if required {
            "\(name(key.providerId)) needs to know which model to use."
        } else if key.providerId != providerId, let autoRouteModel {
            "Leave empty for \(autoRouteModel)."
        } else if key.providerId == providerId, let pinned = groupModel.trimmingCharacters(in: .whitespaces).nilIfEmpty {
            "Leave empty for \(pinned)."
        } else {
            "Leave empty for the model the app asks for."
        }
        return Section {
            TextField("Model", text: $draft.model)
                .font(.mono(15))
                .autocapitalization(.none)
                .disableAutocorrection(true)
                .accessibilityLabel(required ? "Backup model, required" : "Backup model, optional")
                .accessibilityIdentifier("groupEditor.backup.model")
        } header: {
            ListHeader(required ? "Backup model" : "Backup model (optional)")
        } footer: {
            ListFooter(hint)
        }
        .retroRow()
    }

    /// Another key starts afresh: its model and the confirmation were about the old one.
    private var selection: Binding<String> {
        Binding(
            // The group's own key isn't offered: picking it above clears it here.
            get: { key != nil || isGone ? draft.credentialId : "" },
            set: { new in
                var next = BackupDraft()
                next.credentialId = new
                draft = next
            }
        )
    }

    private func name(_ providerId: String) -> String { Provider.find(providerId)?.name ?? providerId }
}
