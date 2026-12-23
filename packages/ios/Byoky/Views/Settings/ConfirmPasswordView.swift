import SwiftUI

/// A change in Settings that takes the master password first.
enum PasswordRequest: Identifiable {
    case lockLater(AutoLockTime)
    case biometrics(BiometricStatus.Kind)

    var id: String {
        switch self {
        case .lockLater(let time): return "lockLater.\(time.rawValue)"
        case .biometrics: return "biometrics"
        }
    }

    var title: String {
        switch self {
        case .lockLater: return "Lock Later"
        case .biometrics(let kind): return kind.rawValue
        }
    }

    var explanation: String {
        switch self {
        case .lockLater(let time):
            return "Byoky will stay unlocked for \(time.label) without being used. Anyone holding this device can use it until then."
        case .biometrics(let kind):
            return "The password you use to unlock Byoky. After this, \(kind.rawValue) can unlock it too. Keep your password: Byoky still asks for it every two weeks, and nobody can reset it."
        }
    }

    var action: String {
        switch self {
        case .lockLater: return "Save"
        case .biometrics: return "Turn On"
        }
    }
}

/// Asks for the master password, then makes the change. Stays open with the
/// reason when the change was refused.
struct ConfirmPasswordView: View {
    @Environment(\.dismiss) private var dismiss
    let request: PasswordRequest
    let confirm: (PasswordRequest, String) async throws -> Void

    @State private var password = ""
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    SecureField("Wallet password", text: $password)
                        .font(.mono(15))
                        .textContentType(.password)
                        .submitLabel(.done)
                        .onSubmit(submit)
                        .accessibilityIdentifier("confirmPassword.password")
                } header: {
                    ListHeader("Confirm it's you")
                } footer: {
                    ListFooter(request.explanation)
                }
                .retroRow()

                if let error {
                    Section {
                        Text(error)
                            .foregroundStyle(Theme.alarm)
                            .accessibilityIdentifier("confirmPassword.error")
                    }
                    .retroRow(border: Theme.alarm)
                }
            }
            .retroList()
            .retroNavigationTitle(request.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(working)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(request.action, action: submit)
                        .disabled(password.isEmpty || working)
                        .accessibilityIdentifier("confirmPassword.submit")
                }
            }
        }
        .interactiveDismissDisabled(working)
    }

    private func submit() {
        guard !password.isEmpty, !working else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                try await confirm(request, password)
                dismiss()
            } catch {
                password = ""
                if case WalletError.wrongPassword = error {
                    self.error = "Wrong wallet password"
                } else {
                    self.error = error.localizedDescription
                }
            }
        }
    }
}
