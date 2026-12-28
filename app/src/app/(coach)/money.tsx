import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { dueLine, type MoneyNow } from '@/lib/coach';
import { dayShort, money, when } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Body, Button, Card, Label, Loaded, Page, Row, Serif } from '@/ui/kit';
import { Status } from '@/ui/status';
import { gap, type } from '@/ui/theme';

export default function Money() {
  const now = useLoad<MoneyNow>('/api/billing/overview', { keep: true }), open = useLoad<{ invoices: Invoice[] }>('/api/billing/invoices?status=open', { keep: true });
  return (
    <Page refreshing={now.refreshing} onRefresh={() => { void now.refresh(); void open.refresh(); }}>
      <Serif heading size={32}>Your *money.*</Serif>
      <Status offline={now.offline && !!now.data} updates={false} />
      <Loaded from={now}>{m => (
        <Card style={{ flexDirection: 'row', gap: gap.l }}>
          <View style={{ flex: 1, gap: gap.xs }}><Label>In this month</Label><Serif size={28}>{money(m.collectedMonthPence)}</Serif></View>
          <View style={{ flex: 1, gap: gap.xs }}><Label>Owed to you</Label><Serif size={28}>{money(m.outstandingPence)}</Serif>{m.overduePence ? <Text style={type.small}>{money(m.overduePence)} of it late</Text> : null}</View>
        </Card>
      )}</Loaded>
      <Button title="Take payment" onPress={() => router.push('/pay')} />
      {now.data ? <Loaded from={open}>{({ invoices }) => (
        <View style={{ gap: gap.m }}>
          <Label>Waiting to be paid</Label>
          {invoices.length ? <Card style={{ paddingVertical: 0 }}>{invoices.map((v, i) => <Row key={v.id} first={!i} title={v.client?.name ?? v.number ?? 'Invoice'} detail={dueLine(v, dayShort)} value={money(v.outstandingPence)} onPress={() => router.push({ pathname: '/pay', params: { client: v.client?.id, invoice: v.id } })} />)}</Card> : <Card><Body>Everyone has paid.</Body></Card>}
        </View>
      )}</Loaded> : null}
      {now.data?.recent.some(r => r.kind === 'payment') ? (
        <View style={{ gap: gap.m }}><Label>Latest payments</Label><Card style={{ paddingVertical: 0 }}>{now.data.recent.filter(r => r.kind === 'payment').slice(0, 5).map((r, i) => <Row key={`${r.at}${i}`} first={!i} title={r.title} detail={when(r.at)} />)}</Card></View>
      ) : null}
      <Text style={type.small}>Prices, plans and refunds are on the website.</Text>
    </Page>
  );
}
