import { randomBytes } from 'node:crypto';
import { clientFor, requireCoach } from './access.mjs';
import { exchangeAppleCode, revokeApple } from './apple.mjs';
import { codeMatches, endSession, upsertAppleUser, verifyAppleToken } from './auth.mjs';
import { finishSignIn } from './second.mjs';
import { credits } from './bookings.mjs';
import { emit } from './events.mjs';
import { fail, num, oneOf, raw, str } from './http.mjs';
import { hooks } from './registry.mjs';
import { isPerSession, planName, planOf, wantedPlan } from './plans.mjs';
import { addTerm, clientPrice, endTerms, lastPaidTerm, termDays, waitingTerm } from './planterms.mjs';
import { leadPrice, money, priceText } from './prices.mjs';
import { nextMonthFirst, parseDaysText, parseSchedule, saveSchedule, sessionPlanOut } from './sessionplan.mjs';
import { erasePhotos } from './progress.mjs';
import { eraseMedia, mediaForExport } from './media.mjs';
import { notify } from './push.mjs';
import { coachSettings, featuresOf, preferencesOf, replyLineFor } from './settings.mjs';
import { afterCommit, createDraftGoal, hash, nowIso, tx } from './store.mjs';
import { cancelForDeletion, currentSubscription, liveSubscription, renewsOnOf, subscriptionOut } from './stripe.mjs';
import { londonDay } from './time.mjs';

/** The client's coach as the apps show them: portrait and signature (media ids, with fetch paths) and the reply lines. */
function coachOut(db, client, coach) {
  const s = coachSettings(db, coach.id);
  const url = id => (id ? `/api/media/${id}` : null);
  return {
    id: coach.id, name: coach.name,
    avatarMediaId: s.avatarMediaId, avatarUrl: url(s.avatarMediaId),
    signatureMediaId: s.signatureMediaId, signatureUrl: url(s.signatureMediaId),
    replyExpectation: s.replyExpectation, replyLine: replyLineFor(db, client),
  };
}

/** `person` is who signed in, when that isn't `user`: an admin working as the main coach (auth.mjs worksAs). */
export function meOut(db, user, person = user) {
  const coach = user.coach_id ? db.prepare('SELECT id, name FROM users WHERE id=?').get(user.coach_id) : null;
  const plan = user.role === 'client' ? planOf(db, user) : null;
  // Subscribed through Stripe: renewsOn is the end of the paid period (docs/design/stripe.md).
  const sub = user.role === 'client' ? currentSubscription(db, user.id) : null;
  return {
    id: user.id, name: user.name, email: person.email, role: user.role,
    // A coach's own name: on an admin's phone `name` is the one clients see.
    ...(user.role === 'coach' ? { personName: person.name } : {}), isDemo: !!user.is_demo, createdAt: user.created_at,
    membership: user.role === 'client'
      ? {
        plan: plan.id, planName: plan.name, since: user.plan_since,
        // What they pay in words and numbers (prices.mjs), when it renews, and when a one-payment plan ends by itself.
        ...payingOut(db, user, plan, sub),
        ...credits(db, user), subscription: subscriptionOut(sub),
        // Per session (docs/design/stripe.md): the schedule, this and next month, a pending change; and a plan switch due on the 1st.
        sessionPlan: sessionPlanOut(db, user), switch: switchOut(db, user),
      }
      : null,
    coach: coach ? coachOut(db, user, coach) : null,
    // What the app may show: plan features, the coach's toggles, and whether macro targets are set (see settings.mjs).
    features: featuresOf(db, user),
    preferences: preferencesOf(user),
    // A coach's own settings (studioTools hides the desk editors on the phone; default off).
    coachSettings: user.role === 'coach' ? coachSettings(db, user.id) : null,
    healthSharing: user.role === 'client' ? !!user.health_share : null,
    // Clients answer a few first-run questions in the app (demo clients are built already answered).
    onboarded: user.role !== 'client' || !!user.onboarded_at,
    profile: user.role === 'client' ? profileOf(user) : null,
  };
}

