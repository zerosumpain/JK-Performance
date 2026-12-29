# Stripe payments (2026-11-28)

John's decisions (2026-11-28):

- **Scope:** plan subscriptions (monthly or annual) from both apps, plus card payment of invoices the coach issues from the desk.
  Session packages are bought through an invoice, not directly.
- **iOS:** an in-app Subscribe button, the same as Android, under App Review rule 3.1.3(d) (real-time 1:1 coaching). A server flag
  can hide purchasing on iOS if review objects; the app then shows the plan and "Manage billing" only.
- **Payment methods:** card, which brings Apple Pay and Google Pay in Checkout. No Bacs, no Link.
- **VAT:** not registered. No tax on Stripe prices or invoices.
- **No App Store or Play billing.** Stripe is the only payment provider. Copy that says "Billing through the App Store / Google Play
  comes later" or "change the price in App Store Connect" goes.

One Stripe account (John's) takes all money. Multi-coach payouts (Stripe Connect) are out of scope.


> Since plans became the coach's own: `interval` is any repeating frequency in `server/prices.mjs` (or `once`, a payment, never a
> subscription). See "Plans, prices and session types" in [`docs/API.md`](../API.md); where this page says month or year, read that.

## Configuration

| Env | Meaning |
|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` or `sk_live_…` (or a restricted `rk_…`). Without it Stripe is off. |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` for `/api/stripe/webhook`. Required whenever the key is set (start-up fails otherwise). |
| `PAYMENTS` | `on` = clients pay through Stripe; the free plan picker (`POST /api/me/membership`) answers 403. `on` without a Stripe key fails start-up. |
| `IOS_PURCHASE` | `off` hides purchasing on iOS (default on). |

`config.stripe = { secretKey, webhookSecret, iosPurchase, apiBase: 'https://api.stripe.com/v1' } | null`. All Stripe calls go
through `config.fetchImpl` (tests swap it for a fake Stripe, the `apple.mjs` / `fcm.mjs` pattern). Node built-ins only: form-encoded
`fetch` to the REST API, webhook signatures checked with `node:crypto` (`Stripe-Signature: t=…,v1=…`, HMAC-SHA256 of `${t}.${raw}`,
constant-time compare, 5-minute tolerance). No Stripe SDK.

Local and demo accounts never reach Stripe: a demo user gets 403 `Demo accounts can't pay` on every payment route.

## Data

- `users.stripe_customer_id` (one Stripe customer per client, created on first checkout, `metadata.userId`).
- `stripe_subscriptions` (`id` = `sub_…`, `user_id`, `coach_id`, `plan`, `interval` month|year, `price_id`, `status`, `current_period_end`,
  `cancel_at_period_end`, `updated_at`). The row mirrors Stripe; the webhook is the only writer after creation.
- `stripe_prices` (`coach_id`, `plan`, `interval`, `amount_pence`, `price_id`, `product_id`, `product_name`): created lazily at checkout. Stripe
  Products are per (coach, plan); a Price is per amount and interval, `lookup_key` `jk_<coachId>_<plan>_<interval>_<pence>`. A coach's
  price change creates a new Price at the next checkout; **existing subscribers keep the price they joined on** (the desk Plans screen
  says so).
- `stripe_events` (`id` = `evt_…`, `type`, `received_at`): webhook idempotency. A replayed event is answered 200 and ignored.

`users.plan` stays the one source the rest of the server reads. It changes only through `recordPlan` + `membership.changed`, as now.
Status → plan: `active`, `trialing`, `past_due` keep the subscription's plan; `canceled`, `unpaid`, `incomplete_expired` → `none`.
`past_due` raises a coach need ("Card payment failed") and the client sees a banner with "Update card".

## API

