import { Text } from 'react-native';
import { balance, dayShort, money } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Bar, Body, Card, Label, Loaded, Page, Row, Serif } from '@/ui/kit';
import { gap, type } from '@/ui/theme';

/** What's owed and what's paid. An invoice is paid through the link JK sends; plans and packs are bought on Plans and prices. */
export default function Invoices() {
  const mine = useLoad<{ balancePence: number; invoices: Invoice[] }>('/api/billing/mine');
  return (
    <Page refreshing={mine.refreshing} onRefresh={() => { void mine.refresh(); }}>
      <Bar title="Invoices" />
      <Loaded from={mine}>{d => (
        <>
          <Card style={{ gap: gap.s }}><Label>Your account</Label><Serif size={28}>{balance(d.balancePence)}</Serif>{d.balancePence > 0 ? <Text style={type.second}>JK sends payment details in your messages.</Text> : null}</Card>
          {d.invoices.length ? <Card style={{ paddingVertical: 0 }}>{d.invoices.map((v, i) => <Row key={v.id} first={!i} title={v.number ?? 'Invoice'} detail={v.outstandingPence > 0 && v.dueOn ? `Due ${dayShort(`${v.dueOn}T12:00:00Z`)}` : v.issueOn ? dayShort(`${v.issueOn}T12:00:00Z`) : null} value={v.outstandingPence > 0 ? `${money(v.outstandingPence)} to pay` : `${money(v.totalPence)} paid`} />)}</Card> : <Card><Body>No invoices yet.</Body></Card>}
        </>
      )}</Loaded>
    </Page>
  );
}
