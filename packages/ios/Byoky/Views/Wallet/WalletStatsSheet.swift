import SwiftUI

enum WalletStatsRange: String, CaseIterable {
    case day = "24h"
    case week = "7d"
    case month = "30d"
    case all = "All"

    /// What VoiceOver reads for the range ("24h" alone is read as letters).
    var spokenName: String {
        switch self {
        case .day: return "Last 24 hours"
        case .week: return "Last 7 days"
        case .month: return "Last 30 days"
        case .all: return "All time"
        }
    }

    var interval: TimeInterval? {
        switch self {
        case .day: return 86400
        case .week: return 604800
        case .month: return 2592000
        case .all: return nil
        }
    }
}

struct WalletStatsSheet: View {
    @EnvironmentObject var wallet: WalletStore
    @Environment(\.dismiss) private var dismiss
    let target: WalletStatsTarget

    var body: some View {
        SwiftUI.Group {
            switch target {
            case .credential(let id):
                if let cred = wallet.credentials.first(where: { $0.id == id }) {
                    CredentialStatsView(credential: cred)
                } else {
                    missing
                }
            }
        }
        .background(ScreenBackground())
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { dismiss() }
            }
        }
    }

    private var missing: some View {
        VStack {
            PromptLine("No data")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct CredentialStatsView: View {
    @EnvironmentObject var wallet: WalletStore
    let credential: Credential
    @State private var range: WalletStatsRange = .week
    @Environment(\.dynamicTypeSize) private var typeSize

    private var provider: Provider? { Provider.find(credential.providerId) }

    private var logs: [RequestLog] {
        let all = wallet.requestLogs.filter { $0.servedProviderId == credential.providerId && $0.statusCode < 400 }
        guard let interval = range.interval else { return all }
        let cutoff = Date().addingTimeInterval(-interval)
        return all.filter { $0.timestamp > cutoff }
    }

    /// Also requests of this key that another provider's backup answered.
    private var backups: [BackupUse] {
        let cutoff = range.interval.map { Date().addingTimeInterval(-$0) }
        let all = wallet.requestLogs.filter { $0.statusCode < 400 && (cutoff == nil || $0.timestamp > cutoff!) }
        return BackupUse.from(all, for: credential, credentials: wallet.credentials)
    }

    private var totalInput: Int { logs.reduce(0) { $0 + ($1.inputTokens ?? 0) } }
    private var totalOutput: Int { logs.reduce(0) { $0 + ($1.outputTokens ?? 0) } }

    private var byModel: [ModelUsage] { ModelUsage.from(logs) }

    private var byApp: [(origin: String, total: Int, requests: Int, cost: CostSum)] {
        Dictionary(grouping: logs, by: \.appOrigin).map { origin, entries in
            (origin: origin, total: entries.reduce(0) { $0 + ($1.inputTokens ?? 0) + ($1.outputTokens ?? 0) },
             requests: entries.count, cost: CostSum(entries))
        }
        .sorted { $0.total > $1.total }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header

                rangePicker

                totalsRow

                if logs.isEmpty {
                    emptySection
                }

                if let cost = CostSum(logs).text {
                    CostCard(amount: cost, note: CostSum(logs).note(provider: provider?.name ?? credential.providerId))
                }

                if !backups.isEmpty {
                    section("Backup") {
                        ForEach(backups) { BackupRow(use: $0) }
                    }
                }

                if !byModel.isEmpty {
                    section("By Model") {
                        ForEach(byModel, id: \.model) { row in
                            StatRow(
                                title: row.model,
                                subtitle: ["\(row.requests) request\(row.requests == 1 ? "" : "s")", row.askedForText]
                                    .compactMap { $0 }.joined(separator: " · "),
                                trailing: formatTokenCount(row.tokens) + " tokens",
                                cost: row.cost.text,
                                monospace: true
                            )
                        }
                    }
                }

                if !byApp.isEmpty {
                    section("By App") {
                        ForEach(byApp, id: \.origin) { row in
                            StatRow(
                                title: hostname(row.origin),
                                subtitle: "\(row.requests) request\(row.requests == 1 ? "" : "s")",
                                trailing: formatTokenCount(row.total) + " tokens",
                                cost: row.cost.text,
                                monospace: true
                            )
                        }
                    }
                }
            }
            .padding()
        }
        .retroNavigationTitle(credential.label)
    }

    private var header: some View {
        HStack(spacing: 12) {
            ProviderTile(providerId: credential.providerId, size: 36)
            VStack(alignment: .leading, spacing: 3) {
                Text(provider?.name ?? credential.providerId)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.bone)
                Text("Shared across all credentials of this provider")
                    .font(.caption)
                    .foregroundStyle(Theme.fog)
            }
        }
    }

    private var rangePicker: some View {
        HStack(spacing: 0) {
            ForEach(WalletStatsRange.allCases, id: \.self) { r in
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { range = r }
                } label: {
                    Text(r.rawValue)
                        .uppercaseDisplay()
                        .font(.mono(13, weight: .medium, relativeTo: .subheadline))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(range == r ? Theme.violet : Color.clear)
                        .foregroundStyle(range == r ? .white : Theme.fog)
                }
                .accessibilityLabel(r.spokenName)
                .accessibilityAddTraits(range == r ? .isSelected : [])
                .accessibilityIdentifier("walletStats.range.\(r.rawValue)")
            }
        }
        .background(Theme.void)
        .overlay(Rectangle().strokeBorder(Theme.seamStrong, lineWidth: 1))
    }

    /// Three cards side by side; stacked at accessibility text sizes.
    private var totalsRow: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            StatCard(value: "\(logs.count)", label: "Requests")
            StatCard(value: formatTokenCount(totalInput), label: "Input", spoken: "input tokens")
            StatCard(value: formatTokenCount(totalOutput), label: "Output", spoken: "output tokens")
        }
    }

    private var emptySection: some View {
        Text("No usage in this period.")
            .font(.callout)
            .foregroundStyle(Theme.fog)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.vertical, 8)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(title)
            content()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .retroCard()
    }

    private func hostname(_ origin: String) -> String {
        URL(string: origin)?.host ?? origin
    }
}

