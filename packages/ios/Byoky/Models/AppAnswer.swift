import Foundation

/// What choosing a key and a model for an app does to its group. The same
/// rules and texts as the extension's `app-answer.ts` and `AnswerFields.tsx`:
/// the wallet applies them, and the form shows them before the user saves.
enum AppAnswer {
    static let missingModel = "Choose a model: this provider has no default one."

    /// An app's name for its group: its address without the scheme.
    static func name(of origin: String) -> String {
        String((origin.range(of: "://").map { origin[$0.upperBound...] } ?? origin[...]).prefix(180))
    }

    /// The group an app has to itself, named after it: the one such a choice
    /// changes instead of making another.
    static func ownGroup(of origin: String, groups: [Group], appGroups: AppGroups) -> Group? {
        guard let id = appGroups[origin], id != defaultGroupId,
              appGroups.allSatisfy({ $0.key == origin || $0.value != id }) else { return nil }
        return groups.first {
            $0.id == id && $0.name.replacingOccurrences(of: " [0-9]+$", with: "", options: .regularExpression) == name(of: origin)
        }
    }

    /// `name`, with a number when a group has it already.
    static func freeName(_ name: String, among groups: [Group]) -> String {
        let taken = Set(groups.map { $0.name.lowercased() })
        var free = name
        var number = 2
        while taken.contains(free.lowercased()) {
            free = "\(name) \(number)"
            number += 1
        }
        return free
    }

    /// Whether `group`'s backup would send elsewhere what `key` keeps on the
    /// user's own machine. They agreed to that for another provider at most.
    static func backupLeavesDevice(_ group: Group, for key: Credential) -> Bool {
        guard let backup = group.backup else { return false }
        return group.providerId != key.providerId && BackupDraft.leavesDevice(from: key.providerId, to: backup.providerId)
    }

    /// The backup `group` still has once `key` answers for it.
    static func keptBackup(of group: Group, for key: Credential) -> GroupBackup? {
        // A key can't step in for itself.
        guard var backup = group.backup, backup.credentialId != key.id, !backupLeavesDevice(group, for: key) else { return nil }
        // One without a model used the group's, which is another provider's now.
        if backup.model == nil, backup.providerId == group.providerId, key.providerId != group.providerId { backup.model = group.model }
        return backup
    }

    /// What steps in when `key` can't answer, which may cost money or send
    /// prompts elsewhere, or why nothing does any more; nil without a backup.
    /// `own`: the group the choice would change.
    static func backupNote(own: Group?, key: Credential, credentials: [Credential]) -> String? {
        guard let own, let backup = own.backup else { return nil }
        if let kept = keptBackup(of: own, for: key) { return BackupDraft.line(kept, credentials: credentials) }
        guard backupLeavesDevice(own, for: key) else { return nil }
        let name = BackupDraft.name(of: backup, credentials: credentials).map { ", \($0)," } ?? ""
        return "Its backup\(name) is removed, so that prompts stay on this device."
    }

    /// Whether an app that asked for `asked` has to be told which model of
    /// `providerId` to use: it speaks another family's language, and routing
    /// knows no model for this one.
    static func needsModel(_ providerId: String, asked: [String], sameFamily: (String, String) -> Bool, autoRouteModel: (String) -> String?) -> Bool {
        asked.contains { $0 != providerId && !sameFamily($0, providerId) } && autoRouteModel(providerId) == nil
    }
}

/// The key and model the form holds.
struct AppAnswerDraft: Equatable {
    var credentialId = ""
    var model = ""

    init() {}

    /// What the app's `group` has now; the first key for one that has none.
    init(group: Group?, credentials: [Credential]) {
        let keys = credentials.keys
        let own = keys.filter { $0.providerId == group?.providerId }
        if let key = own.first(where: { $0.id == group?.credentialId }) ?? own.first {
            credentialId = key.id
            model = group?.model ?? ""
        } else {
            credentialId = keys.first?.id ?? ""
        }
    }
}
