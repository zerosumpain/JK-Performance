import Foundation

// Stripe payments (docs/design/stripe.md, "API" and "Apps"). Foundation-only,
// so the Linux decoder check covers it.

/// GET /api/payments?platform=ios.
struct PaymentsStatus: Codable, Equatable {
    var enabled: Bool
    /// `stripe`, or null while payments are off.
    var provider: String?
    /// False on iOS when the server hides purchasing (`IOS_PURCHASE=off`).
    var canPurchase: Bool

    /// What an older server (no /api/payments) means: the testing picker.
    static let off = PaymentsStatus(enabled: false, provider: nil, canPurchase: false)
}

/// `month` | `year`, as the API spells a billing interval.
enum BillingInterval: String, Codable, CaseIterable, Hashable {
    case month, year

    var label: String { self == .month ? "Monthly" : "Annual" }
    /// "/ month", after a price.
    var per: String { self == .month ? "/ month" : "/ year" }

    func pence(_ plan: Plan) -> Int { self == .month ? plan.monthlyPence : plan.annualPence }
}

/// POST /api/me/checkout.
/// The Per session plan adds `perWeek` and `days`; nil fields are left out.
struct CheckoutInput: Encodable {
    var plan: String
    var interval: BillingInterval
    var perWeek: Int?
    var days: [String]?
    var platform = "ios"
}

/// POST /api/me/subscription: switch plan or interval, `plan: "none"` cancels
/// at period end, the current plan and interval while cancelling resumes.
/// The Per session plan sends `perWeek` and `days` instead of an interval.
struct SubscriptionInput: Encodable {
    var plan: String
    var interval: BillingInterval?
    var perWeek: Int?
    var days: [String]?
    /// Sent on a switch, so the server can refuse it where purchasing is off.
    var platform: String?
}

/// POST /api/me/membership (payments off): the Per session plan carries its schedule.
struct MembershipInput: Encodable {
    var plan: String
    var perWeek: Int?
    var days: [String]?
}

/// POST /api/me/billing-portal.
struct PlatformInput: Encodable {
    var platform = "ios"
}

/// Checkout or Customer Portal: the Stripe page to open in the in-app browser.
struct PaymentLink: Codable, Equatable {
    var url: String

    /// Only an https page is ever opened.
    var httpsURL: URL? {
        guard let u = URL(string: url), u.scheme == "https" else { return nil }
        return u
    }
}

/// The server's done and cancelled pages send `jkperformance://billing?status=…`.
enum BillingReturn: String, Equatable {
    case success, cancelled

    /// nil for any other link (the Apple sign-in `auth` return, say).
    init?(url: URL) {
        guard url.scheme == "jkperformance", url.host == "billing" else { return nil }
        let status = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "status" }?.value
        self = status == "success" ? .success : .cancelled
    }
}

/// Which Membership screen to show (stripe.md, Apps, states 2–6).
enum MembershipStage: Equatable {
    /// Payments off: the free testing picker.
    case testing
    /// No live subscription: choose a plan and subscribe.
    case join
    /// A live subscription: switch, cancel or keep, manage billing.
    case subscribed
    /// Purchasing hidden on iOS: the current plan and "Manage billing" only.
    case manageOnly
    /// Purchasing hidden and no plan: "Ask JK how to join", no price, no link.
    case askJK

    static func of(_ payments: PaymentsStatus, _ membership: Membership?) -> MembershipStage {
        guard payments.enabled else { return .testing }
        let live = membership?.subscription?.isLive == true
        if payments.canPurchase { return live ? .subscribed : .join }
        return live || membership?.isActive == true ? .manageOnly : .askJK
    }
}

extension Membership {
    /// What a confirmed payment changes: polled for after Checkout.
    var billingSignature: String {
        [plan, subscription?.status ?? "-", subscription?.interval ?? "-"].joined(separator: "|")
    }

    /// The subscription that is still billing, if any.
    var liveSubscription: Subscription? { subscription?.isLive == true ? subscription : nil }
}

