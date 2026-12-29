import { coachIdOf, requireCoach } from './access.mjs';
import { fail, failWith, num, oneOf, str } from './http.mjs';
import { money } from './prices.mjs';
import { newId, nowIso, tx } from './store.mjs';
import { addDays, londonDay } from './time.mjs';

/**
 * The kinds of session a coach runs, in their words: "Sports massage", 45
 * minutes, at the clinic, £50. `kind` (in person, video, group) stays
 * underneath: calendars, travel gaps and older app builds go by it; the type
 * gives the name, the length, the place and the price.
 *
 * Everyone starts with three, whose ids are their kinds, so a booking, an
 * availability rule or a pack from before types is the standard one of its
 * kind. They can be renamed and switched off, not deleted. A booking keeps the
 * name its type had (bookings.type_name): a new name is for the ones still to
 * come, never for the past.
 */
export const KINDS = ['inperson', 'video', 'group'];
export const KIND_LABEL = { inperson: 'In person', video: 'By video', group: 'In a group' };
const MAX_TYPES = 20;
const STANDARD = [
  { id: 'inperson', name: 'In person', kind: 'inperson', minutes: 60 },
  { id: 'video', name: 'Video call', kind: 'video', minutes: 60 },
  { id: 'group', name: 'Group class', kind: 'group', minutes: 60 },
].map(t => ({ ...t, place: '', pricePence: null, description: '', active: true }));
const isStandard = id => KINDS.includes(id);

const fromRow = r => ({ id: r.id, name: r.name, kind: r.kind, minutes: r.minutes, place: r.place, pricePence: r.price_pence ?? null, description: r.description, active: !!r.active });

/** A coach's session types in their order, the ones switched off included; `gone: true` adds the deleted ones. */
export function typesFor(db, coachId, { gone = false } = {}) {
  const rows = coachId ? new Map(db.prepare('SELECT * FROM session_types WHERE coach_id=?').all(coachId).map(r => [r.id, r])) : new Map();
  const list = STANDARD.map((t, i) => ({ type: rows.has(t.id) ? fromRow(rows.get(t.id)) : { ...t }, at: rows.get(t.id)?.position ?? i }));
  for (const [id, r] of rows) if (!isStandard(id) && (gone || !r.deleted_at)) list.push({ type: fromRow(r), at: r.position });
  return list.sort((a, b) => a.at - b.at).map(x => x.type);
}

/** The type a request without one means: the standard one of its kind, or the first of that kind still switched on. */
export function typeOfKind(types, kind) {
  const on = types.filter(t => t.active && t.kind === kind);
  return on.find(t => t.id === kind) ?? on[0] ?? null;
}

/** The type a request names by `typeId`, else by `kind` (older apps). `kinds` are the ones allowed here. */
export function wantedType(db, coachId, { typeId, kind }, kinds) {
  const types = typesFor(db, coachId);
  if (typeId !== undefined && typeId !== null) {
    const t = types.find(x => x.id === typeId && kinds.includes(x.kind));
    if (!t) fail(400, 'That kind of session isn\'t there any more');
    if (!t.active) fail(409, `${t.name} can't be booked at the moment`);
    return t;
  }
  const k = oneOf(kind, 'kind', kinds);
  return typeOfKind(types, k) ?? fail(409, 'That kind of session can\'t be booked at the moment');
}

/** The type a booking was made as; one from before types is the standard one of its kind. */
export const typeIdOf = b => b.type_id ?? b.kind;
/** What to keep on a booking as its name: null for a standard type nobody renamed, which reads as it always has ("1:1", "Video call"). */
export const nameToKeep = type => (STANDARD.some(s => s.id === type.id && s.name === type.name) ? null : type.name);
const PLAIN = { inperson: '1:1', video: 'Video call', group: 'Group class' };
/** A booking's name for a line of text: its type's name when it was booked, else the plain word for its kind. */
export const bookingName = b => b.type_name ?? PLAIN[b.kind] ?? 'Session';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** What the client reads for a session, the same on every screen: the title the coach wrote, else what it is for, else the title the server gave it. */
export function sessionTitle(b) {
  if (!b.purpose || (b.title && !b.title.startsWith(`${bookingName(b)} with `))) return b.title;
  if (b.purpose === 'review') return 'Accountability with JK';
  // A planning session plans the month ahead: one late in November plans December.
  return `Plan ${MONTHS[Number(addDays(londonDay(new Date(b.start)), 14).slice(5, 7)) - 1]} with JK`;
}

