import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { get, post, put } from '@/lib/api';
import { dayLong, dayShort, money, plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { confirmed, openStripe, platform, type Paid } from '@/lib/pay';
import { fitted, ladder } from '@/lib/plates';
import { besides, DAYS, figure, firstEvery, frequencies, includes, mayBuy, membershipLines, notBefore, offerLine, onOffer, PACKS, packLine, perSession, planPlates, PLANS, priceAt, readPacks, readPlans, renewalLine, savingWords, sessionsLeft, type Feature, type Pack, type Packs, type Plan, type Plans, type Price } from '@/lib/plans';
import { useSession } from '@/lib/session';
import type { Me, Membership } from '@/lib/types';
import { Choices, Picks } from '@/ui/choices';
import { confirm } from '@/ui/confirm';
import { Avatar, Body, Bone, BoneRows, Button, Empty, Head, Icon, Loaded, Name, Note, Page, Read, Row, Slab, Small, Strong, Title, useAction, useTone } from '@/ui/kit';
import { Roll } from '@/ui/motion';
import { Barbell } from '@/ui/plates';
import { Status } from '@/ui/status';
import { c, font, gap, GROW, gutter, type } from '@/ui/theme';

const day = (iso: string) => dayLong(`${iso}T12:00:00Z`);
const PICKS = DAYS.map(([id, name]) => ({ id, name }));
type Schedule = { perWeek: number; days: string[] };
/** What of a membership a payment changes: when this differs, our server has heard of it. */
const mark = (m: Membership | null | undefined) => [m?.plan, m?.endsOn, m?.paidAhead?.plan, m?.paidAhead?.endsOn].join();

/**
 * Plans and prices. Everything on it is the trainer's own (lib/plans.ts): any number of plans, paid for however often, packs, or nothing at all.
 * The name matters: Stripe sends people back to jkperformance://billing, which opens this screen if the app was closed meanwhile.
 */
export default function Billing() {
  const { me, reload } = useSession();
  const back = useLocalSearchParams<{ status?: string }>();
  const plans = useLoad<Plans>(PLANS, { keep: true, edit: readPlans }), packs = useLoad<Packs>(PACKS, { keep: true, edit: readPacks });
  // What was saved before an update is in the old shape.
  const sold = useMemo(() => (plans.data ? readPlans(plans.data) : null), [plans.data]), once = useMemo(() => (packs.data ? readPacks(packs.data) : null), [packs.data]);
  const pay = useLoad<{ canPurchase: boolean; canMessage?: boolean }>(`/api/payments?platform=${platform}`);
  const [chosen, setChosen] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(back.status === 'success' ? 'Payment received. It can take a minute to show here.' : null);
  const act = useAction();
  const m = me?.membership, plan = m?.plan ?? 'none', sub = m?.subscription, live = !!sub && !['canceled', 'incomplete_expired', 'incomplete'].includes(sub.status);
  const can = !!pay.data?.canPurchase, member = plan !== 'none' || !!once?.mine.length;

  // Seen once is enough: a new client isn't brought here again.
  const first = useRef(me?.onboarded === false);
  useEffect(() => { if (first.current) { first.current = false; put('/api/me/onboarding', { done: true }).then(() => reload()).catch(() => {}); } }, [reload]);

  /** Pay on Stripe's page, then wait until our server has heard. */
  const buy = (path: string, body: object, known: () => Promise<boolean>, done: () => string) => act.run(async () => {
    setSaid(null);
    const r: Paid = await openStripe(path, body);
    if (r === 'cancelled') { setSaid('Nothing was charged.'); return; }
    if (r === 'success') setSaid('Confirming your payment…');
    const ok = await confirmed(known, r === 'success' ? 10 : 1);
    await Promise.all([reload(), packs.reload(), plans.reload()]);
    if (ok) setOpen(null);
    setSaid(ok ? done() : r === 'success' ? 'Payment received. It can take a minute to show here.' : null);
  });
  const join = (p: Plan, price: Price | null, schedule?: Schedule) => {
    const interval = perSession(p) ? 'month' : price?.every;
    // One payment is bought on its own, also ahead of time by someone whose membership is ending.
    if (!live || price?.every === 'once') {
      let now = m ?? null;
      void buy('/api/me/checkout', { plan: p.id, interval, ...schedule }, async () => { now = (await get<Me>('/api/me')).membership; return mark(now) !== mark(m); },
        () => (now?.paidAhead?.plan === p.id ? `${p.name} is paid for. It starts on ${day(now.paidAhead.startsOn)}.` : p.id === plan && now?.endsOn ? `Paid. ${p.name} now runs until ${day(now.endsOn)}.` : `You're on ${p.name}. Welcome.`));
      return;
    }
    const nextMonth = perSession(p) || !!m?.sessionPlan;
    void act.run(async () => { setSaid(null); await post('/api/me/subscription', { plan: p.id, interval, platform, ...schedule }); await reload(); setOpen(null); setSaid(nextMonth ? `You'll move to ${p.name} on the 1st.` : `You're on ${p.name}.`); });
  };
  const had = once?.mine.map(p => p.id) ?? [];
  const buyPack = (p: Pack) => { void buy(`/api/packages/${encodeURIComponent(p.id)}/checkout`, {}, async () => (await get<Packs>(PACKS)).mine.some(x => !had.includes(x.id)), () => `${p.name} is yours. Book when you're ready.`); };
  const cancel = () => confirm('Cancel your membership?', sub?.currentPeriodEnd ? `You keep it until ${dayShort(sub.currentPeriodEnd)}, then move to the free membership. ${m?.switch ? `You won't change to ${m.switch.planName}, and nothing` : 'Nothing'} more is charged.` : 'Nothing more is charged.', 'Cancel membership', () => {
    void act.run(async () => { await post('/api/me/subscription', { plan: 'none' }); await reload(); setSaid('Cancelled. Nothing more will be charged.'); });
  });
  const keep = () => { void act.run(async () => { await post('/api/me/subscription', { plan, interval: sub?.interval }); await reload(); setSaid('Good. Your membership carries on.'); }); };
  const manage = () => { void act.run(async () => { await openStripe('/api/me/billing-portal'); await reload(); }); };

  const offer = sold ? onOffer(sold.plans, plan, platform !== 'web') : [], ways = frequencies(offer);
  const own = (live ? sub.interval : m?.price?.every) ?? null, every = chosen ?? firstEvery(offer, own);
  const renews = renewalLine(offer), free = sold?.plans.find(p => p.id === 'none');
  // Taking no cards: then JK is who to ask, and one button says so.
  const askJk = pay.data && !can && !me?.isDemo && (offer.length > 0 || !!once?.packages.length), shut = pay.data?.canMessage === false;
  const error = act.error === 'checkout_required' ? 'Add a card first, under Payment and receipts.' : act.error;
  return (
    <Page news={open ? said : error ?? said} refreshing={plans.refreshing} onRefresh={() => { void Promise.all([plans.refresh(), packs.refresh(), pay.refresh(), reload()]); }}
      footer={askJk && !shut ? <Button title="Message JK to start" onPress={() => router.navigate('/jk')} /> : undefined}>
      <Head back size={44} title="Plans and prices" line={member || !m?.planName ? null : `You're on ${m.planName}. Nothing is charged.`} />
      <Status updates={false} offline={plans.offline && !!plans.data} />
      {said ? <Note icon="check">{said}</Note> : null}
      {error && !open ? <Note icon="offline">{error}</Note> : null}
      {sub?.status === 'past_due' ? <Note icon="money" action="Update card" onPress={manage}>Your last payment didn't go through.</Note> : null}
      {member ? (
        <Slab tone="steel" style={{ paddingBottom: live ? 0 : gutter }}>
          {plan !== 'none' && m ? <View style={{ gap: gap.xs, paddingBottom: gap.s }}>
            <Strong>Your membership</Strong>
            <Title size={40}>{plain(m.planName)}</Title>
            {[...membershipLines(m), sessionsLeft(m)].map(t => (t ? <Read key={t}>{t}</Read> : null))}
          </View> : null}
          {once?.mine.map((p, i) => <Row key={p.id} first={plan === 'none' && !i} title={p.name} detail={`Use by ${day(p.expiresOn)}`} value={`${p.sessionsLeft} of ${p.sessionsTotal} left`} />)}
          {live ? <Row title="Payment and receipts" onPress={manage} /> : null}
          {live && (sub.cancelAtPeriodEnd || m?.switch) ? <Row title={m?.switch ? `Stay on ${m.planName}` : 'Keep my membership'} onPress={keep} /> : null}
          {live && !sub.cancelAtPeriodEnd ? <Row danger title="Cancel membership" onPress={cancel} /> : null}
        </Slab>
      ) : null}
      {me?.coach && !member ? <Slab style={{ paddingVertical: 0 }}><Row first left={<Avatar name={me.coach.name} url={me.coach.avatarUrl} size={48} />} title="About JK" detail="Who you would be training with" onPress={() => router.push('/about')} /></Slab> : null}
      <Loaded from={{ ...plans, data: sold }} bones={<><Slab><View style={{ height: 130 }} /></Slab><Slab style={{ gap: gap.m }}><Bone w="50%" h={24} /><Bone w="64%" h={64} /><Bone w="90%" /><Bone w="80%" /></Slab><BoneRows rows={2} /></>}>{({ features }) => (
        <>
          {ways.length > 1 ? <Slab style={{ paddingVertical: gap.m }}><Choices across options={ways.map(f => [f.label, savingWords(offer, f.every)].filter(Boolean).join(', '))} value={ways.findIndex(f => f.every === every)} onChange={i => setChosen(ways[i].every)} /></Slab> : null}
          {offer.map((p, i) => (
            <PlanSlab key={p.id} plan={p} before={offer[i - 1]} features={features} every={every} ends={i === 0} outer={!offer.slice(i + 1).some(x => !perSession(x))} steel={p.featured && !member}
              mine={p.id === plan} now={m ?? null} live={live} can={can} ask={!shut} open={open === p.id} setOpen={on => { act.setError(null); setOpen(on ? p.id : null); }} busy={act.busy} error={open === p.id ? error : null} onJoin={join} />
          ))}
          {once?.packages.length ? <Slab title="Buy once" style={{ paddingBottom: 0 }}>{once.packages.map((p, i) => <PackRow key={p.id} pack={p} first={!i} can={can} busy={act.busy} onBuy={() => buyPack(p)} />)}</Slab>
            : packs.error && !packs.data ? <Note icon="offline">{packs.error}</Note> : null}
          {!offer.length && once && !once.packages.length ? <Empty title="Nothing on sale right now" action={shut ? undefined : 'Message JK'} onPress={() => router.navigate('/jk')}>JK can tell you what is coming up.</Empty> : null}
          <Slab style={{ gap: gap.m }}>
            {free && plan === 'none' ? <View style={{ gap: gap.xs }}><Name>{`${plain(free.name)}, what you have now`}</Name><Body>{free.pitch || free.detail || 'Free events and offers from JK.'}</Body></View> : null}
            {askJk && shut ? <Body>JK sets memberships up in person. Ask next time you see them.</Body> : null}
            {can && renews ? <Small>{renews}</Small> : null}
            {can ? <Small>{"You pay by card on Stripe's secure page."}</Small> : null}
            {me?.isDemo ? <Small>{"This is the demo account, so it can't pay. On your own account you pay here by card."}</Small> : null}
            <View><Row first title="News and offers" onPress={() => router.push('/news')} />{member ? <Row title="About JK" onPress={() => router.push('/about')} /> : null}</View>
          </Slab>
        </>
      )}</Loaded>
    </Page>
  );
}

/** The plates that say what a plan adds, as on the website. Paying in a way that costs less slides one more on. */
function PlanBar({ plan: p, before, features, price, steel, start, outer }: { plan: Plan; before?: Plan; features: Feature[]; price: Price | null; steel: boolean; start: boolean; outer: boolean }) {
  const { width } = useWindowDimensions(), names = planPlates(p, before, features), save = price?.saving?.pct ? `Save ${price.saving.pct}%` : null;
  const wide = Math.min(48, Math.floor((width - gutter * 2 - 70) / (Math.min(9, names.length) + (save ? 1 : 0))) - 3);
  const plates = [...ladder(names, { tall: 168, width: wide, tone: steel ? 'steel' : 'iron' }), ...(save ? [{ key: `save-${save}`, label: save, tone: steel ? 'iron' as const : 'steel' as const, w: Math.min(34, wide), h: 86 }] : [])];
  return <Barbell plates={plates} height={188} shaft={15} collar={start ? 52 : 0} start={start ? 0 : gutter} locked={outer} />;
}
/** The figure as large as the page allows, with what it is for; or JK's words for it, where there is none. */
function Cost({ plan: p, price }: { plan: Plan; price: Price | null }) {
  const { width, fontScale } = useWindowDimensions(), tone = useTone(), { amount, words } = figure(p, price?.every ?? null), more = besides(p, price);
  const size = amount ? fitted(amount, 84, (width - gutter * 2) / Math.min(GROW, Math.max(1, fontScale))) : 0;
  return (
    <View style={{ gap: gap.xs }} accessible accessibilityLabel={[amount, words, more].filter(Boolean).join(' ')}>
      {amount ? <Roll size={size} color={tone.text}>{amount}</Roll> : words ? <Title size={48} heading={false}>{words}</Title> : null}
      <Text style={[type.small, { fontSize: 16, lineHeight: 22, color: tone.third }]}>{amount ? <Text style={{ fontFamily: font.name, fontSize: 18.5, color: tone.text }}>{`${words}  `}</Text> : null}{more}</Text>
    </View>
  );
}
const Has = ({ list }: { list: string[] }) => (
  <View style={{ gap: gap.m }}>
    {list.map(t => <View key={t} style={s.has}><View style={{ paddingTop: 2 }}><Icon name="check" size={20} /></View><Read style={{ flex: 1 }}>{t}</Read></View>)}
  </View>
);

type PlanProps = {
  plan: Plan; before?: Plan; features: Feature[]; every: string | null; /** Where its bar starts, and where the last one ends. */ ends: boolean; outer: boolean; steel: boolean; mine: boolean; now: Membership | null; live: boolean; can: boolean; /** May they write to JK? */ ask: boolean;
  open: boolean; setOpen: (on: boolean) => void; busy: boolean; error: string | null; onJoin: (p: Plan, price: Price | null, s?: Schedule) => void;
};
function PlanSlab({ plan: p, before, features, every, ends, outer, steel, mine, now, live, can, ask, open, setOpen, busy, error, onJoin }: PlanProps) {
  const price = perSession(p) ? null : priceAt(p, every), per = perSession(p), offer = offerLine(price), once = price?.every === 'once';
  // Theirs already, paid that way: nothing to press, unless it is one payment that can follow on, or days to change.
  const same = mine && (!live || per || now?.subscription?.interval === price?.every), again = mine && !live && once && !!now?.endsOn, days = mine && live && per;
  const sells = mayBuy(p, platform !== 'web') && !!(price ? price.pence : per) && (!same || again || days), later = notBefore(p, price, now, live);
  const name = plain(p.name), word = days ? 'Change my days' : again ? 'Buy it again' : live && !once ? `Change to ${mine ? price?.text : name}` : `Choose ${name}`;
  const kind = p.featured ? 'primary' as const : 'secondary' as const;
  return (
    <View>
      {per ? null : <PlanBar plan={p} before={before} features={features} price={price} steel={p.featured} start={ends} outer={outer} />}
      <Slab tone={steel ? 'steel' : p.featured ? 'raised' : 'iron'} style={{ gap: gap.l }}>
        <View style={s.top}><Title size={30} style={{ flexShrink: 1 }}>{name}</Title>{mine ? <Tag>Your plan</Tag> : p.featured ? <Tag>Most popular</Tag> : null}</View>
        <Cost plan={p} price={price} />
        {offer ? <Strong>{offer}</Strong> : null}
        {p.pitch || p.detail ? <Body>{plain(p.pitch || p.detail)}</Body> : null}
        <Has list={includes(p, before, features)} />
        {/* Their own plan, where a phone may not sell it: nothing to press, and nothing about where else it can be paid for. */}
        {!can || (same && !again && !days) || (mine && !mayBuy(p, platform !== 'web')) ? null
          : sells && later ? <Body>{`You can choose this from ${later.from}, when ${plain(later.name)} ends.`}</Body>
          : open ? <Pay plan={p} price={price} now={now} live={live} again={again} busy={busy} error={error} kind={kind} onJoin={x => onJoin(p, price, x)} onClose={() => setOpen(false)} />
          : sells ? <Button kind={kind} title={word} onPress={() => setOpen(true)} />
          : ask ? <Button kind="secondary" title={`Ask JK about ${name}`} onPress={() => router.navigate('/jk')} /> : <Small>JK sets this one up in person.</Small>}
      </Slab>
    </View>
  );
}
function Tag({ children }: { children: string }) {
  const tone = useTone();
  return <View style={[s.tag, { backgroundColor: tone.steel ? c.onChrome : c.silver }]}><Text style={[type.tiny, { color: tone.steel ? c.text : c.onChrome }]}>{children}</Text></View>;
}

/** The last step before money moves: what is taken, how often and how it stops, then one button. */
function Pay({ plan: p, price, now, live, again, busy, error, kind, onJoin, onClose }: { plan: Plan; price: Price | null; now: Membership | null; live: boolean; again: boolean; busy: boolean; error: string | null; kind: 'primary' | 'secondary'; onJoin: (s?: Schedule) => void; onClose: () => void }) {
  const per = perSession(p), tone = useTone(), [days, setDays] = useState<string[]>([]), most = p.maxPerWeek ?? 1;
  const quote = useLoad<{ first: { sessions: number; pence: number }; months: { label?: string; sessions: number; pence: number }[] }>(per && days.length ? `/api/plans/session-quote?perWeek=${days.length}&days=${days.join(',')}` : null);
  const q = days.length ? quote.data : null, first = q?.first, next = q?.months[0], leaving = !!now?.subscription?.cancelAtPeriodEnd;
  const once = price?.every === 'once', wait = live && once && !leaving, nextMonth = per || !!now?.sessionPlan;
  const terms = !live || once ? `${price?.terms ?? p.terms ?? ''}${again || (once && leaving) ? ` It starts when ${again ? 'the one you have' : 'your membership'} ends.` : ''}`
    : `${price ? `${price.text}. ` : ''}${nextMonth ? 'It starts on the 1st of next month' : 'It starts now, and what you have already paid counts towards it'}. You can cancel at any time.`;
  return (
    <View style={[s.pay, { borderTopColor: tone.text }]}>
      {per ? <Picks label={most > 1 ? `Your days, up to ${most} a week` : 'Your day'} options={PICKS} value={days} onChange={setDays} most={most} /> : null}
      {first && next ? <Read>{live ? `From the 1st: ${next.sessions} sessions, ${money(next.pence)} for the month.` : `${first.sessions ? `Today: ${first.sessions} ${first.sessions === 1 ? 'session' : 'sessions'} left this month, ${money(first.pence)}. ` : ''}Then ${money(next.pence)} on the 1st for ${next.sessions} sessions, and so on each month.`}</Read> : null}
      {quote.error ? <Note icon="offline">{quote.error}</Note> : null}
      <Read>{wait ? 'This one is a single payment, and it follows your membership. Cancel your membership first, then buy it here.' : terms}</Read>
      {error ? <Note icon="offline">{error}</Note> : null}
      {wait ? null : <Button kind={kind} title={live && !once ? (now?.plan === p.id && per ? 'Change my days' : 'Change now') : 'Go to payment'} busy={busy} disabled={per && (!days.length || !quote.data)} onPress={() => onJoin(per ? { perWeek: days.length, days } : undefined)} />}
      <Button kind="quiet" title="Not now" onPress={onClose} />
    </View>
  );
}

function PackRow({ pack: p, first, can, busy, onBuy }: { pack: Pack; first: boolean; can: boolean; busy: boolean; onBuy: () => void }) {
  const now = p.offer?.pricePence ?? p.pricePence;
  return (
    <View style={[s.pack, !first && s.line]}>
      <View style={s.packTop}><Name style={{ flex: 1, paddingTop: 5 }}>{plain(p.name)}</Name><Title size={34} heading={false} room={150}>{money(now)}</Title></View>
      {p.offer ? <Strong>{`${p.offer.name}${p.offer.endsOn ? `, until ${dayShort(`${p.offer.endsOn}T12:00:00Z`)}` : ''}. Usually ${money(p.pricePence)}.`}</Strong> : null}
      {p.description ? <Body>{plain(p.description)}</Body> : null}
      <Body>{`${packLine(p)}${p.sessions > 1 && !p.offer ? ` ${money(p.unitPence)} a session.` : ''}`}</Body>
      {can ? <View style={{ paddingTop: gap.s }}><Button kind="secondary" title={`Buy for ${money(now)}`} disabled={busy} onPress={onBuy} /></View> : null}
    </View>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: gap.s },
  tag: { borderRadius: 2, paddingHorizontal: gap.m, paddingVertical: 6 },
  has: { flexDirection: 'row', gap: gap.m, alignItems: 'flex-start' },
  pay: { gap: gap.m, borderTopWidth: 4, paddingTop: gap.l },
  pack: { gap: gap.xs, paddingVertical: gap.l },
  packTop: { flexDirection: 'row', alignItems: 'flex-start', gap: gap.m },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
});