/// POST /api/me/subscription answers `{me}` (stripe.md, API). Read either the
/// wrapped `{"me": Me}` or a bare `Me` like POST /api/me/membership, so the app
/// works with both readings of the contract.
struct MeReply: Decodable {
    let me: Me

    private enum Keys: String, CodingKey { case me }

    init(from decoder: Decoder) throws {
        if let c = try? decoder.container(keyedBy: Keys.self), c.contains(.me) {
            me = try c.decode(Me.self, forKey: .me)
        } else {
            me = try Me(from: decoder)
        }
    }
}

// MARK: - Per session plan (stripe.md, "Per-session plan")

/// The API's weekday codes, Monday first.
enum Weekday: String, Codable, CaseIterable, Hashable {
    case mon, tue, wed, thu, fri, sat, sun

    /// "Mon".
    var short: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }

    private var order: Int { Weekday.allCases.firstIndex(of: self) ?? 0 }

    /// Codes in week order; unknown codes are dropped.
    static func sorted(_ codes: [String]) -> [Weekday] {
        codes.compactMap(Weekday.init(rawValue:)).sorted { $0.order < $1.order }
    }
}

/// One calendar month's sessions and what they cost.
struct SessionMonth: Codable, Equatable, Hashable {
    /// "YYYY-MM".
    var month: String
    var sessions: Int
    var pence: Int
}

/// `membership.sessionPlan`.
struct SessionPlan: Codable, Equatable {
    struct Pending: Codable, Equatable {
        var perWeek: Int
        var days: [String]
        /// "YYYY-MM-DD", the 1st the change applies from.
        var from: String
    }

    var perWeek: Int
    var days: [String]
    var sessionPence: Int
    var thisMonth: SessionMonth?
    /// Already reflects `pending`.
    var nextMonth: SessionMonth?
    var pending: Pending?
}

/// GET /api/plans/session-quote?perWeek=…&days=…
struct SessionQuote: Codable, Equatable {
    /// The part-month charged at sign-up, from today to the month end.
    struct First: Codable, Equatable {
        var from: String
        var to: String
        var sessions: Int
        var pence: Int
    }

    var perWeek: Int
    var days: [String]
    var sessionPence: Int
    var first: First
    /// The next three whole months.
    var months: [SessionMonth]
}

/// `membership.switch`: a change between a monthly plan and Per session that
/// starts on the 1st (stripe.md, Per session: as built).
struct PlanSwitch: Codable, Equatable {
    var plan: String
    var planName: String?
    /// `month` | `year`
    var interval: String?
    /// "YYYY-MM-DD", the 1st it starts.
    var from: String
    /// To Per session only.
    var perWeek: Int?
    var days: [String]?

    var displayName: String { planName ?? Fmt.planName(plan) }
}

/// The wording of the Per session plan. Money goes through `pounds` (the
/// app passes Fmt.pounds), so this stays Foundation-only and testable.
enum SessionText {
    private static let monthNames = ["January", "February", "March", "April", "May", "June", "July",
                                     "August", "September", "October", "November", "December"]

    /// "2026-12" → "December".
    static func monthName(_ month: String) -> String {
        let parts = month.split(separator: "-")
        guard parts.count >= 2, let m = Int(parts[1]), (1...12).contains(m) else { return month }
        return monthNames[m - 1]
    }

    /// "2027-01-01" → "1 Jan".
    static func dayMonth(_ day: String) -> String {
        let parts = day.split(separator: "-")
        guard parts.count == 3, let m = Int(parts[1]), (1...12).contains(m), let d = Int(parts[2]) else { return day }
        return "\(d) \(monthNames[m - 1].prefix(3))"
    }

    /// "2026-12" → "1 Dec".
    static func firstOf(_ month: String) -> String { dayMonth(month + "-01") }

    /// "3 a week · Mon, Wed, Fri".
    static func schedule(perWeek: Int, days: [String]) -> String {
        let names = Weekday.sorted(days).map(\.short).joined(separator: ", ")
        return names.isEmpty ? "\(perWeek) a week" : "\(perWeek) a week · \(names)"
    }