/**
 * `{price, renewsOn, endsOn, paidAhead}`. `renewsOn` is when a card is next charged, so only a card subscription has one; `endsOn` when
 * the plan stops by itself: a one-payment plan, or a membership that was cancelled (which keeps its `renewsOn` too: older apps read the
 * day from there). `paidAhead` is a plan bought to start later, and while there is one the membership can't be kept or changed.
 */
function payingOut(db, user, plan, sub) {
  const price = clientPrice(db, user), subscribed = renewsOnOf(sub), next = waitingTerm(db, user.id);
  const paidAhead = next && { plan: next.plan, planName: planName(db, user.coach_id, next.plan), startsOn: next.starts_on, endsOn: next.ends_on };
  if (subscribed && plan.id !== 'none') return { price, renewsOn: subscribed, endsOn: sub.cancel_at_period_end ? subscribed : null, paidAhead };
  return { price, renewsOn: null, endsOn: price?.every === 'once' ? lastPaidTerm(db, user.id)?.ends_on ?? null : null, paidAhead };
}

/** Me's `membership.switch`: a flat ↔ Per session change waiting for the 1st (payments.mjs), or null. */
function switchOut(db, user) {
  const s = db.prepare('SELECT * FROM plan_switches WHERE user_id=?').get(user.id);
  if (!s) return null;
  const days = parseDaysText(s.days);
  return { plan: s.to_plan, planName: planName(db, user.coach_id, s.to_plan), interval: s.interval, from: s.starts_on,
    // What they agreed to pay from then, whatever the plan costs by that day.
    pence: s.pence ?? null, priceText: s.pence ? (s.days ? `${money(s.pence)} a session` : priceText({ every: s.interval, pence: s.pence })) : null,
    ...(s.days ? { perWeek: days.length, days } : {}) };
}

// MARK: - First-run questions

export const GOALS = ['strength', 'muscle', 'fatloss', 'fitness', 'performance', 'mobility', 'health'];
export const EXPERIENCE = ['new', 'some', 'experienced'];
export const TIMES = ['morning', 'midday', 'evening', 'varies'];

/** A client's onboarding answers (null until they've answered). */
export function profileOf(user) {
  if (!user.profile) return null;
  try { return JSON.parse(user.profile); } catch { return null; }
}

/**
 * The app's first-run questions. Every answer is optional (a client can skip
 * any step); `done: true` marks onboarding finished so it isn't shown again.
 */
function putOnboarding(_req, ctx) {
  if (ctx.user.role !== 'client') fail(403, 'Clients only');
  const b = ctx.body;
  if (b.goals !== undefined && (!Array.isArray(b.goals) || b.goals.some(g => !GOALS.includes(g)))) fail(400, `goals must be a list from ${GOALS.join(', ')}`);
  const profile = {
    goals: GOALS.filter(g => (b.goals ?? []).includes(g)),
    experience: b.experience == null ? null : oneOf(b.experience, 'experience', EXPERIENCE),
    daysPerWeek: b.daysPerWeek == null ? null : num(b.daysPerWeek, 'daysPerWeek', { min: 1, max: 7, int: true }),
    preferredTime: b.preferredTime == null ? null : oneOf(b.preferredTime, 'preferredTime', TIMES),
    injuries: str(b.injuries || null, 'injuries', { max: 500, optional: true }),
    answeredAt: nowIso(),
  };
  const done = b.done !== false;
  // Skipping every question leaves no profile, so the coach sees "hasn't answered" rather than an empty card.
  const answered = profile.goals.length || profile.experience || profile.daysPerWeek || profile.preferredTime || profile.injuries;
  ctx.db.prepare('UPDATE users SET profile=?, onboarded_at=COALESCE(onboarded_at, ?) WHERE id=?').run(answered ? JSON.stringify(profile) : null, done ? nowIso() : null, ctx.user.id);
  // The goals step is a draft for JK: "JK will turn this into your goal at your first session."
  if (answered && !ctx.db.prepare('SELECT 1 FROM goals WHERE client_id=?').get(ctx.user.id)) {
    createDraftGoal(ctx.db, ctx.db.prepare('SELECT * FROM users WHERE id=?').get(ctx.user.id));
  }
  return meOut(ctx.db, ctx.db.prepare('SELECT * FROM users WHERE id=?').get(ctx.user.id));
}

