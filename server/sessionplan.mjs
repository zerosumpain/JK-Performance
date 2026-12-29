import { siteCoachId } from './auth.mjs';
import { day as dayParam, fail } from './http.mjs';
import { allPlansFor, isPerSession, planOf, plansFor } from './plans.mjs';
import { nowIso } from './store.mjs';
import { addDays, londonDay, monthBounds, weekday } from './time.mjs';

/**
 * The Per session plan (docs/design/stripe.md, "Per-session plan"): the client
 * picks how many sessions a week and which weekdays; a month's sessions are
 * how many times those weekdays fall in it (London dates), and that is both
 * the month's charge (× the price per session) and its session credits. A
 * change of schedule applies from the 1st of the next month (`pending_*`).
 *
 * One row per client in session_plans: `days` ("tue,thu"), `started_on` (the
 * first month counts from it), `session_pence` (the price they joined on;
 * null while payments are off, when the coach's current price applies) and
 * the Stripe subscription it belongs to.
 */

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const monthKey = dayString => dayString.slice(0, 7);
export const firstOfMonth = month => `${month}-01`;
export const nextMonthFirst = dayString => monthBounds(dayString).next;
const sortDays = days => WEEKDAYS.filter(d => days.includes(d));
export const daysText = days => sortDays(days).join(',');
export const parseDaysText = text => (text ? sortDays(String(text).split(',')) : []);

/** Sessions on `days` in [from, to): London calendar days, `to` excluded. */
export function sessionsBetween(from, to, days) {
  const want = new Set(days.map(d => WEEKDAYS.indexOf(d) + 1));
  let n = 0;
  for (let d = from; d < to; d = addDays(d, 1)) if (want.has(weekday(d))) n++;
  return n;
}

/** Sessions on `days` in a calendar month ("YYYY-MM"), counting from `fromDay` when it falls inside it. */
export function sessionsInMonth(month, days, fromDay = null) {
  const first = firstOfMonth(month);
  const { next } = monthBounds(first);
  const start = fromDay && fromDay > first ? fromDay : first;
  return start >= next ? 0 : sessionsBetween(start, next, days);
}

/**
 * Check a schedule from a request: `perWeek` 1…maxPerWeek and exactly that
 * many distinct weekday codes (a list, or "tue,thu"). Returns {perWeek, days}
 * with the days in week order, or throws a 400.
 */
export function parseSchedule(perWeekRaw, daysRaw, maxPerWeek) {
  const perWeek = typeof perWeekRaw === 'string' && /^\d+$/.test(perWeekRaw) ? Number(perWeekRaw) : perWeekRaw;
  if (!Number.isInteger(perWeek) || perWeek < 1 || perWeek > maxPerWeek) fail(400, `perWeek must be a whole number from 1 to ${maxPerWeek}`);
  const list = Array.isArray(daysRaw) ? daysRaw : typeof daysRaw === 'string' ? daysRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : null;
  if (!list || list.some(d => typeof d !== 'string' || !WEEKDAYS.includes(d.toLowerCase()))) fail(400, `days must be weekday codes from ${WEEKDAYS.join(', ')}`);
  const days = list.map(d => d.toLowerCase());
  if (new Set(days).size !== days.length) fail(400, 'days must not repeat');
  if (days.length !== perWeek) fail(400, `Pick exactly ${perWeek} day${perWeek === 1 ? '' : 's'}`);
  return { perWeek, days: sortDays(days) };
}

/** A month's sessions and charge. */
export const monthOut = (month, days, sessionPence, fromDay = null) => {
  const sessions = sessionsInMonth(month, days, fromDay);
  return { month, sessions, pence: sessions * sessionPence };
};

/** GET /api/plans/session-quote's body: the part-month charged at sign-up (from `start`, today counts) and the next three months. */
export function quote({ perWeek, days }, sessionPence, start) {
  const { next } = monthBounds(start);
  const firstSessions = sessionsBetween(start, next, days);
  const months = [];
  for (let m = next, i = 0; i < 3; i++, m = nextMonthFirst(m)) months.push(monthOut(monthKey(m), days, sessionPence));
  return {
    perWeek, days, sessionPence,
    first: { from: start, to: addDays(next, -1), sessions: firstSessions, pence: firstSessions * sessionPence },
    months,
  };
}

// MARK: - A client's schedule

export const scheduleRow = (db, userId) => db.prepare('SELECT * FROM session_plans WHERE user_id=?').get(userId) ?? null;

/** The weekdays in effect for a month: the pending change once its 1st has come. */
export function daysForMonth(row, month) {
  if (!row) return [];
  if (row.pending_days && row.pending_from && row.pending_from <= firstOfMonth(month)) return parseDaysText(row.pending_days);
  return parseDaysText(row.days);
}

/** The client's price per session: the one they joined on, else their coach's current one. */
export function sessionPriceOf(db, user, row = scheduleRow(db, user.id)) {
  if (row?.session_pence) return row.session_pence;
  // allPlansFor: whoever is still paying by the session when the coach stops offering it keeps a price.
  return allPlansFor(db, user.role === 'coach' ? user.id : user.coach_id ?? null).find(isPerSession).sessionPence;
}

