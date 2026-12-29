import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { ApiError, get, post } from '@/lib/api';
import { bookable, type ClientRow, type CoachBooking, firstName, many, whoOf } from '@/lib/coach';
import { addDays, clockFrom, dayName, dayOf, instant, mondayOf, noon } from '@/lib/days';
import { dayLong, dayShort, isoDay, time } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { check, unsure } from '@/lib/stale';
import type { SessionType, Slot } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { confirm } from '@/ui/confirm';
import { Bone, Body, Bones, Button, Empty, Field, Head, Loaded, Note, Page, Problem, Row, Slab, Small, useAction } from '@/ui/kit';
import { DayStrip, Fold, People, toCalendar } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const PURPOSE = [{ id: '', name: 'Training' }, { id: 'planning', name: 'Planning' }, { id: 'review', name: 'Accountability' }];
type Week = { slots: Slot[]; week?: string };

/** Book someone in, put a group in the calendar, or (`move`) give a session another time. */
export default function Book() {
  const given = useLocalSearchParams<{ client?: string; day?: string; move?: string }>(), moving = !!given.move, today = isoDay(new Date());
  const people = useLoad<{ clients: ClientRow[] }>('/api/coach/clients', { keep: true }), types = useLoad<{ types: SessionType[] }>('/api/session-types', { keep: true });
  const found = useLoad<{ bookings: CoachBooking[] }>(moving ? `/api/bookings?from=${given.day}&to=${given.day}` : null);
  const [was, setWas] = useState<CoachBooking | null>(null), seen = found.data?.bookings.find(b => b.id === given.move);
  // As it was when it was opened, whatever the screen reads later.
  useEffect(() => { if (seen && !was) setWas(seen); }, [seen, was]);

  const [who, setWho] = useState(given.client ?? null), [kind, setKind] = useState<string | null>(null), [purpose, setPurpose] = useState('');
  const [day, setDay] = useState(given.day && given.day >= today ? given.day : today), [picked, setPicked] = useState(!!given.day);
  const [start, setStart] = useState<string | null>(null), [typed, setTyped] = useState('');
  const [title, setTitle] = useState<string | null>(null), [places, setPlaces] = useState('8'), [place, setPlace] = useState<string | null>(null);
  const act = useAction();

  const all = bookable(types.data?.types ?? []), typeId = moving ? was?.typeId ?? null : kind ?? all[0]?.id ?? null, t = all.find(x => x.id === typeId);
  const group = moving ? was?.kind === 'group' : t?.kind === 'group';
  const from = mondayOf(day) < today ? today : mondayOf(day), to = addDays(mondayOf(day), 6), week = `${typeId} ${from}`;
  const stamp = useCallback((x: Week) => ({ ...x, week }), [week]);
  const slots = useLoad<Week>(typeId && t && !group ? `/api/slots?from=${from}&to=${to}&typeId=${encodeURIComponent(typeId)}` : null, { edit: stamp });
  const known = slots.data?.week === week ? slots.data.slots.filter(s => s.open) : null, free = known?.filter(s => dayOf(s.start) === day) ?? [];
  const marks: Record<string, number> = {};
  for (const s of known ?? []) { const d = dayOf(s.start); marks[d] = (marks[d] ?? 0) + 1; }
  const next = known?.find(s => dayOf(s.start) > day), later = next && !free.length ? dayOf(next.start) : null;
  // Nothing left on the day it opened on: the next one with a time, until a day is chosen.
  useEffect(() => { if (later && !picked) setDay(later); }, [later, picked]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/calendar'));
  const clock = clockFrom(typed), at = typed.trim() ? (clock ? instant(day, clock) : null) : start && dayOf(start) === day ? start : null;
  const name = people.data?.clients.find(p => p.id === who)?.name ?? '', n = Number(places);

  const send = (anyway = false): Promise<unknown> => act.run(async () => {
    if (!at) return;
    if (Date.parse(at) <= Date.now()) throw new Error('That time has passed.');
    const again = (error: string, words: string) => confirm(words, `${error}.`, words.replace('?', ''), () => { setTimeout(() => { void send(true); }, 0); }, false);
    if (moving) {
      const look = async () => { const x = (await get<{ bookings: CoachBooking[] }>(`/api/bookings?from=${given.day}&to=${given.day}`)).bookings.find(b => b.id === given.move); return x && { start: x.start, end: x.end }; };
      await check('session', look, { start: was!.start, end: was!.end });
      await post(`/api/bookings/${encodeURIComponent(given.move!)}/reschedule`, { start: at }).catch(unsure('the calendar'));
    } else if (group) {
      if (!(Number.isInteger(n) && n >= 1 && n <= 100)) throw new Error('Say how many places there are, from 1 to 100.');
      const body = { typeId, title: (title ?? t!.name).trim() || t!.name, start: at, end: new Date(Date.parse(at) + t!.minutes * 60_000).toISOString(), capacity: n, location: (place ?? t!.place ?? '').trim(), ...(anyway ? { anyway } : {}) };
      try { await post('/api/classes', body); } catch (e) {
        if (e instanceof ApiError && e.status === 409 && /^That time won/.test(e.message)) return again(e.message, 'Add it anyway?');
        return unsure('the calendar')(e);
      }
    } else {
      try { await post('/api/bookings', { clientId: who, typeId, start: at, purpose: purpose || null, ...(anyway ? { anyway } : {}) }); } catch (e) {
        if (e instanceof ApiError && e.code === 'not_covered') return again(`${e.message}. No session is taken off, so charge for it separately`, 'Book it anyway?');
        if (e instanceof ApiError && e.status === 409) void slots.reload();
        return unsure('the calendar')(e);
      }
    }
    toCalendar(dayOf(at));
  });

  if (moving && found.data && !seen && !was) return <Page><Head close title="Move it" size={40} back={close} /><Empty title="It has gone" action="See the calendar" onPress={() => toCalendar(day)}>This session was moved or cancelled.</Empty></Page>;
  if (!moving && !who && !group) {
    return (
      <Page>
        <Head close title="Who is it for?" size={40} back={close} />
        {all.some(x => x.kind === 'group') ? <Slab style={{ paddingVertical: 0 }}><Row first title="A group" detail="Clients join it in the app" onPress={() => setKind(all.find(x => x.kind === 'group')!.id)} /></Slab> : null}
        <Loaded from={people}>{({ clients }) => <People clients={clients} onPick={p => { setWho(p.id); if (group) setKind(null); }} />}</Loaded>
      </Page>
    );
  }
  // A group has no client, and someone booked in isn't put in a group from here.
  const offer = all.filter(x => (x.kind === 'group') === !!group), ready = !!at && (moving || group || !!who);
  const says = at ? `${dayShort(noon(day))}, ${time(at)}` : null;
  return (
    <Page footer={
      <View style={{ gap: gap.m }}>
        {act.error ? <Note icon="calendar">{act.error}</Note> : null}
        <Button title={!says ? 'Pick a time' : moving ? `Move to ${says}` : group ? `Add for ${says}` : `Book ${says}`} busy={act.busy} disabled={!ready} onPress={() => send()} />
      </View>
    }>
      <Head close back={close} size={40} title={moving ? 'Move it' : group ? 'Add a group' : 'Book a session'} line={moving && was ? `${whoOf(was)}, now ${dayShort(was.start)}, ${time(was.start)}. ${group ? 'Everyone coming is' : `${firstName(was.client?.name)} is`} told.` : null} />
      {moving ? null : (
        <Slab style={{ paddingVertical: 0 }}>
          {group ? null : <Row first title={name || 'Client'} right={given.client ? null : <Small>Change</Small>} onPress={given.client ? undefined : () => { setWho(null); act.setError(null); }} />}
          {offer.length > 1 || group ? <Fold first={group} title={group ? 'What it is' : 'Session'} value={typeId ?? ''} options={offer.map(x => ({ id: x.id, name: `${x.name}, ${x.minutes} minutes` }))} onChange={id => { setKind(id); setStart(null); act.setError(null); }} /> : null}
          {group ? null : <Fold title="What it is for" value={purpose} options={PURPOSE} onChange={setPurpose} />}
        </Slab>
      )}
      {types.error && !types.data ? <Problem message={types.error} onRetry={() => { void types.reload(); }} /> : null}
      <Slab><DayStrip day={day} min={today} onChange={d => { setDay(d); setPicked(true); act.setError(null); }} marks={group || !known ? undefined : marks} word="free time" none="no free times" /></Slab>
      {group ? null : known ? (
        <Slab title={dayName(day)} right={free.length ? `${free.length} free` : undefined} style={{ gap: gap.m }}>
          {free.length ? <Choices across options={free.map(s => time(s.start))} value={free.findIndex(s => s.start === at && !typed.trim())} onChange={i => { setStart(free[i].start); setTyped(''); act.setError(null); }} />
            : <Body>{later ? `Nothing free. The next day with a time is ${dayLong(noon(later))}.` : 'Nothing free for the rest of this week. Try the week after.'}</Body>}
          {later ? <Button kind="secondary" title={`Go to ${dayShort(noon(later))}`} onPress={() => setDay(later)} /> : null}
        </Slab>
      ) : slots.error ? <Problem message={slots.error} onRetry={() => { void slots.reload(); }} /> : t ? <Bones><Slab style={{ gap: gap.m }}><Bone w="56%" h={22} /><Bone w="100%" h={52} /><Bone w="100%" h={52} /></Slab></Bones> : null}
      {group || moving ? (
        <Slab style={{ gap: gap.l }}>
          <Field label={moving && !group ? 'Or type another time' : 'Starts at'} value={typed} onChangeText={x => { setTyped(x); act.setError(null); }} placeholder="18:30" autoCorrect={false} maxLength={8} />
          {typed.trim() && !clock ? <Body>Type a time like 18:30 or 6.30pm.</Body> : null}
          {group && !moving && t ? <>
            <Field label="How many places" value={places} onChangeText={setPlaces} keyboardType="number-pad" maxLength={3} />
            <Field label="What clients see" value={title ?? t.name} onChangeText={setTitle} maxLength={80} />
            <Field label="Where" value={place ?? t.place ?? ''} onChangeText={setPlace} maxLength={80} placeholder="The park, or the gym" />
            <Body>{`It lasts ${many(t.minutes, 'minute')}.`}</Body>
          </> : null}
        </Slab>
      ) : null}
    </Page>
  );
}
