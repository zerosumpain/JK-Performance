@file:Suppress("EnumEntryName")

package com.jkperformance.app.net

import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Card payments through Stripe (docs/design/stripe.md, "Apps"). The
 * Membership screen asks [load] whether payments are on, then:
 *
 * - Subscribe: [checkout] gets a Stripe Checkout URL and [open] shows it in a
 *   Custom Tab, as SignIn does for Apple. The server's done page sends the
 *   browser to `jkperformance://billing?status=success|cancelled`, which
 *   MainActivity passes to [finish]: the app comes to the front (closing the
 *   tab), re-reads `/api/me`, and on success keeps polling every 2 s for up
 *   to 30 s while [confirming] until the webhook has set the plan.
 * - Switch, cancel, resume, a new Per session schedule: [change]
 *   (`POST /api/me/subscription`). A switch between a monthly plan and Per
 *   session can answer 409 `checkout_required` ([needsCheckout]): then
 *   [checkout] instead.
 * - Per session: [quote] prices a schedule (`GET /api/plans/session-quote`).
 * - Manage billing / Update card: [portal] then [open]; the portal comes
 *   back through the same link with `kind=portal`, which only re-reads.
 *
 * A tab closed by hand never comes back through the link, so [resumed]
 * re-reads `/api/me` once when the app returns with a payment in flight.
 */
object Payments {
    /** `GET /api/payments?platform=android`. */
    @Serializable
    data class Status(
        val enabled: Boolean = false,
        val provider: String? = null,
        val canPurchase: Boolean = false,
    )

    @Serializable
    data class Link(val url: String)

    /** Null until loaded; an older server without the route counts as payments off. */
    var status: Status? by mutableStateOf(null)
        private set

    /** True while a successful checkout waits for the plan to change on the server. */
    var confirming: Boolean by mutableStateOf(false)
        private set

    /** The 30 s wait ended before the plan changed: Membership says it will show shortly. */
    var stillConfirming: Boolean by mutableStateOf(false)
        private set

    /** The last return from the browser ("cancelled"), for a quiet line on Membership. */
    var lastReturn: String? by mutableStateOf(null)

    /** A Custom Tab we opened that hasn't come back through the link yet. */
    private var inFlight: Boolean = false

    /** The plan a checkout is buying, so the poll knows when it has landed. */
    private var buying: String? = null

    val enabled: Boolean get() = status?.enabled == true

    suspend fun load(): Status {
        val fresh = try {
            APIClient.get<Status>("/api/payments", query = mapOf("platform" to "android"))
        } catch (e: APIError.server) {
            if (e.code == 404) Status() else throw e
        }
        status = fresh
        return fresh
    }

    /** Sessions a week and which weekdays, for the Per session plan. */
    data class Schedule(val perWeek: Int, val days: List<String>) {
        val isComplete: Boolean get() = perWeek >= 1 && days.size == perWeek && days.distinct().size == perWeek
    }

    /** A request body: plan and interval, plus `perWeek` and `days` for Per session. */
    fun body(plan: String, interval: String?, schedule: Schedule?, platform: Boolean = false): JsonObject = buildJsonObject {
        put("plan", plan)
        interval?.let { put("interval", it) }
        schedule?.let { sc ->
            put("perWeek", sc.perWeek)
            put("days", buildJsonArray { Weekdays.codes.filter { it in sc.days }.forEach { add(it) } })
        }
        if (platform) put("platform", "android")
    }

    /** `POST /api/me/checkout`: the Stripe Checkout URL for a new subscription. */
    suspend fun checkout(plan: String, interval: String, schedule: Schedule? = null): String {
        val link: Link = APIClient.send("POST", "/api/me/checkout", body = body(plan, interval, schedule, platform = true))
        buying = plan
        return link.url
    }

    /**
     * `POST /api/me/subscription`: switch plan or interval, `plan = "none"` to
     * cancel at period end, the same plan to resume, or a new Per session
     * schedule (pending from the 1st). Answers a bare Me.
     */
    suspend fun change(plan: String, interval: String?, schedule: Schedule? = null) {
        val fresh: Me = APIClient.send("POST", "/api/me/subscription", body = body(plan, interval, schedule))
        AppSession.update(fresh)
    }

    /** True for the 409 `checkout_required`: no saved card, so a switch has to go through Checkout. */
    fun needsCheckout(e: Throwable): Boolean = e is APIError.server && e.code == 409 && e.message == "checkout_required"

    /** `GET /api/plans/session-quote`: the first charge and the next three months for a schedule. */
    suspend fun quote(schedule: Schedule): SessionQuote = APIClient.get(
        "/api/plans/session-quote",
        query = mapOf("perWeek" to "${schedule.perWeek}", "days" to Weekdays.codes.filter { it in schedule.days }.joinToString(",")),
    )

    /** `POST /api/me/billing-portal`: Stripe's page for the card, receipts and cancelling. */
    suspend fun portal(): String {
        val link: Link = APIClient.send("POST", "/api/me/billing-portal", body = mapOf("platform" to "android"))
        return link.url
    }

    /** Opens a Stripe page in a Custom Tab; the app learns the outcome from the link back or on resume. */
    fun open(context: Context, url: String) {
        inFlight = true
        lastReturn = null
        stillConfirming = false
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, Uri.parse(url))
    }

    /** True for the `jkperformance://billing?status=…` link the server's done page sends. */
    fun isBillingReturn(uri: Uri?): Boolean = uri?.scheme == "jkperformance" && uri.host == "billing"

    /** The browser came back: re-read `/api/me`, and after a payment wait for the plan to change. */
    suspend fun finish(uri: Uri) {
        inFlight = false
        val outcome = uri.getQueryParameter("status")
        val kind = uri.getQueryParameter("kind")
        val target = buying
        buying = null
        lastReturn = outcome.takeIf { kind != "portal" }
        // Only a paid checkout waits for the webhook; the portal and a cancel just re-read.
        if (outcome != "success" || kind == "portal" || kind == "invoice" || (kind == null && target == null)) {
            AppSession.refreshMe()
            return
        }
        confirming = true
        stillConfirming = false
        try {
            // 15 reads 2 s apart: the webhook usually lands within a few seconds.
            repeat(15) { attempt ->
                if (attempt > 0) delay(2_000)
                AppSession.refreshMe()
                if (landed(AppSession.me?.membership, target)) return
            }
            stillConfirming = true
        } finally {
            confirming = false
        }
    }

    /** The plan has landed after all (a later refresh): drop the "still confirming" line. */
    fun settle(membership: Membership?) {
        if (stillConfirming && membership?.subscription?.isLive == true) stillConfirming = false
    }

    /** The app is in front again (ON_RESUME): a tab closed by hand leaves no link, so look once. */
    suspend fun resumed() {
        if (!inFlight) return
        inFlight = false
        buying = null
        AppSession.refreshMe()
    }

    /** Whether the server shows the subscription a checkout bought. */
    fun landed(membership: Membership?, target: String?): Boolean {
        val m = membership ?: return false
        if (m.subscription?.isLive != true) return false
        return target == null || m.plan == target
    }
}