/** Sessions a client's schedule gives in a month; the month they started counts from their start day. */
export function sessionsForMonth(row, month) {
  if (!row) return 0;
  return sessionsInMonth(month, daysForMonth(row, month), monthKey(row.started_on) === month ? row.started_on : null);
}

/** Session credits for the month a day falls in (bookings.mjs `credits`). */
export const sessionCredits = (db, user, dayString) => sessionsForMonth(scheduleRow(db, user.id), monthKey(dayString));

/** What a per-session client's schedule costs in the month a day falls in (MRR and revenue; the whole month). */
export function sessionMonthPence(db, userId, dayString, fallbackPence) {
  const row = scheduleRow(db, userId);
  if (!row) return 0;
  const month = monthKey(dayString);
  return sessionsInMonth(month, daysForMonth(row, month)) * (row.session_pence ?? fallbackPence);
}

/** Me's `membership.sessionPlan` (null unless the client is on the Per session plan with a schedule). */
export function sessionPlanOut(db, user, today = londonDay()) {
  if (user.role !== 'client' || !isPerSession(planOf(db, user))) return null;
  const row = scheduleRow(db, user.id);
  if (!row) return null;
  const price = sessionPriceOf(db, user, row);
  const thisMonth = monthKey(today), nextMonth = monthKey(nextMonthFirst(today));
  const current = row.pending_from && row.pending_from <= today ? parseDaysText(row.pending_days) : parseDaysText(row.days);
  const pending = row.pending_days && row.pending_from > today ? { perWeek: parseDaysText(row.pending_days).length, days: parseDaysText(row.pending_days), from: row.pending_from } : null;
  const counted = m => { const sessions = sessionsForMonth(row, m); return { month: m, sessions, pence: sessions * price }; };
  return { perWeek: current.length, days: current, sessionPence: price, thisMonth: counted(thisMonth), nextMonth: counted(nextMonth), pending };
}

/**
 * Save a schedule. `pendingFrom` null: in effect now, starting `startedOn`
 * (a new plan). Otherwise a change from that 1st (the same schedule as now
 * clears any pending change).
 */
export function saveSchedule(db, userId, { days, startedOn = null, pendingFrom = null, sessionPence, subscriptionId }) {
  const row = scheduleRow(db, userId);
  const text = daysText(days);
  const at = nowIso();
  if (!row || !pendingFrom) {
    db.prepare(`INSERT INTO session_plans (user_id, days, started_on, session_pence, subscription_id, pending_days, pending_from, updated_at) VALUES (?,?,?,?,?,NULL,NULL,?)
      ON CONFLICT (user_id) DO UPDATE SET days=excluded.days, started_on=excluded.started_on, session_pence=excluded.session_pence,
        subscription_id=excluded.subscription_id, pending_days=NULL, pending_from=NULL, updated_at=excluded.updated_at`)
      .run(userId, text, startedOn ?? londonDay(), sessionPence ?? null, subscriptionId ?? null, at);
  } else if (text === row.days) {
    db.prepare('UPDATE session_plans SET pending_days=NULL, pending_from=NULL, updated_at=? WHERE user_id=?').run(at, userId);
  } else {
    db.prepare('UPDATE session_plans SET pending_days=?, pending_from=?, updated_at=? WHERE user_id=?').run(text, pendingFrom, at, userId);
  }
  return scheduleRow(db, userId);
}

/** The 1st has come: a pending change becomes the schedule. Returns how many rows changed. */
export function promotePending(db, today) {
  return db.prepare(`UPDATE session_plans SET days=pending_days, pending_days=NULL, pending_from=NULL, updated_at=?
    WHERE pending_from IS NOT NULL AND pending_from<=?`).run(nowIso(), today).changes;
}

/** "2 a week · Tue, Thu" */
export const scheduleLabel = days => `${days.length} a week · ${days.map(d => d[0].toUpperCase() + d.slice(1)).join(', ')}`;

/** "December 2026" */
export const monthName = month => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export const isMonth = v => typeof v === 'string' && MONTH.test(v);

// MARK: - Routes

/**
 * GET /api/plans/session-quote?perWeek=2&days=tue,thu[&start=YYYY-MM-DD]
 * (public): a signed-in client's coach's price, else the main coach's.
 */
function sessionQuote(_req, ctx) {
  const coachId = ctx.user ? (ctx.user.role === 'coach' ? ctx.user.id : ctx.user.coach_id) : siteCoachId(ctx.db, ctx.config);
  const plan = plansFor(ctx.db, coachId ?? null).find(isPerSession) ?? fail(404, 'Paying by the session isn\'t on offer at the moment');
  const schedule = parseSchedule(ctx.query.perWeek, ctx.query.days, plan.maxPerWeek);
  const start = ctx.query.start === undefined ? londonDay() : dayParam(ctx.query.start, 'start');
  // A subscribed client is quoted at the price they joined on.
  const price = ctx.user?.role === 'client' ? sessionPriceOf(ctx.db, ctx.user) : plan.sessionPence;
  return quote(schedule, price, start);
}

export function sessionPlanRoutes(r) {
  r.add('GET', '/api/plans/session-quote', sessionQuote, { public: true });
}
