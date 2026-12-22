import Foundation

/// A model the group editor offers.
struct OfferedModel: Equatable, Sendable {
    let id: String
    let displayName: String

    /// From core's `[{id, displayName}]`; empty when it isn't that.
    static func decode(_ json: String) -> [OfferedModel] {
        let entries = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [[String: Any]] ?? []
        return entries.compactMap { entry in
            guard let id = entry["id"] as? String, let displayName = entry["displayName"] as? String else { return nil }
            return OfferedModel(id: id, displayName: displayName)
        }
    }

    /// Those with `typed` in their id or name. All of them while nothing is
    /// typed, once a model is picked, or when none fits.
    static func matching(_ typed: String, in models: [OfferedModel]) -> [OfferedModel] {
        let query = typed.trimmingCharacters(in: .whitespaces).lowercased()
        if query.isEmpty || models.contains(where: { $0.id.lowercased() == query }) { return models }
        let found = models.filter { $0.id.lowercased().contains(query) || $0.displayName.lowercased().contains(query) }
        return found.isEmpty ? models : found
    }
}

/// The chat models a provider lists for the user's key, for the group
/// editor. Asked straight from the provider, by the wallet itself: not
/// logged, not counted, and no use of the key. Kept in memory for ten
/// minutes, never stored. The extension does the same (`listKeyModels` in
/// background.ts).
@MainActor
final class KeyModels {
    static let shared = KeyModels()

    private static let keptFor: TimeInterval = 10 * 60

    private let upstream: ProxyURLSession
    private let wait: Duration
    private let now: () -> Date
    private var lists: [String: (at: Date, models: [OfferedModel])] = [:]

    init(upstream: ProxyURLSession = .shared, wait: Duration = .seconds(5), now: @escaping () -> Date = Date.init) {
        self.upstream = upstream
        self.wait = wait
        self.now = now
    }

    /// The list for the pinned key, or else for the provider's first, which
    /// is the one a group without a pin uses. Nil when there is none (no
    /// key, wallet locked, refused, or no answer in time); the editor then
    /// shows Byoky's own.
    func list(providerId: String, pin: String?, wallet: WalletStore) async -> [OfferedModel]? {
        guard let provider = Provider.find(providerId),
              let credential = wallet.credentials.first(where: { $0.providerId == providerId && (pin == nil || $0.id == pin) }) else { return nil }
        let listKey = "\(credential.id) \(credential.baseUrl ?? "")"
        if let kept = lists[listKey], now().timeIntervalSince(kept.at) < Self.keptFor { return kept.models }

        guard let request = request(to: provider, with: credential, wallet: wallet) else { return nil }
        guard let body = await answer(to: request) else { return nil }
        // A long list (OpenRouter's) takes a moment to parse.
        let json = await Task.detached {
            TranslationEngine.shared.parseModelList(providerId, body: String(decoding: body, as: UTF8.self))
        }.value
        let models = json.map(OfferedModel.decode) ?? []
        guard !models.isEmpty else { return nil }
        lists[listKey] = (now(), models)
        return models
    }

    private func request(to provider: Provider, with credential: Credential, wallet: WalletStore) -> URLRequest? {
        guard let json = TranslationEngine.shared.modelListRequest(provider.id),
              let ask = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any],
              let path = ask["path"] as? String else { return nil }
        let listed = provider.baseUrl + path
        let rebased = Provider.rebasedOntoCredential(listed, for: provider.id, credentialBaseUrl: credential.baseUrl)
        // The key goes to its provider's host, or its own server, only.
        guard let url = Provider.validateUrl(rebased ?? listed, for: provider.id, credentialBaseUrl: credential.baseUrl),
              let apiKey = try? wallet.decryptKey(for: credential) else { return nil }
        var request = URLRequest(url: url)
        for (name, value) in ask["headers"] as? [String: String] ?? [:] { request.setValue(value, forHTTPHeaderField: name) }
        Credential.applyAuth(to: &request, providerId: provider.id, authMethod: credential.authMethod, apiKey: apiKey)
        return request
    }

    /// The body of a 200 that is complete within `wait`.
    private func answer(to request: URLRequest) async -> Data? {
        let upstream = upstream
        let wait = wait
        return await withTaskGroup(of: Data?.self) { group in
            group.addTask {
                guard let (data, response) = try? await upstream.data(for: request),
                      (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
                return data
            }
            group.addTask {
                try? await Task.sleep(for: wait)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}
