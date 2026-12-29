import { Text, View } from 'react-native';
import { useTone } from './kit';
import { Press } from './motion';
import { c, corner, gap, type } from './theme';

/** Pick one. Big targets, words not numbers; steel is what you picked. `across`: side by side, wrapping when there are many. */
export function Choices({ label, options, value, onChange, across = false, hideLabel = false }: { label?: string; /** Said aloud only: the words are already above. */ hideLabel?: boolean; options: string[]; value: number | null; onChange: (i: number) => void; across?: boolean }) {
  const tone = useTone();
  return (
    <View style={{ gap: gap.s }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {label && !hideLabel ? <Text style={[type.strong, { fontSize: 15, lineHeight: 21, color: tone.second }]}>{label}</Text> : null}
      <View style={{ gap: gap.xs, flexDirection: across ? 'row' : 'column', flexWrap: across ? 'wrap' : 'nowrap' }}>
        {options.map((o, i) => {
          const on = value === i;
          return (
            <Press key={o} onPress={() => onChange(i)} role="radio" label={o} state={{ checked: on }}
              style={{ minHeight: 52, flexGrow: across ? 1 : 0, justifyContent: 'center', borderRadius: corner, paddingHorizontal: gap.l, paddingVertical: gap.s, backgroundColor: on ? (tone.steel ? c.onChrome : c.silver) : tone.fill }}>
              <Text style={[type.strong, { textAlign: across ? 'center' : 'left', color: on ? (tone.steel ? c.text : c.onChrome) : tone.text }]}>{o}</Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}
/** Pick any: days of the week, session types. */
export function Picks({ label, options, value, onChange, most = Infinity }: { label?: string; options: { id: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void; most?: number }) {
  const tone = useTone();
  return (
    <View style={{ gap: gap.s }} accessibilityLabel={label}>
      {label ? <Text style={[type.strong, { fontSize: 15, lineHeight: 21, color: tone.second }]}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: gap.xs }}>
        {options.map(o => {
          const on = value.includes(o.id), full = !on && value.length >= most;
          return (
            // Kept in the order of the options, whatever order they were pressed in.
            <Press key={o.id} disabled={full} onPress={() => onChange(options.map(x => x.id).filter(id => (id === o.id ? !on : value.includes(id))))} role="checkbox" label={o.name} state={{ checked: on }}
              style={{ minHeight: 52, minWidth: 64, alignItems: 'center', justifyContent: 'center', borderRadius: corner, paddingHorizontal: gap.m, backgroundColor: on ? (tone.steel ? c.onChrome : c.silver) : tone.fill, opacity: full ? 0.45 : 1 }}>
              <Text style={[type.strong, { color: on ? (tone.steel ? c.text : c.onChrome) : tone.text }]}>{o.name}</Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}
