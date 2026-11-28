import SwiftUI

/// The Per session plan's schedule step (stripe.md, Per-session plan, Apps):
/// sessions a week, exactly that many weekdays, and a live quote from
/// GET /api/plans/session-quote once the days are chosen.
struct SessionScheduleStep: View {
    let plan: Plan
    @Binding var choice: SessionChoice
    /// Sign-up: "Today: £90 for 2 sessions this month". A schedule change or a
    /// switch starts on the 1st instead, so it says that.
    var startsNow = true

    @State private var quote: SessionQuote?
    @State private var quoteError: String?

    private let columns = Array(repeating: GridItem(.flexible(), spacing: JK.Space.s), count: 4)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Stepper(value: perWeek, in: 1...plan.weeklyLimit) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Sessions a week").font(.jkCallout.weight(.semibold)).foregroundStyle(JK.text)
                    Text("\(choice.perWeek) a week, up to \(plan.weeklyLimit)")
                        .font(.jkCaption).foregroundStyle(JK.textTertiary)
                }
            }
            Divider().overlay(JK.hairline)
            Text(dayPrompt).font(.jkCaption.weight(.semibold)).foregroundStyle(JK.textSecondary)
            LazyVGrid(columns: columns, alignment: .leading, spacing: JK.Space.s) {
                ForEach(Weekday.allCases, id: \.self) { day in
                    Chip(label: day.short, selected: choice.has(day)) { choice.toggle(day) }
                        .disabled(!choice.has(day) && choice.isComplete)
                }
            }
            if choice.isComplete {
                Divider().overlay(JK.hairline)
                quoteLines
            }
        }
        .jkCard(padding: 12)
        .task(id: choice) { await fetchQuote() }
    }

    private var perWeek: Binding<Int> {
        Binding(get: { choice.perWeek }, set: { choice.setPerWeek($0) })
    }

    private var dayPrompt: String {
        if choice.isComplete { return "Your days" }
        let n = choice.remaining
        return choice.picked.isEmpty
            ? (choice.perWeek == 1 ? "Choose 1 day" : "Choose \(choice.perWeek) days")
            : (n == 1 ? "Choose 1 more day" : "Choose \(n) more days")
    }

    /// The quote for the days on screen, not one for an earlier choice.
    private var current: SessionQuote? {
        guard let quote, quote.perWeek == choice.perWeek, quote.days == choice.days else { return nil }
        return quote
    }

    @ViewBuilder
    private var quoteLines: some View {
        if let q = current {
            VStack(alignment: .leading, spacing: 6) {
                if startsNow {
                    Text(SessionText.firstCharge(q, pounds: Fmt.pounds))
                        .font(.jkCallout.weight(.semibold)).foregroundStyle(JK.text)
                } else if let next = q.months.first {
                    Text("Starts on \(SessionText.firstOf(next.month))")
                        .font(.jkCallout.weight(.semibold)).foregroundStyle(JK.text)
                }
                ForEach(q.months, id: \.self) { m in
                    Text(SessionText.month(m, pounds: Fmt.pounds))
                        .font(.jkCaption).monospacedDigit().foregroundStyle(JK.textSecondary)
                }
                Text("Charged on the 1st for that month's sessions. A session you cancel in time can be rebooked that month.")
                    .font(.jkCaption).foregroundStyle(JK.textTertiary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else if let quoteError {
            Text(quoteError).font(.jkCaption).foregroundStyle(JK.textSecondary)
        } else {
            LoadingCard(text: "Working out your months…")
        }
    }

    private func fetchQuote() async {
        guard choice.isComplete else { return }
        // Debounce: a quick run of taps asks once. task(id:) cancels the sleep.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        quoteError = nil
        do {
            quote = try await SessionQuote.load(choice)
            quoteError = nil
        } catch {
            if !error.isCancellation { quoteError = error.readable }
        }
    }
}

extension SessionQuote {
    /// GET /api/plans/session-quote: the client's coach's price when signed in.
    @MainActor
    static func load(_ choice: SessionChoice) async throws -> SessionQuote {
        try await APIClient.shared.get("/api/plans/session-quote", query: [
            "perWeek": String(choice.perWeek),
            "days": choice.days.joined(separator: ","),
        ])
    }
}

extension APIError {
    /// 409 `checkout_required`: a switch to or from Per session and no saved
    /// card, so the client goes through Checkout instead.
    var isCheckoutRequired: Bool {
        if case .server(409, let message) = self { return message.contains("checkout_required") }
        return false
    }
}
