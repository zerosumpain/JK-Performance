import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { get, put } from '@/lib/api';
import type { Service, SitePage } from '@/lib/coach';
import { useLoad } from '@/lib/load';
import { linesOf } from '@/lib/selling';
import { changes, check } from '@/lib/stale';
import { confirm } from '@/ui/confirm';
import { Button, Empty, Field, Head, Loaded, Note, Page, Row, Slab, Toggle, useAction } from '@/ui/kit';
import { Fold, Studio, useLeave } from '@/ui/trainer';
import { gap } from '@/ui/theme';

const PATH = '/api/coach/site', MOST_QUESTIONS = 12;
const back = () => (router.canGoBack() ? router.back() : router.replace('/website'));
const TITLE: Record<string, string> = { words: 'First words', about: 'About you', where: 'Where you train', qualifications: 'Qualifications', services: 'Services', questions: 'Questions' };
type Parts = Partial<SitePage['page']>;

/** One part of the public page. Services and questions are a list first; `item` opens one of them, or a new one. */
export default function PartScreen() {
  const { part, item } = useLocalSearchParams<{ part: string; item?: string }>(), site = useLoad<SitePage>(PATH);
  if (!site.data) return <Page><Head back={back} size={40} title={item ? ' ' : TITLE[part] ?? ' '} /><Loaded from={site}>{() => null}</Loaded></Page>;
  const s = site.data;
  if (part === 'services') return item === undefined ? <List s={s} part={part} rows={s.page.services.map(x => [x.title, x.on ? priceOf(x, s) : 'Not on your page'])} add="Add a service" most={s.limits.services} refresh={site} /> : <ServiceForm s={s} item={item} />;
  if (part === 'questions') return item === undefined ? <List s={s} part={part} rows={s.page.questions.map(x => [x.q, x.a])} add="Add a question" most={MOST_QUESTIONS} refresh={site} /> : <QuestionForm s={s} item={item} />;
  return <Words s={s} part={part} />;
}

/** Saves part of the page, unless that part changed since it was opened. */
async function store(was: Parts, now: Parts) {
  await check('part of the page', async () => { const { page } = await get<SitePage>(PATH); return Object.fromEntries(Object.keys(was).map(k => [k, page[k as keyof Parts]])); }, was, now);
  await put(PATH, now);
  back();
}
function Frame({ title, was, now, wrong, children, fresh = false, extra }: { title: string; was: Parts; now: Parts; wrong?: () => string | null; children: ReactNode; fresh?: boolean; extra?: (run: (now: Parts) => void) => ReactNode }) {
  const act = useAction(), changed = Object.keys(changes(was, now)).length > 0, [leave, guard] = useLeave(changed, back);
  const save = (x: Parts, look = true) => act.run(async () => { const w = look ? wrong?.() : null; if (w) throw new Error(w); await store(was, x); });
  return (
    <Page footer={<View style={{ gap: gap.m }}>{act.error ? <Note icon="globe">{act.error}</Note> : null}<Button title={fresh ? 'Add it' : 'Save'} busy={act.busy} disabled={!changed} onPress={() => save(now)} /></View>}>
      {guard}<Head back={leave} size={40} title={title} />{children}{extra?.(x => { void save(x, false); })}
    </Page>
  );
}

function Words({ s, part }: { s: SitePage; part: string }) {
  const [p] = useState(s.page), [a, setA] = useState({ words: p.headline, about: p.about, where: p.where, qualifications: p.qualifications.join('\n') }[part] ?? ''), [b, setB] = useState(p.intro), [face, setFace] = useState(p.portrait);
  if (part === 'words') {
    return <Frame title={TITLE[part]} was={{ headline: p.headline, intro: p.intro }} now={{ headline: a.trim(), intro: b.trim() }}><Slab style={{ gap: gap.l }}>
      <Field label="Headline" value={a} onChangeText={setA} maxLength={s.limits.headline} placeholder="Empty: the usual one" /><Field label="Under it" value={b} onChangeText={setB} maxLength={s.limits.intro} multiline placeholder="Who you help, and how" />
    </Slab></Frame>;
  }
  if (part === 'about') {
    return <Frame title={TITLE[part]} was={{ about: p.about, portrait: p.portrait }} now={{ about: a.trim(), portrait: face }}>
      <Slab><Field label="Your story" value={a} onChangeText={setA} maxLength={s.limits.about} multiline style={{ minHeight: 220 }} placeholder="How you came to coaching, and how you work with people" /></Slab>
      {s.hasPortrait ? <Slab style={{ paddingVertical: 0 }}><Toggle first title="Show my portrait" detail="Anyone who visits the page can see it" value={face} onChange={setFace} /></Slab> : null}
      <Studio>{s.hasPortrait ? 'Change the photo on the website.' : 'Add your photo on the website, under Settings.'}</Studio>
    </Frame>;
  }
  if (part === 'where') return <Frame title={TITLE[part]} was={{ where: p.where }} now={{ where: a.trim() }}><Slab><Field label="Where" value={a} onChangeText={setA} maxLength={s.limits.where} placeholder="The gym, the town, and online" /></Slab><Studio>Anyone can read it, so give a gym or an area, not a home address.</Studio></Frame>;
  if (part === 'qualifications') {
    const list = linesOf(a);
    return <Frame title={TITLE[part]} was={{ qualifications: p.qualifications }} now={{ qualifications: list }} wrong={() => (list.length > 8 ? `Up to 8. There are ${list.length}.` : list.some(x => x.length > 100) ? 'One of them is too long. Each can have 100 letters.' : null)}>
      <Slab><Field label="One on each line" value={a} onChangeText={setA} multiline placeholder="Level 4 Strength and Conditioning" /></Slab><Studio>Certificates, insurance, first aid.</Studio>
    </Frame>;
  }
  return <Page><Head back={back} title="Website" size={40} /><Empty title="Not here" action="Back" onPress={back}>This part is changed on the website.</Empty></Page>;
}

