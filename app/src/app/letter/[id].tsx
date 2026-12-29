import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { post } from '@/lib/api';
import { dayLong, plain } from '@/lib/format';
import { useInView } from '@/lib/in-view';
import { useLoad } from '@/lib/load';
import { stopVoice } from '@/lib/voice';
import { Bone, Button, Field, Head, Loaded, Name, Note, Page, Read, Slab, Strong, Title, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { gap } from '@/ui/theme';
import { VoiceNote } from '@/ui/voice';

type Letter = { id: string; week: string; weekEnd: string; headline?: string | null; summary?: string; keep?: string | null; adjust?: string | null; question?: string | null; answer?: string | null; coachName?: string; mediaUrl?: string | null; mediaKind?: string | null; durationSec?: number | null };

export default function LetterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const letter = useLoad<Letter>(`/api/reports/${encodeURIComponent(id)}`, { keep: true }), l = letter.data;
  useInView(useCallback(() => stopVoice, []));
  // The first line is the title; what follows it isn't said twice.
  const title = plain(l?.headline), rest = plain(l?.summary).replace(title, '').trim();
  return (
    <Page>
      <Head back size={36} title={l ? title || 'From JK' : undefined} line={l ? `Week ending ${dayLong(`${l.weekEnd}T12:00:00Z`)}` : null} />
      <Status updates={false} offline={letter.offline && !!l} />
      <Loaded from={letter} bones={<Slab style={{ gap: gap.m }}>{(['94%', '88%', '96%', '52%'] as const).map((w, i) => <Bone key={i} w={w} h={18} />)}</Slab>}>{x => (
        <>
          {x.mediaUrl && x.mediaKind === 'audio' ? <Slab><VoiceNote url={x.mediaUrl} seconds={x.durationSec ?? null} /></Slab> : null}
          {rest ? <Slab><Name style={{ fontSize: 20, lineHeight: 29 }}>{rest}</Name></Slab> : null}
          {x.keep || x.adjust ? <Slab style={{ gap: gap.xl }}><Part title="Keep doing">{x.keep}</Part><Part title="Change">{x.adjust}</Part></Slab> : null}
          {x.question ? <Question letter={x} onSent={() => { void letter.reload(); }} /> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
const Part = ({ title, children }: { title: string; children?: string | null }) => (children ? <View style={{ gap: gap.xs }}><Title size={24}>{title}</Title><Read>{plain(children)}</Read></View> : null);
function Question({ letter: l, onSent }: { letter: Letter; onSent: () => void }) {
  const [text, setText] = useState(''), act = useAction();
  return (
    <Slab tone={l.answer ? 'iron' : 'steel'} style={{ gap: gap.m }}>
      <View><Strong>JK asks</Strong><Title size={28}>{plain(l.question)}</Title></View>
      {l.answer ? <Read>{`You said: ${plain(l.answer)}`}</Read> : (
        <>
          <Field label="Your answer" value={text} onChangeText={setText} multiline maxLength={2000} />
          {act.error ? <Note icon="offline">{act.error}</Note> : null}
          <Button title="Send" busy={act.busy} disabled={!text.trim()} onPress={async () => { if (await act.run(() => post(`/api/reports/${l.id}/answer`, { answer: text.trim() }))) onSent(); }} />
        </>
      )}
    </Slab>
  );
}
