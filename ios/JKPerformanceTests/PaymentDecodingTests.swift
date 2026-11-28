import Foundation
import XCTest
@testable import JKPerformance

/// Stripe payments (docs/design/stripe.md): /api/payments, checkout and
/// portal links, `membership.subscription`, the billing return link and which
/// Membership screen each combination shows.
final class PaymentDecodingTests: XCTestCase {
    func testPaymentsStatus() throws {
        let on = try Fixture.decode(PaymentsStatus.self, "payments/payments-on.json")
        XCTAssertEqual(on, PaymentsStatus(enabled: true, provider: "stripe", canPurchase: true))
        let hidden = try Fixture.decode(PaymentsStatus.self, "payments/payments-ios-hidden.json")
        XCTAssertTrue(hidden.enabled)
        XCTAssertFalse(hidden.canPurchase)
        let off = try Fixture.decode(PaymentsStatus.self, "payments/payments-off.json")
        XCTAssertEqual(off, .off)
        XCTAssertNil(off.provider)
    }

    func testCheckoutLinkIsHTTPSOnly() throws {
        let link = try Fixture.decode(PaymentLink.self, "payments/checkout.json")
        XCTAssertEqual(link.httpsURL?.host, "checkout.stripe.com")
        XCTAssertNil(PaymentLink(url: "http://checkout.stripe.com/x").httpsURL)
        XCTAssertNil(PaymentLink(url: "jkperformance://billing?status=success").httpsURL)
    }

    func testSubscribedMembership() throws {
        let me = try Fixture.decode(Me.self, "payments/me-subscribed.json")
        let m = try XCTUnwrap(me.membership)
        let sub = try XCTUnwrap(m.subscription)
        XCTAssertEqual(sub.status, "active")
        XCTAssertEqual(sub.interval, "month")
        XCTAssertEqual(sub.currentPeriodEnd, ISO.fractional.date(from: "2026-12-28T10:15:00.000Z"))
        XCTAssertTrue(sub.isLive)
        XCTAssertFalse(sub.isCancelling)
        XCTAssertFalse(sub.isPastDue)
        XCTAssertEqual(m.liveSubscription, sub)
        XCTAssertEqual(m.billingSignature, "performance|active|month")
    }

    func testPastDueKeepsThePlan() throws {
        let m = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-past-due.json").membership)
        XCTAssertEqual(m.plan, "elite")
        XCTAssertTrue(m.subscription?.isPastDue == true)
        XCTAssertTrue(m.subscription?.isLive == true)
        XCTAssertEqual(m.subscription?.interval, "year")
    }

    func testWrappedMeReply() throws {
        let wrapped = try Fixture.decode(MeReply.self, "payments/me-cancelling.json")
        XCTAssertTrue(wrapped.me.membership?.subscription?.isCancelling == true)
        let bare = try Fixture.decode(MeReply.self, "payments/me-subscribed.json")
        XCTAssertEqual(bare.me.id, "u_sam")
        XCTAssertEqual(bare.me.membership?.plan, "performance")
    }

    func testNoAndEndedSubscription() throws {
        let none = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-no-plan.json").membership)
        XCTAssertNil(none.subscription)
        XCTAssertNil(none.liveSubscription)
        XCTAssertEqual(none.billingSignature, "none|-|-")
        let ended = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-canceled.json").membership)
        XCTAssertEqual(ended.subscription?.status, "canceled")
        XCTAssertNil(ended.liveSubscription)
    }

    func testOlderServerHasNoSubscriptionKey() throws {
        let json = #"{"plan":"elite","planName":"Elite","renewsOn":"2026-12-28"}"#
        let m = try JSONCoding.decoder().decode(Membership.self, from: Data(json.utf8))
        XCTAssertNil(m.subscription)
        XCTAssertTrue(m.isActive)
    }

    func testBillingReturnLink() throws {
        XCTAssertEqual(BillingReturn(url: try XCTUnwrap(URL(string: "jkperformance://billing?status=success"))), .success)
        XCTAssertEqual(BillingReturn(url: try XCTUnwrap(URL(string: "jkperformance://billing?status=cancelled"))), .cancelled)
        XCTAssertEqual(BillingReturn(url: try XCTUnwrap(URL(string: "jkperformance://billing"))), .cancelled)
        XCTAssertNil(BillingReturn(url: try XCTUnwrap(URL(string: "jkperformance://auth?code=abc"))))
        XCTAssertNil(BillingReturn(url: try XCTUnwrap(URL(string: "https://jk.strangeramblings.com/pay/done"))))
    }

    func testMembershipStage() throws {
        let on = try Fixture.decode(PaymentsStatus.self, "payments/payments-on.json")
        let hidden = try Fixture.decode(PaymentsStatus.self, "payments/payments-ios-hidden.json")
        let subscribed = try Fixture.decode(Me.self, "payments/me-subscribed.json").membership
        let pastDue = try Fixture.decode(Me.self, "payments/me-past-due.json").membership
        let noPlan = try Fixture.decode(Me.self, "payments/me-no-plan.json").membership
        let ended = try Fixture.decode(Me.self, "payments/me-canceled.json").membership
        let comped = Membership(plan: "foundation")

        XCTAssertEqual(MembershipStage.of(.off, subscribed), .testing)
        XCTAssertEqual(MembershipStage.of(.off, noPlan), .testing)
        XCTAssertEqual(MembershipStage.of(on, noPlan), .join)
        XCTAssertEqual(MembershipStage.of(on, ended), .join)
        XCTAssertEqual(MembershipStage.of(on, nil), .join)
        XCTAssertEqual(MembershipStage.of(on, subscribed), .subscribed)
        XCTAssertEqual(MembershipStage.of(on, pastDue), .subscribed)
        XCTAssertEqual(MembershipStage.of(hidden, subscribed), .manageOnly)
        XCTAssertEqual(MembershipStage.of(hidden, comped), .manageOnly)
        XCTAssertEqual(MembershipStage.of(hidden, noPlan), .askJK)
        XCTAssertEqual(MembershipStage.of(hidden, ended), .askJK)
    }

    func testIntervalPrices() {
        let elite = Plan(id: "elite", name: "Elite", detail: "", monthlyPence: 14900, annualPence: 149000, credits: 4)
        XCTAssertEqual(BillingInterval.month.pence(elite), 14900)
        XCTAssertEqual(BillingInterval.year.pence(elite), 149000)
        XCTAssertEqual(BillingInterval.month.per, "/ month")
        XCTAssertEqual(BillingInterval.year.label, "Annual")
    }

    func testCheckoutBodySendsPlatform() throws {
        let data = try JSONCoding.encoder().encode(CheckoutInput(plan: "elite", interval: .year))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])
        XCTAssertEqual(body, ["plan": "elite", "interval": "year", "platform": "ios"])
        let portal = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONCoding.encoder().encode(PlatformInput())) as? [String: String])
        XCTAssertEqual(portal, ["platform": "ios"])
    }
}