/**
 * Does something that counts for `typeIds` (a list, or null) or, without one, for a `kind` ('any' for all) cover this
 * booking? A pack's sessions and a plan's allowance both ask it.
 */
export const covers = ({ typeIds = null, kind = 'any' }, booking) =>
  (typeIds?.length ? typeIds.includes(typeIdOf(booking)) : kind === 'any' || kind === booking.kind);

/** What a pack is good for, in words that follow "10 sessions": "(Sports massage or Assessment)", "in person", or nothing when it is good for any. */
export function countsForText(db, coachId, { typeIds = null, kind = 'any' }) {
  const names = typeRefs(db, coachId, typeIds)?.map(t => t.name) ?? [];
  return names.length ? `(${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]})` : KIND_LABEL[kind]?.toLowerCase() ?? '';
}

export const typeIdsFrom = (db, coachId, raw, name = 'types') => {
  if (raw === null || raw === undefined) return null;
  const own = typesFor(db, coachId).map(t => t.id);
  if (!Array.isArray(raw) || raw.some(t => !own.includes(t))) fail(400, `${name} must be your own session types`);
  return raw.length ? [...new Set(raw)] : null;
};
/** The one kind these types share, or 'any': what an app that only knows kinds is told. */
export const kindOfTypes = (types, ids) => { const kinds = new Set(types.filter(t => ids.includes(t.id)).map(t => t.kind)); return kinds.size === 1 ? [...kinds][0] : 'any'; };
/** `[{id, name}]` for a list of ids, deleted types included, in the coach's order; null stays null (counts for any). */
export const typeRefs = (db, coachId, ids) => (ids ? typesFor(db, coachId, { gone: true }).filter(t => ids.includes(t.id)).map(t => ({ id: t.id, name: t.name })) : null);

// MARK: - Routes

const typeOut = t => ({ ...t, kindLabel: KIND_LABEL[t.kind], priceText: t.pricePence ? money(t.pricePence) : null, standard: isStandard(t.id) });

/**
 * Where a type is used, in words, so the studio can say why it can only be switched off. Empty when it can go. Its
 * bookable times don't hold it back: they are the type's own and go with it.
 */
function usesOf(db, coachId, id) {
  const has = (sql, ...args) => !!db.prepare(`SELECT 1 FROM ${sql} LIMIT 1`).get(...args), like = `%${JSON.stringify(id)}%`;
  // These columns come with a feature's own schema, so ask first.
  const col = (table, name) => !!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, name);
  return [
    has('bookings WHERE coach_id=? AND type_id=?', coachId, id) && 'sessions in your calendar',
    has('plan_settings WHERE coach_id=? AND deleted_at IS NULL AND credit_types LIKE ?', coachId, like) && 'a plan',
    col('packages', 'type_ids') && (has('packages WHERE coach_id=? AND type_ids LIKE ?', coachId, like) || has('client_packages WHERE coach_id=? AND type_ids LIKE ?', coachId, like)) && 'a pack',
    col('waitlist', 'type_id') && has("waitlist WHERE coach_id=? AND type_id=? AND status IN ('waiting','offered')", coachId, id) && 'the waitlist',
    col('campaign_activities', 'link_ref') && has("campaign_activities WHERE kind='session' AND archived=0 AND link_ref=? AND campaign_id IN (SELECT id FROM campaigns WHERE coach_id=?)", id, coachId) && 'a campaign',
    col('automations', 'trigger') && has('automations WHERE coach_id=? AND trigger LIKE ?', coachId, like) && 'an automation',
  ].filter(Boolean);
}

