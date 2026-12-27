import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { post } from '@/lib/api';
import { dayLong, plain } from '@/lib/format';
import { useInView } from '@/lib/in-view';
import { useLoad } from '@/lib/load';
import { stopVoice } from '@/lib/voice';
import { Bar, Body, Button, Card, Field, Label, Loaded, Note, Page, Serif, Small, useAction } from '@/ui/kit';
import { gap } from '@/ui/theme';
import { VoiceNote } from '@/ui/voice';

type Letter = { id: string; week: string; weekEnd: string; headline?: string | null; summary?: string; keep?: string | null; adjust?: string | null; question?: string | null; answer?: string | null; coachName?: string; mediaUrl?: string | null; mediaKind?: string | null; durationSec?: number | null };

export default function LetterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const letter = useLoad<Letter>(`/api/reports/${encodeURIComponent(id)}`, { keep: true });
  useInView(useCallback(() => stopVoice, []));
  return (
    <Page>
      <Bar title="From JK" />
      <Loaded from={letter}>{l => (
        <>
          <Small>{`Week ending ${dayLong(`${l.weekEnd}T12:00:00Z`)}`}</Small>
          {l.headline && !l.summary?.startsWith(l.headline) ? <Serif heading>{plain(l.headline)}</Serif> : null}
          {l.mediaUrl && l.mediaKind === 'audio' ? <VoiceNote url={l.mediaUrl} seconds={l.durationSec ?? null} /> : null}
          {l.summary ? <Serif size={20}>{plain(l.summary)}</Serif> : null}
          {l.keep ? <View style={{ gap: gap.s }}><Label>Keep doing</Label><Body>{l.keep}</Body></View> : null}
          {l.adjust ? <View style={{ gap: gap.s }}><Label>Change</Label><Body>{l.adjust}</Body></View> : null}
          {l.question ? <Question letter={l} onSent={() => { void letter.reload(); }} /> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
function Question({ letter: l, onSent }: { letter: Letter; onSent: () => void }) {
  const [text, setText] = useState(''), act = useAction();
  return (
    <Card style={{ gap: gap.m }}>
      <Label>JK asks</Label>
      <Serif size={20}>{plain(l.question)}</Serif>
      {l.answer ? <Body>{`You said: ${l.answer}`}</Body> : (
        <>
          <Field label="Your answer" value={text} onChangeText={setText} multiline maxLength={2000} />
          {act.error ? <Note icon="offline">{act.error}</Note> : null}
          <Button title="Send" busy={act.busy} disabled={!text.trim()} onPress={async () => { if (await act.run(() => post(`/api/reports/${l.id}/answer`, { answer: text.trim() }))) onSent(); }} />
        </>
      )}
    </Card>
  );
}
