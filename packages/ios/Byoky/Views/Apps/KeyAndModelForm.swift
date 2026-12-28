import SwiftUI

/// Gives an app a key and model of its own, in a group with its name
/// (`WalletStore.answerWithKey`). The same fields, texts and rules as the
/// extension's `AnswerForm` in `ConnectedApps.tsx`.
struct KeyAndModelForm: View {
    @EnvironmentObject var wallet: WalletStore
    let session: Session
    let onSaved: () -> Void

    @State private var draft = AppAnswerDraft()
    @State private var offeredModels: [OfferedModel] = []
    @State private var error: String?
    @State private var warning: CapabilityWarning?

    private var key: Credential? { wallet.credentials.keys.first { $0.id == draft.credentialId } }
    private var model: String? { draft.model.trimmingCharacters(in: .whitespaces).nilIfEmpty }

    private var isMissingModel: Bool {
        guard let key, model == nil else { return false }
        return AppAnswer.needsModel(
            key.providerId, asked: session.asked,
            sameFamily: { TranslationEngine.shared.sameFamily(srcProviderId: $0, dstProviderId: $1) },
            autoRouteModel: { TranslationEngine.shared.autoRouteModel(for: $0) }
        )
    }

    private var backupNote: String? {
        let own = AppAnswer.ownGroup(of: session.appOrigin, groups: wallet.groups, appGroups: wallet.appGroups)
        return key.flatMap { AppAnswer.backupNote(own: own, key: $0, credentials: wallet.credentials) }
    }

    /// Another key starts afresh: the model was the old one's.
    private var pickedKey: Binding<String> {
        Binding(get: { draft.credentialId }, set: { new in
            draft.credentialId = new
            draft.model = ""
        })
    }

    var body: some View {
        List {
            Section {
                Picker("Key", selection: pickedKey) {
                    ForEach(wallet.credentials.keys, id: \.id) { key in
                        Text("\(key.label) · \(Provider.find(key.providerId)?.name ?? key.providerId)").tag(key.id)
                    }
                }
                .accessibilityIdentifier("appAnswer.key")
            } header: {
                ListHeader(session.displayHost)
            }
            .retroRow()

            ModelFields(
                title: "Model",
                placeholder: offeredModels.first.map { "e.g. \($0.id)" } ?? "",
                offered: offeredModels,
                emptyHint: isMissingModel ? AppAnswer.missingModel : nil,
                identifier: "appAnswer",
                model: $draft.model
            )

            if let backupNote {
                Section {
                    Text(backupNote)
                        .font(.callout)
                        .foregroundStyle(Theme.fog)
                }
                .retroRow()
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
        .retroNavigationTitle("Key and model")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    warning = key.flatMap { wallet.capabilityWarning(for: session, on: model, in: $0.label) }
                    if warning == nil { save() }
                }
                .disabled(key == nil || isMissingModel)
                .accessibilityIdentifier("appAnswer.save")
            }
        }
        .onAppear {
            draft = AppAnswerDraft(group: wallet.groupForOrigin(session.appOrigin), credentials: wallet.credentials)
        }
        .offeringModels(of: key?.providerId ?? "", keyId: key?.id, in: $offeredModels)
        .alert(
            warning?.title ?? "",
            isPresented: Binding(get: { warning != nil }, set: { if !$0 { warning = nil } }),
            presenting: warning
        ) { warning in
            Button("Move anyway", role: warning.isUnknownModel ? nil : .destructive) { save() }
            Button("Cancel", role: .cancel) {}
        } message: { warning in
            Text(warning.message)
        }
    }

    private func save() {
        do {
            try wallet.answerWithKey(origin: session.appOrigin, credentialId: draft.credentialId, model: model)
            onSaved()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
