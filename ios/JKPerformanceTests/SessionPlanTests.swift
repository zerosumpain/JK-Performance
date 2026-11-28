import Foundation
import XCTest
@testable import JKPerformance

/// The Per session plan (docs/design/stripe.md, "Per-session plan"): the new
/// plan fields, the quote, `membership.sessionPlan`, the wording and the
/// schedule being chosen.
final class SessionPlanTests: XCTestCase {
    /// Plain pounds, so the wording tests don't depend on a locale.
    private func pounds(_ pence: Int) -> String { pence % 100 == 0 ? "£\(pence / 100)" : "£\(pence / 100).\(pence % 100)" }

    func testPlanFields() throws {
        let r = try Fixture.decode(PlansResponse.self, "payments/plans-with-session.json")
        let session = try XCTUnwrap(r.plans.first { $0.id == "session" })
        XCTAssertTrue(session.isPerSession)
        XCTAssertEqual(session.sessionPence, 4500)
        XCTAssertEqual(session.maxPerWeek, 3)
        XCTAssertEqual(session.weeklyLimit, 3)
        XCTAssertEqual(session.monthlyPence, 0)
        let elite = try XCTUnwrap(r.plans.first { $0.id == "elite" })
        XCTAssertFalse(elite.isPerSession)
        XCTAssertNil(elite.sessionPence)
    }

    func testOlderPlanHasNoPricing() throws {
        let json = #"{"id":"elite","name":"Elite","detail":"","monthlyPence":14900,"annualPence":149000,"credits":4}"#
        let p = try JSONCoding.decoder().decode(Plan.self, from: Data(json.utf8))
        XCTAssertNil(p.pricing)
        XCTAssertFalse(p.isPerSession)
        XCTAssertEqual(p.weeklyLimit, 3)
        var wide = p
        wide.maxPerWeek = 9
        XCTAssertEqual(wide.weeklyLimit, 5)
    }

    func testQuote() throws {
        let q = try Fixture.decode(SessionQuote.self, "payments/session-quote.json")
        XCTAssertEqual(q.days, ["tue", "thu"])
        XCTAssertEqual(q.months.count, 3)
        XCTAssertEqual(SessionText.month(q.months[0], pounds: pounds), "December: 10 sessions · £450")
        XCTAssertEqual(SessionText.firstCharge(q, pounds: pounds), "Nothing to pay until 1 Dec")
        let part = try Fixture.decode(SessionQuote.self, "payments/session-quote-part-month.json")
        XCTAssertEqual(SessionText.firstCharge(part, pounds: pounds), "Today: £135 for 3 sessions this month")
    }

    func testMembershipSessionPlan() throws {
        let m = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-session.json").membership)
        let s = try XCTUnwrap(m.sessionPlan)
        XCTAssertEqual(s.perWeek, 2)
        XCTAssertEqual(s.thisMonth, SessionMonth(month: "2026-12", sessions: 10, pence: 45000))
        XCTAssertEqual(s.nextMonth?.sessions, 13)
        let pending = try XCTUnwrap(s.pending)
        XCTAssertEqual(SessionText.pending(pending), "From 1 Jan: 3 a week · Mon, Wed, Fri")
        XCTAssertEqual(SessionText.schedule(perWeek: s.perWeek, days: s.days), "2 a week · Tue, Thu")
        XCTAssertEqual(m.creditsTotal, 10)

        let plain = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-subscribed.json").membership)
        XCTAssertNil(plain.sessionPlan)
    }

    func testWording() {
        XCTAssertEqual(SessionText.monthName("2027-02"), "February")
        XCTAssertEqual(SessionText.dayMonth("2027-01-01"), "1 Jan")
        XCTAssertEqual(SessionText.firstOf("2026-12"), "1 Dec")
        XCTAssertEqual(SessionText.sessions(1), "1 session")
        XCTAssertEqual(SessionText.schedule(perWeek: 3, days: ["fri", "mon", "wed"]), "3 a week · Mon, Wed, Fri")
    }

    func testFirstOfNextMonthInLondon() throws {
        // 23:30 UTC on 31 Dec is still 31 Dec in London (GMT); 23:30 UTC on 31 May is 1 June (BST).
        XCTAssertEqual(SessionText.firstOfNextMonth(after: try XCTUnwrap(ISO.plain.date(from: "2026-12-31T23:30:00Z"))), "2027-01-01")
        XCTAssertEqual(SessionText.firstOfNextMonth(after: try XCTUnwrap(ISO.plain.date(from: "2026-05-31T23:30:00Z"))), "2026-07-01")
        XCTAssertEqual(SessionText.firstOfNextMonth(after: try XCTUnwrap(ISO.plain.date(from: "2026-11-28T12:00:00Z"))), "2026-12-01")
    }

