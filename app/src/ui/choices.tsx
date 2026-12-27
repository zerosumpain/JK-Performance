import { Pressable, Text, View } from 'react-native';
import { c, gap, type } from './theme';

/** Pick one. Big targets, words not numbers. */
export function Choices({ label, options, value, onChange, across = false }: { label?: string; options: string[]; value: number | null; onChange: (i: number) => void; across?: boolean }) {
  return (
    <View style={{ gap: gap.s }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {label ? <Text style={type.small}>{label}</Text> : null}
      <View style={{ gap: gap.s, flexDirection: across ? 'row' : 'column', flexWrap: across ? 'wrap' : 'nowrap' }}>
        {options.map((o, i) => (
          <Pressable key={o} onPress={() => onChange(i)} accessibilityRole="radio" accessibilityState={{ checked: value === i }}
            style={{ minHeight: 48, justifyContent: 'center', borderRadius: 12, borderWidth: 1, paddingHorizontal: gap.l, borderColor: value === i ? c.silver : c.hairline, backgroundColor: value === i ? c.raised : 'transparent' }}>
            <Text style={type.body}>{o}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
