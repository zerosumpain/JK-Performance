import { router } from 'expo-router';
import { Linking } from 'react-native';
import { get, put } from '@/lib/api';
import type { EnquiryForm, SitePage } from '@/lib/coach';
import { useLoad } from '@/lib/load';
import { BoneRows, Body, Button, Head, Loaded, Note, Page, Row, Slab, Toggle, useAction } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Studio } from '@/ui/trainer';

const short = (t: string, none: string) => { const x = t.replace(/\s+/g, ' ').trim(); return !x ? none : x.length > 90 ? `${x.slice(0, 90).trim()}…` : x; };
/** What the public page says. A part left empty stays off it. */
export default function Website() {
  const site = useLoad<SitePage>('/api/coach/site', { keep: true }), form = useLoad<{ form: EnquiryForm }>('/api/leads/form', { keep: true }), act = useAction();
  // The rest of the form is sent back as it is now, not as it was when this page opened.
  const enquiries = (active: boolean) => act.run(async () => { const { slug, title, intro, fields } = (await get<{ form: EnquiryForm }>('/api/leads/form')).form; form.setData(await put<{ form: EnquiryForm }>('/api/leads/form', { slug, title, intro, fields, active })); });
  return (
    <Page refreshing={site.refreshing} onRefresh={() => { void site.refresh(); void form.refresh(); }} news={act.error}>
      <Head back title="Website" line="The page anyone can see. What you leave empty stays off it." />
      <Status offline={site.offline && !!site.data} updates={false} />
      {act.error ? <Note icon="globe">{act.error}</Note> : null}
      <Loaded from={site} bones={<BoneRows rows={6} />}>{s => {
        const p = s.page, row = (part: string, title: string, says: string, first = false) => <Row key={part} first={first} title={title} detail={says} onPress={() => router.push({ pathname: '/page/[part]', params: { part } })} />;
        return (
          <>
            {s.live ? <Slab><Button kind="secondary" title="See your page" onPress={() => Linking.openURL(s.url)} /></Slab> : <Slab><Body>The public page belongs to the main coach. What you write here shows once that is you.</Body></Slab>}
            {form.data ? <Slab style={{ paddingVertical: 0 }}><Toggle first title="Take enquiries" detail="A short form on the page. Each one arrives in Messages in the studio" value={form.data.form.active} disabled={act.busy} onChange={v => { void enquiries(v); }} /></Slab> : null}
            <Slab style={{ paddingVertical: 0 }}>
              {row('words', 'First words', short([p.headline, p.intro].filter(Boolean).join('. '), 'The usual headline'), true)}
              {row('about', 'About you', short(p.about, 'Not on the page yet'))}
              {row('where', 'Where you train people', short(p.where, 'Not on the page yet'))}
              {row('qualifications', 'Qualifications', short(p.qualifications.join(', '), 'Not on the page yet'))}
              {row('services', 'Services', short(p.services.filter(x => x.on).map(x => x.title).join(', '), 'None on the page'))}
              {row('questions', 'Questions', short(p.questions.map(x => x.q).join(' '), 'Not on the page yet'))}
            </Slab>
            <Studio>Photos, what clients say and Instagram are changed on the website. Prices and offers follow your own by themselves.</Studio>
          </>
        );
      }}</Loaded>
    </Page>
  );
}