async function signInApple(_req, ctx) {
  const claims = await verifyAppleToken(ctx.body.identityToken, ctx.config.appleAudience, { fetchImpl: ctx.config.fetchImpl });
  const user = upsertAppleUser(ctx.db, ctx.config, claims, ctx.body.fullName);
  // Kept only so deleting the account can revoke Sign in with Apple; the newest wins.
  const refresh = await exchangeAppleCode(ctx.config, ctx.body.authorizationCode);
  if (refresh) ctx.db.prepare('UPDATE users SET apple_refresh=?, apple_refresh_client=NULL WHERE id=?').run(refresh, user.id);
  return finishSignIn(ctx, user);
}

/** The App Review demo (and local testing): a code from the environment signs in as a seeded demo account. */
function signInCode(_req, ctx) {
  const code = ctx.body.code;
  const which = codeMatches(code, ctx.config.demoCode) ? 'demo-client' : codeMatches(code, ctx.config.demoCoachCode) ? 'demo-coach' : null;
  if (!which) fail(401, 'That code is not valid');
  const user = ctx.db.prepare('SELECT * FROM users WHERE apple_sub=?').get(which);
  if (!user) fail(503, 'The demo account is not set up');
  return finishSignIn(ctx, user);
}

/**
 * A coach previewing the client side: a session as the demo client "Sam Carter"
 * (demo world only, so no real client's data is reachable this way). Needs the
 * demo world to exist, which DEMO_CODE turns on.
 */
function demoClient(_req, ctx) {
  if (ctx.user.role !== 'coach') fail(403, 'Coaches only');
  const user = ctx.db.prepare("SELECT * FROM users WHERE apple_sub='demo-client'").get();
  if (!user) fail(404, 'The demo client is not set up on this server');
  return finishSignIn(ctx, user);
}

// MARK: - Signing in to the web desk with a code from the app

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 letters: no 0/O or 1/I
const CODE_MINUTES = 10;
const normalCode = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
let linkFailures = [];

/** A coach, signed in on the phone, asks for a one-time code to type into /desk. */
function linkCode(_req, ctx) {
  if (ctx.user.role !== 'coach') fail(403, 'Coaches only');
  const code = [...randomBytes(8)].map(b => CODE_ALPHABET[b % 32]).join('');
  const expiresAt = Date.now() + CODE_MINUTES * 60_000;
  tx(ctx.db, () => {
    ctx.db.prepare('DELETE FROM link_codes WHERE user_id=? OR expires_at<?').run(ctx.self.id, Date.now());
    ctx.db.prepare('INSERT INTO link_codes (hash, user_id, expires_at, created_at) VALUES (?,?,?,?)').run(hash(code), ctx.self.id, expiresAt, nowIso());
  });
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: new Date(expiresAt).toISOString(), url: `${new URL(ctx.config.publicUrl).origin}/desk` };
}

/** The desk trades the code for a 30-day web session. Single use; failures are throttled. */
function signInLink(_req, ctx) {
  const now = Date.now();
  linkFailures = linkFailures.filter(t => now - t < 10 * 60_000);
  if (linkFailures.length >= 30) fail(429, 'Too many tries. Wait a few minutes and get a new code.');
  const row = ctx.db.prepare('SELECT * FROM link_codes WHERE hash=?').get(hash(normalCode(ctx.body.code)));
  if (!row || row.expires_at < now) {
    linkFailures.push(now);
    fail(401, 'That code is not valid or has expired');
  }
  ctx.db.prepare('DELETE FROM link_codes WHERE hash=?').run(row.hash);
  const user = ctx.db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
  return finishSignIn(ctx, user, 'web');
}

/** Browsers signed in to the desk with this account, and a way to end them all. */
function webSessions(_req, ctx) {
  const row = ctx.db.prepare("SELECT COUNT(*) n, MAX(created_at) latest FROM sessions WHERE user_id=? AND kind='web' AND expires_at>?").get(ctx.self.id, Date.now());
  return { count: row.n, latestSignIn: row.latest };
}

