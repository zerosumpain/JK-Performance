import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { runOnJS, useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, cached, get, messageOf, OfflineError, post, remember } from '@/lib/api';
import { when } from '@/lib/format';
import { useInView } from '@/lib/in-view';
import type { Message, Role } from '@/lib/types';
import { stopVoice } from '@/lib/voice';
import { useWhenBack } from '@/lib/when-back';
import { Bone, Bones, Icon, Note, Problem, Title } from './kit';
import { EASE, Press } from './motion';
import { c, corner, font, gap, gutter, seam, type } from './theme';
import { VoiceNote } from './voice';

const LINK = /(https?:\/\/[^\s]+)/g;
/** Long links become a button with a plain name. */
const linkName = (url: string) => (/\/plan\//.test(url) ? 'Open your plan' : /\/pay\//.test(url) ? 'Pay online' : 'Open link');

/** A tall top (JK's photo) that gives way: `full` goes up as the conversation is read back or the keyboard opens, and `bar`, `low` high, takes its place. `guess`: how high it is, until it has been measured. */
export type Face = { full: ReactNode; bar: ReactNode; low: number; guess: number };

/** One conversation. Checks for new messages every 15 seconds while it's open. Its top is a `header` that stays, or a `face`. */
export function Thread({ mine, them = 'JK', clientId, header, face, onRead, top = 0, bottom = 0 }: { onRead?: () => void; mine: Role; /** Who the other person is, said with each of their messages to someone who can't see the sides. */ them?: string; clientId?: string; header?: ReactNode; face?: Face; top?: number; bottom?: number }) {
  const inset = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[] | null>(() => cached<Message[]>(`messages:${clientId ?? 'me'}`)), [error, setError] = useState<string | null>(null), [stuck, setStuck] = useState(false), [shut, setShut] = useState(false);
  const [text, setText] = useState(''), [sending, setSending] = useState(false);
  const last = useRef<string | null>(null), loaded = useRef(false), read = useRef(onRead);
  read.current = onRead;
  const q = clientId ? `clientId=${encodeURIComponent(clientId)}` : '';

  const add = useCallback((more: Message[], replace = false) => setMessages(old => {
    const all = new Map((replace ? [] : old ?? []).map(m => [m.id, m]));
    for (const m of more) all.set(m.id, m);
    const list = [...all.values()].sort((a, b) => a.at.localeCompare(b.at));
    last.current = list.at(-1)?.at ?? null;
    if (more.length || replace) remember(`messages:${clientId ?? 'me'}`, list.slice(-60));
    return list;
  }), [clientId]);
  const load = useCallback(async () => {
    try {
      const all = !loaded.current;
      const after = !all && last.current ? `after=${encodeURIComponent(last.current)}` : '';
      const query = [q, after].filter(Boolean).join('&');
      add((await get<{ messages: Message[] }>(`/api/messages${query ? `?${query}` : ''}`)).messages, all);
      loaded.current = true;
      setError(null); setStuck(false); setShut(false);
      read.current?.();
    } catch (e) { setError(messageOf(e)); setStuck(e instanceof OfflineError); setShut(e instanceof ApiError && e.status === 403); }
  }, [q, add]);
  useInView(useCallback(() => {
    void load();
    const t = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 15_000);
    return () => { clearInterval(t); stopVoice(); };
  }, [load]));

  useWhenBack(stuck, load);

  // The list is upside down, so 0 is the newest message and scrolling back counts up.
  const [high, setHigh] = useState(face?.guess ?? 0), at = useSharedValue(0), typing = useSharedValue(0), span = Math.max(1, high - (face?.low ?? 0)), low = face?.low ?? 0;
  const onScroll = useAnimatedScrollHandler(e => { at.value = e.contentOffset.y; });
  const keys = useCallback((on: boolean) => { typing.value = withTiming(on ? 1 : 0, { duration: 240, easing: EASE.lift }); }, [typing]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const ios = Platform.OS === 'ios', subs = [Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => keys(true)), Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => keys(false))];
    return () => subs.forEach(x => x.remove());
  }, [keys]);
  const tall = useAnimatedStyle(() => ({ transform: [{ translateY: -span * Math.max(typing.value, Math.min(1, Math.max(0, at.value / span))) }] }));
  // Out of the way until it shows, so it can't be pressed by accident.
  const small = useAnimatedStyle(() => { const p = Math.max(typing.value, Math.min(1, Math.max(0, at.value / span))); return { opacity: Math.max(0, (p - 0.75) * 4), transform: [{ translateY: p < 0.75 ? -low * 2 : 0 }] }; });

  // Whichever of the two is on screen is the one a screen reader finds.
  const [tucked, setTucked] = useState(false);
  useAnimatedReaction(() => Math.max(typing.value, at.value / span) >= 0.75, (on, was) => { if (on !== was) runOnJS(setTucked)(on); }, [span]);

  const send = async () => {
    const words = text.trim();
    if (!words || sending) return;
    setSending(true);
    try { add([await post<Message>('/api/messages', { text: words, ...(clientId ? { clientId } : {}) })]); setText(''); setError(null); } catch (e) {
      setError(e instanceof OfflineError ? "That didn't send. Your words are still here: try again when you have signal." : messageOf(e));
    } finally { setSending(false); }
  };
  const ready = !!text.trim() && !sending, below = [...(messages ?? [])].reverse();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg, paddingTop: top }} behavior="padding">
      {header ? <View style={{ paddingHorizontal: gutter, paddingBottom: gap.m }}>{header}</View> : null}
      {messages === null ? <View style={{ flex: 1, paddingTop: high + seam }}>{error ? <Problem message={stuck ? 'No signal. Your messages will appear by themselves when it\'s back.' : error} onRetry={() => { void load(); }} /> : <Waiting />}</View> : (
        <Animated.FlatList inverted={messages.length > 0} data={below} keyExtractor={m => m.id} keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={16} style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: messages.length ? gap.s : high + gap.xl, paddingBottom: high + gap.l, gap: seam }}
          ListEmptyComponent={<Title size={34}>Say hello</Title>} renderItem={({ item, index }) => <Bubble m={item} own={item.fromRole === mine} by={item.fromRole === mine ? 'You' : them} after={below[index - 1]} />} />
      )}
      {/* Messages aren't part of what they have: no box for words that can't be sent. */}
      {shut && !messages ? null : <View style={{ paddingHorizontal: gutter, paddingTop: gap.m, paddingBottom: Math.max(bottom, gap.m), gap: gap.s, backgroundColor: c.surface }}>
        {error && messages ? <Note icon="offline">{stuck && !text.trim() ? 'No signal. These are your saved messages.' : error}</Note> : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: seam }}>
          <TextInput accessibilityLabel="Message" value={text} onChangeText={setText} placeholder="Message" placeholderTextColor={c.third} multiline maxLength={4000} keyboardAppearance="dark" selectionColor={c.silver}
            {...(Platform.OS === 'web' ? { onFocus: () => keys(true), onBlur: () => keys(false), rows: 1 } : null)}
            style={[type.body, { flex: 1, maxHeight: 140, minHeight: 52, borderRadius: corner, backgroundColor: c.control, paddingHorizontal: gap.l, paddingTop: 14, paddingBottom: 14 }]} />
          <Press label="Send" disabled={!ready} onPress={() => { void send(); }} style={{ width: 52, height: 52, borderRadius: corner, alignItems: 'center', justifyContent: 'center', backgroundColor: ready ? c.silver : c.control }}><Icon name="send" color={ready ? c.onChrome : c.third} /></Press>
        </View>
      </View>}
      {face ? <>
        <Animated.View onLayout={e => setHigh(Math.round(e.nativeEvent.layout.height))} style={[s.top, tall]} accessibilityElementsHidden={tucked} importantForAccessibility={tucked ? 'no-hide-descendants' : 'auto'}>{face.full}</Animated.View>
        {/* The photo slides away under the clock, not behind it. */}
        <View style={[s.top, { height: inset.top, backgroundColor: c.bg }]} />
        <Animated.View style={[s.top, small]} accessibilityElementsHidden={!tucked} importantForAccessibility={tucked ? 'auto' : 'no-hide-descendants'}>{face.bar}</Animated.View>
      </> : null}
    </KeyboardAvoidingView>
  );
}
/** Someone's words. When they were said stands under the last of a run, not under each. */
function Bubble({ m, own, by, after }: { m: Message; own: boolean; by: string; /** The one below it. */ after?: Message }) {
  // The server's text for a voice note is only its name and length, which the player shows.
  const said = m.voice?.url ? m.voice.transcript ?? '' : m.text, at = when(m.at), ends = !after || after.fromRole !== m.fromRole || when(after.at) !== at;
  // On the words themselves, not on a box round them: the links in them stay things a screen reader can open.
  const label = (words: string) => `${by}: ${words.trim().replace(/[.,]$/, '')}, ${at.replace('Yesterday', 'yesterday')}`;
  return (
    <View style={{ alignSelf: own ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 4, paddingBottom: ends ? gap.m : 0 }}>
      <View style={{ borderRadius: corner, paddingHorizontal: gap.l, paddingVertical: gap.m, backgroundColor: own ? c.control : c.surface, gap: gap.s }}>
        {m.voice?.url ? <VoiceNote url={m.voice.url} seconds={m.voice.durationSec} from={label} /> : null}
        {said ? <Text style={type.body} selectable accessibilityLabel={label(said.replace(LINK, linkName))}>{said.split(LINK).map((p, i) => (i % 2 ? <Text key={i} onPress={() => { void Linking.openURL(p); }} accessibilityRole="link" style={{ textDecorationLine: 'underline', fontFamily: font.strong }}>{linkName(p)}</Text> : p))}</Text> : null}
      </View>
      {ends ? <Text accessibilityElementsHidden importantForAccessibility="no" style={[type.small, { fontSize: 14, lineHeight: 19, alignSelf: own ? 'flex-end' : 'flex-start' }]}>{at}</Text> : null}
    </View>
  );
}
/** Words on alternate sides, as they will be. */
const Waiting = () => <Bones style={{ padding: gutter, gap: gap.m }}>{(['62%', '48%', '74%', '40%'] as const).map((w, i) => <Bone key={i} w={w} h={i % 2 ? 48 : 72} style={{ alignSelf: i % 2 ? 'flex-end' : 'flex-start', borderRadius: corner }} />)}</Bones>;
const s = StyleSheet.create({ top: { position: 'absolute', top: 0, left: 0, right: 0 } });
