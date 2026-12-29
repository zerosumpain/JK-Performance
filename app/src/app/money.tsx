import { router } from 'expo-router';
import { dueLine, many, type MoneyNow } from '@/lib/coach';
import { dayShort, money, when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Body, Bone, BoneRows, Button, Head, Loaded, Page, Row, Slab, Strong, Title } from '@/ui/kit';
import { Status } from '@/ui/status';
import { Studio } from '@/ui/trainer';
import { gap } from '@/ui/theme';

export default function Money() {
  const now = useLoad<MoneyNow>('/api/billing/overview', { keep: true }), open = useLoad<{ invoices: Invoice[] }>('/api/billing/invoices?status=open', { keep: true });
  const paid = now.data?.recent?.filter(r => r.kind === 'payment').slice(0, 5) ?? [];
  return (
    <Page refreshing={now.refreshing} onRefresh={() => { void now.refresh(); void open.refresh(); }}>
      <Head back title="Money" />
      <Status offline={now.offline && !!now.data} updates={false} />
      <Loaded from={now} bones={<><Slab tone="steel" style={{ gap: gap.l }}><Bone w="34%" h={16} /><Bone w="52%" h={48} /><Bone w="100%" h={56} /></Slab><BoneRows rows={4} title /></>}>{m => (
        <>
          <Slab tone="steel" style={{ gap: gap.s }}>
            <Strong>Owed to you</Strong>
            <Title size={56} heading={false}>{money(m.outstandingPence)}</Title>
            <Body style={{ marginBottom: gap.s }}>{m.overduePence ? `${money(m.overduePence)} of it is late` : m.outstandingPence ? 'None of it is late' : 'Everyone has paid'}</Body>
            <Button title="Take payment" onPress={() => router.push('/pay')} />
          </Slab>
          <Slab style={{ gap: gap.xs }}><Strong>In this month</Strong><Title size={44} heading={false}>{money(m.collectedMonthPence)}</Title></Slab>
        </>
      )}</Loaded>
      {now.data ? <Loaded from={open}>{({ invoices }) => (
        <Slab title="Waiting to be paid" right={invoices.length ? many(invoices.length, 'bill') : undefined} style={{ paddingBottom: 0 }}>
          {invoices.map((v, i) => <Row key={v.id} first={!i} title={v.client?.name ?? v.number ?? 'Invoice'} detail={dueLine(v, dayShort)} value={money(v.outstandingPence)} onPress={() => router.push({ pathname: '/pay', params: { client: v.client?.id, invoice: v.id } })} />)}
          {invoices.length ? null : <Row first title="Nothing waiting" />}
        </Slab>
      )}</Loaded> : null}
      {paid.length ? <Slab title="Latest payments" style={{ paddingBottom: 0 }}>{paid.map((r, i) => <Row key={`${r.at}${i}`} first={!i} title={r.title} detail={when(r.at)} />)}</Slab> : null}
      <Slab style={{ paddingVertical: 0 }}><Row first title="Prices" detail="Your plans and packs" onPress={() => router.push('/prices')} /></Slab>
      <Studio>Refunds, repeat invoices and your records are on the website.</Studio>
    </Page>
  );
}
