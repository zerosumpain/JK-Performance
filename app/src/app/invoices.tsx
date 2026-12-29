import { balance, dayShort, money } from '@/lib/format';
import { useLoad } from '@/lib/load';
import type { Invoice } from '@/lib/types';
import { Bone, BoneRows, Empty, Head, Loaded, Page, Read, Row, Slab, Strong, Title } from '@/ui/kit';
import { gap } from '@/ui/theme';

/** What's owed and what's paid. An invoice is paid through the link JK sends; plans and packs are bought on Plans and prices. */
export default function Invoices() {
  const mine = useLoad<{ balancePence: number; invoices: Invoice[] }>('/api/billing/mine');
  return (
    <Page refreshing={mine.refreshing} onRefresh={() => { void mine.refresh(); }}>
      <Head back title="Invoices" />
      <Loaded from={mine} bones={<><Slab tone="steel" style={{ gap: gap.m }}><Bone w="34%" /><Bone w="66%" h={38} /></Slab><BoneRows rows={5} /></>}>{d => (
        <>
          <Slab tone="steel" style={{ gap: gap.xs }}><Strong>Your account</Strong><Title size={40}>{balance(d.balancePence)}</Title>{d.balancePence > 0 ? <Read>JK sends payment details in your messages.</Read> : null}</Slab>
          {d.invoices.length ? <Slab style={{ paddingVertical: 0 }}>{d.invoices.map((v, i) => <Row key={v.id} first={!i} title={v.number ?? 'Invoice'} detail={v.outstandingPence > 0 && v.dueOn ? `Due ${dayShort(`${v.dueOn}T12:00:00Z`)}` : v.issueOn ? dayShort(`${v.issueOn}T12:00:00Z`) : null} value={v.outstandingPence > 0 ? `${money(v.outstandingPence)} to pay` : `${money(v.totalPence)} paid`} />)}</Slab> : <Empty title="No invoices yet" />}
        </>
      )}</Loaded>
    </Page>
  );
}