function endWebSessions(_req, ctx) {
  const ended = ctx.db.prepare("DELETE FROM sessions WHERE user_id=? AND kind='web'").run(ctx.self.id).changes;
  return { count: 0, ended };
}

function logout(req, ctx) {
  // The phone's push token goes too, so a signed-out phone hears nothing.
  if (ctx.self && typeof ctx.body.pushToken === 'string') {
    ctx.db.prepare('DELETE FROM push_tokens WHERE token IN (?,?) AND user_id=?').run(ctx.body.pushToken, ctx.body.pushToken.toLowerCase(), ctx.self.id);
  }
  endSession(ctx.db, req);
  return { ok: true };
}

const getMe = (_req, ctx) => meOut(ctx.db, ctx.user, ctx.self);

function patchMe(_req, ctx) {
  if (ctx.body.name !== undefined) ctx.db.prepare('UPDATE users SET name=? WHERE id=?').run(str(ctx.body.name, 'name', { max: 80 }), ctx.self.id);
  const now = id => ctx.db.prepare('SELECT * FROM users WHERE id=?').get(id);
  return meOut(ctx.db, now(ctx.user.id), now(ctx.self.id));
}

/**
 * Erase the account (App Store 5.1.1(v)). Everything keyed to the person goes
 * by cascade; photo files are removed first. A coach with clients is refused:
 * deleting them would orphan the clients' plans and history. An admin's own
 * account goes; the work they shared is the main coach's and stays.
 */
async function deleteMe(_req, ctx) {
  const u = ctx.self;
  if (u.role === 'coach' && ctx.db.prepare('SELECT 1 FROM users WHERE coach_id=? LIMIT 1').get(u.id)) {
    fail(409, 'A coach with clients cannot delete their account here; contact support');
  }
  // A live card subscription is cancelled first, so nothing is charged after the account goes (best effort, like Apple below).
  const subscriptionCancelled = await cancelForDeletion(ctx.db, ctx.config, u);
  erasePhotos(ctx.db, ctx.config, u.id);
  eraseMedia(ctx.db, ctx.config, u.id);
  tx(ctx.db, () => {
    ctx.db.prepare('DELETE FROM workouts WHERE created_by=? AND client_id<>?').run(u.id, u.id);
    ctx.db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  });
  // The account is gone either way; Apple is told so the app no longer shows as signed in with Apple.
  const appleRevoked = await revokeApple(ctx.config, u.apple_refresh, u.apple_refresh_client || undefined);
  return { ok: true, appleRevoked, subscriptionCancelled };
}

