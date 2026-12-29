import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitted, labelSize, ladder, loadDiscs, platesFor, weekDiscs } from '../src/lib/plates';
import { besides, buildsOn, figure, firstEvery, frequencies, includes, mayBuy, membershipLines, notBefore, offerLine, onOffer, packLine, planPlates, priceAt, readPacks, readPlans, renewalLine, savingWords, sessionsLeft, type Plan, type Price } from '../src/lib/plans';
import type { Membership, Week } from '../src/lib/types';

const price = (every: string, pence: number | null, label: string, per: string, text: string, more: Partial<Price> = {}): Price => ({ every, pence, label, per, text, terms: `${text}.`, monthlyPence: ['once', 'adhoc'].includes(every) ? 0 : 1, ...more });
const MONTH = price('month', 9900, 'Monthly', 'a month', '£99 a month'), YEAR = price('year', 101000, 'Yearly', 'a year', '£1,010 a year'), QUARTER = price('quarter', 16500, 'Every 3 months', 'every 3 months', '£165 every 3 months');
const ONCE = price('once', 24000, 'One payment', 'for 12 weeks', '£240 for 12 weeks'), ASK = price('adhoc', null, 'As you go', '', 'Enquire');
const FEATURES = [{ id: 'programme', title: 'Your programme' }, { id: 'messaging', title: 'Message your coach', short: 'Messages' }, { id: 'habits', title: 'Daily habits' }, { id: 'sessions', title: '1:1 sessions' }, { id: 'nutrition', title: 'Nutrition coaching', short: 'Nutrition' }];
const plan = (p: Partial<Plan>): Plan => readPlans({ plans: [{ id: p.id ?? p.name, name: 'Plan', priceText: p.prices?.[0]?.text, ...p } as Plan] }).plans[0];
const base = plan({ name: 'Base', prices: [MONTH, YEAR], features: ['programme', 'messaging', 'habits'], lines: ['Kit advice.'] });
const more = plan({ name: 'More', prices: [QUARTER], features: [...base.features, 'sessions'], credits: 2, creditsPer: 'week', sessionsText: '2 sessions a week', lines: ['Kit advice.', 'A call at the start of each season'] });