/**
 * A renamed type is called that on the sessions still to come, everywhere they are read, and so is their title where it was the
 * automatic one. What has happened keeps the name it had.
 */
function renameAhead(db, coachId, cur, next) {
  const coach = db.prepare('SELECT name FROM users WHERE id=?').get(coachId).name, as = t => ({ kind: t.kind, type_name: nameToKeep(t) });
  const title = t => (t.kind === 'group' ? t.name : `${bookingName(as(t))} with ${coach}`), was = [title(cur), ...(cur.kind === 'group' ? [bookingName(as(cur))] : [])];
  for (const b of db.prepare('SELECT id, title FROM bookings WHERE coach_id=? AND COALESCE(type_id, kind)=? AND free=0 AND start>? AND cancelled_at IS NULL').all(coachId, cur.id, nowIso())) {
    db.prepare('UPDATE bookings SET type_name=?, title=? WHERE id=?').run(nameToKeep(next), was.includes(b.title) ? title(next) : b.title, b.id);
  }
}

/** Change the coach's saved bookable times in place; nothing to do for one who never saved any. */
function editRules(db, coachId, edit) {
  const row = db.prepare('SELECT body FROM availability WHERE coach_id=?').get(coachId);
  if (row) db.prepare('UPDATE availability SET body=? WHERE coach_id=?').run(JSON.stringify({ rules: edit(JSON.parse(row.body).rules) }), coachId);
}

/** GET /api/session-types: a coach's own, all of them; a client's coach's, the ones that can be booked. */
function list(_req, ctx) {
  const coach = ctx.user.role === 'coach', types = typesFor(ctx.db, coachIdOf(ctx.user));
  return { types: (coach ? types : types.filter(t => t.active)).map(t => ({ ...typeOut(t), ...(coach ? { canDelete: !isStandard(t.id) && !usesOf(ctx.db, ctx.user.id, t.id).length } : {}) })) };
}

function save(db, coachId, t, position) {
  db.prepare(`INSERT INTO session_types (coach_id, id, name, kind, minutes, place, price_pence, description, position, active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (coach_id, id) DO UPDATE SET name=excluded.name, kind=excluded.kind, minutes=excluded.minutes, place=excluded.place, price_pence=excluded.price_pence,
      description=excluded.description, position=excluded.position, active=excluded.active, updated_at=excluded.updated_at`)
    .run(coachId, t.id, t.name, t.kind, t.minutes, t.place, t.pricePence, t.description, position, t.active ? 1 : 0, nowIso());
}

function fieldsFrom(ctx, cur, b) {
  const next = {
    id: cur.id, name: str(b.name ?? cur.name, 'name', { max: 40 }),
    kind: isStandard(cur.id) ? cur.kind : oneOf(b.kind ?? cur.kind, 'kind', KINDS),
    minutes: num(b.minutes ?? cur.minutes, 'minutes', { min: 15, max: 240, int: true }),
    place: str(b.place ?? cur.place, 'place', { max: 80, min: 0 }),
    pricePence: b.pricePence === undefined ? cur.pricePence : b.pricePence === null ? null : num(b.pricePence, 'pricePence', { min: 100, max: 100_000, int: true }),
    description: str(b.description ?? cur.description, 'description', { max: 240, min: 0 }),
    active: b.active === undefined ? cur.active : !!b.active,
  };
  if (cur.name && next.kind !== cur.kind && usesOf(ctx.db, ctx.user.id, cur.id).length) fail(409, 'It is in use, so how it happens can\'t change. Add a new one instead');
  if (typesFor(ctx.db, ctx.user.id).some(t => t.id !== cur.id && t.name.toLowerCase() === next.name.toLowerCase())) fail(409, `You already have one called ${next.name}`);
  return next;
}

