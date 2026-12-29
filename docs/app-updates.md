# The phone app and its updates

`app/` is one Expo (React Native) app for iPhone and Android. It keeps the native apps' bundle id
(`com.jkperformance.app`), server API and store listings. `ios/` and `android/` at the top of the repo are the older
native apps, kept until the new one has replaced them.

## Two ways to ship

| | What it can change | How | Who gets it |
|---|---|---|---|
| **Update** | Screens, wording, fixes, images | `scripts/app-update.mjs publish` | Every phone, next time the app opens. No store visit |
| **Store build** | Native code: a new native package, a permission, the icon, an Expo upgrade | GitHub Actions, then the stores | People who update from the store |

Apple and Google allow updates for fixes and improvements to what the app already does. They don't allow an update to
turn the app into something else, or to add a feature reviewers haven't seen (Apple guideline 2.5.2). Send a new
feature to the stores as a build too.

## Push an update

```bash
node scripts/app-update.mjs publish --dest jk-vps:/var/lib/jk-performance/updates --url https://jk.strangeramblings.com -m "Clearer rest timer"
node scripts/app-update.mjs status   --dest …
node scripts/app-update.mjs revert   --dest …     # back to the update before this one
node scripts/app-update.mjs embedded --dest …     # back to the version from the store
```

The app opens at once on what it has, fetches the update behind the scenes and uses it the next time it opens. If the
person is in the app, they see "A new version is ready" with a Restart button (never during a workout).

- **Signed.** Every update is signed with `~/jk-updates-signing/private-key.pem`, which stays on porkserv and is never
  on the server or in this repo. Phones refuse anything not signed with it. **Back it up**: without it, updates stop
  until a store build carries a new certificate (`app/certs/certificate.pem`).
- **Safe if broken.** If an update crashes as it opens, the app closes once, then goes back to the last version that
  worked, and the server doesn't offer that phone the bad one again. Still run `revert`, so nobody else gets it.
- **Checked.** `publish` stops if the type check or the app's tests fail.
- **`runtimeVersion`** (`app/app.config.ts`) ties updates to store builds that can run them. Raise it with any native
  change. `npm run check:native` fails CI if someone forgets; after raising it, run `npm run check:native -- --save`.

The server side is `server/updates.mjs` (Expo Updates protocol 1). There is no Expo account and nothing goes through Expo.

## Work on it

```bash
cd app && npm ci
npm run typecheck && npm test
npm run preview:build    # quick look in a browser, talking to the server it is served from; no health, push or updates there
scripts/app-emulator.sh setup|start|adb|shot|stop       # a real Android phone, headless (about 14 GB on the main disk)
```

`JK_API_URL` points a build or update at another server. A plain-http address also allows http in that build only.

## How it looks and what it says

The look is cast iron, the same as the website and the studio: iron slabs on black, one slab of steel a screen for the one thing that matters, a
loaded bar for the week, a plan or a weight. Colours, type and sizes are in `app/src/ui/theme.ts`, the parts in `app/src/ui/kit.tsx`.

- **What Today is about** is worked out in `app/src/lib/today.ts` (tested, no screen needed): the workout, else a session with JK, else what is
  next for their plan. "Rest day" is only for someone with a programme to rest from.
- **Money words** are in `app/src/lib/plans.ts`, from the server's prices. A phone never sells a plan without live sessions (`mayBuy`).
- **When something is** is always written by `whenAt` (`app/src/lib/days.ts`), and a session's name is `calledOf`.
- **The website shows four screens of the app** (`server/site/app-*.avif` and `.webp`, 640 × 1385). Retake them when the app's look changes,
  with the demo client and no photo of the trainer: the repo is public.
- On an iPhone, pages that come up from below are the full screen (`UP` in `app/src/app/_layout.tsx`): the keyboard covers the button at the
  foot of Apple's shorter sheet.

## Rules worth knowing

- **Trainers and clients see different screens.** The client screens only work for a client; a trainer lands on `(coach)/day.tsx`.
- **`predictiveBackGestureEnabled` stays off.** With it on, Back closes the app on Android 13 to 15 (React Native 0.88).
- **One audio player** (`app/src/lib/voice.ts`) for every voice note, so starting one stops the last.
- **Screens load with `useInView`** (`app/src/lib/in-view.ts`), never expo-router's `useFocusEffect`, and there are no
  `<Redirect>`s: both fail silently on Android when the sign-in guard opens a screen (expo-router 58.1.2). The browser
  preview does not show this, so check sign-in in the emulator.
- **Offline** (`app/src/lib/outbox-core.ts`): sets, "finish workout" and habit ticks are kept on the phone and sent in order when
  there is signal. Each is written to the phone before it is sent.
  Workouts a week either side of today are saved on the phone whenever Today loads (`app/src/lib/keep-workouts.ts`), with
  the other main screens. The conversation isn't fetched early, because fetching it marks it read.
  A screen stuck without signal recovers by itself (`app/src/lib/when-back.ts`).
  Nothing else is queued. A different person signing in never sends the last person's sets.
- **Health** (`app/src/lib/health*.ts`): daily totals and workouts for 30 days, only after the person connects. The
  demo account reads and counts, and never sends.
- **Tokens** live in Keychain / Keystore. Today's plan and workout are cached for offline use and wiped on sign-out.
