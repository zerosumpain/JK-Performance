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
- `stripe_prices` (`coach_id`, `plan`, `interval`, `amount_pence`, `price_id`, `product_id`): created lazily at checkout. Stripe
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
  "plan": "performance", "planName": "Performance", "since": "…", "renewsOn": "2026-12-28",   // renewsOn = Stripe period end when subscribed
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
- `customer.subscription.created|updated|deleted`: mirror the row; set or clear the plan (status rules above); emit `membership.changed`
  only when `users.plan` actually changes.
- `invoice.paid` for a subscription: the ledger gets an invoice (source `stripe`, `source_ref` = `in_…`, one line "<Plan> membership,
  <period>") issued and paid in one go, so revenue, LTV and the CSV export include subscription money. Idempotent on `source_ref`.
- `invoice.payment_failed`: coach need + client notification "Your card payment didn't go through".
- Anything else: 200, ignored.

Account deletion (`DELETE /api/me`) cancels a live subscription immediately before erasing (like Apple token revocation), and keeps
going if Stripe is unreachable (logged).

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
  `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Its signing secret is
  `STRIPE_WEBHOOK_SECRET`.
- Customer Portal: allow updating payment methods, viewing invoices and cancelling (at period end). Turn **off** switching plans and
  changing quantities in the portal: plan changes go through the app, which keeps the server's Price catalogue the only one.
- Payment methods: cards on (Apple Pay and Google Pay come with them); Link and Bacs off. Tax off. Currency GBP.