/** Everything stored about the caller, as one JSON file (UK GDPR subject access / portability). */
function exportMe(_req, ctx) {
  const { db, user } = ctx;
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const out = {
    exportedAt: nowIso(),
    account: meOut(db, user),
    planTerms: all('SELECT plan, every, pence, starts_on, ends_on, created_at FROM plan_terms WHERE user_id=? ORDER BY id', user.id),
    membershipHistory: all('SELECT plan, at FROM membership_events WHERE user_id=? ORDER BY at', user.id),
    workouts: all('SELECT * FROM workouts WHERE client_id=? ORDER BY date', user.id).map(w => ({
      ...w,
      items: all('SELECT i.*, e.name exercise FROM workout_items i JOIN exercises e ON e.id=i.exercise_id WHERE workout_id=? ORDER BY position', w.id)
        .map(i => ({ ...i, sets_logged: all('SELECT number, load, reps, rpe, at FROM set_logs WHERE item_id=?', i.id) })),
    })),
    habits: all('SELECT * FROM habits WHERE client_id=?', user.id).map(h => ({ ...h, days: all('SELECT date, value, done FROM habit_days WHERE habit_id=? ORDER BY date', h.id) })),
    nutritionTargets: all('SELECT kcal, protein, carbs, fat FROM nutrition_targets WHERE client_id=?', user.id),
    nutritionEntries: all('SELECT date, name, kcal, protein, carbs, fat, at FROM nutrition_entries WHERE client_id=? ORDER BY at', user.id),
    checkins: all('SELECT week, energy, sleep, stress, pain, note, win, struggle, photo_ids, feeling, noticed, submitted_at, reply FROM checkins WHERE client_id=? ORDER BY week', user.id),
    reflectionDrafts: all('SELECT week, feeling, noticed, updated_at FROM reflection_drafts WHERE client_id=? ORDER BY week', user.id),
    priorities: all('SELECT position, title, status, updated_at FROM priorities WHERE client_id=? ORDER BY position', user.id),
    planningPreps: all('SELECT feeling, easier, in_the_way, shared_at, created_at, updated_at FROM preps WHERE client_id=? ORDER BY created_at', user.id),
    commitments: all('SELECT week, position, text, outcome, accepted_at, created_at FROM commitments WHERE client_id=? ORDER BY week, position', user.id),
    messages: all('SELECT from_role, kind, text, at, report_id, exercise_id, media_id FROM messages WHERE client_id=? ORDER BY at', user.id),
    bookings: all('SELECT kind, purpose, start, end, location, title, cancelled_at FROM bookings WHERE client_id=? ORDER BY start', user.id),
    classes: all('SELECT b.title, b.start, b.end FROM class_attendees a JOIN bookings b ON b.id=a.booking_id WHERE a.user_id=?', user.id),
    measurements: all('SELECT date, kind, value FROM measurements WHERE user_id=? ORDER BY date', user.id),
    photos: all('SELECT id, date, bytes FROM photos WHERE user_id=?', user.id).map(p => ({ ...p, note: 'Download each from /api/photos/<id> while signed in' })),
    payments: {
      stripeCustomer: !!user.stripe_customer_id,
      subscriptions: all('SELECT plan, interval, status, current_period_end, cancel_at_period_end, created_at, updated_at FROM stripe_subscriptions WHERE user_id=? ORDER BY created_at', user.id),
    },
    healthSharing: { sharedWithCoach: !!user.health_share, since: user.health_share_at },
    healthSamples: all('SELECT kind, date, start, end, value FROM health_samples WHERE user_id=? ORDER BY start', user.id),
    healthActivities: all('SELECT type, date, start, end, minutes, kcal, distance_km, avg_hr, source FROM health_activities WHERE user_id=? ORDER BY start', user.id),
    weeklyFeedback: all(`SELECT week, kind, headline, keep, adjust, question, answer, answered_at, summary, wins, focus, media_id, published_at, deliver_at, read_at
      FROM reports WHERE client_id=? AND published_at IS NOT NULL AND (deliver_at IS NULL OR deliver_at<=?) ORDER BY week`, user.id, nowIso()),
    goals: all('SELECT title, aim, planned_on, metric, unit, baseline, target, current_value, start_date, target_date, why, status, chapter_name, created_at, updated_at FROM goals WHERE client_id=? ORDER BY created_at', user.id),
    restDays: all('SELECT date, reason FROM rest_days WHERE client_id=? ORDER BY date', user.id),
    media: mediaForExport(db, user.id),
    preferences: { notificationsOn: user.notifications_on !== 0, eveningReminderTime: user.evening_reminder ?? null },
    notificationDevices: all('SELECT platform, env, created_at, updated_at FROM push_tokens WHERE user_id=?', user.id),
    challenges: all('SELECT c.title, m.joined_at FROM challenge_members m JOIN challenges c ON c.id=m.challenge_id WHERE m.user_id=?', user.id),
    tags: all('SELECT t.name, ct.added_at FROM client_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.client_id=?', user.id),
    outreach: all('SELECT paused, no_broadcasts, note, updated_at FROM client_outreach WHERE client_id=?', user.id),
    heldMessages: all('SELECT text, kind, via, send_at, status, created_at FROM deferred_messages WHERE client_id=? ORDER BY created_at', user.id),
    // Desk v2 features add their own sections (docs/design/desk-v2.md 3.10).
    features: featureExports(db, user),
  };
  return raw(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': `attachment; filename="jk-performance-export-${londonDay()}.json"`,
    'cache-control': 'no-store',
  }, JSON.stringify(out, null, 2));
}