private struct StatCard: View {
    let value: String
    let label: String
    var spoken: String?

    var body: some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.mono(20, weight: .medium, relativeTo: .title3))
                .foregroundStyle(Theme.bone)
            Text(label)
                .uppercaseDisplay()
                .font(.mono(10, relativeTo: .caption2))
                .tracking(1)
                .foregroundStyle(Theme.dim)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
        .retroCard()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(value) \(spoken ?? label.lowercased())")
    }
}

/// The estimate for everything shown, and what an estimate is. The amount
/// goes under its caption when both don't fit on a line.
private struct CostCard: View {
    let amount: String
    let note: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    SectionLabel("Estimated cost")
                    Spacer(minLength: 12)
                    value
                }
                VStack(alignment: .leading, spacing: 4) {
                    SectionLabel("Estimated cost")
                    value
                }
            }
            Text(note)
                .font(.caption)
                .foregroundStyle(Theme.fog)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .retroCard()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("walletStats.cost")
    }

    private var value: some View {
        Text(amount)
            .font(.mono(18, weight: .medium, relativeTo: .title3))
            .foregroundStyle(Theme.bone)
    }
}

/// How often a backup answered and why; the whole sentence, whatever the text size.
private struct BackupRow: View {
    let use: BackupUse

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(use.text)
                .font(.callout)
                .foregroundStyle(Theme.bone)
                .fixedSize(horizontal: false, vertical: true)
            Text("\(use.requests) request\(use.requests == 1 ? "" : "s"), last \(use.latest.formatted(date: .abbreviated, time: .shortened))")
                .font(.mono(11, relativeTo: .caption2))
                .foregroundStyle(Theme.dim)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

private struct StatRow: View {
    let title: String
    var subtitle: String? = nil
    let trailing: String
    /// Its estimated cost, under the tokens.
    var cost: String?
    var monospace: Bool = false
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Side by side; the amounts under the name at accessibility text sizes,
    /// where they would leave each other no room.
    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(monospace ? .mono(12, relativeTo: .caption) : .callout)
                    .foregroundStyle(Theme.bone)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let subtitle {
                    Text(subtitle)
                        .font(.mono(11, relativeTo: .caption2))
                        .foregroundStyle(Theme.dim)
                }
            }
            if !typeSize.isAccessibilitySize { Spacer() }
            VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
                Text(trailing)
                    .font(.mono(13, relativeTo: .callout))
                    .foregroundStyle(Theme.bone)
                if let cost {
                    Text(cost)
                        .font(.mono(11, relativeTo: .caption2))
                        .foregroundStyle(Theme.fog)
                }
            }
            .layoutPriority(1)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}
