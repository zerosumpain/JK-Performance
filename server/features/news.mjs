import { ownRow, requestNow, requireCoach } from '../access.mjs';
import { insertClass } from '../bookings.mjs';
import { day as dayParam, fail, instant, num, oneOf, str } from '../http.mjs';
import { notify } from '../push.mjs';
import { newId, nowIso, tx } from '../store.mjs';
import { liveSubscription } from '../stripe.mjs';
import { londonDay } from '../time.mjs';

/**
 * News: what a coach tells everyone, free members included. A post is plain
 * news, a free event or an offer.
 *
 * - An event is a group class marked `free` (bookings.free), so it sits in the
 *   coach's calendar, has places, and joins through /api/classes/:id/join
 *   with no membership. Taking the post down cancels it and tells whoever
 *   was coming.
 * - An offer is a row in `discounts` marked `in_app`: Plans and prices shows
 *   the lower price and Checkout charges it, with no code to type. Taking the
 *   post down ends the offer.
 *
 * A phone notification about news is marketing, so it goes only to people who
 * asked for it (news_prefs, off until they turn it on in the app, with the
 * time they did).
 */
const KINDS = ['news', 'event', 'offer'];
const APPLIES = ['any', 'plan', 'package'];
const KEEP_DAYS = 90;

function schema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS news_posts (
      id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('news','event','offer')), title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL, discount_id TEXT REFERENCES discounts(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS news_posts_coach ON news_posts(coach_id, created_at);
    CREATE TABLE IF NOT EXISTS news_prefs (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, notify INTEGER NOT NULL, at TEXT NOT NULL);`);
}

const wantsNews = (db, userId) => !!db.prepare('SELECT 1 FROM news_prefs WHERE user_id=? AND notify=1').get(userId);
const offText = d => (d.kind === 'percent' ? `${(d.value / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 })}% off` : `£${(d.value / 100).toFixed(2).replace(/\.00$/, '')} off`);

/** One post as `viewer` sees it, or null when there is nothing left of it to show a client (over, cancelled, ended). */
function postOut(db, p, viewer, now) {
  const coach = viewer.role === 'coach';
  const out = { id: p.id, kind: p.kind, title: p.title, body: p.body, at: p.created_at, over: false, event: null, offer: null };
  if (p.kind === 'event') {
    const b = p.booking_id ? db.prepare('SELECT * FROM bookings WHERE id=? AND cancelled_at IS NULL').get(p.booking_id) : null;
    out.over = !b || Date.parse(b.end) <= now.getTime();
    if (b) {
      const going = db.prepare('SELECT u.id, u.name FROM class_attendees a JOIN users u ON u.id=a.user_id WHERE a.booking_id=? ORDER BY u.name').all(b.id);
      out.event = { bookingId: b.id, start: b.start, end: b.end, location: b.location, capacity: b.capacity, placesLeft: Math.max(0, b.capacity - going.length),
        joined: going.some(g => g.id === viewer.id), ...(coach ? { going: going.map(g => ({ id: g.id, name: g.name })) } : {}) };
    }
  }
  if (p.kind === 'offer') {
    const d = p.discount_id ? db.prepare('SELECT * FROM discounts WHERE id=?').get(p.discount_id) : null;
    out.over = !d || !d.active || (!!d.ends_on && d.ends_on < londonDay(now));
    if (d) {
      const used = db.prepare('SELECT COUNT(*) n FROM discount_redemptions WHERE discount_id=? AND (? OR client_id=?)').get(d.id, coach ? 1 : 0, viewer.id).n;
      out.offer = { label: offText(d), appliesTo: d.applies_to, endsOn: d.ends_on, ...(coach ? { used } : { used: used > 0, newMembersOnly: d.applies_to === 'plan' && !!liveSubscription(db, viewer.id) }) };
    }
  }
  return out.over && !coach ? null : out;
}

/** GET /api/news: a client's coach's posts that still matter, newest first; a coach sees all of their own. */
function list(_req, ctx) {
  const { db, user } = ctx;
  const now = requestNow(ctx), coach = user.role === 'coach';
  const since = coach ? '' : new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString();
  // An event or offer that is still on shows however long ago it was posted.
  const rows = db.prepare("SELECT * FROM news_posts WHERE coach_id=? AND (created_at>=? OR kind<>'news') ORDER BY created_at DESC, id LIMIT 200").all(coach ? user.id : user.coach_id, since);
  return { news: rows.map(p => postOut(db, p, user, now)).filter(Boolean).slice(0, coach ? 200 : 30), notify: wantsNews(db, user.id) };
}

function eventFields(b, cur = null) {
  const start = b.start === undefined && cur ? cur.start : instant(b.start, 'start'), end = b.end === undefined && cur ? cur.end : instant(b.end, 'end');
  if (end <= start) fail(400, 'It has to end after it starts');
  if (Date.parse(start) <= Date.now() && start !== cur?.start) fail(400, 'That time has passed');
  return { start, end, location: b.location === undefined && cur ? cur.location : str(b.location ?? '', 'location', { max: 80, min: 0 }),
    capacity: b.capacity === undefined && cur ? cur.capacity : num(b.capacity, 'capacity', { min: 1, max: 100, int: true }) };
}

function offerFields(b, now) {
  const kind = oneOf(b.off, 'off', ['percent', 'fixed']);
  const endsOn = dayParam(b.endsOn, 'endsOn');
  if (endsOn < londonDay(now)) fail(400, 'The last day has passed');
  // In basis points or pence, as `discounts` keeps them. Never the whole price: Stripe can't take a payment of nothing.
  return { kind, value: num(b.value, 'value', { min: 1, max: kind === 'percent' ? 9000 : 1_000_000, int: true }), appliesTo: oneOf(b.appliesTo, 'appliesTo', APPLIES), endsOn };
}

/** POST /api/news {kind, title, body?, notify?, …}: event {start, end, location, capacity}; offer {off:'percent'|'fixed', value, appliesTo, endsOn}. */
function create(_req, ctx) {
  requireCoach(ctx);
  const { db, user } = ctx, b = ctx.body, now = requestNow(ctx);
  const kind = oneOf(b.kind, 'kind', KINDS), title = str(b.title, 'title', { max: 80 }), body = str(b.body ?? '', 'body', { max: 1000, min: 0 });
  const event = kind === 'event' ? eventFields(b) : null, offer = kind === 'offer' ? offerFields(b, now) : null;
  const id = newId('nw');
  tx(db, () => {
    const bookingId = event ? insertClass(db, { coachId: user.id, title, ...event, free: true }) : null;
    const discountId = offer ? newId('dc') : null;
    if (offer) {
      db.prepare(`INSERT INTO discounts (id, coach_id, code, name, kind, value, applies_to, ends_on, per_client_max, active, in_app, origin, created_at)
        VALUES (?,?,NULL,?,?,?,?,?,1,1,1,'manual',?)`).run(discountId, user.id, title, offer.kind, offer.value, offer.appliesTo, offer.endsOn, nowIso());
    }
    db.prepare('INSERT INTO news_posts (id, coach_id, kind, title, body, booking_id, discount_id, created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, user.id, kind, title, body, bookingId, discountId, now.toISOString());
  });
  const told = b.notify === true ? tell(ctx, { id, title, body }) : 0;
  return { post: postOut(db, db.prepare('SELECT * FROM news_posts WHERE id=?').get(id), user, now), told };
}

/** Everyone of this coach's who asked to hear; returns how many. */
function tell(ctx, { id, title, body }) {
  const people = ctx.db.prepare(`SELECT u.id FROM users u JOIN news_prefs n ON n.user_id=u.id AND n.notify=1
    WHERE u.role='client' AND u.coach_id=? AND u.notifications_on<>0 AND u.is_demo=?`).all(ctx.user.id, ctx.user.is_demo);
  for (const p of people) notify(ctx.db, ctx.config, p.id, { title, body: body || 'Open the app to see more', kind: 'news', id });
  return people.length;
}

/** Tell those coming to an event that it changed: they signed up for it, so this isn't marketing. */
function tellGoing(ctx, bookingId, title, body) {
  for (const a of ctx.db.prepare('SELECT user_id id FROM class_attendees WHERE booking_id=?').all(bookingId)) notify(ctx.db, ctx.config, a.id, { title, body, kind: 'news' });
}
const when = iso => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replaceAll(',', '');

/** PUT /api/news/:id: the words, and an event's time, place and size. An offer's terms are fixed once people have seen them. */
function update(_req, ctx) {
  requireCoach(ctx);
  const { db } = ctx, b = ctx.body, p = ownRow(ctx, 'news_posts', ctx.params.id);
  const title = b.title === undefined ? p.title : str(b.title, 'title', { max: 80 }), body = b.body === undefined ? p.body : str(b.body ?? '', 'body', { max: 1000, min: 0 });
  const cur = p.booking_id ? db.prepare('SELECT * FROM bookings WHERE id=?').get(p.booking_id) : null;
  const e = cur && Date.parse(cur.start) > Date.now() ? eventFields(b, cur) : null;
  if (e) {
    const going = db.prepare('SELECT COUNT(*) n FROM class_attendees WHERE booking_id=?').get(cur.id).n;
    if (e.capacity < going) fail(409, `${going} people are already coming`);
  }
  tx(db, () => {
    db.prepare('UPDATE news_posts SET title=?, body=? WHERE id=?').run(title, body, p.id);
    if (e) db.prepare('UPDATE bookings SET title=?, start=?, end=?, location=?, capacity=? WHERE id=?').run(title, e.start, e.end, e.location, e.capacity, cur.id);
  });
  if (e && (e.start !== cur.start || e.location !== cur.location)) tellGoing(ctx, cur.id, `${title} has changed`, `Now ${when(e.start)}${e.location ? `, ${e.location}` : ''}`);
  return { post: postOut(db, db.prepare('SELECT * FROM news_posts WHERE id=?').get(p.id), ctx.user, requestNow(ctx)) };
}

/** DELETE /api/news/:id: takes the post down, and with it an event still to come or an offer still on. */
function remove(_req, ctx) {
  requireCoach(ctx);
  const { db } = ctx, p = ownRow(ctx, 'news_posts', ctx.params.id);
  const b = p.booking_id ? db.prepare('SELECT * FROM bookings WHERE id=? AND cancelled_at IS NULL').get(p.booking_id) : null;
  const coming = b && Date.parse(b.start) > Date.now();
  if (coming) tellGoing(ctx, b.id, `${b.title} is cancelled`, `It was ${when(b.start)}. Sorry about that.`);
  tx(db, () => {
    if (coming) db.prepare('DELETE FROM bookings WHERE id=?').run(b.id);
    if (p.discount_id) db.prepare('UPDATE discounts SET active=0 WHERE id=?').run(p.discount_id);
    db.prepare('DELETE FROM news_posts WHERE id=?').run(p.id);
  });
  return { ok: true };
}

/** PUT /api/news/notify {on}: whether this person wants a notification about news, events and offers. */
function setNotify(_req, ctx) {
  if (typeof ctx.body.on !== 'boolean') fail(400, 'on must be true or false');
  ctx.db.prepare('INSERT INTO news_prefs (user_id, notify, at) VALUES (?,?,?) ON CONFLICT (user_id) DO UPDATE SET notify=excluded.notify, at=excluded.at').run(ctx.user.id, ctx.body.on ? 1 : 0, nowIso());
  return { notify: ctx.body.on };
}

export const feature = {
  name: 'news',
  schema,
  routes(r) {
    r.add('GET', '/api/news', list);
    r.add('POST', '/api/news', create);
    r.add('PUT', '/api/news/notify', setNotify);
    r.add('PUT', '/api/news/:id', update);
    r.add('DELETE', '/api/news/:id', remove);
  },
  exportFor(db, user) {
    const pref = db.prepare('SELECT notify, at FROM news_prefs WHERE user_id=?').get(user.id);
    return { notifications: pref ? { on: !!pref.notify, since: pref.at } : null,
      ...(user.role === 'coach' ? { posts: db.prepare('SELECT kind, title, body, created_at at FROM news_posts WHERE coach_id=? ORDER BY created_at').all(user.id) } : {}) };
  },
};
