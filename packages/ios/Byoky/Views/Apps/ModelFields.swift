import SwiftUI

/// The part of a form that names a model: typed, or picked from the models
/// `offeringModels` found. Shared by the group editor and the form that gives
/// an app its own key and model.
struct ModelFields: View {
    let title: String
    /// An example; empty for none.
    let placeholder: String
    let offered: [OfferedModel]
    /// What it says while no model is named.
    let emptyHint: String?
    /// The fields' accessibility identifiers start with it.
    let identifier: String
    @Binding var model: String

    @State private var modelInfo: String?

    /// A provider can list hundreds; typing finds the rest.
    private static let shownModels = 50

    private var matching: [OfferedModel] { OfferedModel.matching(model, in: offered) }

    var body: some View {
        Section {
            TextField(placeholder, text: $model)
                .font(.mono(15))
                .autocapitalization(.none)
                .disableAutocorrection(true)
                .onChange(of: model, initial: true) { _, new in modelInfo = Self.info(on: new) }
                .accessibilityLabel(title)
                .accessibilityIdentifier("\(identifier).model")

            ForEach(matching.prefix(Self.shownModels), id: \.id) { entry in
                Button {
                    model = entry.id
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
                .accessibilityIdentifier("\(identifier).offered.\(entry.id)")
            }
            if matching.count > Self.shownModels {
                Text("\(matching.count - Self.shownModels) more. Type part of a name to find them.")
                    .font(.caption)
                    .foregroundStyle(Theme.fog)
            }
        } header: {
            ListHeader(title)
        } footer: {
            ListFooter {
                if let modelInfo {
                    Text(modelInfo).font(.mono(11, relativeTo: .caption))
                } else if !model.trimmingCharacters(in: .whitespaces).isEmpty {
                    Text("Byoky doesn’t know this model yet, so it can’t tell whether it supports tools or images. You can use it anyway.")
                } else if let emptyHint {
                    Text(emptyHint)
                }
            }
        }
        .retroRow()
    }

    /// Look up the chosen model in the registry and produce a one-line
    /// capability summary for the footer. Nil when the model isn't in the
    /// registry — that's fine, the user can still type custom names.
    private static func info(on typed: String) -> String? {
        // Saving trims it too.
        let modelId = typed.trimmingCharacters(in: .whitespaces)
        guard let json = TranslationEngine.shared.describeModel(modelId),
              let data = json.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let caps = parsed["capabilities"] as? [String: Any] else { return nil }
        var bits: [String] = []
        if caps["tools"] as? Bool == true { bits.append("tools") }
        if caps["vision"] as? Bool == true { bits.append("vision") }
        if caps["structuredOutput"] as? Bool == true { bits.append("JSON schema") }
        if caps["reasoning"] as? Bool == true { bits.append("reasoning") }
        let context = parsed["contextWindow"] as? Int ?? 0
        let display = parsed["displayName"] as? String ?? modelId
        let contextK = context >= 1000 ? "\(context / 1000)K" : "\(context)"
        return "\(display): \(contextK) ctx · " + bits.joined(separator: " · ")
    }
}

extension View {
    /// Keep in `models` what the provider lists for the key `keyId`, or its
    /// first; until that is there, and without it, Byoky's own list.
    func offeringModels(of providerId: String, keyId: String?, in models: Binding<[OfferedModel]>) -> some View {
        modifier(OfferingModels(providerId: providerId, keyId: keyId, models: models))
    }
}

private struct OfferingModels: ViewModifier {
    @EnvironmentObject var wallet: WalletStore
    let providerId: String
    let keyId: String?
    @Binding var models: [OfferedModel]

    func body(content: Content) -> some View {
        content.task(id: "\(providerId) \(keyId ?? "")") {
            models = OfferedModel.decode(TranslationEngine.shared.getModelsForProvider(providerId))
            let listed = await KeyModels.shared.list(providerId: providerId, pin: keyId, wallet: wallet)
            if let listed, !Task.isCancelled { models = listed }
        }
    }
}
