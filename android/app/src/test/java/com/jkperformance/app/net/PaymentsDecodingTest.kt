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
    fun subscriptionReplyTakesEitherShape() {
        val me = """{"id":"u_1","name":"Sam Carter","role":"client","membership":{"plan":"elite","subscription":{"status":"active","interval":"month"}}}"""
        for (json in listOf(me, """{"me":$me}""")) {
            val fresh = Payments.meFrom(ApiJson.decodeFromString(kotlinx.serialization.json.JsonObject.serializer(), json))
            assertEquals("u_1", fresh.id)
            assertEquals("elite", fresh.membership?.plan)
            assertTrue(fresh.membership?.subscription?.isLive == true)
        }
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