/** Each feature's exportFor(db, user), under its name; a provider that throws is logged and left out. */
function featureExports(db, user) {
  const out = {};
  for (const [f, fn] of hooks('exportFor')) {
    try { out[f.name] = fn(db, user) ?? {}; } catch (e) { console.error(`exportFor of ${f.name} failed`, e); }
  }
  return out;
}

/**
 * Testing only: pick a plan with no payment. Refused once real payments are on (then it is Stripe, payments.mjs).
 * `interval` chooses among the plan's prices (its lead price without one); a one-payment plan runs its time and ends.
 */
function setMembership(_req, ctx) {
  if (ctx.config.payments) fail(403, 'Plans are paid for by card: subscribe in Membership');
  if (ctx.user.role !== 'client') fail(403, 'Clients only');
  const target = wantedPlan(ctx.db, ctx.user.coach_id, ctx.body.plan), plan = target.id;
  const price = ctx.body.interval === undefined || !target.prices.length ? leadPrice(target.prices)
    : target.prices.find(p => p.every === ctx.body.interval) ?? fail(400, 'That plan isn\'t sold that way');
  // Per session takes the schedule; on it already, a new schedule applies from the 1st of next month.
  const schedule = isPerSession(target) ? parseSchedule(ctx.body.perWeek, ctx.body.days, target.maxPerWeek) : null;
  if (schedule) {
    const already = isPerSession(planOf(ctx.db, ctx.user));
    tx(ctx.db, () => saveSchedule(ctx.db, ctx.user.id, already ? { days: schedule.days, pendingFrom: nextMonthFirst(londonDay()) } : { days: schedule.days, startedOn: londonDay() }));
  }
  if (price && (plan !== ctx.user.plan || price.every !== (clientPrice(ctx.db, ctx.user)?.every ?? null))) {
    tx(ctx.db, () => {
      endTerms(ctx.db, ctx.user.id);
      addTerm(ctx.db, { userId: ctx.user.id, plan, every: price.every, lasts: price.lasts ?? null, ...termDays(ctx.db, ctx.user.id, price) });
    });
  }
  if (plan !== ctx.user.plan) {
    tx(ctx.db, () => {
      if (!price) endTerms(ctx.db, ctx.user.id);
      recordPlan(ctx.db, ctx.user.id, plan);
      emit(ctx.db, 'membership.changed', { coachId: ctx.user.coach_id, clientId: ctx.user.id, summary: `Plan: ${planOf(ctx.db, { ...ctx.user, plan }).name}`, from: ctx.user.plan, to: plan });
    });
  }
  return meOut(ctx.db, ctx.db.prepare('SELECT * FROM users WHERE id=?').get(ctx.user.id));
}

/**
 * PUT /api/coach/clients/:id/plan `{plan, interval?, perWeek?, days?}`: the coach puts a client on a plan, on sale or not, at today's
 * price, which they then keep. No money moves: it is for people who pay another way, and the only way onto a plan charged for as they go.
 * Someone paying by card changes it themselves (Stripe holds their price), so that is a 409.
 */