test('a choice of how to pay only when it changes something, in the order the server gives', () => {
  assert.deepEqual(frequencies([plan({ name: 'A', prices: [MONTH] }), plan({ name: 'B', prices: [QUARTER] })]), []);
  assert.deepEqual(frequencies([base, more]).map(f => f.every), ['month', 'year']);
  assert.deepEqual(frequencies([base, plan({ name: 'C', prices: [MONTH, QUARTER, YEAR] })]).map(f => f.label), ['Monthly', 'Every 3 months', 'Yearly']);
  const FOUR = { ...QUARTER, every: 'fourWeeks', label: 'Every 4 weeks' };
  assert.deepEqual(frequencies([plan({ name: 'D', prices: [QUARTER, FOUR] }), base]).map(f => f.every), ['fourWeeks', 'month', 'quarter', 'year'], 'shortest first');
});
test('a price is what the server says, whatever it is: chosen, the usual one, one payment, only words, or not known', () => {
  assert.deepEqual(figure(base, 'year'), { amount: '£1,010', words: 'a year' });
  assert.deepEqual(figure(more, 'year'), { amount: '£165', words: 'every 3 months' }, 'not sold that way: its own');
  assert.deepEqual(figure(plan({ name: 'D', prices: [ONCE] }), null), { amount: '£240', words: 'for 12 weeks' });
  assert.deepEqual(figure(plan({ name: 'E', prices: [ASK] }), 'month'), { amount: null, words: 'Enquire' });
  assert.deepEqual(figure(plan({ name: 'F', pricing: 'perSession', sessionPence: 4500 }), null), { amount: '£45', words: 'a session' });
  assert.equal(priceAt(plan({ name: 'G', prices: [YEAR, MONTH], priceText: '£99 a month' }), null)?.every, 'month');
  assert.equal(offerLine(null), null);
  assert.equal(offerLine({ ...MONTH, offer: { name: 'New year', endsOn: null, pence: 7900, text: '£79 for your first month, then £99 a month' } }), 'New year: £79 for your first month, then £99 a month');
});
test('the choice opens on how they pay now, then monthly, then the usual price, and says what is really saved', () => {
  const saves = (x: Price, pct: number): Price => ({ ...x, saving: { pence: 1, pct, text: '' } });
  const a = plan({ name: 'A', prices: [MONTH, saves(YEAR, 15)] }), b = plan({ name: 'B', prices: [MONTH, saves(YEAR, 20)] }), odd = plan({ name: 'O', prices: [QUARTER, YEAR] });
  assert.deepEqual([firstEvery([a, b], 'year'), firstEvery([a, b], 'once'), firstEvery([a]), firstEvery([odd]), firstEvery([more])], ['year', 'month', 'month', 'quarter', null]);
  assert.deepEqual([savingWords([a], 'year'), savingWords([a, b], 'year'), savingWords([a], 'month')], ['save 15%', 'save up to 20%', null]);
  assert.deepEqual([besides(a, MONTH), firstEvery([])], ['or £1,010 a year', null]);
  const once = plan({ name: 'S', prices: [ONCE] }), four = plan({ name: 'F', prices: [MONTH, QUARTER, YEAR, ONCE] });
  assert.deepEqual([besides(once, once.prices[0]), besides(four, four.prices[0]), besides(plan({ name: 'E', prices: [ASK] }), plan({ name: 'E', prices: [ASK] }).prices[0])], ['paid once, then it ends', 'or 3 other ways to pay', 'Each payment is agreed first']);
});
test('answers saved by, or coming from, an older server never crash and never invent a price', () => {
  const old = readPlans({ plans: [{ id: 'gold', name: 'Gold', monthlyPence: 5900, annualPence: 60000, credits: 2, features: ['programme'] } as unknown as Plan], features: FEATURES }).plans[0];
  assert.deepEqual(figure(old, 'month'), { amount: null, words: '' });
  assert.equal(old.buyable, false);
  assert.deepEqual(includes(old, undefined, FEATURES), ['Your programme']);
  assert.deepEqual([frequencies([old]), renewalLine([old]), readPlans(null).plans, readPacks({}).packages], [[], null, [], []]);
  assert.equal(packLine(readPacks({ packages: [{ id: 'p', name: 'Ten', sessions: 10, validDays: 90 } as never] }).packages[0]), '10 sessions. Use them within 90 days.');
  assert.deepEqual(membershipLines({ plan: 'gold', planName: 'Gold', creditsLeft: 0, creditsTotal: 0 }), []);
  assert.deepEqual(membershipLines({ plan: 'gold', planName: 'Gold', creditsLeft: 0, creditsTotal: 0, subscription: { status: 'active', interval: 'month', currentPeriodEnd: '2027-01-14T09:00:00Z', cancelAtPeriodEnd: true } }), ['Paid until Thursday 14 January, then it ends']);
});
test('a plan says what it adds to the one before it, in words and in plates', () => {
  assert.ok(buildsOn(more, base) && !buildsOn(base, more));
  assert.deepEqual(includes(more, base, FEATURES), ['Everything in Base', '2 sessions with JK a week', 'A call at the start of each season']);
  assert.deepEqual(planPlates(base, undefined, FEATURES), ['Your programme', 'Messages', 'Daily habits', 'Kit advice']);
  assert.deepEqual(planPlates(more, base, FEATURES), ['2 sessions a week', '']);
  const most = { ...more, name: 'Most', credits: 3, features: [...more.features, 'nutrition'] };
  assert.deepEqual(planPlates(most, more, FEATURES), ['1 more session', 'Nutrition']);
  assert.deepEqual(planPlates({ ...most, credits: 2 }, more, FEATURES), ['Nutrition']);
});
test('the phone shows what it may sell and what someone already has; the line under it is only what is true', () => {
  const digital = plan({ name: 'App', prices: [MONTH], soldOnPhones: false }), off = plan({ name: 'Off', prices: [MONTH], listed: false }), once = plan({ name: 'Block', prices: [ONCE] }), all = [plan({ id: 'none' }), digital, off, once];
  assert.deepEqual(onOffer(all, 'none', true).map(p => p.name), ['Block']);
  assert.deepEqual(onOffer(all, 'App', true).map(p => p.name), ['App', 'Block']);
  assert.match(renewalLine([digital, once])!, /renew until you cancel.*one payment ends by itself/);
  assert.match(renewalLine([once])!, /^Nothing renews/);
  assert.equal(renewalLine([plan({ name: 'E', prices: [ASK] })]), null);
});
test('someone reads what they pay and what happens next, one line each', () => {
  const m = { plan: 'p', planName: 'P', creditsLeft: 1, creditsTotal: 2, price: { ...QUARTER }, renewsOn: '2027-02-01', endsOn: null } as Membership;
  assert.deepEqual(membershipLines(m), ['You pay £165 every 3 months', 'Renews Monday 1 February']);
  const once = (direct?: boolean) => membershipLines({ ...m, price: { every: 'once', pence: 36000, per: 'for 12 weeks', text: '£360 for 12 weeks', direct }, endsOn: '2027-03-23' });
  assert.deepEqual([once(false), once(true)[0], once()[0]], [['Paid once. Nothing else is taken', 'Ends Tuesday 23 March'], '£360 for 12 weeks, paid to JK directly', '£360 for 12 weeks'], 'only a card payment is known to be paid');
  assert.deepEqual(membershipLines({ ...m, price: { ...QUARTER, direct: true }, renewsOn: null }), ['You pay £165 every 3 months, to JK directly']);
  assert.deepEqual(membershipLines({ ...m, price: { ...ASK, terms: 'No set charge. Each payment is agreed with you first.' }, renewsOn: null }), ['No set charge. Each payment is agreed with you first']);
  assert.equal(membershipLines({ ...m, endsOn: '2027-02-01' })[1], 'Ends Monday 1 February');
  assert.equal(membershipLines({ ...m, switch: { plan: 'q', planName: 'Q', from: '2027-02-01', priceText: '£45 a session' } })[1], 'Changes to Q on Monday 1 February, £45 a session');
  assert.equal(sessionsLeft({ ...m, creditsResetOn: '2027-02-01' }), '1 of 2 sessions left, new ones on Monday 1 February');
  assert.equal(sessionsLeft({ ...m, creditsTotal: 0 }), null);
  assert.match(membershipLines({ ...m, paidAhead: { plan: 'r', planName: 'Race block', startsOn: '2027-02-01', endsOn: '2027-04-26' } })[2], /^Race block is paid for\. It starts Monday 1 February/);
});
test('paid by the session: what one costs, on which days, and what the 1st brings', () => {
  const sub = { status: 'active', interval: 'month', currentPeriodEnd: '2027-01-28T09:00:00Z', cancelAtPeriodEnd: false };
  const m: Membership = { plan: 'session', planName: 'Per session', creditsLeft: 1, creditsTotal: 1, price: null, renewsOn: '2027-01-28', endsOn: null, subscription: sub,
    sessionPlan: { days: ['tue'], sessionPence: 4500, nextMonth: { month: '2027-01', sessions: 4, pence: 18000 }, pending: null } };
  assert.deepEqual(membershipLines(m), ['£45 a session, on Tuesdays', '£180 on 1 January for 4 sessions']);
  assert.deepEqual(membershipLines({ ...m, sessionPlan: { ...m.sessionPlan, days: ['mon', 'wed', 'fri'], pending: { days: ['sat'], from: '2027-01-01' } } }), ['£45 a session, on Mondays, Wednesdays and Fridays', '£180 on 1 January for 4 sessions, when your day changes to Saturdays']);
  assert.deepEqual(membershipLines({ ...m, subscription: null, renewsOn: null }), ['£45 a session, on Tuesdays'], 'set up by JK: nothing is taken here');
  assert.deepEqual(membershipLines({ ...m, endsOn: '2027-01-28', subscription: { ...sub, cancelAtPeriodEnd: true } }), ['Paid until Thursday 28 January, then it ends']);
  assert.deepEqual(membershipLines({ ...m, sessionPlan: {} }), ['Renews Thursday 28 January'], 'an older answer');
});
test('a phone never takes a card for a plan without live sessions, not even from someone on it', () => {
  const digital = plan({ id: 'app', name: 'App', prices: [MONTH, YEAR], buyable: true, soldOnPhones: false }), live = plan({ name: 'Live', prices: [MONTH], buyable: true, soldOnPhones: true });
  assert.deepEqual([mayBuy(digital, true), mayBuy(digital, false), mayBuy(live, true), mayBuy({ ...live, buyable: false }, false)], [false, true, true, false]);
});
test('while one payment is running, another plan says from when it can be chosen', () => {
  const block = plan({ id: 'block', name: 'Block', prices: [ONCE] }), m = { plan: 'block', planName: 'Block', creditsLeft: 0, creditsTotal: 0, endsOn: '2027-03-23' } as Membership, ahead = { plan: 'block', planName: 'Block', startsOn: '2027-01-28', endsOn: '2027-04-22' };
  assert.deepEqual(notBefore(base, MONTH, m, false), { from: 'Tuesday 23 March', name: 'Block' });
  assert.equal(notBefore(block, ONCE, m, false), null, 'more of the same follows on');
  assert.equal(notBefore(base, MONTH, { ...m, plan: 'base', endsOn: '2027-01-28' }, true), null, 'a card membership that ends can be changed');
  assert.deepEqual(notBefore(base, MONTH, { ...m, plan: 'base', endsOn: '2027-01-28', paidAhead: ahead }, true), { from: 'Thursday 22 April', name: 'Block' });
  assert.equal(notBefore(base, MONTH, null, false), null);
});