function add(_req, ctx) {
  requireCoach(ctx);
  const types = typesFor(ctx.db, ctx.user.id);
  if (types.length >= MAX_TYPES) fail(409, `You can have up to ${MAX_TYPES} kinds of session`);
  const t = fieldsFrom(ctx, { id: newId('type'), name: undefined, kind: 'inperson', minutes: 60, place: '', pricePence: null, description: '', active: true }, ctx.body);
  save(ctx.db, ctx.user.id, t, Math.max(types.length, ...ctx.db.prepare('SELECT position FROM session_types WHERE coach_id=?').all(ctx.user.id).map(r => r.position + 1)));
  return { ...list(_req, ctx), added: t.id };
}

function change(_req, ctx) {
  requireCoach(ctx);
  const { db, user } = ctx, types = typesFor(db, user.id), i = types.findIndex(t => t.id === ctx.params.id);
  if (i < 0) fail(404, 'Not found');
  const cur = types[i], next = fieldsFrom(ctx, cur, ctx.body);
  tx(db, () => {
    save(db, user.id, next, db.prepare('SELECT position FROM session_types WHERE coach_id=? AND id=?').get(user.id, cur.id)?.position ?? KINDS.indexOf(cur.id));
    if (next.name !== cur.name) renameAhead(db, user.id, cur, next);
    // Bookable times that had this type's length or place take its new one, as does a place they all share; what was set for one window by hand stays.
    // How it happens goes with them too, and a group has no bookable times: people join the ones in the calendar.
    if (next.minutes !== cur.minutes || next.place !== cur.place || next.kind !== cur.kind) editRules(db, user.id, rules => {
      const places = new Set(rules.filter(r => (r.typeId ?? r.kind) === cur.id).map(r => r.location || ''));
      return rules.filter(r => {
        if ((r.typeId ?? r.kind) !== cur.id) return true;
        if (r.slotMinutes === cur.minutes) r.slotMinutes = next.minutes;
        if (next.place !== cur.place && (places.size === 1 || (r.location || '') === cur.place)) r.location = next.place;
        if (r.kind !== next.kind) { r.kind = next.kind; r.typeId = cur.id; }
        return next.kind !== 'group';
      });
    });
  });
  return list(_req, ctx);
}

/** PUT /api/coach/session-types/order {ids}: every type's id, in the order they should be read. */
function order(_req, ctx) {
  requireCoach(ctx);
  const types = typesFor(ctx.db, ctx.user.id), ids = ctx.body.ids;
  if (!Array.isArray(ids) || ids.length !== types.length || types.some(t => !ids.includes(t.id))) fail(409, 'Your kinds of session have changed since. Open the page again');
  tx(ctx.db, () => ids.forEach((id, i) => save(ctx.db, ctx.user.id, types.find(t => t.id === id), i)));
  return list(_req, ctx);
}

/** One in use is never lost: it can be switched off. One that isn't takes its bookable times with it. */
function remove(_req, ctx) {
  requireCoach(ctx);
  const t = typesFor(ctx.db, ctx.user.id).find(x => x.id === ctx.params.id);
  if (!t) fail(404, 'Not found');
  if (isStandard(t.id)) fail(409, `${t.name} is one of the three everything starts from. Switch it off instead`);
  const uses = usesOf(ctx.db, ctx.user.id, t.id);
  if (uses.length) failWith(409, `${t.name} is used by ${uses.join(' and ')}. Switch it off instead: what is booked stays, and nobody can book a new one.`, { uses });
  tx(ctx.db, () => {
    ctx.db.prepare('UPDATE session_types SET active=0, deleted_at=? WHERE coach_id=? AND id=?').run(nowIso(), ctx.user.id, t.id);
    editRules(ctx.db, ctx.user.id, rules => rules.filter(r => r.typeId !== t.id));
  });
  return list(_req, ctx);
}

export function sessionTypeRoutes(r) {
  r.add('GET', '/api/session-types', list);
  r.add('POST', '/api/coach/session-types', add);
  r.add('PUT', '/api/coach/session-types/order', order);
  r.add('PUT', '/api/coach/session-types/:id', change);
  r.add('DELETE', '/api/coach/session-types/:id', remove);
}
