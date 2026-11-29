package com.jkperformance.app.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Stripe additions to `/api/me` and `GET /api/payments` (docs/design/stripe.md, "API"). */
class PaymentsDecodingTest {
    private fun membership(json: String): Membership = ApiJson.decodeFromString(Membership.serializer(), json)

    @Test
    fun subscribedMembershipDecodes() {
        val m = membership(
            """{"plan":"performance","planName":"Performance","since":"2026-11-28","renewsOn":"2026-12-28",
               "creditsLeft":2,"creditsTotal":2,
               "subscription":{"status":"active","interval":"month","currentPeriodEnd":"2026-12-28T10:00:00.000Z","cancelAtPeriodEnd":false}}""",
        )
        val s = m.subscription!!
        assertEquals("active", s.status)
        assertEquals("month", s.interval)
        assertTrue(s.isLive)
        assertFalse(s.isPastDue)
        assertFalse(s.cancelAtPeriodEnd)
        assertTrue(Payments.landed(m, "performance"))
        assertFalse(Payments.landed(m, "elite"))
    }

    @Test
    fun pastDueAndCancellingAreStillLive() {
        val m = membership("""{"plan":"elite","subscription":{"status":"past_due","interval":"year","cancelAtPeriodEnd":true}}""")
        val s = m.subscription!!
        assertTrue(s.isLive)
        assertTrue(s.isPastDue)
        assertTrue(s.cancelAtPeriodEnd)
        assertNull(s.currentPeriodEnd)
    }

    @Test
    fun endedOrMissingSubscriptionIsNotLive() {
        assertFalse(membership("""{"plan":"none","subscription":{"status":"canceled","interval":"month"}}""").subscription!!.isLive)
        // Payments off, or an older server: no field, or an explicit null.
        assertNull(membership("""{"plan":"foundation"}""").subscription)
        assertNull(membership("""{"plan":"foundation","subscription":null}""").subscription)
        assertFalse(Payments.landed(membership("""{"plan":"foundation"}"""), null))
    }

    @Test
    fun perSessionPlanDecodes() {
        val reply = ApiJson.decodeFromString(
            PlansResponse.serializer(),
            """{"plans":[
                {"id":"elite","name":"Elite","detail":"","monthlyPence":14900,"annualPence":149000,"credits":4,"pricing":"monthly"},
                {"id":"session","name":"Per session","detail":"Pay for the sessions you book each month","monthlyPence":0,"annualPence":0,
                 "credits":0,"pricing":"perSession","sessionPence":4500,"maxPerWeek":3,"features":["sessions","messaging","guides"]}
            ]}""",
        )
        val (elite, perSession) = reply.plans
        assertFalse(elite.isPerSession)
        assertNull(elite.sessionPence)
        assertTrue(perSession.isPerSession)
        assertEquals(4500, perSession.sessionPence)
        assertEquals(3, perSession.maxPerWeek)
        // An older server without `pricing` reads as monthly.
        val old = ApiJson.decodeFromString(Plan.serializer(), """{"id":"foundation","name":"F","detail":"","monthlyPence":5900,"annualPence":0,"credits":0}""")
        assertFalse(old.isPerSession)
    }

    @Test
    fun sessionPlanWithPendingDecodes() {
        val m = membership(
            """{"plan":"session","planName":"Per session","creditsLeft":8,"creditsTotal":10,"renewsOn":"2027-01-01",
               "subscription":{"status":"active","interval":"month","currentPeriodEnd":"2027-01-01T00:00:00.000Z","cancelAtPeriodEnd":false},
               "sessionPlan":{"perWeek":2,"days":["tue","thu"],"sessionPence":4500,
                 "thisMonth":{"month":"2026-12","sessions":10,"pence":45000},
                 "nextMonth":{"month":"2027-01","sessions":13,"pence":58500},
                 "pending":{"perWeek":3,"days":["mon","wed","fri"],"from":"2027-01-01"}}}""",
        )
        val sp = m.sessionPlan!!
        assertEquals(2, sp.perWeek)
        assertEquals(listOf("tue", "thu"), sp.days)
        assertEquals(MonthCharge("2026-12", 10, 45000), sp.thisMonth)
        assertEquals(13, sp.nextMonth?.sessions)
        assertEquals("2027-01-01", sp.pending?.from)
        assertEquals("3 a week · Mon, Wed, Fri", Weekdays.schedule(sp.pending!!.perWeek, sp.pending!!.days))
        assertNull(membership("""{"plan":"session","sessionPlan":{"perWeek":1,"days":["sat"],"sessionPence":4500,"pending":null}}""").sessionPlan!!.pending)
        assertNull(membership("""{"plan":"elite","sessionPlan":null}""").sessionPlan)
    }