function putClientPlan(_req, ctx) {
  requireCoach(ctx);
  const { db, config, body: b } = ctx, client = clientFor(ctx, ctx.params.id), first = client.name.split(' ')[0], today = londonDay();
  if (liveSubscription(db, client.id)) fail(409, `${first} pays by card, so they change or cancel it in the app, under Plans and prices`);
  const target = wantedPlan(db, ctx.user.id, b.plan), perSession = isPerSession(target);
  const price = !target.prices.length ? null : b.interval === undefined ? leadPrice(target.prices) : target.prices.find(p => p.every === b.interval) ?? fail(400, 'That plan isn\'t sold that way');
  const schedule = perSession ? parseSchedule(b.perWeek, b.days, target.maxPerWeek) : null;
  const same = target.id === client.plan, now = clientPrice(db, client);
  if (same && !schedule && price?.every !== 'once' && (now?.every ?? null) === (price?.every ?? null) && (now?.pence ?? null) === (price?.pence ?? null)) fail(409, `${first} is already on ${target.name}`);
  tx(db, () => {
    if (schedule) saveSchedule(db, client.id, same ? { days: schedule.days, pendingFrom: nextMonthFirst(today) } : { days: schedule.days, startedOn: today, sessionPence: target.sessionPence });
    // The same one-payment plan again follows on from what they have; anything else starts today and ends what was left.
    if (!(same && price?.every === 'once')) endTerms(db, client.id);
    // On the per session plan the term says who put them on it, so nothing still heard about an old card subscription undoes it.
    if (perSession && !same) addTerm(db, { userId: client.id, plan: target.id, every: 'session', pence: target.sessionPence });
    if (price) addTerm(db, { userId: client.id, plan: target.id, every: price.every, pence: price.every === 'adhoc' ? null : price.pence, lasts: price.lasts ?? null, ...termDays(db, client.id, price) });
    if (same) return;
    recordPlan(db, client.id, target.id);
    emit(db, 'membership.changed', { coachId: ctx.user.id, clientId: client.id, summary: `Plan: ${target.name}`, from: client.plan, to: target.id });
    afterCommit(() => notify(db, config, client.id, { title: target.id === 'none' ? 'Your plan has ended' : `You are on ${target.name}`, body: target.id === 'none' ? `${ctx.user.name} ended it.` : `${ctx.user.name} set it up. See what is in it in Plans and prices.`, kind: 'membership' }));
  });
  return meOut(db, db.prepare('SELECT * FROM users WHERE id=?').get(client.id)).membership;
}

/**
 * DELETE /api/coach/clients/:id/paid-ahead: the coach takes off a one-payment plan that was bought to start later, once it has been
 * refunded or was never wanted. No money moves. What they are on now stays, and a card membership can be kept or changed again.
 */
function dropPaidAhead(_req, ctx) {
  requireCoach(ctx);
  const { db, config } = ctx, client = clientFor(ctx, ctx.params.id), next = waitingTerm(db, client.id);
  if (!next) fail(404, 'There is no plan waiting to start');
  tx(db, () => {
    db.prepare('UPDATE plan_terms SET starts_on=?1, ends_on=?1 WHERE user_id=?2 AND starts_on>?1 AND ends_on>starts_on').run(londonDay(), client.id);
    afterCommit(() => notify(db, config, client.id, { title: `${planName(db, client.coach_id, next.plan)} won't start`, body: `${ctx.user.name} took it off. Ask them if that isn't what you agreed.`, kind: 'membership' }));
  });
  return meOut(db, db.prepare('SELECT * FROM users WHERE id=?').get(client.id)).membership;
}

export function recordPlan(db, userId, plan, at = nowIso()) {
  tx(db, () => {
    db.prepare('UPDATE users SET plan=?, plan_since=? WHERE id=?').run(plan, at, userId);
    db.prepare('INSERT INTO membership_events (user_id, plan, at) VALUES (?,?,?)').run(userId, plan, at);
  });
}

export function accountRoutes(r) {
  r.add('POST', '/api/auth/apple', signInApple, { public: true });
  r.add('POST', '/api/auth/code', signInCode, { public: true });
  r.add('POST', '/api/auth/logout', logout, { public: true });
  r.add('POST', '/api/auth/demo-client', demoClient);
  r.add('POST', '/api/auth/link-code', linkCode);
  r.add('POST', '/api/auth/link', signInLink, { public: true });
  r.add('GET', '/api/auth/web-sessions', webSessions);
  r.add('DELETE', '/api/auth/web-sessions', endWebSessions);
  r.add('GET', '/api/me', getMe);
  r.add('PATCH', '/api/me', patchMe);
  r.add('DELETE', '/api/me', deleteMe);
  r.add('GET', '/api/me/export', exportMe);
  r.add('POST', '/api/me/membership', setMembership);
  r.add('PUT', '/api/coach/clients/:id/plan', putClientPlan);
  r.add('DELETE', '/api/coach/clients/:id/paid-ahead', dropPaidAhead);
  r.add('PUT', '/api/me/onboarding', putOnboarding);
}
