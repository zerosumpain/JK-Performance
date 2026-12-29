import { ActivityIndicator, Text, View } from 'react-native';
import { clock } from '@/lib/format';
import { toggleVoice, useVoice } from '@/lib/voice';
import { Clock } from './clock';
import { Icon, useTone } from './kit';
import { Press } from './motion';
import { c, gap, type } from './theme';

/** Play or pause, how far through, and how long. */
export function VoiceNote({ url, seconds, from = x => x }: { url: string; seconds: number | null; /** Says whose it is, and when. */ from?: (words: string) => string }) {
  const v = useVoice(url), tone = useTone(), length = v.length || seconds || 0, on = v.playing || v.loading;
  const disc = tone.steel ? c.onChrome : c.silver, ink = tone.steel ? c.text : c.onChrome, line = tone.steel ? '#8F8F8F' : c.trackStrong;
  return (
    <View style={{ gap: gap.s }}>
      <Press onPress={() => { void toggleVoice(url); }} label={`${from(`voice note, ${clock(length)}`)}. ${on ? 'Pause' : 'Play'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 48, minWidth: 220 }}>
        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: disc, alignItems: 'center', justifyContent: 'center' }}>
          {v.loading ? <ActivityIndicator color={ink} /> : v.playing
            ? <View style={{ flexDirection: 'row', gap: 5 }}>{[0, 1].map(i => <View key={i} style={{ width: 5, height: 18, borderRadius: 1, backgroundColor: ink }} />)}</View>
            : <Icon name="play" size={30} color={ink} />}
        </View>
        {/* A bar with one plate on it, at how far through it is. */}
        <View style={{ flex: 1, height: 22, justifyContent: 'center' }}>
          <View style={{ height: 4, borderRadius: 1, backgroundColor: line }}><View style={{ width: `${length ? Math.min(100, (v.at / length) * 100) : 0}%`, height: 4, borderRadius: 1, backgroundColor: disc, alignItems: 'flex-end', justifyContent: 'center' }}>
            <View style={{ width: 6, height: 20, borderRadius: 1, backgroundColor: disc }} />
          </View></View>
        </View>
        <Clock secs={v.playing || v.at ? v.at : length} color={tone.second} />
      </Press>
      {v.error ? <Text style={[type.small, { color: tone.third }]}>{v.error}</Text> : null}
    </View>
  );
}