    @Test
    fun scheduledSwitchDecodes() {
        val toSession = membership(
            """{"plan":"performance","subscription":{"status":"active","interval":"month"},
               "switch":{"plan":"session","planName":"Per session","interval":"month","from":"2027-01-01","perWeek":2,"days":["tue","thu"]}}""",
        ).switch!!
        assertEquals("2027-01-01", toSession.from)
        assertEquals("Per session · 2 a week · Tue, Thu", toSession.summary)
        val toFlat = membership(
            """{"plan":"session","switch":{"plan":"performance","planName":"Performance","interval":"month","from":"2027-01-01"}}""",
        ).switch!!
        assertNull(toFlat.perWeek)
        assertEquals("Performance, monthly", toFlat.summary)
        assertNull(membership("""{"plan":"elite","switch":null}""").switch)
        assertNull(membership("""{"plan":"elite"}""").switch)
    }

    @Test
    fun sessionQuoteDecodes() {
        val q = ApiJson.decodeFromString(
            SessionQuote.serializer(),
            """{"perWeek":2,"days":["tue","thu"],"sessionPence":4500,
               "first":{"from":"2026-11-28","to":"2026-11-30","sessions":0,"pence":0},
               "months":[{"month":"2026-12","sessions":10,"pence":45000},{"month":"2027-01","sessions":8,"pence":36000},
                         {"month":"2027-02","sessions":8,"pence":36000}]}""",
        )
        assertEquals(0, q.first.sessions)
        assertEquals(3, q.months.size)
        assertEquals(45000, q.months[0].pence)
    }

    @Test
    fun scheduleBodyAndWeekdays() {
        val body = Payments.body("session", "month", Payments.Schedule(2, listOf("thu", "tue")), platform = true)
        // Days go out in week order whatever order they were tapped in.
        assertEquals("""{"plan":"session","interval":"month","perWeek":2,"days":["tue","thu"],"platform":"android"}""", body.toString())
        assertEquals("""{"plan":"elite","interval":"year"}""", Payments.body("elite", "year", null).toString())
        assertTrue(Payments.Schedule(2, listOf("tue", "thu")).isComplete)
        assertFalse(Payments.Schedule(2, listOf("tue")).isComplete)
        assertFalse(Payments.Schedule(2, listOf("tue", "tue")).isComplete)
        assertEquals("Tue, Thu", Weekdays.list(listOf("thu", "tue")))
    }

    @Test
    fun subscriptionReplyIsABareMe() {
        val me = ApiJson.decodeFromString(
            Me.serializer(),
            """{"id":"u_1","name":"Sam Carter","role":"client","membership":{"plan":"elite","subscription":{"status":"active","interval":"month"}}}""",
        )
        assertTrue(me.membership?.subscription?.isLive == true)
    }

    @Test
    fun paymentsStatusDecodes() {
        val on = ApiJson.decodeFromString(Payments.Status.serializer(), """{"enabled":true,"provider":"stripe","canPurchase":true}""")
        assertTrue(on.enabled)
        assertEquals("stripe", on.provider)
        assertTrue(on.canPurchase)
        val off = ApiJson.decodeFromString(Payments.Status.serializer(), """{"enabled":false,"provider":null,"canPurchase":false}""")
        assertFalse(off.enabled)
        assertNull(off.provider)
    }
}
