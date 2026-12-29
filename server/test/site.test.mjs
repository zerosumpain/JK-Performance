import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makeWorld } from './helpers.mjs';
import { includes, sitePage, withoutMetadata } from '../site.mjs';

let w;
before(async () => { w = await makeWorld({ config: { siteUrl: 'https://trainwithjk.com' } }); });
after(() => w.close());

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from([0xff, 0xe0, 0, 4, 1, 2]), Buffer.from([0xff, 0xe1, 0, 12]), Buffer.from('GPS HERE!!'), Buffer.from([0xff, 0xdb, 0, 3, 9]), Buffer.from([0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9])]);
const upload = async purpose => (await w.call('POST', `/api/media?purpose=${purpose}`, { as: w.coach, raw: JPEG, headers: { 'content-type': 'image/jpeg' } })).body;
const site = (method, body) => w.ok(method, '/api/coach/site', { as: w.coach, body });

test('site: prices, packs and offers are the ones the app shows a new client', async () => {
  await w.ok('PUT', '/api/coach/plans/performance', { as: w.coach, body: { monthlyPence: 12300, name: 'Performance Plus' } });
  await w.ok('PUT', '/api/coach/plans/elite', { as: w.coach, body: { listed: false } });
  await w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: 'Five sessions', description: '', sessions: 5, pricePence: 25000, validDays: 90, bookingKind: 'inperson', listed: true } });
  await w.ok('POST', '/api/billing/packages', { as: w.coach, body: { name: 'Hidden pack', description: '', sessions: 1, pricePence: 5000, validDays: 90, bookingKind: 'inperson', listed: false } });
  await w.ok('POST', '/api/news', { as: w.coach, body: { kind: 'offer', title: 'New year offer', off: 'percent', value: 1000, appliesTo: 'any', endsOn: '2099-01-31' } });
  const fresh = await w.signIn('new-one', 'new@example.com', { givenName: 'New', familyName: 'One' });
  const app = await w.ok('GET', '/api/plans', { as: fresh }), packs = await w.ok('GET', '/api/packages', { as: fresh });
  const { prices } = sitePage(w.db, w.config);
  assert.deepEqual(prices.plans.map(p => [p.id, p.name, p.monthlyPence, p.annualPence, p.sessionPence, p.offer]),
    app.plans.filter(p => p.id !== 'none' && p.listed).map(p => [p.id, p.name, p.monthlyPence, p.annualPence, p.sessionPence, p.offer]));
  assert.deepEqual(prices.packs, packs.packages);
  assert.equal(prices.plans.find(p => p.id === 'performance').offer.monthlyPence, 11070);
  assert.deepEqual(prices.packs.map(p => [p.name, p.offer.pricePence]), [['Five sessions', 22500]]);
  assert.equal(prices.plans.some(p => p.id === 'elite'), false);
});

test('site: a plan that builds on the one before says so', () => {
  const titles = new Map([['programme', 'Your programme'], ['messaging', 'Message your coach'], ['habits', 'Daily habits'], ['sessions', '1:1 sessions'], ['checkin', 'Weekly check-in']]);
  const plan = (name, features, credits = 0, rest = {}) => ({ name, features, credits, creditsPer: 'month', creditTypes: null, lines: [], ...rest });
  const a = plan('Foundation', ['programme', 'messaging', 'habits']), b = plan('Performance', ['programme', 'messaging', 'habits', 'checkin', 'sessions'], 2);
  assert.deepEqual(includes(b, a, titles), ['Everything in Foundation', '2 sessions with JK a month', 'Weekly check-in']);
  // It has to be true in any order and in the trainer's own words.
  const less = { ...b, name: 'Less', credits: 1 }, weekly = { ...b, name: 'Weekly', credits: 1, creditsPer: 'week' }, own = { ...a, lines: ['A kit bag'] };
  for (const [p, before] of [[less, b], [weekly, b], [b, own], [a, b], [{ ...b, name: 'Twin' }, b]]) assert.doesNotMatch(includes(p, before, titles).join(), /Everything/);
  assert.deepEqual(includes({ ...b, lines: ['A kit bag', 'Track days'] }, own, titles), ['Everything in Foundation', '2 sessions with JK a month', 'Weekly check-in', 'Track days']);
  assert.equal(includes({ ...weekly, sessionTypes: [{ id: 'st_1', name: 'Sports massage' }, { id: 'st_2', name: 'Assessment' }] }, null, titles)[0], '1 session with JK a week: Sports massage or Assessment');
  assert.equal(includes({ ...b, credits: 8, creditsPer: 'plan' }, null, titles)[0], '8 sessions with JK in all');
});

