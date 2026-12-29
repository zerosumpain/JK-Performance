import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { post } from '@/lib/api';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { FormRequest } from '@/lib/types';
import { Choices } from '@/ui/choices';
import { Bone, Button, Empty, Field, Head, Loaded, Name, Note, Page, Slab, useAction } from '@/ui/kit';
import { gap } from '@/ui/theme';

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
    <Page news={act.error} footer={f && !f.submittedAt ? <Button title={left ? `${left} left to answer` : 'Send to JK'} disabled={left > 0} busy={act.busy} onPress={send} /> : undefined}>
      <Head close size={40} title={plain(f?.name) || undefined} line={f?.submittedAt ? null : plain(f?.intro)} />
      {act.error ? <Note icon="offline">{act.error}</Note> : null}
      <Loaded from={form} bones={<Slab style={{ gap: gap.m }}><Bone w="70%" h={18} /><Bone w="100%" h={110} /><Bone w="60%" h={18} /><Bone w="100%" h={52} /></Slab>}>{d => d.submittedAt ? <Empty title="JK has your answers" /> : (
        <>
          {d.questions.map(q => {
            const label = q.required !== false ? q.label : `${q.label} (optional)`, v = answers[q.id];
            if (q.kind === 'text' || q.kind === 'long') return <Slab key={q.id}><Field label={label} value={(v as string) ?? ''} onChangeText={t => set(q.id, t)} multiline={q.kind === 'long'} maxLength={q.kind === 'long' ? 4000 : 300} /></Slab>;
            const options = q.kind === 'yesno' ? ['Yes', 'No'] : q.kind === 'scale' ? ['1', '2', '3', '4', '5'] : q.options ?? [];
            const at = q.kind === 'yesno' ? (v === undefined ? null : v ? 0 : 1) : q.kind === 'scale' ? (v ? Number(v) - 1 : null) : v ? options.indexOf(String(v)) : null;
            return <Slab key={q.id} style={{ gap: gap.m }}><Name>{label}</Name><Choices label={label} hideLabel across={q.kind !== 'choice'} options={options} value={at} onChange={i => set(q.id, q.kind === 'yesno' ? i === 0 : q.kind === 'scale' ? i + 1 : options[i])} /></Slab>;
          })}
        </>
      )}</Loaded>
    </Page>
  );
}
