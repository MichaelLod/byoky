import SwiftUI

@main
struct ByokyApp: App {
    @StateObject private var wallet: WalletStore

    init() {
        // UI-test launch hooks; compiled out of release builds so no launch
        // argument can wipe or pre-fill a shipped wallet.
        #if DEBUG
        let args = CommandLine.arguments
        let isUITest = args.contains("-byokyUITest")
        let shouldReset = args.contains("-byokyResetOnLaunch")

        if shouldReset {
            WalletStore.shared.resetWallet()
        }

        // Test-only fast path: if a config file exists at
        // /tmp/byoky-ios-test-config.json with a `geminiKey` (or other
        // provider keys), auto-create the wallet + import the keys so the
        // XCUITest can skip the onboarding + add-credential form
        // interactions and go straight to the screens under test. A UI test
        // can pass the same JSON in the BYOKY_UITEST_CONFIG environment
        // variable instead.
        if isUITest {
            Self.autoSetupIfNeeded()
        }
        #endif

        _wallet = StateObject(wrappedValue: WalletStore.shared)
        Theme.applyAppearance()
    }

    #if DEBUG
    private static func autoSetupIfNeeded() {
        let configPath = "/tmp/byoky-ios-test-config.json"
        guard let data = ProcessInfo.processInfo.environment["BYOKY_UITEST_CONFIG"].map({ Data($0.utf8) })
                ?? FileManager.default.contents(atPath: configPath),
              let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }

        let w = WalletStore.shared
        if w.status == .uninitialized {
            let password = (config["password"] as? String) ?? "UITestDefault1234!"
            try? w.createPassword(password)

            if let geminiKey = config["geminiKey"] as? String, !geminiKey.isEmpty {
                try? w.addCredential(providerId: "gemini", label: "Google Gemini", apiKey: geminiKey)
            }
            if let anthropicKey = config["anthropicKey"] as? String, !anthropicKey.isEmpty {
                try? w.addCredential(providerId: "anthropic", label: "Anthropic", apiKey: anthropicKey)
            }
            if let openaiKey = config["openaiKey"] as? String, !openaiKey.isEmpty {
                try? w.addCredential(providerId: "openai", label: "OpenAI", apiKey: openaiKey)
            }
            // Any other keys: `keys: [{ "providerId", "label", "apiKey", "baseUrl", "setupToken" }]`.
            let keys = config["keys"] as? [[String: Any]] ?? []
            for key in keys {
                try? w.addCredential(
                    providerId: key["providerId"] as? String ?? "", label: key["label"] as? String ?? "",
                    apiKey: key["apiKey"] as? String ?? "",
                    baseUrl: key["baseUrl"] as? String
                )
            }
            // Groups, pinned to a key by its label: `groups: [{ "name", "providerId", "key", "model" }]`.
            for group in config["groups"] as? [[String: String]] ?? [] {
                _ = try? w.createGroup(
                    name: group["name"] ?? "", providerId: group["providerId"] ?? "",
                    credentialId: w.credentials.first { $0.label == group["key"] }?.id, model: group["model"]
                )
            }
            // Those with `"setupToken": true` become a Claude setup token as
            // 1.2.0 stored it, and the wallet is opened as after the update.
            let tokens = keys.filter { $0["setupToken"] as? Bool == true }.compactMap { $0["label"] as? String }
            if !tokens.isEmpty {
                let stored = w.credentials.map { tokens.contains($0.label) ? $0.retired : $0 }
                try? KeychainService.shared.saveCodable(key: "credentials", value: stored)
                w.lock()
                try? w.unlock(password: password)
            }
            // Apps already connected, as if each had connected in the
            // in-wallet browser: `connectedApps: ["https://…"]`, or with the
            // providers it asked for: `{ "origin", "providers" }`.
            for app in config["connectedApps"] as? [Any] ?? [] {
                let named = app as? [String: Any]
                guard let origin = app as? String ?? named?["origin"] as? String else { continue }
                let providers = named?["providers"] as? [String] ?? w.credentials.map(\.providerId)
                try? w.upsertSession(appOrigin: origin, providers: providers, requested: providers)
            }
        }
    }
    #endif

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(wallet)
                // The design is dark only.
                .preferredColorScheme(.dark)
                .tint(Theme.phosphor)
                // Tapping a .byoky backup in Files, AirDrop or Mail opens it
                // here; the import sheet appears once the wallet is unlocked.
                .onOpenURL { url in
                    guard url.isFileURL else { return }
                    wallet.receiveBackupFile(at: url)
                }
        }
    }
}
