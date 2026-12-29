import { router, Stack } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { matching, type ClientRow } from '@/lib/coach';
import { addDays, mondayOf, noon, weekOf, weekSpan } from '@/lib/days';
import { dayLong, dayShort, isoDay, time } from '@/lib/format';
import { Choices } from './choices';
import { confirm } from './confirm';
import { Avatar, Body, Field, IconButton, Row, Slab, Small, Strong } from './kit';
import { Press } from './motion';
import { c, corner, gap, GROW, gutter, type } from './theme';

/** Parts the trainer's screens use. A client picks a day to book with the same strip. */

/** Everyone, with a box to find them once there are too many to scan. */
export function People({ clients, onPick }: { clients: ClientRow[]; onPick: (p: ClientRow) => void }) {
  const [find, setFind] = useState(''), shown = matching(clients, find);
  return (
    <>
      {clients.length > 8 ? <Slab><Field label="Find someone" value={find} onChangeText={setFind} autoCorrect={false} autoComplete="off" /></Slab> : null}
      <Slab style={{ paddingVertical: 0 }}>
        {shown.map((p, i) => <Row key={p.id} first={!i} title={p.name} left={<Avatar name={p.name} size={40} />} onPress={() => onPick(p)} />)}
        {shown.length ? null : <Row first title={clients.length ? 'Nobody by that name' : 'Nobody yet'} detail={clients.length ? null : 'People who join from the app appear here.'} />}
      </Slab>
    </>
  );
}

/** A choice kept to one row until it is pressed, for lists too long to leave open. */
export function Fold({ title, options, value, onChange, first, detail }: { title: string; options: { id: string; name: string }[]; value: string; onChange: (id: string) => void; first?: boolean; detail?: string }) {
  const [open, setOpen] = useState(false), at = options.findIndex(o => o.id === value);
  return (
    <View>
      <Row first={first} title={title} detail={options[at]?.name ?? detail} right={<Small>{open ? 'Close' : 'Change'}</Small>} label={`${title}: ${options[at]?.name ?? detail ?? 'not chosen'}. Change`} onPress={() => setOpen(!open)} />
      {open ? <View style={{ paddingBottom: gap.l }}><Choices options={options.map(o => o.name)} value={at < 0 ? null : at} onChange={i => { onChange(options[i].id); setOpen(false); }} /></View> : null}
    </View>
  );
}

/**
 * A week to pick a day from. The arrows move the picked day a week along. `marks`: how much is on each day, drawn as plates and said in
 * `word` ("sessions"). `min` and `max`: nothing before or after.
 */
export function DayStrip({ day, onChange, min, max, marks, word = 'session', none = 'nothing on' }: { day: string; onChange: (day: string) => void; min?: string; max?: string; marks?: Record<string, number>; word?: string; none?: string }) {
  const today = isoDay(new Date()), to = (d: string) => onChange(min && d < min ? min : max && d > max ? max : d);
  return (
    <View style={{ marginHorizontal: -gutter }}>
      <View style={s.week}>
        <IconButton name="back" label="Week before" disabled={!!min && mondayOf(day) <= mondayOf(min)} onPress={() => to(addDays(day, -7))} />
        <Strong style={{ flex: 1, textAlign: 'center' }}>{weekSpan(day)}</Strong>
        <IconButton name="next" label="Week after" disabled={!!max && mondayOf(day) >= mondayOf(max)} onPress={() => to(addDays(day, 7))} />
      </View>
      <View style={s.days} accessibilityRole="radiogroup">
        {weekOf(day).map(d => {
          const on = d === day, off = (!!min && d < min) || (!!max && d > max), n = marks?.[d] ?? 0, ink = on ? c.onChrome : c.text;
          return (
            <Press key={d} onPress={() => onChange(d)} disabled={off} role="radio" state={{ checked: on }} label={[d === today ? 'Today' : null, dayLong(noon(d)), marks && !off ? (n ? `${n} ${word}${n === 1 ? '' : 's'}` : none) : null].filter(Boolean).join(', ')}
              style={[s.day, on && { backgroundColor: c.silver }, off && { opacity: 0.4 }]}>
              <Text style={[type.tiny, { color: on ? c.onChrome : d === today ? c.text : c.third }]} maxFontSizeMultiplier={1.15}>{d === today ? 'Today' : dayShort(noon(d)).slice(0, 3)}</Text>
              <Text style={[type.name, { fontSize: 20, lineHeight: 26, color: ink }]} maxFontSizeMultiplier={1.2}>{Number(d.slice(8))}</Text>
              <View style={s.marks}>{Array.from({ length: Math.min(n, 6) }, (_, i) => <View key={i} style={[s.mark, { backgroundColor: ink }]} />)}</View>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

/** When something is, at the left of its row. */
export const At = ({ start, end, day = false }: { start: string; end?: string; day?: boolean }) => (
  <View style={{ minWidth: Math.round(58 * Math.min(GROW, Math.max(1, useWindowDimensions().fontScale))) }}>{day ? <Strong>All day</Strong> : <><Text style={type.name} maxFontSizeMultiplier={GROW}>{time(start)}</Text>{end ? <Small>{time(end)}</Small> : null}</>}</View>
);

/** Asks before what was typed is lost, whichever way back is used (Android's own goes through the Head). Returns the way back for the Head, and what to put on the page. */
export function useLeave(changed: boolean, back: () => void): [leave: () => void, guard: ReactNode] {
  const leave = useCallback(() => (changed ? confirm('Leave without saving?', "What you've changed on this page goes.", 'Leave', back) : back()), [changed, back]);
  return [leave, <Stack.Screen key="guard" options={{ gestureEnabled: !changed }} />];
}
/** After booking, moving or cancelling: the calendar, on the day it happened, so it is there to see. */
export function toCalendar(day: string) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate({ pathname: '/calendar', params: { day, at: String(Date.now()) } });
}
/** Where the rest is done: said once, at the foot of a page. */
export const Studio = ({ children }: { children: string }) => <Slab style={{ paddingVertical: gap.l }}><Body style={type.small}>{children}</Body></Slab>;

const s = StyleSheet.create({
  week: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, minHeight: 48 },
  days: { flexDirection: 'row', gap: 2, paddingHorizontal: gap.s },
  day: { flex: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: corner, backgroundColor: c.control },
  marks: { flexDirection: 'row', gap: 2, height: 8 },
  mark: { width: 3, height: 8, borderRadius: 1 },
});
