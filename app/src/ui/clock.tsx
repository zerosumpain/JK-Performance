import { Text, useWindowDimensions, View } from 'react-native';
import { clock } from '@/lib/format';
import { useTone } from './kit';
import { font, GROW } from './theme';

/** A time that runs. Each figure has its own place, so nothing shifts as it counts (the font's own even-width figures have a slashed nought). */
export function Clock({ secs, size = 16, color }: { secs: number; size?: number; color?: string }) {
  const { fontScale } = useWindowDimensions(), tone = useTone(), w = size * Math.min(GROW, Math.max(1, fontScale));
  return (
    <View style={{ flexDirection: 'row' }} accessible={false} importantForAccessibility="no-hide-descendants">
      {[...clock(secs)].map((x, i) => <Text key={i} maxFontSizeMultiplier={GROW} style={{ width: w * (x === ':' ? 0.32 : 0.7), textAlign: 'center', fontFamily: font.name, fontSize: size, lineHeight: Math.round(size * 1.25), color: color ?? tone.text }}>{x}</Text>)}
    </View>
  );
}