| Method | Path | Who | Body | Response |
|---|---|---|---|---|
| GET | `/api/payments` | public | `?platform=ios\|android\|web` | `{enabled, provider:'stripe'\|null, canPurchase}`; `canPurchase` false on iOS when `IOS_PURCHASE=off` |
| POST | `/api/me/checkout` | client | `{plan, interval:'month'\|'year', platform}` | `{url}` (Stripe Checkout, mode subscription). 409 if they already have a live subscription (use change). 403 when purchasing is off for the platform. |
| GET | `/api/packages` | signed in | – | `{packages:[{id, name, description, sessions, pricePence, unitPence, validDays, bookingKind}], mine:[{id, name, sessionsLeft, sessionsTotal, expiresOn, boughtAt}]}`: the coach's one-off packs that are on sale and `listed`, and the client's own in date |
| POST | `/api/packages/:id/checkout` | client | `{platform}` | `{url}` (Checkout, mode payment). Nothing is written until it is paid. 404 once it is off sale or not `listed`. |
| POST | `/api/me/subscription` | client | `{plan, interval}` | `Me` (bare, like `POST /api/me/membership`). Switch plan on the live subscription with proration (Stripe `subscriptions` update, `proration_behavior=create_prorations`). `plan:'none'` = cancel at period end. Same plan + interval as now with `cancel_at_period_end` set = resume. |
| POST | `/api/me/billing-portal` | client | `{platform}` | `{url}` (Stripe Customer Portal: card, receipts, cancel; `return_url` = `<PUBLIC_URL>/pay/done?kind=portal&platform=<platform>`). 404 without a customer. |
| POST | `/api/billing/invoices/:id/checkout` | client (own invoice) | `{platform}` | `{url}` (Checkout, mode payment, for what is still owed). 409 if nothing is owed. |
| GET | `/pay/i/:token` | public | – | 303 to a fresh Checkout session for that invoice, or a plain page "Already paid" / "Link expired". |
| GET | `/pay/done` | public | `?kind=subscription\|invoice\|portal&platform=` | Plain page "Payment received — back to the app" (portal: "All done — back to the app") that redirects to `jkperformance://billing?status=success` and shows a visible "Back to the app" link to it. |
| GET | `/pay/cancelled` | public | `?platform=` | Same (redirect and link), `status=cancelled`. |
| POST | `/api/stripe/webhook` | public, rawBody 256 KB | Stripe event | 200 `{received:true}`; 400 on a bad signature. |

Checkout sessions: `payment_method_types[]=card`, `client_reference_id=<userId>`, `customer=<cus>`, `metadata` {userId, coachId, plan,
interval | invoiceId}, `subscription_data.metadata` the same, `success_url=<PUBLIC_URL>/pay/done?kind=…&platform=…`,
`cancel_url=<PUBLIC_URL>/pay/cancelled?platform=…`, `locale=en-GB`, currency `gbp`.

The pay-link token for `/pay/i/:token` is an HMAC of the invoice id under a key derived from `STRIPE_WEBHOOK_SECRET` (no table; a
voided or paid invoice ends it). The invoice message the client gets (`invoiceMessage`) adds "Pay by card: <link>" when Stripe is on
and something is owed.

### `/api/me` membership additions

```jsonc
"membership": {
  "plan": "performance", "planName": "Performance", "since": "…", "renewsOn": "2026-12-28",   // renewsOn = Stripe period end when subscribed, else null
  "creditsLeft": 2, "creditsTotal": 2,
  "subscription": null | {
    "status": "active|past_due|canceled|…", "interval": "month|year",
    "currentPeriodEnd": "ISO", "cancelAtPeriodEnd": false
  }
}
```

### Webhook events handled

- `checkout.session.completed`: subscription mode → upsert `stripe_subscriptions` from the session's subscription (fetch it), set the
  plan. Payment mode with `metadata.invoiceId` → record a ledger payment on that invoice: method `card`, `reference` = the PaymentIntent
  id, `receivedOn` today (London), receipt sent like a hand-recorded payment.
  Payment mode with `metadata.packageId` → the sessions, an invoice issued and paid at once, a receipt, and a note to the coach. The pack
  as it was offered (name, sessions, days, kind) travels in the metadata, so an edit during checkout changes nothing. Once per PaymentIntent.
