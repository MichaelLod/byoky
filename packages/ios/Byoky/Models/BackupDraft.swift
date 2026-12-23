import Foundation

/// What the group editor holds of a backup. The same rules and texts as the
/// extension's `BackupFields.tsx`.
struct BackupDraft: Equatable {
    /// The backup key's id; empty for none.
    var credentialId = ""
    var model = ""
    /// The user has read that a local group's prompts will leave the device.
    var leavesDevice = false

    enum Result: Equatable {
        /// What to save; nil for no backup.
        case backup(GroupBackup?)
        /// It can't be saved yet.
        case missingModel
        case missingConfirmation
    }

    init() {}

    init(group: Group?, credentials: [Credential]) {
        guard let group, let backup = group.backup else { return }
        credentialId = backup.credentialId
            ?? credentials.first { $0.providerId == backup.providerId && $0.authMethod == .apiKey }?.id ?? ""
        model = backup.model ?? ""
        // Confirmed when it was saved, but only for a group that was local then.
        leavesDevice = Self.leavesDevice(from: group.providerId, to: backup.providerId)
    }

    /// Why the draft can't be saved for a group on `providerId`, or what to save.
    func read(providerId: String, group: Group?, credentials: [Credential],
              autoRouteModel: (String) -> String?) -> Result {
        guard !credentialId.isEmpty else { return .backup(nil) }
        // Deleted meanwhile: kept as it was until the user picks another.
        guard let key = credentials.first(where: { $0.id == credentialId }) else { return .backup(group?.backup) }
        let model = self.model.trimmingCharacters(in: .whitespaces).nilIfEmpty
        if model == nil, Self.needsModel(key.providerId, for: providerId, autoRouteModel: autoRouteModel) { return .missingModel }
        if Self.leavesDevice(from: providerId, to: key.providerId), !leavesDevice { return .missingConfirmation }
        return .backup(GroupBackup(providerId: key.providerId, credentialId: key.id, model: model))
    }

    /// Another provider has to be told which model to use, unless routing knows one for it.
    static func needsModel(_ backupProvider: String, for providerId: String, autoRouteModel: (String) -> String?) -> Bool {
        backupProvider != providerId && autoRouteModel(backupProvider) == nil
    }

    /// Whether prompts meant for the user's own machine would go to a provider.
    static func leavesDevice(from providerId: String, to backupProvider: String) -> Bool {
        Provider.isLocal(providerId) && !Provider.isLocal(backupProvider)
    }

    /// Keys that can be the backup of a group on `providerId` that uses the
    /// key `own`. The same provider's first: their answers are the most alike.
    static func choices(providerId: String, own: String, credentials: [Credential]) -> [Credential] {
        let keys = credentials.filter { $0.authMethod == .apiKey && $0.id != own }
        return keys.filter { $0.providerId == providerId } + keys.filter { $0.providerId != providerId }
    }

    /// Whether the group's own key is a Claude setup token, which takes no backup.
    static func isOnSetupToken(providerId: String, own: String, credentials: [Credential]) -> Bool {
        let keys = credentials.filter { $0.providerId == providerId }
        return (keys.first { $0.id == own } ?? keys.first)?.authMethod == .oauth
    }

    /// A group's backup in one line, also when its key is gone.
    static func line(_ backup: GroupBackup, credentials: [Credential]) -> String {
        let key = backup.credentialId.map { id in credentials.first { $0.id == id } }
            ?? credentials.first { $0.providerId == backup.providerId }
        guard let key else { return "Backup: its key is no longer in your wallet" }
        return "Backup: \(key.label) (\(backup.model ?? Provider.find(key.providerId)?.name ?? key.providerId))"
    }
}
