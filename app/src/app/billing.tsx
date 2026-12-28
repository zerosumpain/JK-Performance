import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import { get, post, put } from '@/lib/api';
import { dayShort, money, plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { confirmed, openStripe, platform, type Paid } from '@/lib/pay';
import { DAYS, includes, offerLine, onOffer, packLine, perSession, priceOf, yearlySaving, type Interval, type Pack, type Packs, type Plan, type Plans } from '@/lib/plans';
import { useSession } from '@/lib/session';
import type { Me } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Bar, Body, Button, Card, Icon, Label, Loaded, Note, Page, Row, Serif, Small, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { c, gap, type } from '@/ui/theme';

const day = (iso: string) => dayShort(`${iso}T12:00:00Z`);
const ask = (title: string, message: string, yes: string, go: () => void) =>
  Platform.OS === 'web' ? (window.confirm(`${title}\n${message}`) ? go() : undefined) : Alert.alert(title, message, [{ text: 'Not now', style: 'cancel' }, { text: yes, onPress: go }]);

/**
 * Plans and prices: subscriptions and one-off packs. Everything on it comes from the website's Plans & prices page.
 * The name matters: Stripe sends people back to jkperformance://billing, which opens this screen if the app was closed meanwhile.
 */
export default function Billing() {
  const { me, reload } = useSession();
  const back = useLocalSearchParams<{ status?: string }>();
  const plans = useLoad<Plans>('/api/plans', { keep: true }), packs = useLoad<Packs>('/api/packages', { keep: true });
  const pay = useLoad<{ canPurchase: boolean }>(`/api/payments?platform=${platform}`);
  const [every, setEvery] = useState<Interval>('month');
  const [said, setSaid] = useState<string | null>(back.status === 'success' ? 'Payment received. It can take a minute to show here.' : null);
  const act = useAction();
  const m = me?.membership, plan = m?.plan ?? 'none', sub = m?.subscription, live = !!sub && !['canceled', 'incomplete_expired', 'incomplete'].includes(sub.status);
  const can = !!pay.data?.canPurchase;

  // Seen once is enough: a new client isn't brought here again.
  const first = useRef(me?.onboarded === false);
  useEffect(() => { if (first.current) { first.current = false; put('/api/me/onboarding', { done: true }).then(() => reload()).catch(() => {}); } }, [reload]);

  /** Pay on Stripe's page, then wait until our server has heard. */
  const buy = (path: string, body: object, known: () => Promise<boolean>, done: string) => act.run(async () => {
    setSaid(null);
    const r: Paid = await openStripe(path, body);
    if (r === 'cancelled') { setSaid('Nothing was charged.'); return; }
    if (r === 'success') setSaid('Confirming your payment…');
    const ok = await confirmed(known, r === 'success' ? 10 : 1);
    await Promise.all([reload(), packs.reload(), plans.reload()]);
    setSaid(ok ? done : r === 'success' ? 'Payment received. It can take a minute to show here.' : null);
  });
  const join = (p: Plan, schedule?: { perWeek: number; days: string[] }) => {
    const interval = perSession(p) ? 'month' : every;
    if (!live) {
      void buy('/api/me/checkout', { plan: p.id, interval, ...schedule }, async () => (await get<Me>('/api/me')).membership?.plan === p.id, `You're on ${p.name}. Welcome.`);
      return;
    }
    const price = priceOf(p, interval), nextMonth = perSession(p) || !!m?.sessionPlan;
    ask(`Change to ${p.name}?`, `${price.amount} ${price.per}. ${nextMonth ? 'It starts on the 1st of next month.' : 'It starts now, and what you have already paid counts towards it.'}`, 'Change', () => {
      void act.run(async () => { setSaid(null); await post('/api/me/subscription', { plan: p.id, interval, platform, ...schedule }); await reload(); setSaid(nextMonth ? `You'll move to ${p.name} on the 1st.` : `You're on ${p.name}.`); });
    });
  };
  const had = packs.data?.mine.map(p => p.id) ?? [];
  const buyPack = (p: Pack) => { void buy(`/api/packages/${encodeURIComponent(p.id)}/checkout`, {}, async () => (await get<Packs>('/api/packages')).mine.some(x => !had.includes(x.id)), `${p.name} is yours. Book when you're ready.`); };
  const cancel = () => ask('Cancel your membership?', sub?.currentPeriodEnd ? `You keep it until ${dayShort(sub.currentPeriodEnd)}, then move to the free membership. Nothing more is charged.` : 'Nothing more is charged.', 'Cancel membership', () => {
    void act.run(async () => { await post('/api/me/subscription', { plan: 'none' }); await reload(); setSaid('Cancelled. Nothing more will be charged.'); });
  });
  const manage = () => { void act.run(async () => { await openStripe('/api/me/billing-portal'); await reload(); }); };

  return (
    <Page news={act.error ?? said} refreshing={plans.refreshing} onRefresh={() => { void Promise.all([plans.refresh(), packs.refresh(), pay.refresh(), reload()]); }}>
      <Bar title="Plans and prices" />
      <Status updates={false} offline={plans.offline && !!plans.data} />
      {said ? <Note icon="check">{said}</Note> : null}
      {act.error ? <Note icon="offline">{act.error === 'checkout_required' ? 'Add a card first, under Payment and receipts.' : act.error}</Note> : null}
      {sub?.status === 'past_due' ? <Note icon="money" action="Update card" onPress={manage}>Your last payment didn't go through.</Note> : null}
      {plan !== 'none' || packs.data?.mine.length ? (
        <View style={{ gap: gap.m }}>
          <Label>Yours</Label>
          <Card style={{ paddingVertical: 0 }}>
            {plan !== 'none' ? <Row first title={m!.planName} detail={m!.switch ? `Changes to ${m!.switch.planName} on ${day(m!.switch.from)}` : live && sub.currentPeriodEnd ? `${sub.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${dayShort(sub.currentPeriodEnd)}` : null} value={m!.creditsTotal ? `${m!.creditsLeft} of ${m!.creditsTotal} left` : null} /> : null}
            {packs.data?.mine.map((p, i) => <Row key={p.id} first={plan === 'none' && !i} title={p.name} detail={`Use by ${day(p.expiresOn)}`} value={`${p.sessionsLeft} of ${p.sessionsTotal} left`} />)}
            {live ? <Row title="Payment and receipts" onPress={manage} /> : null}
            {live ? sub.cancelAtPeriodEnd ? <Row title="Keep my membership" onPress={() => { void act.run(async () => { await post('/api/me/subscription', { plan, interval: sub.interval }); await reload(); setSaid('Good. Your membership carries on.'); }); }} /> : <Row danger title="Cancel membership" onPress={cancel} /> : null}
          </Card>
        </View>
      ) : null}
      <Loaded from={plans}>{({ plans: all, features }) => {
        const free = all.find(p => p.id === 'none'), offer = onOffer(all, plan, platform !== 'web'), saves = yearlySaving(offer), titles = new Map(features.map(f => [f.id, f.title]));
        return (
          <>
            {free && plan === 'none' ? (
              <Card style={{ gap: gap.m }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: gap.m }}><Serif size={22} style={{ flex: 1 }}>{plain(free.name)}</Serif><Text style={type.strong}>£0</Text></View>
                <Label>Your membership now</Label>
                <Body>{free.pitch || free.detail || ''}</Body>
                <Has list={['Free events and offers from JK', ...includes(free, undefined, titles)]} />
                <Button kind="secondary" title="See news and offers" onPress={() => router.push('/news')} />
              </Card>
            ) : null}
            {offer.length ? (
              <View style={{ gap: gap.m }}>
                <Label>Memberships</Label>
                {offer.some(p => !perSession(p)) ? <Choices across options={['Monthly', saves ? `Yearly, save up to ${saves}%` : 'Yearly']} value={every === 'month' ? 0 : 1} onChange={i => setEvery(i ? 'year' : 'month')} /> : null}
                {offer.map((p, i) => <PlanCard key={p.id} plan={p} every={every} has={includes(p, offer[i - 1], titles)} mine={p.id === plan && (!live || perSession(p) || sub.interval === every)} busy={act.busy} can={can} change={live} onJoin={s => join(p, s)} />)}
              </View>
            ) : null}
            {packs.data?.packages.length ? (
              <View style={{ gap: gap.m }}>
                <Label>One-off, no subscription</Label>
                {packs.data.packages.map(p => (
                  <Card key={p.id} style={{ gap: gap.m }}>
                    <View style={{ flexDirection: 'row', gap: gap.m }}><Text style={[type.strong, { flex: 1 }]}>{p.name}</Text><Price now={p.offer?.pricePence} usual={p.pricePence} /></View>
                    <Body>{[p.description, packLine(p)].filter(Boolean).join('\n')}</Body>
                    {p.offer ? <Text style={type.body}>{`${p.offer.name}${p.offer.endsOn ? `, until ${day(p.offer.endsOn)}` : ''}.`}</Text> : null}
                    {p.sessions > 1 && !p.offer ? <Small>{`${money(p.unitPence)} a session`}</Small> : null}
                    {can ? <Button kind="secondary" title={`Buy for ${money(p.offer?.pricePence ?? p.pricePence)}`} disabled={act.busy} onPress={() => buyPack(p)} /> : null}
                  </Card>
                ))}
              </View>
            ) : packs.error && !packs.data ? <Note icon="offline">{packs.error}</Note> : null}
          </>
        );
      }}</Loaded>
      {pay.data && !can ? <Card style={{ gap: gap.l }}><Body>{me?.isDemo ? "This is the demo account, so it can't pay. On your own account you pay here by card." : 'Message JK to get started.'}</Body>{me?.isDemo ? null : <Button title="Message JK" onPress={() => router.navigate('/jk')} />}</Card>
        : can ? <Small>{'Memberships renew until you cancel, which you can do here at any time. You pay by card on Stripe\'s secure page.'}</Small> : null}
    </Page>
  );
}

const Price = ({ now, usual }: { now?: number; usual: number }) => (now === undefined ? <Text style={type.strong}>{money(usual)}</Text>
  : <Text style={type.strong} accessibilityLabel={`${money(now)}, usually ${money(usual)}`}><Text style={[type.second, { textDecorationLine: 'line-through' }]}>{money(usual)}</Text>{`  ${money(now)}`}</Text>);
const Has = ({ list }: { list: string[] }) => (
  <View style={{ gap: gap.s }}>
    {list.map(t => <View key={t} style={{ flexDirection: 'row', gap: gap.s, alignItems: 'center' }}><Icon name="check" size={16} color={c.second} /><Text style={[type.second, { flex: 1 }]}>{t}</Text></View>)}
  </View>
);

function PlanCard({ plan: p, every, has, mine, can, change, busy, onJoin }: { plan: Plan; every: Interval; has: string[]; mine: boolean; can: boolean; change: boolean; busy: boolean; onJoin: (s?: { perWeek: number; days: string[] }) => void }) {
  const [open, setOpen] = useState(false), [days, setDays] = useState<string[]>([]);
  const price = priceOf(p, every), most = p.maxPerWeek ?? 1;
  const quote = useLoad<{ first: { sessions: number; pence: number }; months: { label?: string; sessions: number; pence: number }[] }>(open && days.length ? `/api/plans/session-quote?perWeek=${days.length}&days=${days.join(',')}` : null);
  const now = quote.data?.first, next = quote.data?.months[0];
  return (
    <Card style={[{ gap: gap.m }, p.featured && !mine && { borderColor: c.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: gap.m }}>
        <Serif size={22} style={{ flex: 1 }}>{plain(p.name)}</Serif>
        <Text style={type.strong}>{price.amount}<Text style={type.small}>{` ${price.per}`}</Text></Text>
      </View>
      {mine || p.featured ? <Label>{mine ? 'Your plan' : 'Most popular'}</Label> : null}
      {offerLine(p, every) ? <Text style={type.body}>{offerLine(p, every)}</Text> : null}
      {p.pitch || p.detail ? <Body>{p.pitch || p.detail}</Body> : null}
      <Has list={has} />
      {open ? (
        <View style={{ gap: gap.s }}>
          <Small>{`Pick your days, up to ${most} a week`}</Small>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: gap.s }}>{DAYS.map(([id, name]) => { const on = days.includes(id), full = !on && days.length >= most; return (
            <Pressable key={id} disabled={full} onPress={() => setDays(on ? days.filter(d => d !== id) : DAYS.map(d => d[0] as string).filter(d => d === id || days.includes(d)))} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: full }} style={{ minHeight: 44, minWidth: 60, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: on ? c.silver : c.hairline, backgroundColor: on ? c.raised : 'transparent', opacity: full ? 0.4 : 1 }}><Text style={type.body}>{name}</Text></Pressable>
          ); })}</View>
          {days.length && now && next ? <Body>{change ? `From the 1st: ${next.sessions} sessions, ${money(next.pence)} for the month.` : `${now.sessions ? `Today: ${now.sessions} ${now.sessions === 1 ? 'session' : 'sessions'} left this month, ${money(now.pence)}. ` : ''}Then ${money(next.pence)} on the 1st for ${next.sessions} sessions, and so on each month.`}</Body> : null}
          {quote.error ? <Note icon="offline">{quote.error}</Note> : null}
        </View>
      ) : null}
      {!can || (mine && !(change && perSession(p))) ? null : perSession(p) && !open ? <Button kind="secondary" title={mine ? 'Change my days' : 'Choose days'} onPress={() => setOpen(true)} />
        : <Button kind={p.featured ? 'primary' : 'secondary'} title={mine ? 'Change my days' : change ? `Change to ${p.name}` : `Join ${p.name}`} disabled={busy || (perSession(p) && (!days.length || !quote.data))} onPress={() => onJoin(perSession(p) ? { perWeek: days.length, days } : undefined)} />}
    </Card>
  );
}
