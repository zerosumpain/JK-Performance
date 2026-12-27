import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { clock } from '@/lib/format';
import { toggleVoice, useVoice } from '@/lib/voice';
import { c, gap, type } from './theme';

/** Play or pause, how far through, and how long. */
export function VoiceNote({ url, seconds }: { url: string; seconds: number | null }) {
  const v = useVoice(url), length = v.length || seconds || 0, on = v.playing || v.loading;
  return (
    <View style={{ gap: gap.s }}>
      <Pressable onPress={() => { void toggleVoice(url); }} accessibilityRole="button" accessibilityLabel={`${on ? 'Pause' : 'Play'} voice note, ${clock(length)}`} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 44, minWidth: 210 }, pressed && { opacity: 0.6 }]}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.silver, alignItems: 'center', justifyContent: 'center' }}>
          {v.loading ? <ActivityIndicator color={c.onChrome} /> : v.playing ? (
            <View style={{ flexDirection: 'row', gap: 4 }}>{[0, 1].map(i => <View key={i} style={{ width: 4, height: 15, borderRadius: 1.5, backgroundColor: c.onChrome }} />)}</View>
          ) : <Svg width={16} height={16} viewBox="0 0 16 16" accessible={false}><Path d="M4 2.2v11.6L14 8z" fill={c.onChrome} stroke={c.onChrome} strokeWidth={1.2} strokeLinejoin="round" /></Svg>}
        </View>
        <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: c.trackStrong }}>
          <View style={{ width: `${length ? Math.min(100, (v.at / length) * 100) : 0}%`, height: 3, borderRadius: 2, backgroundColor: c.silver }} />
        </View>
        <Text style={[type.small, { fontVariant: ['tabular-nums'] }]}>{clock(v.playing || v.at ? v.at : length)}</Text>
      </Pressable>
      {v.error ? <Text style={type.small}>{v.error}</Text> : null}
    </View>
  );
}
