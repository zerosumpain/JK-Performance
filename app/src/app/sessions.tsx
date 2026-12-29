import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { ApiError, del, post } from '@/lib/api';
import { dayLong, dayShort, isoDay, money, plain, plusDays, time } from '@/lib/format';
import { bookingsPath } from '@/lib/keep-workouts';
import { noon } from '@/lib/days';
import { useLoad } from '@/lib/load';
import { calledOf } from '@/lib/today';
import type { Booking, SessionType, Slot } from '@/lib/types';
import { confirm } from '@/ui/confirm';
import { Body, Bone, BoneRows, Button, Empty, Head, Loaded, Name, Note, Page, Read, Slab, Small, Strong, Title, useAction, useTone } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { DayStrip } from '@/ui/trainer';
import { Status } from '@/ui/status';
import { c, corner, gap, type } from '@/ui/theme';

const at = (b: Booking) => `${dayShort(b.start)}, ${time(b.start)}`;
/** What it is, how long and where, in JK's own words for it. */
const about = (b: Booking) => [plain(calledOf(b)), b.kind === 'video' ? 'By video' : plain(b.location)].filter(Boolean).join(', ');

/** Turned down because the plan and packs don't cover it: what to do about it, not only that. */
type Refusal = { message: string; cover: boolean } | null;
const refusal = (e: unknown): Refusal => ({ message: e instanceof Error ? e.message : 'Something went wrong. Try again.', cover: e instanceof ApiError && e.code === 'not_covered' });
/** Stands at the foot of the page, where the button that was pressed is: the top may be out of sight. */
const Refused = ({ why, onClose }: { why: NonNullable<Refusal>; onClose: () => void }) => (
  <View style={{ gap: gap.s }} accessibilityLiveRegion="polite">
    <Name style={{ paddingBottom: gap.xs }}>{`${why.message.replace(/[.]$/, '')}.`}</Name>
    {why.cover ? <><Button title="See plans and prices" onPress={() => router.push('/billing')} /><Button kind="secondary" title="Message JK" onPress={() => router.navigate('/jk')} /></> : null}
    <Button kind="quiet" title="Close" onPress={onClose} />
  </View>
);

