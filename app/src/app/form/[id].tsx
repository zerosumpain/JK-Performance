import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { post } from '@/lib/api';
import { useLoad } from '@/lib/load';
import type { FormRequest } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Bar, Body, Button, Card, Field, Loaded, Note, Page, useAction } from '@/ui/kit';
import { gap, type } from '@/ui/theme';

const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim());

export default function Form() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const form = useLoad<FormRequest>(`/api/form-requests/${encodeURIComponent(id)}`);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const act = useAction();
  const set = (q: string, v: unknown) => setAnswers(a => ({ ...a, [q]: v }));
  const f = form.data, left = f?.questions.filter(q => q.required !== false && empty(answers[q.id])).length ?? 0;
  const send = async () => { if (await act.run(() => post(`/api/form-requests/${id}/answers`, { answers: Object.fromEntries(Object.entries(answers).filter(([, v]) => !empty(v))) }))) router.back(); };
  return (
    <Page footer={f && !f.submittedAt ? <Button title={left ? `${left} left to answer` : 'Send to JK'} disabled={left > 0} busy={act.busy} onPress={send} /> : undefined}>
      <Bar close title={f?.name ?? 'Form'} />
      <Loaded from={form}>{d => d.submittedAt ? <Card><Body>You've answered this. JK has it.</Body></Card> : (
        <>
          {d.intro ? <Body>{d.intro}</Body> : null}
          {d.questions.map(q => {
            const label = q.required !== false ? q.label : `${q.label} (optional)`, v = answers[q.id];
            if (q.kind === 'text' || q.kind === 'long') return <Field key={q.id} label={label} value={(v as string) ?? ''} onChangeText={t => set(q.id, t)} multiline={q.kind === 'long'} maxLength={q.kind === 'long' ? 4000 : 300} />;
            const options = q.kind === 'yesno' ? ['Yes', 'No'] : q.kind === 'scale' ? ['1', '2', '3', '4', '5'] : q.options ?? [];
            const at = q.kind === 'yesno' ? (v === undefined ? null : v ? 0 : 1) : q.kind === 'scale' ? (v ? Number(v) - 1 : null) : v ? options.indexOf(String(v)) : null;
            return <View key={q.id} style={{ gap: gap.s }}><Text style={type.body}>{label}</Text><Choices across={q.kind !== 'choice'} options={options} value={at} onChange={i => set(q.id, q.kind === 'yesno' ? i === 0 : q.kind === 'scale' ? i + 1 : options[i])} /></View>;
          })}
          {act.error ? <Note icon="offline">{act.error}</Note> : null}
        </>
      )}</Loaded>
    </Page>
  );
}