- `customer.subscription.created|updated|deleted`: mirror the row; set or clear the plan (status rules above); emit `membership.changed`
  only when `users.plan` actually changes.
- `invoice.paid` for a subscription: the ledger gets an invoice (source `stripe`, `source_ref` = `in_…`, one line "<Plan> membership,
  <period>") issued and paid in one go, so revenue, LTV and the CSV export include subscription money. Idempotent on `source_ref`.
- `invoice.payment_failed`: coach need + client notification "Your card payment didn't go through".
- Anything else: 200, ignored.

Account deletion (`DELETE /api/me`) cancels a live subscription immediately before erasing (like Apple token revocation), and keeps
going if Stripe is unreachable (logged).

## Plans and prices in the app (December 2026)

`app/src/app/billing.tsx` shows subscriptions and one-off packs. Names, wording, prices and what is on sale come from the desk's Plans &
prices page each time it opens, so a change needs no app release. Sections below about `MembershipView` describe the retired native apps.

- `listed` (plans: on by default; packs: off for ones made before this, on in the desk's form for new ones) says whether clients see it.
- **What phones may sell.** Apple 3.1.3(d) and (e) allow card payment for live one-to-one services and things used outside the app;
  anything that is only digital needs Apple's in-app purchase. So `soldOnPhones` is true only for plans that include `sessions` (or, paid
  for as you go and so never by card, that unlock nothing in the app, like a class), and the
  server refuses the others for `platform` ios and android. The app doesn't mention them: pointing elsewhere breaks 3.1.1.
- A client with a pack in date is a member while `GATE_SERVICES` is on, even with no plan (`memberBy`), and can book until its sessions run
  out (`packSessions`).
- A refund in Stripe doesn't take sessions back: adjust the pack and record the refund on the client's Billing tab.
- `billing` is also where `jkperformance://billing` lands, so a phone that closed the app during payment opens the right screen.

## Apps (iOS and Android, same behaviour)

`MembershipView` / Android Membership screen:

1. On load, `GET /api/payments?platform=…` alongside `/api/plans`.
2. **Payments off** (`enabled:false`): today's testing picker, unchanged.
3. **No subscription, `canPurchase`**: Monthly/Annual toggle, plan cards, button "Subscribe — £99 / month". Tap → `POST /api/me/checkout`
   → open the URL in an in-app browser (iOS `SFSafariViewController` sheet; Android Custom Tabs, as `SignIn.kt` already does). The
   server's done page sends `jkperformance://billing?status=success|cancelled`; the app closes the browser, refreshes `/api/me`, and
   while the plan has not changed yet polls `/api/me` every 2 s for up to 30 s showing "Confirming your payment…".
4. **Subscribed**: current plan, "Renews 28 Dec" (or "Ends 28 Dec" when cancelling), credits; picking another plan → confirm sheet
   "Switch to Elite — £149 / month, you pay or are credited the difference for the rest of the billing period" → `POST /api/me/subscription`. "Cancel membership" → confirm →
   `{plan:'none'}`; "Keep membership" resumes. "Manage billing" → `POST /api/me/billing-portal` → in-app browser.
5. **`past_due`**: banner "Your last payment failed" + "Update card" (portal).
6. **iOS with `canPurchase:false`**: no Subscribe or switch; current plan + "Manage billing" only, and for a client with no plan the
   line "Ask JK how to join" (no price, no link out — keeps App Review's anti-steering rules happy).

The plan tour's "Choose this plan" leads to the same Subscribe step. Copy mentioning App Store / Google Play billing is removed.
iOS registers the `jkperformance` URL scheme (`CFBundleURLTypes` in `ios/project.yml`) and handles `jkperformance://billing` in
`onOpenURL`. Android adds a `jkperformance://billing` intent filter next to the existing `auth` one.

## Desk

- Plans & prices: "Existing subscribers keep the price they joined on; new prices apply to new subscriptions." Replace the App Store
  Connect sentence.
- Billing settings: a read-only "Card payments" row: Stripe on/off, test or live mode (`sk_test` / `sk_live` prefix).
- Invoice detail: "Copy pay link" when Stripe is on and something is owed. Stripe payments show method Card with the `pi_…` reference.
- Client billing page: the subscription (status, interval, renews/ends).

## Verification

- `node --test server/test`: a fake Stripe (via `config.fetchImpl`) covering checkout, webhook signature (good, bad, stale), idempotent
  replay, plan set/clear for each status, proration switch, cancel/resume, invoice checkout → ledger payment, `invoice.paid` → ledger
  invoice once, demo refusal, iOS flag, deletion cancels.
- End to end in Stripe **test mode** on the local preview with the Stripe CLI forwarding webhooks, test card 4242 4242 4242 4242.
- iOS: `check.yml` on `stripe-ios`. Android: `scripts/android-build.sh` + emulator screenshots of each membership state.

## Server notes (as built, 2026-11-28)

Additions to the contract above; nothing in it changed.

- **Where it lives.** `server/stripe.mjs` (core): the REST client over `config.fetchImpl`, form encoding, signatures, the pay-link token,
  customers, Prices and subscription reads. `server/payments.mjs` (core, registered in `app.mjs` like `android.mjs`): `/api/payments`,
  checkout, switch/cancel/resume, the portal, the webhook and `/pay/done` / `/pay/cancelled`; it owns plan changes because `recordPlan` is
  in `account.mjs`, which features may not import. The billing feature owns the invoice side (`/api/billing/invoices/:id/checkout`,
  `/api/billing/invoices/:id/pay-link`, `/pay/i/:token`) and hears the webhook through a new synchronous feature hook, `stripeEvent`, called
  inside the webhook's transaction (core code never imports a feature).
- The webhook re-fetches the subscription and invoice it acts on (API version pinned to `2024-06-20`), so the webhook endpoint's own API
  version does not matter and out-of-order events mirror Stripe's current state.
- `POST /api/me/subscription` returns a bare `Me` (clarified 2026-11-28). It also refreshes the row from Stripe's answer to the update
  (the same object the webhook brings next), so that Me already shows the switch. It takes an optional `platform`; `ios` with `IOS_PURCHASE=off` refuses a switch (not a
  cancel).
- `POST /api/billing/invoices/:id/checkout` honours `IOS_PURCHASE=off` too.
- `GET /api/billing/mine` invoices gain `id`, `outstandingPence` and `payByCard`, so the apps can call the invoice checkout.
- Customer Portal sessions use `return_url = <PUBLIC_URL>/pay/done?kind=portal&platform=<platform>`, so the done page's
  `jkperformance://billing` redirect closes the in-app browser ("Billing updated", "All done — back to the app"). On ios/android the done
  and cancelled pages redirect AND show a visible "Back to the app" link to the same URL (SFSafariViewController may need the tap). With
  `platform=web` they say "You can close this page" instead.
- `DELETE /api/me` answers `{ok, appleRevoked, subscriptionCancelled}`.
- `invoice.payment_failed` pushes to the client with `kind: 'membership'`.
- Subscription invoices are not sent into the client's thread (Stripe emails its own receipts when the account has them on); invoice card
  payments send the coach's receipt text, as a hand-recorded payment does.

### Stripe dashboard set-up

- Webhook endpoint `<PUBLIC_URL>/api/stripe/webhook`, events: `checkout.session.completed`, `customer.subscription.created`,
  `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.created` (the Per session backstop), `invoice.paid`,
  `invoice.payment_failed`. Its signing secret is
  `STRIPE_WEBHOOK_SECRET`.
- Customer Portal: allow updating payment methods, viewing invoices and cancelling (at period end). Turn **off** switching plans and
  changing quantities in the portal: plan changes go through the app, which keeps the server's Price catalogue the only one.
- Payment methods: cards on (Apple Pay and Google Pay come with them); Link and Bacs off. Tax off. Currency GBP.

## Per-session plan (added 2026-11-28)

John's decisions (2026-11-28): a fifth plan, **Per session**, priced per session and billed monthly by how many sessions fall in
the month.

- **The client picks** how many sessions a week (1 to the plan's `maxPerWeek`, at most 5) **and which weekdays** (exactly that many
  distinct days). They can change both later; a change applies **from the 1st of the next month**.
- **Sessions in a month = how many times their weekdays fall in that calendar month** (London dates). Tuesday + Thursday in
  December 2026 = 5 + 5 = 10 sessions. The charge for a month = sessions × `sessionPence`.
- **Charged in advance on the 1st** for that month. The first month is charged at sign-up for the session days left in the current
  month, counting from the sign-up day (today counts). If that is 0 sessions, nothing is charged until the 1st.
- **No refunds.** That month's sessions are that month's session credits (`creditsTotal`). A session the client cancels in time gives
  the credit back to rebook within the month, as now. A no-show is lost. Credits do not roll over.
- Monthly only (no annual). Payments off (testing): picked free through `POST /api/me/membership` like the other plans.

### Plan object

Plan id **`session`**, after `elite` in `/api/plans` (`PLAN_IDS` becomes five; `DEFAULT_PLANS` gains it). New fields on **every**
plan: `pricing: 'monthly' | 'perSession'`. The `session` plan has `pricing:'perSession'`, `sessionPence` (default 4500),
`maxPerWeek` (default 3, 1–5), `monthlyPence: 0`, `annualPence: 0`, `credits: 0` (credits come from the client's schedule),
default features `['sessions', 'messaging', 'guides']`, name "Per session", detail "Pay for the sessions you book each month".
`PUT /api/coach/plans/session` takes `sessionPence` (100–50,000) and `maxPerWeek` as well as the usual fields; the plan must include
the `sessions` feature. Price changes go into `plan_price_events` too (with `session_pence`), and **existing subscribers keep their
per-session price** like the other plans.

### Quote

`GET /api/plans/session-quote?perWeek=2&days=tue,thu[&start=YYYY-MM-DD]` (public; a signed-in client gets their coach's price,
otherwise the main coach's):

```jsonc
{
  "perWeek": 2, "days": ["tue", "thu"], "sessionPence": 4500,
  "first": { "from": "2026-11-28", "to": "2026-11-30", "sessions": 0, "pence": 0 },     // charged now (sign-up → month end)
  "months": [                                                                          // the next three whole months
    { "month": "2026-12", "sessions": 10, "pence": 45000 },
    { "month": "2027-01", "sessions": 8, "pence": 36000 },
    { "month": "2027-02", "sessions": 8, "pence": 36000 }
  ]
}
```

Weekday codes: `mon tue wed thu fri sat sun`. 400 when `days` has repeats, unknown codes, or a length other than `perWeek`, or when
`perWeek` is outside 1–`maxPerWeek`.

### Subscribing and changing

- `POST /api/me/checkout` `{plan:'session', interval:'month', perWeek, days, platform}` → `{url}`. Checkout in subscription mode
  with one recurring Price per (coach, `sessionPence`) (monthly, unit amount = one session) at **quantity = next month's sessions**,
  `subscription_data.billing_cycle_anchor` = the 1st of next month 00:00 London, `proration_behavior: none`, plus a **one-time line
  item** for the first part-month (omitted when it is 0 sessions). Metadata carries `perWeek` and `days`.
- `POST /api/me/subscription` `{plan:'session', perWeek, days}` on a live per-session subscription → bare Me; the new schedule is
  stored as **pending from the 1st of next month**.
- Switching between a monthly plan and Per session (either way) → the change happens **on the 1st of next month**: the server
  schedules it (e.g. a Stripe subscription schedule, or ending the old subscription at the 1st and starting the new one on the saved
  card). If the customer has no saved card, answer 409 `checkout_required` and the app sends them through checkout instead. The
  server picks the mechanism; the API shape above does not change.
- **Each month's quantity**: before Stripe drafts the 1st-of-month invoice, a clock sets every per-session subscription's quantity to
  that month's sessions (applying any pending schedule change) with `proration_behavior: none`. Backstop: on `invoice.created` for a
  `subscription_cycle` invoice, if the quantity is wrong, fix the draft before it finalises (Stripe drafts stay open about an hour).
- Webhooks, the ledger, past_due, cancel at period end and the portal work as for the other plans. The ledger line reads
  "Per session: 10 sessions, December 2026".

### `/api/me` membership additions

```jsonc
"membership": {
  "plan": "session", "planName": "Per session", "creditsLeft": 8, "creditsTotal": 10, "renewsOn": "2027-01-01",
  "subscription": { … as before, "interval": "month" },
  "sessionPlan": null | {
    "perWeek": 2, "days": ["tue", "thu"], "sessionPence": 4500,
    "thisMonth": { "month": "2026-12", "sessions": 10, "pence": 45000 },
    "nextMonth": { "month": "2027-01", "sessions": 8, "pence": 36000 },
    "pending": null | { "perWeek": 3, "days": ["mon", "wed", "fri"], "from": "2027-01-01" }
  }
}
```

`nextMonth` already reflects `pending`. Credits for a per-session client = the sessions in that month under the schedule in effect.

### Business numbers

MRR and revenue count a per-session client at what their schedule costs in that month (sessions × their price). The coach's client
page and Billing show "2 a week · Tue, Thu · December: 10 sessions, £450".

### Apps

- The plan card for `pricing:'perSession'` shows "£45 / session" (no Monthly/Annual toggle effect; Annual hides it or shows it greyed
  with "Monthly only").
- Picking it opens a **schedule step**: sessions a week (stepper 1…`maxPerWeek`) and weekday chips (choose exactly that many), with a
  live quote from `/api/plans/session-quote`: "December: 10 sessions · £450" and the first charge ("Today: £90 for 2 sessions this
  month", or "Nothing to pay until 1 Dec"). Button "Subscribe — £45 / session".
- Subscribed to Per session: the plan card shows the schedule and this/next month; "Change schedule" opens the same step and posts
  `/api/me/subscription`; a pending change shows "From 1 Jan: 3 a week · Mon, Wed, Fri".
- Switching flat ↔ Per session: the confirm text is "Your switch starts on 1 Jan." On 409 `checkout_required`, go to checkout.

### Verification additions

Server tests: session counting (months starting on each weekday, 28/29/30/31-day months, London dates), quote validation, checkout
body (quantity, anchor, one-time part-month line, omitted at 0), pending schedule applied on the 1st by the clock, the
`invoice.created` backstop, credits from the schedule, flat ↔ per-session switches incl. `checkout_required`, MRR. Apps: decode the
new fields; screenshots (Android) of the plan card, schedule step with quote, subscribed and pending states.

### Per session: as built (2026-11-28)

Nothing in the contract above changed; these are the mechanism choices it left open, and the fields added.

- **Code.** `server/sessionplan.mjs` (core): counting (London calendar days, `sessionsInMonth` / `sessionsBetween`), schedule parsing, the
  quote route, the `session_plans` table's reads and writes, credits and MRR values. `payments.mjs`: Checkout, changes, switches, the clock
  and the backstop. Tables: `session_plans` (user, `days` "tue,thu", `started_on`, `session_pence` = the price they joined on, null while
  payments are off, the subscription, `pending_days` / `pending_from`) and `plan_switches`; `plan_settings` and `plan_price_events` gain
  `session_pence` (+ `max_per_week`); `stripe_subscriptions` gains `item_id` and `quantity`.
- **Checkout** puts the schedule in the subscription's metadata (`perWeek`, `days`, `startedOn`); the webhook makes the schedule from it
  when it first sees the subscription. The one-time line is a `price_data` line at the session price × the sessions left, named
  "Per session: 2 sessions, rest of November 2026".
- **Schedule change** (`session` → `session`): only our `session_plans.pending_*` change; Stripe hears nothing until the month-end clock.
- **Monthly plan ↔ Per session** (either way): the old subscription gets `cancel_at` = the 1st of next month 00:00 London with
  `proration_behavior=create_prorations` (so a monthly plan anchored mid-month is billed only up to the 1st; a Per session one ends exactly
  at its period end), and a `plan_switches` row keeps the new plan, interval, days and the card. On the 1st the clock creates the new
  subscription on that card (`default_payment_method`, `payment_behavior=allow_incomplete`, idempotency key per user, day and plan): a
  monthly plan anchored then and charged at once; Per session at that month's sessions, so its anchor is the 1st. The old subscription's
  `customer.subscription.deleted` at midnight does not clear the plan while the switch row exists, so the plan goes straight from old to
  new. Picking the current plan again (or `plan:'none'`) calls a scheduled switch off (`cancel_at` cleared). The card is the old
  subscription's `default_payment_method` (Checkout sets it), else the customer's `invoice_settings.default_payment_method`; neither →
  409 `checkout_required`. A switch that fails three ticks running is dropped (the plan then follows Stripe, usually `none`) and the client
  (push, kind `membership`) and coach (`cardFailed`) are told. Not a Stripe subscription schedule: the "new subscription on the saved card"
  route keeps one mechanism for both directions and needs nothing the webhook does not already mirror.
- **The month's quantity.** Clock `core.sessionPlans` (every 10 minutes, `now` injected): (1) promotes pending schedules whose 1st has
  come; (2) starts due switches; (3) on the **last day of a month** (London), sets each live Per session subscription's quantity to next
  month's sessions (pending applied) with `proration_behavior=none`, skipping ones already right, cancelling at period end, or switching
  away. Stripe drafts the 1st's invoice at 00:00 London, after the day's last tick.
- **Backstop.** On `invoice.created` with `billing_reason=subscription_cycle` and `status=draft` for a Per session subscription: sessions
  billed = the line's quantity + our earlier adjustments (`metadata.jkSessionAdjust` on invoice items); if that differs from the schedule's
  sessions for the line's month, an invoice item for the difference × the session price is added to the draft (`POST /invoiceitems` with
  `invoice`), with an idempotency key. The subscription's own quantity is left for the next month-end tick. This needs `invoice.created` in
  the webhook's events.
- **Ledger** for a Per session invoice: sessions = subtotal ÷ the session price, month from the first line's period start: "Per session:
  10 sessions, December 2026" (the plan's name as the coach set it).
- **Credits**: `creditsTotal` for a Per session client = that month's sessions under the schedule in effect, counted from `started_on` in
  the first month; bookings use credits as for the other plans (`coveredByPlan` in billing too).
- **MRR / revenue**: a Per session client counts at the month's sessions (whole month) × their price (the price they joined on, else the
  coach's price from `plan_price_events.session_pence` at that time). The schedule used is today's (and pending from its 1st); past
  schedules are not kept, so a past day uses the current one.
- **Added fields**: `membership.switch` (`{plan, planName, interval, from, perWeek?, days?}` | null) for a monthly plan ↔ Per session
  change waiting for the 1st; `/api/coach/clients/:id/billing` `sessionPlan` (+ `label`); `/api/coach/business` plans gain `pricing` and
  `sessionPence`; the quote accepts `days` as a comma list (as specified) and returns `days` in week order.
- **Payments off**: `POST /api/me/membership {plan:'session', perWeek, days}` saves the schedule (in effect now); on it already, the change is
  pending from the 1st, as with Stripe. The price is the coach's current one.

- **Keep current plan (Per session):** `POST /api/me/subscription {plan:'session'}` with no `perWeek`/`days` calls off a scheduled switch or a cancellation and leaves the schedule and any pending schedule change alone. Both apps send it that way.