export default function Sessions() {
  const list = useLoad<{ bookings: Booking[] }>(bookingsPath(), { keep: 'bookings' });
  // Today's "See free times" goes straight to them.
  const { book } = useLocalSearchParams<{ book?: string }>();
  const [booking, setBooking] = useState(!!book), [said, setSaid] = useState<string | null>(null), [no, setNo] = useState<Refusal>(null);
  const act = useAction();
  const run = (fn: () => Promise<unknown>) => act.run(async () => { setSaid(null); setNo(null); try { await fn(); } catch (e) { setNo(refusal(e)); } });
  const leave = (b: Booking) => run(async () => { await post(`/api/classes/${b.id}/leave`); await list.reload(); });
  const join = (b: Booking) => run(async () => { await post(`/api/classes/${b.id}/join`); setSaid("You're in."); await list.reload(); });
  const cancel = (b: Booking) => confirm('Cancel this session?', b.refundable ? 'JK will be told.' : "It's too late to get the session back, so it still counts.", 'Cancel session',
    () => { void (b.kind === 'group' ? leave(b) : run(async () => { await del(`/api/bookings/${b.id}`); setSaid('Cancelled. JK has been told.'); await list.reload(); })); });
  if (booking) return <Book onClose={done => { setBooking(false); if (done) { setSaid('Booked. JK has been told.'); void list.reload(); } }} />;
  const What = ({ b }: { b: Booking }) => (
    <View style={s.does}>
      {b.meetingUrl ? <Quick title="Join call" onPress={() => { void Linking.openURL(b.meetingUrl!); }} /> : null}
      {b.kind === 'group' ? <Quick title="Leave" label={`Leave ${plain(b.title)}`} onPress={() => { if (b.usesCredit && !b.refundable) cancel(b); else void leave(b); }} /> : b.cancellable ? <Quick title="Cancel" label={`Cancel ${at(b)}`} onPress={() => cancel(b)} /> : null}
    </View>
  );
  return (
    <Page news={said} refreshing={list.refreshing} onRefresh={() => { void list.refresh(); }} footer={no ? <Refused why={no} onClose={() => setNo(null)} /> : list.data ? <Button title="Book a session" onPress={() => { setSaid(null); setNo(null); setBooking(true); }} /> : undefined}>
      <Head back title="Sessions" />
      <Status updates={false} offline={list.offline && !!list.data} />
      {said ? <Note icon="check">{said}</Note> : null}
      <Loaded from={list} bones={<><Slab tone="steel" style={{ gap: gap.m }}><Bone w="24%" /><Bone w="78%" h={40} /><Bone w="60%" /></Slab><BoneRows rows={3} /></>}>{({ bookings }) => {
        const coming = bookings.filter(b => +new Date(b.end) > Date.now()).sort((a, b) => a.start.localeCompare(b.start));
        const [next, ...yours] = coming.filter(b => b.joined), groups = coming.filter(b => !b.joined && b.kind === 'group');
        return (
          <>
            {next ? <Slab tone="steel"><Strong>Next</Strong><Title size={38}>{at(next)}</Title><Read>{about(next)}</Read><What b={next} /></Slab> : <Empty title="Nothing booked yet">Book a time that suits you, and JK will be there.</Empty>}
            {yours.length ? <Slab title="After that" style={s.under}>{yours.map((b, i) => <View key={b.id} style={[s.item, i > 0 && s.line]}><View style={{ flex: 1, minWidth: 180, gap: 2 }}><Name>{at(b)}</Name><Small>{about(b)}</Small></View><What b={b} /></View>)}</Slab> : null}
            {groups.length ? <Slab title="Groups you can join" style={s.under}>{groups.map((b, i) => (
              <View key={b.id} style={[s.item, i > 0 && s.line]}>
                <View style={{ flex: 1, minWidth: 180, gap: 2 }}><Name>{plain(b.title)}</Name><Small>{[at(b), plain(b.location)].filter(Boolean).join(', ')}</Small></View>
                {(b.attendeeCount ?? 0) < (b.capacity ?? Infinity) ? <Button small kind="secondary" title="Join" disabled={act.busy} onPress={() => { void join(b); }} /> : <Body>Full</Body>}
              </View>
            ))}</Slab> : null}
          </>
        );
      }}</Loaded>
    </Page>
  );
}
function Quick({ title, label, onPress }: { title: string; label?: string; onPress: () => void }) {
  const tone = useTone();
  return <Press onPress={onPress} label={label ?? title} style={s.quick}><Text style={[type.strong, { color: tone.text, textDecorationLine: 'underline' }]}>{title}</Text></Press>;
}