test('a load is drawn as what goes on one side of the bar', () => {
  assert.deepEqual([platesFor('60 kg'), platesFor('2×20 kg'), platesFor('102,5 kg'), platesFor('BW'), platesFor(null)], [[20], [20], [25, 15, 1.25], [], []]);
  assert.ok(loadDiscs('300 kg').length <= 6);
});
test('plates get shorter to the collar, a name that would not fit is left off, and a long word makes its title smaller', () => {
  const l = ladder(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
  assert.equal(l.length, 9);
  assert.ok(l.every((p, i) => p.h > 40 && (!i || p.h < l[i - 1].h)));
  assert.equal(labelSize('Weekly check-in', 210), 15);
  assert.equal(labelSize('Race-day plan', 112), 13);
  assert.equal(labelSize('Warm up MMM WWMM', 112), 0);
  assert.equal(fitted('Rest day', 46, 350), 46);
  assert.ok(fitted('Accountability', 46, 320) < 40);
});
test('the week loads a plate for each day done, today as soon as the phone knows', () => {
  const days = ['2026-12-28', '2026-12-29', '2026-12-30'].map((date, i) => ({ date, letter: 'M', done: i === 0 }));
  const w = (doneToday: boolean, completed = false): Week => ({ date: '2026-12-29', days, today: { habits: [{ id: 'h', name: 'Walk', doneToday }], workout: { id: 'w', completed } } });
  assert.deepEqual([weekDiscs(w(false)), weekDiscs(w(true)), weekDiscs(w(false, true))].map(x => x.map(p => p.label)), [['Mon'], ['Mon', 'Tue'], ['Mon', 'Tue']]);
  assert.deepEqual(weekDiscs({ date: '2026-12-29' }), []);
});
