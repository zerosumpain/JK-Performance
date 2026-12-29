import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { plain } from '@/lib/format';
import { useLoad } from '@/lib/load';
import { platform } from '@/lib/pay';
import { useMe } from '@/lib/session';
import type { About as Data } from '@/lib/types';
import { BoneRows, Body, Button, Head, Icon, Loaded, Name, Page, Picture, Read, Row, Slab, Small, Strong, Title } from '@/ui/kit';
import { Press } from '@/ui/motion';
import { Portrait } from '@/ui/portrait';
import { Status } from '@/ui/status';
import { c, corner, gap, seam } from '@/ui/theme';

const paras = (t: string | undefined) => (t ?? '').split(/\n+/).map(x => plain(x).trim()).filter(Boolean);

/** Who JK is, in the words of the public page (GET /api/site). What JK hasn't written isn't there. */
export default function About() {
  const me = useMe(), site = useLoad<Data>('/api/site', { keep: true }), { width, height } = useWindowDimensions();
  const tall = Math.round(Math.min(width * 0.96, height * 0.52));
  return (
    <Page refreshing={site.refreshing} onRefresh={() => { void site.refresh(); }}>
      <Head back />
      <Status updates={false} offline={site.offline && !!site.data} />
      <Loaded from={site} bones={<><View style={{ height: tall, backgroundColor: c.silver }} /><BoneRows rows={3} title /></>}>{d => {
        const words = [...paras(d.intro), ...paras(d.about)], facts = [d.where && `Where: ${d.where}`, ...(d.qualifications ?? [])].filter((x): x is string => !!x);
        const cost = (x: Data['services'][number]) => (x.cost && (platform === 'web' || x.cost.onPhones) ? x.cost : null);
        return (
          <>
            <Portrait url={d.avatarUrl ?? me?.coach?.avatarUrl} height={tall} style={{ borderRadius: corner, marginBottom: -seam - corner }} />
            <Slab tone="steel" style={{ gap: gap.m, paddingTop: gap.l }}>
              <Title size={56}>{plain(d.name) || 'JK'}</Title>
              {d.headline ? <Name style={{ fontSize: 21, lineHeight: 27 }}>{plain(d.headline)}</Name> : null}
              {words.map((t, i) => <Read key={i}>{t}</Read>)}
              {facts.length ? <View style={s.facts}>{facts.map(t => <Strong key={t} style={s.fact}>{t}</Strong>)}</View> : null}
            </Slab>
            {d.services?.length ? <Slab title="What JK does" style={s.under}>{d.services.map((x, i) => (
              <View key={x.id} style={[s.service, i > 0 && s.line]}><Name style={{ fontSize: 20, lineHeight: 26 }}>{plain(x.title)}</Name>{x.text ? <Body>{plain(x.text)}</Body> : null}{cost(x) ? <Strong>{cost(x)!.text}</Strong> : null}</View>
            ))}</Slab> : null}
            {d.photos?.length ? <View style={s.photos}>{d.photos.map((p, i) => <Picture key={p.url} url={p.url} label={p.alt || 'Photo of JK coaching'} from={30} style={[s.photo, d.photos.length % 2 && !i ? s.wide : null, { filter: [{ grayscale: 1 }] }]} />)}</View> : null}
            {d.quotes?.length ? <Slab title="In their words" tone="raised" style={{ gap: gap.l }}>{d.quotes.map((q, i) => <View key={i} style={{ gap: gap.xs }}><Name style={{ fontSize: 21, lineHeight: 28 }}>{`“${plain(q.text).replace(/^["“”']+|["“”']+$/g, '')}”`}</Name>{q.name ? <Small>{plain(q.name)}</Small> : null}</View>)}</Slab> : null}
            {d.questions?.length ? <Slab title="Questions" style={s.under}>{d.questions.map((q, i) => <Question key={q.q} q={plain(q.q)} a={paras(q.a)} first={!i} />)}</Slab> : null}
            <Slab style={{ gap: gap.s }}>
              {me?.role === 'client' ? <><Button title="Message JK" onPress={() => router.navigate('/jk')} /><Button kind="secondary" title="Plans and prices" onPress={() => router.navigate('/billing')} /></> : null}
              {d.instagram ? <Row first title="Instagram" value={`@${d.instagram}`} onPress={() => { void Linking.openURL(`https://www.instagram.com/${encodeURIComponent(d.instagram)}/`); }} /> : null}
            </Slab>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
function Question({ q, a, first }: { q: string; a: string[]; first: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={!first && s.line}>
      <Press onPress={() => setOpen(!open)} label={q} state={{ expanded: open }} style={s.ask}><Name style={{ flex: 1 }}>{q}</Name><Icon name={open ? 'minus' : 'add'} /></Press>
      {open ? <View style={{ gap: gap.s, paddingBottom: gap.l }}>{a.map((t, i) => <Body key={i}>{t}</Body>)}</View> : null}
    </View>
  );
}
const s = StyleSheet.create({
  under: { paddingBottom: 0 },
  facts: { borderTopWidth: 4, borderTopColor: c.onChrome, marginTop: gap.s },
  fact: { paddingVertical: gap.m, borderBottomWidth: 1, borderBottomColor: '#9D9D9D' },
  service: { gap: gap.xs, paddingVertical: gap.l },
  line: { borderTopWidth: 1, borderTopColor: c.hairline },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: seam },
  photo: { flexGrow: 1, flexBasis: '45%', aspectRatio: 1, borderRadius: corner, backgroundColor: c.surface },
  wide: { flexBasis: '100%', aspectRatio: 1.4 },
  ask: { flexDirection: 'row', alignItems: 'center', gap: gap.m, minHeight: 64, paddingVertical: gap.m },
});
