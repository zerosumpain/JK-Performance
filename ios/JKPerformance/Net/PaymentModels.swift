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
struct CheckoutInput: Encodable {
    var plan: String
    var interval: BillingInterval
    var platform = "ios"
}

/// POST /api/me/subscription: switch plan or interval, `plan: "none"` cancels
/// at period end, the current plan and interval while cancelling resumes.
struct SubscriptionInput: Encodable {
    var plan: String
    var interval: BillingInterval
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