test('site: only what the trainer filled in is there, and it belongs to the main coach', async () => {
  const empty = sitePage(w.db, w.config);
  assert.deepEqual([empty.about, empty.where, empty.quotes, empty.qualifications, empty.photos, empty.portrait], ['', '', [], [], [], null]);
  const r = await site('PUT', { about: 'I coach.', qualifications: ['Level 4'], quotes: [{ text: 'Good', name: 'A' }], instagram: 'https://www.instagram.com/some.name/?x=1', services: [{ id: 'group', on: true, title: 'Groups', text: 'Six at a time.' }, { id: 'inperson', title: 'One to one', text: '' }] });
  assert.equal(r.page.instagram, 'some.name');
  const page = sitePage(w.db, w.config);
  assert.deepEqual(page.services.map(s => s.id), ['group', 'inperson'], 'the whole list, in the order it was sent');
  assert.equal(page.about, 'I coach.');
  assert.equal((await w.call('PUT', '/api/coach/site', { as: w.client, body: {} })).status, 403);
  assert.equal((await w.call('PUT', '/api/coach/site', { as: w.coach, body: { instagram: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await w.call('PUT', '/api/coach/prefs/site.page', { as: w.coach, body: { value: { about: 1 } } })).status, 400);
});

test('site: strangers get only the photos on the page, without the camera\'s notes', async () => {
  const mine = await upload('site'), face = await upload('avatar'), other = await upload('other');
  assert.equal((await w.call('GET', `/site/photo/${mine.id}`)).status, 404);
  await site('PUT', { photos: [{ id: mine.id, alt: 'Training' }] });
  const got = await w.call('GET', `/site/photo/${mine.id}`);
  assert.equal(got.status, 200);
  assert.doesNotMatch(got.body.toString('latin1'), /GPS/);
  assert.equal((await w.call('GET', `/site/photo/${face.id}`)).status, 404, 'the portrait is for clients until it is put on the page');
  await site('PUT', { portrait: true });
  assert.equal((await w.call('GET', `/site/photo/${face.id}`)).status, 200);
  assert.equal((await w.call('GET', `/site/photo/${other.id}`)).status, 404);
  assert.equal((await w.call('POST', '/api/media?purpose=site', { as: w.client, raw: JPEG, headers: { 'content-type': 'image/jpeg' } })).status, 403);
  assert.equal(withoutMetadata(JPEG, 'jpg').length, JPEG.length - 14);
});

test('site: the enquiry form works before the trainer has saved one, and says what they want', async () => {
  const form = sitePage(w.db, w.config).enquiry;
  assert.equal(form.slug, 'train-with-jk');
  const r = await w.call('POST', '/enquire/train-with-jk', { raw: new URLSearchParams({ name: 'Ann', email: 'ann@example.com', consent: 'yes', interest: 'plan:performance' }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' } });
  assert.equal(r.status, 200);
  const { leads } = await w.ok('GET', '/api/leads', { as: w.coach });
  assert.deepEqual([leads[0].name, leads[0].answers.interest, leads[0].valuePence], ['Ann', 'Performance Plus', 12300]);
  await w.ok('PUT', '/api/leads/form', { as: w.coach, body: { slug: 'train-with-jk', title: 'Train with JK', intro: '', active: false } });
  assert.equal(sitePage(w.db, w.config).enquiry, null);
  assert.equal((await w.call('GET', '/enquire/train-with-jk')).status, 404);
});

test('site: each plan says which one it builds on and what it adds, for the plates on the bar', async () => {
  await w.ok('PUT', '/api/coach/plans/elite', { as: w.coach, body: { listed: true } });
  const plans = sitePage(w.db, w.config).prices.plans.filter(p => !p.perSession);
  assert.deepEqual(plans.map(p => [p.id, p.on]), [['foundation', null], ['performance', 'foundation'], ['elite', 'performance']]);
  assert.deepEqual(plans[0].adds, plans[0].features);
  plans.slice(1).forEach((p, i) => {
    assert.equal(p.moreSessions, p.credits - plans[i].credits);
    for (const a of p.adds) assert.ok(p.features.includes(a) && (a === 'sessions' || !plans[i].features.includes(a)), `${p.name} adds ${a}`);
  });
});

test('site: the standard questions saved unchanged stay the standard ones', async () => {
  const single = async () => (await w.call('GET', '/')).body.toString().includes('Can I just book sessions?');
  assert.equal(await single(), true);
  const { page } = await site('GET');
  await site('PUT', { questions: page.questions });
  assert.equal(await single(), true);
  await site('PUT', { questions: page.questions.slice(1) });
  assert.equal(await single(), false);
  await site('PUT', { questions: null });
  assert.equal(await single(), true);
});

test('site: About JK is what the page says, for a client their own coach and for a coach themselves', async () => {
  await site('PUT', { about: 'I coach.', where: 'The park', qualifications: ['Level 3'], quotes: [{ text: 'Good', name: 'Ann' }], headline: '', services: null });
  const about = await w.ok('GET', '/api/site', { as: w.client }), page = sitePage(w.db, w.config);
  assert.deepEqual([about.about, about.where, about.qualifications, about.quotes, about.headline], ['I coach.', 'The park', ['Level 3'], [{ text: 'Good', name: 'Ann' }], '']);
  assert.deepEqual(about.services.map(s => [s.title, s.cost?.text ?? null]), page.services.map(s => [s.title, s.cost?.text ?? null]));
  assert.match(about.avatarUrl, /^\/api\/media\//);
  assert.deepEqual(Object.keys(about).sort(), ['about', 'avatarUrl', 'headline', 'instagram', 'intro', 'name', 'photos', 'qualifications', 'questions', 'quotes', 'services', 'where'], 'nothing else');
  // A plan that is all in the app: its price is on the page, and marked as one a phone may not show.
  assert.deepEqual(about.services.filter(s => s.cost).map(s => [s.id, s.cost.onPhones]), [['inperson', true], ['video', true], ['app', false], ['nutrition', true]]);
  assert.equal((await w.call('GET', '/api/site')).status, 401);
  // Not written yet: the words the page stands in with, not nothing.
  await site('PUT', { about: '' });
  const stand = (await w.ok('GET', '/api/site', { as: w.client })).about, html = (await w.call('GET', '/')).body.toString();
  assert.equal(stand.split('\n').length, 2);
  for (const p of stand.split('\n')) assert.ok(html.includes(p), p);
  await site('PUT', { about: 'I coach.' });

  // Another coach's client sees that coach and their photos, which nobody signed out can open.
  const other = w.user('Other Coach', 'coach'), theirs = w.user('Their Client', 'client', other.id);
  const up = await w.ok('POST', '/api/media?purpose=site', { as: other, raw: JPEG, headers: { 'content-type': 'image/jpeg' } });
  await w.ok('PUT', '/api/coach/site', { as: other, body: { about: 'Someone else', photos: [{ id: up.id, alt: 'Hill' }] } });
  const seen = await w.ok('GET', '/api/site', { as: theirs });
  assert.deepEqual([seen.name, seen.about, seen.avatarUrl, seen.photos], ['Other Coach', 'Someone else', null, [{ url: `/site/photo/${up.id}`, alt: 'Hill' }]]);
  assert.equal((await w.ok('GET', '/api/site', { as: other })).about, 'Someone else');
  assert.deepEqual([(await w.call('GET', seen.photos[0].url)).status, (await w.call('GET', seen.photos[0].url, { as: w.client })).status], [404, 404]);
  const got = await w.call('GET', seen.photos[0].url, { as: theirs });
  assert.deepEqual([got.status, got.headers.get('cache-control')], [200, 'private, max-age=3600']);
  assert.doesNotMatch(got.body.toString('latin1'), /GPS/);
});

const seg = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
/** An EXIF block as a camera writes it: which way up (tag 0x0112), then where it was taken. */
const exif = (turn, le) => {
  const n16 = v => (le ? [v & 255, v >> 8] : [v >> 8, v & 255]), n32 = v => (le ? [v, 0, 0, 0] : [0, 0, 0, v]);
  return seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from(le ? 'II' : 'MM'), Buffer.from([...n16(42), ...n32(8), ...n16(1), ...n16(0x0112), ...n16(3), ...n32(1), ...n16(turn), 0, 0, ...n32(0)]), Buffer.from('GPS HERE')]));
};

test('site: a photo keeps which way up it goes and its colours, and loses everything else', () => {
  const icc = seg(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01colour')), scan = Buffer.from([0xff, 0xda, 0, 2, 7, 0xff, 0, 8, 0xff, 0xd0, 9]), end = Buffer.from([0xff, 0xd9]);
  // Two runs of picture data, as a progressive JPEG has.
  const picture = turn => Buffer.concat([Buffer.from([0xff, 0xd8]), exif(turn, true), icc, seg(0xe2, Buffer.from('MPF\0second at 999')), seg(0xdb, Buffer.from([0, 1])), scan, seg(0xc4, Buffer.from([5])), scan, end]);
  const phone = Buffer.concat([picture(6), Buffer.from([0xff, 0xd8]), exif(1, false), Buffer.from('GPS SECOND'), scan, end]);
  const out = withoutMetadata(phone, 'jpg'), text = out.toString('latin1');
  assert.doesNotMatch(text, /GPS|MPF|SECOND/);
  assert.match(text, /ICC_PROFILE/);
  assert.equal(text.split('\xff\xda').length, 3, 'both runs are there');
  assert.deepEqual([...out.subarray(-2)], [0xff, 0xd9]);
  assert.equal(text.split('\xff\xd8').length, 2, 'one picture');
  assert.equal(text.split('Exif\0\0').length, 2);
  assert.deepEqual([...out.subarray(12, 38)], [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  assert.doesNotMatch(withoutMetadata(picture(1), 'jpg').toString('latin1'), /Exif/, 'upright already: nothing to say');
  assert.equal(withoutMetadata(out, 'jpg').compare(out), 0, 'and it can be done twice');
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from([0, 0, 0, 0]), Buffer.from('IEND'), Buffer.alloc(4), Buffer.from('GPS AFTER')]);
  assert.doesNotMatch(withoutMetadata(png, 'png').toString('latin1'), /GPS/);
});

test('site: services are the trainer\'s own list, and a price beside one goes when what it points at goes', async () => {
  const get = () => w.ok('GET', '/api/coach/site', { as: w.coach }), shown = () => sitePage(w.db, w.config).services.map(s => [s.title, s.cost?.text ?? null]);
  await w.ok('PUT', '/api/coach/plans/elite', { as: w.coach, body: { listed: false } });
  // A page saved before there was a list: changes by id, everything else as it came.
  w.db.prepare("UPDATE coach_prefs SET value=json_set(value, '$.services', json(?)) WHERE coach_id=? AND key='site.page'").run(JSON.stringify({ group: { on: true, title: 'Groups', text: 'Six at a time.' } }), w.coach.id);
  assert.deepEqual((await get()).page.services.map(s => [s.id, s.on, s.title, s.price]),
    [['inperson', true, 'One to one', 'auto'], ['video', true, 'Live by video', 'auto'], ['group', true, 'Groups', 'auto'], ['app', true, 'Your programme', 'auto'], ['nutrition', true, 'Nutrition', 'auto']]);
  assert.deepEqual(shown(), [['One to one', '£45 a session'], ['Live by video', '£123 a month, with Performance Plus'], ['Groups', 'Book in the app'], ['Your programme', '£59 a month, with Foundation']], 'nutrition is not on sale');

  const { types } = await w.ok('POST', '/api/coach/session-types', { as: w.coach, body: { name: 'Sports massage', kind: 'inperson', minutes: 45, pricePence: 5000 } });
  const massage = types.find(t => t.name === 'Sports massage').id, pack = (await w.ok('GET', '/api/billing/packages', { as: w.coach })).packages.find(p => p.listed).id;
  const { added } = await w.ok('POST', '/api/coach/plans', { as: w.coach, body: { name: 'Race block', prices: [{ every: 'once', pence: 24000, lasts: { count: 12, unit: 'week' } }], features: ['programme'] } });
  const { added: ask } = await w.ok('POST', '/api/coach/plans', { as: w.coach, body: { name: 'Anything else', prices: [{ every: 'adhoc', show: 'ask' }], lines: ['We work it out together'] } });
  assert.deepEqual((await get()).priceChoices.filter(c => /massage|Race|Anything/.test(c.label)), [{ value: `plan:${added}`, label: 'Race block, £240 for 12 weeks' }, { value: `plan:${ask}`, label: 'Anything else, enquire' }, { value: `type:${massage}`, label: 'Sports massage, £50 a session' }]);
  const svc = (title, price) => ({ title, text: 'Words.', price });
  const r = await site('PUT', { services: [svc('Massage', `type:${massage}`), { id: 'app', title: 'Programmes', text: 'Written for you.', price: `plan:${added}` }, svc('Five', `pack:${pack}`), svc('Odd jobs', `plan:${ask}`), svc('Talks', null)] });
  assert.match(r.page.services[0].id, /^sv_/);
  assert.deepEqual(shown(), [['Massage', '£50 a session'], ['Programmes', '£240 for 12 weeks, with Race block'], ['Five', '£225 for five'], ['Odd jobs', 'Enquire'], ['Talks', null]]);
  // Reordered by id, ids kept; hidden, switched off or gone means no price, never an old one.
  const back = await site('PUT', { services: [...r.page.services].reverse() });
  assert.deepEqual(back.page.services.map(s => s.id), r.page.services.map(s => s.id).reverse());
  await w.ok('DELETE', `/api/coach/plans/${ask}`, { as: w.coach });
  await w.ok('PUT', `/api/coach/plans/${added}`, { as: w.coach, body: { listed: false } });
  await w.ok('PUT', `/api/coach/session-types/${massage}`, { as: w.coach, body: { active: false } });
  await w.ok('PUT', `/api/billing/packages/${pack}`, { as: w.coach, body: { listed: false } });
  assert.deepEqual(shown().map(x => x[1]), [null, null, null, null, null]);
  await site('PUT', { services: back.page.services }); // the studio can still save the page
  await w.ok('PUT', `/api/billing/packages/${pack}`, { as: w.coach, body: { listed: true } });

  const bad = body => w.call('PUT', '/api/coach/site', { as: w.coach, body: { services: body } }).then(x => x.status);
  assert.deepEqual(await Promise.all([bad([svc('X', 'plan:nope')]), bad([svc('X', 'auto')]), bad([svc('', null)]), bad(Array.from({ length: 13 }, () => svc('X', null))), bad([back.page.services[0], back.page.services[0]])]), [400, 400, 400, 400, 400]);
  await site('PUT', { services: [] });
  assert.deepEqual(shown(), []);
  await site('PUT', { services: null });
  assert.equal((await get()).page.services.length, 5);
});