    func testChoosingExactlyNDays() {
        var c = SessionChoice(perWeek: 2, days: [])
        XCTAssertFalse(c.isComplete)
        c.toggle(.thu)
        c.toggle(.tue)
        c.toggle(.sat)  // no room: ignored
        XCTAssertTrue(c.isComplete)
        XCTAssertEqual(c.days, ["tue", "thu"])
        c.setPerWeek(3)
        XCTAssertEqual(c.remaining, 1)
        c.toggle(.sat)
        XCTAssertEqual(c.days, ["tue", "thu", "sat"])
        c.setPerWeek(1)  // drops the latest picked
        XCTAssertEqual(c.days, ["thu"])
        c.toggle(.thu)
        XCTAssertEqual(c.days, [])
    }

    func testChoiceFromMembership() throws {
        let s = try Fixture.decode(Me.self, "payments/me-session.json").membership?.sessionPlan
        let c = SessionChoice(s, limit: 3)
        XCTAssertEqual(c.perWeek, 3)  // pending wins: it is next month's schedule
        XCTAssertEqual(c.days, ["mon", "wed", "fri"])
        XCTAssertTrue(c.matches(s))
        let other = try Fixture.decode(Me.self, "payments/me-session-no-pending.json").membership?.sessionPlan
        let d = SessionChoice(other, limit: 3)
        XCTAssertEqual(d.days, ["tue", "thu"])
        XCTAssertTrue(d.matches(other))
        XCTAssertFalse(c.matches(other))
        XCTAssertFalse(d.matches(nil))
        let fresh = SessionChoice(nil, limit: 1)
        XCTAssertEqual(fresh.perWeek, 1)
        XCTAssertTrue(fresh.days.isEmpty)
    }

    func testBodies() throws {
        func object(_ value: some Encodable) throws -> NSDictionary {
            try XCTUnwrap(JSONSerialization.jsonObject(with: JSONCoding.encoder().encode(value)) as? NSDictionary)
        }
        XCTAssertEqual(try object(CheckoutInput(plan: "session", interval: .month, perWeek: 2, days: ["tue", "thu"])),
                       ["plan": "session", "interval": "month", "perWeek": 2, "days": ["tue", "thu"], "platform": "ios"])
        XCTAssertEqual(try object(SubscriptionInput(plan: "session", perWeek: 3, days: ["mon", "wed", "fri"])),
                       ["plan": "session", "perWeek": 3, "days": ["mon", "wed", "fri"]])
        XCTAssertEqual(try object(SubscriptionInput(plan: "elite", interval: .year)), ["plan": "elite", "interval": "year"])
        XCTAssertEqual(try object(MembershipInput(plan: "session", perWeek: 1, days: ["sat"])),
                       ["plan": "session", "perWeek": 1, "days": ["sat"]])
        XCTAssertEqual(try object(MembershipInput(plan: "elite")), ["plan": "elite"])
    }

    func testPendingSwitch() throws {
        let toSession = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-switch-to-session.json").membership)
        let a = try XCTUnwrap(toSession.`switch`)
        XCTAssertEqual(a.plan, "session")
        XCTAssertEqual(a.days, ["tue", "thu"])
        XCTAssertEqual(SessionText.switchLine(a), "From 1 Jan: Per session · 2 a week · Tue, Thu")
        XCTAssertNil(toSession.sessionPlan)

        let toMonthly = try XCTUnwrap(Fixture.decode(Me.self, "payments/me-switch-to-monthly.json").membership)
        let b = try XCTUnwrap(toMonthly.`switch`)
        XCTAssertNil(b.perWeek)
        XCTAssertEqual(SessionText.switchLine(b), "From 1 Jan: Performance, monthly")
        XCTAssertNil(toMonthly.sessionPlan?.thisMonth)

        var annual = b
        annual.interval = "year"
        XCTAssertEqual(SessionText.switchLine(annual), "From 1 Jan: Performance, annual")
        XCTAssertNil(try Fixture.decode(Me.self, "payments/me-session.json").membership?.`switch`)
    }

    func testSwitchBodySendsPlatform() throws {
        let data = try JSONCoding.encoder().encode(SubscriptionInput(plan: "performance", interval: .month, platform: "ios"))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: String])
        XCTAssertEqual(body, ["plan": "performance", "interval": "month", "platform": "ios"])
    }
}