    static func sessions(_ n: Int) -> String { n == 1 ? "1 session" : "\(n) sessions" }

    /// "December: 10 sessions · £450".
    static func month(_ m: SessionMonth, pounds: (Int) -> String) -> String {
        "\(monthName(m.month)): \(sessions(m.sessions)) · \(pounds(m.pence))"
    }

    /// "Today: £90 for 2 sessions this month", or "Nothing to pay until 1 Dec".
    static func firstCharge(_ q: SessionQuote, pounds: (Int) -> String) -> String {
        if q.first.sessions > 0, q.first.pence > 0 {
            return "Today: \(pounds(q.first.pence)) for \(sessions(q.first.sessions)) this month"
        }
        guard let next = q.months.first else { return "Nothing to pay today" }
        return "Nothing to pay until \(firstOf(next.month))"
    }

    /// "From 1 Jan: 3 a week · Mon, Wed, Fri".
    static func pending(_ p: SessionPlan.Pending) -> String {
        "From \(dayMonth(p.from)): \(schedule(perWeek: p.perWeek, days: p.days))"
    }

    /// "From 1 Jan: Per session · 2 a week · Tue, Thu", or "From 1 Jan: Performance, monthly".
    static func switchLine(_ s: PlanSwitch) -> String {
        let to: String
        if let perWeek = s.perWeek, let days = s.days {
            to = "\(s.displayName) · \(schedule(perWeek: perWeek, days: days))"
        } else {
            to = "\(s.displayName), \(s.interval == "year" ? "annual" : "monthly")"
        }
        return "From \(dayMonth(s.from)): \(to)"
    }

    /// The 1st of next month in London, "YYYY-MM-DD": when a switch between
    /// a monthly plan and Per session starts.
    static func firstOfNextMonth(after now: Date = Date()) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/London") ?? .current
        let c = cal.dateComponents([.year, .month], from: now)
        var year = c.year ?? 2000
        var month = (c.month ?? 1) + 1
        if month > 12 {
            month = 1
            year += 1
        }
        return String(format: "%04d-%02d-01", year, month)
    }
}

/// A schedule the client is choosing: exactly `perWeek` distinct days.
struct SessionChoice: Equatable {
    var perWeek: Int
    /// In the order picked, so lowering `perWeek` drops the latest.
    private(set) var picked: [Weekday]

    init(perWeek: Int, days: [String]) {
        self.perWeek = perWeek
        picked = Array(Weekday.sorted(days).prefix(perWeek))
    }

    /// The schedule in effect from next month: pending, else current; else 2 a week, nothing picked.
    init(_ plan: SessionPlan?, limit: Int) {
        let source = plan.map { p in p.pending.map { ($0.perWeek, $0.days) } ?? (p.perWeek, p.days) }
        self.init(perWeek: min(max(source?.0 ?? min(2, limit), 1), limit), days: source?.1 ?? [])
    }

    var isComplete: Bool { picked.count == perWeek }
    /// Week order, as the API takes them.
    var days: [String] { Weekday.sorted(picked.map(\.rawValue)).map(\.rawValue) }
    var remaining: Int { max(perWeek - picked.count, 0) }

    func has(_ day: Weekday) -> Bool { picked.contains(day) }

    /// Tap a weekday: off if on; on if there is room.
    mutating func toggle(_ day: Weekday) {
        if let i = picked.firstIndex(of: day) {
            picked.remove(at: i)
        } else if picked.count < perWeek {
            picked.append(day)
        }
    }

    mutating func setPerWeek(_ n: Int) {
        perWeek = n
        if picked.count > n { picked.removeLast(picked.count - n) }
    }

    /// The same schedule as the one in effect from next month (nothing to save).
    func matches(_ plan: SessionPlan?) -> Bool {
        guard let plan else { return false }
        let target = plan.pending.map { ($0.perWeek, $0.days) } ?? (plan.perWeek, plan.days)
        return perWeek == target.0 && days == Weekday.sorted(target.1).map(\.rawValue)
    }
}