function Book({ onClose }: { onClose: (done: boolean) => void }) {
  const [on, setOn] = useState(0), [day, setDay] = useState<string | null>(null), [picked, setPicked] = useState<Slot | null>(null), [no, setNo] = useState<Refusal>(null);
  // JK's own kinds of session, in JK's words. People join a group from the list before this one.
  const types = useLoad<{ types: SessionType[] }>('/api/session-types', { keep: true }), kinds = types.data?.types.filter(t => t.kind !== 'group') ?? [], chosen = kinds[on] ?? kinds[0];
  const slots = useLoad<{ slots: Slot[] }>(chosen ? `/api/slots?from=${plusDays(0)}&to=${plusDays(14)}&typeId=${encodeURIComponent(chosen.id)}` : null);
  const act = useAction();
  const book = () => act.run(async () => {
    setNo(null);
    try { await post('/api/bookings', { start: picked!.start, typeId: chosen?.id }); onClose(true); } catch (e) { setNo(refusal(e)); setPicked(null); void slots.reload(); }
  });
  const pick = (i: number) => { if (i === kinds.indexOf(chosen)) return; setOn(i); setPicked(null); setNo(null); slots.setData(null); };
  return (
    <Page footer={no ? <Refused why={no} onClose={() => setNo(null)} /> : picked ? <Button title={`Book ${dayShort(picked.start)}, ${time(picked.start)}`} busy={act.busy} onPress={book} /> : undefined}>
      <Head back={() => onClose(false)} size={44} title="Book a session" />
      <Loaded from={types} bones={<BoneRows rows={3} />}>{() => !kinds.length ? <Empty title="Nothing to book here yet" action="Message JK" onPress={() => router.navigate('/jk')}>Message JK to find a time.</Empty> : (
        <>
          <Slab style={{ gap: gap.xs, paddingVertical: gap.m }}>
            <View accessibilityRole="radiogroup" style={{ gap: gap.xs }}>{kinds.map((t, i) => <Kind key={t.id} type={t} on={t === chosen} only={kinds.length === 1} onPress={() => pick(i)} />)}</View>
          </Slab>
          <Loaded from={slots} bones={<Slab style={{ gap: gap.m }}><Bone w="50%" h={20} /><Bone w="100%" h={52} /><Bone w="44%" h={20} /><Bone w="100%" h={52} /></Slab>}>{({ slots: all }) => {
            const open = all.filter(x => x.open && +new Date(x.start) > Date.now()), days = [...new Set(open.map(x => isoDay(new Date(x.start))))];
            if (!days.length) return <Empty title="No free times" action="Message JK" onPress={() => router.navigate('/jk')}>Nothing free in the next two weeks. Message JK to find a time.</Empty>;
            // One day at a time: two weeks of times at once is a very long page. It opens on the first day with one.
            const on = day && day >= days[0] && day <= days[days.length - 1] ? day : days[0], mine = open.filter(x => isoDay(new Date(x.start)) === on), marks: Record<string, number> = {};
            for (const x of open) { const d = isoDay(new Date(x.start)); marks[d] = (marks[d] ?? 0) + 1; }
            return <>
              <Slab><DayStrip day={on} min={days[0]} max={days[days.length - 1]} marks={marks} word="free time" none="no free times" onChange={d => { setDay(d); setPicked(null); setNo(null); }} /></Slab>
              <Slab title={dayLong(noon(on))}>
                {mine.length ? <View style={s.times} accessibilityRole="radiogroup" accessibilityLabel={dayLong(noon(on))}>{mine.map(x => { const yes = picked?.start === x.start; return (
                  <Press key={x.start} onPress={() => { setPicked(x); setNo(null); }} role="radio" state={{ checked: yes }} label={`${dayLong(x.start)}, ${time(x.start)}`} style={[s.time, { backgroundColor: yes ? c.silver : c.control }]}><Text style={[type.strong, { color: yes ? c.onChrome : c.text }]}>{time(x.start)}</Text></Press>
                ); })}</View> : <Body>Nothing free this day. Try another.</Body>}
              </Slab>
            </>;
          }}</Loaded>
        </>
      )}</Loaded>
    </Page>
  );
}
/** One of JK's kinds of session: its name, how long, where or how, and what it costs if JK says. */
function Kind({ type: t, on, only, onPress }: { type: SessionType; on: boolean; only: boolean; onPress: () => void }) {
  const lit = on && !only, ink = lit ? c.onChrome : c.text, quiet = lit ? '#2B2B2B' : c.second;
  const facts = [`${t.minutes} minutes`, plain(t.place) || (t.kindLabel !== t.name ? t.kindLabel?.toLowerCase() : null), t.priceText ?? (t.pricePence ? money(t.pricePence) : null)].filter(Boolean).join(', ');
  const words = <><Name style={{ color: ink }}>{plain(t.name)}</Name><Small style={{ color: quiet }}>{facts}</Small>{t.description && (on || only) ? <Body style={{ color: quiet, paddingTop: gap.xs }}>{plain(t.description)}</Body> : null}</>;
  return only ? <View style={{ gap: 2 }}>{words}</View> : <Press onPress={onPress} role="radio" state={{ checked: on }} label={`${plain(t.name)}, ${facts}`} style={[s.kind, { backgroundColor: on ? c.silver : c.control }]}>{words}</Press>;
}
const s = StyleSheet.create({
  under: { paddingBottom: 0 },
  item: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: gap.m, minHeight: 72, paddingVertical: gap.s },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
  does: { flexDirection: 'row', gap: gap.xl },
  quick: { minHeight: 48, justifyContent: 'center' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: gap.xs },
  time: { minHeight: 52, minWidth: 77, paddingHorizontal: gap.m, alignItems: 'center', justifyContent: 'center', borderRadius: corner },
  kind: { minHeight: 64, borderRadius: corner, paddingHorizontal: gap.l, paddingVertical: gap.m, gap: 2 },
});
