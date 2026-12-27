import { useCallback, useRef, useState, type ReactNode } from 'react';
import { AppState, FlatList, KeyboardAvoidingView, Linking, Platform, Text, TextInput, View } from 'react-native';
import { cached, get, messageOf, OfflineError, post, remember } from '@/lib/api';
import { when } from '@/lib/format';
import { useInView } from '@/lib/in-view';
import type { Message, Role } from '@/lib/types';
import { stopVoice } from '@/lib/voice';
import { useWhenBack } from '@/lib/when-back';
import { Body, IconButton, Loading, Note, Problem } from './kit';
import { c, gap, gutter, type } from './theme';
import { VoiceNote } from './voice';

const LINK = /(https?:\/\/[^\s]+)/g;
/** Long links become a button with a plain name. */
const linkName = (url: string) => (/\/plan\//.test(url) ? 'Open your plan' : /\/pay\//.test(url) ? 'Pay online' : 'Open link');

/** One conversation. Checks for new messages every 15 seconds while it's open. */
export function Thread({ mine, clientId, header, onRead, top = 0, bottom = 0 }: { onRead?: () => void; mine: Role; clientId?: string; header?: ReactNode; top?: number; bottom?: number }) {
  const [messages, setMessages] = useState<Message[] | null>(() => cached<Message[]>(`messages:${clientId ?? 'me'}`)), [error, setError] = useState<string | null>(null), [stuck, setStuck] = useState(false);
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
      setError(null); setStuck(false);
      read.current?.();
    } catch (e) { setError(messageOf(e)); setStuck(e instanceof OfflineError); }
  }, [q, add]);
  useInView(useCallback(() => {
    void load();
    const t = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 15_000);
    return () => { clearInterval(t); stopVoice(); };
  }, [load]));

  useWhenBack(stuck, load);

  const send = async () => {
    const words = text.trim();
    if (!words || sending) return;
    setSending(true);
    try { add([await post<Message>('/api/messages', { text: words, ...(clientId ? { clientId } : {}) })]); setText(''); setError(null); } catch (e) {
      setError(e instanceof OfflineError ? "That didn't send. Your words are still here: try again when you have signal." : messageOf(e));
    } finally { setSending(false); }
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg, paddingTop: top }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ paddingHorizontal: gutter, paddingBottom: gap.m }}>{header}</View>
      {messages === null ? <View style={{ flex: 1, paddingHorizontal: gutter }}>{error ? <Problem message={stuck ? 'No signal. Your messages will appear by themselves when it\'s back.' : error} onRetry={() => { void load(); }} /> : <Loading />}</View> : (
        <FlatList inverted={messages.length > 0} data={[...messages].reverse()} keyExtractor={m => m.id} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: gutter, paddingVertical: gap.m, gap: gap.m }}
          ListEmptyComponent={<Body>No messages yet. Say hello.</Body>} renderItem={({ item }) => <Bubble m={item} own={item.fromRole === mine} />} />
      )}
      <View style={{ paddingHorizontal: gutter, paddingTop: gap.s, paddingBottom: Math.max(bottom, gap.m), gap: gap.s, borderTopWidth: 1, borderTopColor: c.hairline }}>
        {error && messages ? <Note icon="offline">{stuck && !text.trim() ? 'No signal. These are your saved messages.' : error}</Note> : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: gap.s }}>
          <TextInput accessibilityLabel="Message" value={text} onChangeText={setText} placeholder="Message" placeholderTextColor={c.third} multiline maxLength={4000} keyboardAppearance="dark" selectionColor={c.silver}
            style={[type.body, { flex: 1, maxHeight: 140, minHeight: 48, borderRadius: 24, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, paddingHorizontal: gap.l, paddingTop: 12, paddingBottom: 12 }]} />
          <View style={{ opacity: text.trim() && !sending ? 1 : 0.35 }}><IconButton name="send" label="Send" onPress={() => { void send(); }} /></View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
function Bubble({ m, own }: { m: Message; own: boolean }) {
  // The server's text for a voice note is only its name and length, which the player shows.
  const said = m.voice?.url ? m.voice.transcript ?? '' : m.text;
  return (
    <View style={{ alignSelf: own ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 4 }}>
      <View style={{ borderRadius: 18, paddingHorizontal: gap.l, paddingVertical: gap.m, backgroundColor: own ? c.raised : c.surface, borderWidth: 1, borderColor: own ? c.border : c.hairline, gap: gap.s }}>
        {m.voice?.url ? <VoiceNote url={m.voice.url} seconds={m.voice.durationSec} /> : null}
        {said ? <Text style={type.body} selectable>{said.split(LINK).map((p, i) => (i % 2 ? <Text key={i} onPress={() => { void Linking.openURL(p); }} accessibilityRole="link" style={{ textDecorationLine: 'underline', fontWeight: '600' }}>{linkName(p)}</Text> : p))}</Text> : null}
      </View>
      <Text style={[type.small, { alignSelf: own ? 'flex-end' : 'flex-start' }]}>{when(m.at)}</Text>
    </View>
  );
}