function List({ part, rows, add, most, refresh: r }: { s: SitePage; part: string; rows: [title: string, detail: string][]; add: string; most: number; refresh: { refreshing: boolean; refresh: () => Promise<void> } }) {
  const open = (item: string) => router.push({ pathname: '/page/[part]', params: { part, item } });
  return (
    <Page refreshing={r.refreshing} onRefresh={() => { void r.refresh(); }}>
      <Head back={back} title={TITLE[part]} size={44} />
      {rows.length ? <Slab style={{ paddingVertical: 0 }}>{rows.map(([title, detail], i) => <Row key={i} first={!i} title={title} detail={detail} onPress={() => open(String(i))} />)}</Slab> : null}
      {rows.length < most ? <Slab><Button kind="secondary" title={add} onPress={() => open('new')} /></Slab> : null}
      <Studio>Change the order on the website.</Studio>
    </Page>
  );
}
/** What stands beside a service: the price it follows, or why there is none. */
const priceOf = (x: Service, s: SitePage) => (x.price === 'auto' ? s.autoPrices[x.id ?? ''] : s.priceChoices.find(c => c.value === x.price)?.label) ?? 'No price beside it';
const at = <T,>(list: T[], item: string) => (item === 'new' ? null : list[Number(item)] ?? null);
/** The list with one of them changed, added, or (null) taken out. */
const swap = <T,>(list: T[], item: string, x: T | null) => (item === 'new' ? [...list, ...(x ? [x] : [])] : list.flatMap((y, i) => (i === Number(item) ? (x ? [x] : []) : [y])));

function ServiceForm({ s, item }: { s: SitePage; item: string }) {
  const [list] = useState(s.page.services), was = at(list, item), [x, set] = useState<Service>(was ?? { on: true, title: '', text: '', price: null });
  const now = { ...x, title: x.title.trim(), text: x.text.trim() }, none = { id: '', name: 'No price' };
  const auto = was?.id && was.id in s.autoPrices ? [{ id: 'auto', name: s.autoPrices[was.id] ? `The simplest one on sale: ${s.autoPrices[was.id]}` : 'The simplest one on sale (none now)' }] : [];
  const gone = x.price && x.price !== 'auto' && !s.priceChoices.some(c => c.value === x.price) ? [{ id: x.price, name: "One that isn't on sale now, so nothing shows" }] : [];
  return (
    <Frame title={was ? was.title : 'Add a service'} fresh={!was} was={{ services: list }} now={{ services: was || now.title || now.text ? swap(list, item, now) : list }} wrong={() => (now.title ? null : 'Give it a name.')}
      extra={run => (was ? <Slab><Button kind="quiet" title="Take it off for good" onPress={() => confirm(`Remove ${was.title}?`, 'It goes from your page. To hide it for now, switch it off instead.', 'Remove', () => run({ services: swap(list, item, null) }))} /></Slab> : null)}>
      <Slab style={{ gap: gap.l }}><Field label="Name" value={x.title} onChangeText={title => set({ ...x, title })} maxLength={40} placeholder="Sports massage" /><Field label="In a sentence or two" value={x.text} onChangeText={text => set({ ...x, text })} maxLength={240} multiline /></Slab>
      <Slab style={{ paddingVertical: 0 }}>
        <Toggle first title="On my page" value={x.on} onChange={on => set({ ...x, on })} />
        <Fold title="Price beside it" value={x.price ?? ''} options={[...auto, none, ...gone, ...s.priceChoices.map(c => ({ id: c.value, name: c.label }))]} onChange={id => set({ ...x, price: id || null })} />
      </Slab>
    </Frame>
  );
}
function QuestionForm({ s, item }: { s: SitePage; item: string }) {
  const [list] = useState(s.page.questions), was = at(list, item), [q, setQ] = useState(was?.q ?? ''), [a, setA] = useState(was?.a ?? ''), now = { q: q.trim(), a: a.trim() };
  return (
    <Frame title={was ? 'Question' : 'Add a question'} fresh={!was} was={{ questions: list }} now={{ questions: was || now.q || now.a ? swap(list, item, now) : list }} wrong={() => (!now.q ? 'Write the question.' : !now.a ? 'Write the answer.' : null)}
      extra={run => (was ? <Slab><Button kind="quiet" title="Remove it" onPress={() => confirm('Remove this question?', 'It goes from your page.', 'Remove', () => run({ questions: swap(list, item, null) }))} /></Slab> : null)}>
      <Slab style={{ gap: gap.l }}><Field label="Question" value={q} onChangeText={setQ} maxLength={120} placeholder="What people ask you" /><Field label="Answer" value={a} onChangeText={setA} maxLength={700} multiline /></Slab>
    </Frame>
  );
}
