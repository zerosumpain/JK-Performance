import { requestNow, requireCoach } from './access.mjs';
import { fail } from './http.mjs';
import { hooks } from './registry.mjs';
import { coachPref, setCoachPref, tx } from './store.mjs';

/**
 * Advanced tools: one switch per coach (coach pref `desk.advanced`, off until
 * they turn it on). Off, the website shows seven plain pages, and whatever the
 * hidden pages could do by themselves stops too: automations don't start or
 * move on, campaigns don't nudge, surveys and scheduled broadcasts don't go
 * out, and nothing rings the bell about them. Nothing is deleted.
 *
 * The clocks filter with ADVANCED_SQL; sendMessage refuses their `via`s as a
 * backstop, held messages included. Turning it on again runs each feature's
 * `resumed` hook first, so nothing that fell due meanwhile goes out late.
 */
const KEY = 'desk.advanced';
export const advancedOn = (db, coachId) => coachPref(db, coachId, KEY, false) === true;
/** An SQL condition: the coach in this column has advanced tools on. */
export const ADVANCED_SQL = column => `EXISTS (SELECT 1 FROM coach_prefs cp WHERE cp.coach_id=${column} AND cp.key='${KEY}' AND cp.value='true')`;
/** What only the hidden pages send, and what only they would tell the coach about. */
export const ADVANCED_VIAS = new Set(['automation', 'campaign', 'broadcast']);
export const ADVANCED_KINDS = new Set(['automation', 'detractor', 'streak', 'task']);
/** Pages only the advanced menu has (an enquiry's /pipeline address still works: the simple desk opens it in To do). */
export const advancedPath = path => /^\/(marketing|segments|retention|accountability|campaigns|automations|broadcasts|templates|diary|tasks|offers|revenue|insights|guidebook|guides)(?=[/?#]|$)/.test(path ?? '');

/** GET /api/coach/advanced: {on, running}: `running` is what stops while it is off, in words ("2 automations"). */
function get(_req, ctx) {
  requireCoach(ctx);
  return { on: advancedOn(ctx.db, ctx.user.id), running: hooks('unattended').flatMap(([, fn]) => fn(ctx.db, ctx.user.id)).filter(r => r.count > 0).map(r => `${r.count} ${r.count === 1 ? r.one : r.many}`) };
}

function put(_req, ctx) {
  requireCoach(ctx);
  const { db, user, body } = ctx;
  if (typeof body.on !== 'boolean') fail(400, 'on must be true or false');
  const now = requestNow(ctx);
  tx(db, () => {
    if (body.on && !advancedOn(db, user.id)) for (const [, fn] of hooks('resumed')) fn(db, user.id, now);
    setCoachPref(db, user.id, KEY, body.on);
  });
  return get(_req, ctx);
}

export function advancedRoutes(r) {
  r.add('GET', '/api/coach/advanced', get);
  r.add('PUT', '/api/coach/advanced', put);
}
