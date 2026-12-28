# App Store submission (iPhone)

App Store Connect record **JK Performance** (`com.jkperformance.app`), version 1.0. This repo is public:
the reviewer's sign-in code goes in App Store Connect only, never here.

## Listing

| Field | Text |
| --- | --- |
| Name | JK Performance |
| Subtitle (30 max) | One-to-one fitness coaching |
| Category | Health & Fitness |
| Price | Free. No Apple in-app purchases: coaching is paid for by card through Stripe |
| Privacy policy | https://jk.strangeramblings.com/privacy |
| Support | https://jk.strangeramblings.com/support |
| Keywords (100 max) | personal trainer,workout log,strength,gym,training plan,habits,coach,programme,sets,reps |

**Description**

> JK Performance is the app for people who train with JK. Your sessions, your plan and your coach are in one quiet place.
>
> TODAY
> Open the app and see what to do today. Log each set as you go, even with no signal: it's saved on your phone and sent when you're back online.
>
> PLAN
> See what you're working towards, what matters most right now, and why.
>
> REVIEW
> Look back on your week, tell JK how it went, and agree what comes next.
>
> JK
> Message your coach, listen to voice notes and book your sessions.
>
> APPLE HEALTH, IF YOU WANT IT
> Connect Apple Health to bring in your steps, sleep, heart rate, active energy, weight, distance and workouts. JK sees them only if you choose to share. The app never writes to Apple Health, and you can disconnect and erase everything at any time.
>
> PLANS AND PRICES
> Browse JK's memberships and session packs, and pay by card. Memberships renew until you cancel, which you can do in the app at any time.
>
> FREE MEMBERSHIP
> Not ready to train? Stay on the free membership for free events, offers and coaching guides.
>
> This app doesn't give medical advice: talk to your doctor before starting a new training programme.

## Review notes

> JK Performance is the app for the clients of one personal trainer.
>
> WHAT IS SOLD: live one-to-one training with that trainer, in person or by video call. Memberships that include monthly one-to-one sessions, and packs of one-to-one sessions, are on Settings > Plans and prices, and a new account opens there first. They are real-time person-to-person services (guideline 3.1.3(d)) or happen in person (3.1.3(e)), so payment is by card on Stripe's page. No digital content is sold on its own, and the app lists no plan without one-to-one sessions. The demo account sees every price but can't pay; an account made with Sign in with Apple can open the payment page.
>
> TO SIGN IN: on the first screen tap "Continue with a code" and enter the code in the sign-in details. It opens Sam Carter, a made-up client with four months of history. The demo account is shared, so "Delete my account" in Settings explains itself there and does nothing. On any account made with Sign in with Apple it deletes everything at once and revokes the Apple sign-in.
>
> NEW ACCOUNTS: anyone can sign in with Apple. They become a client of the trainer on the free membership, and get a welcome message. Free members see the trainer's news, free in-person events and offers. Notifications about those are off until the person turns them on under Settings > News and offers, and can be turned off there (guideline 4.5.4).
>
> APPLE HEALTH: Settings > Health. Read only. Sharing with the trainer is a separate switch that starts off. The demo account shows what it read and sends nothing.
>
> MESSAGES are only between a client and their own trainer. Clients can't contact each other.
>
> UPDATES: the app can fetch signed JavaScript fixes from our server. They don't change what the app is for.

## App Privacy label

Tracking: **No**. Each type is linked to the user and used for App Functionality; Device ID is also used for
Developer's Advertising or Marketing (opt-in notifications about news and offers). `app/app.config.ts` declares the same list.
Name · Email Address · User ID · Purchase History · Device ID (notification token) · Health · Fitness · Emails or Text Messages · Other User Content.
It can only be set in the browser, by the account holder. Card details are typed on Stripe's page and never reach us, so Payment Info is not
collected. Turning AI on would change the label.

## Age rating answers

Messaging and chat: yes (client and trainer only). Health or wellness topics: yes. Everything else: none or no.

## Screenshots

One iPhone set, no transparency: 1206 × 2622 (medium Dynamic Island), or 1320 × 2868 (large) for Apple to scale down. They must
show the real iPhone app, signed in as the demo client: Today, a workout, Plan, Review, JK.
