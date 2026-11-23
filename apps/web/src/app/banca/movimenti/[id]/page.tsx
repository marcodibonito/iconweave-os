import type { BankTransactionResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SignedAmount } from '../../../../components/bank';
import { Card, DataList, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { BANK_DIRECTION, groupIban } from '../../../../lib/bank-labels';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Movimento bancario · Iconweave OS' };

// Scheda di un movimento: tutto ciò che l'estratto diceva, come testo semplice. L'IBAN della controparte è un dato
// personale: si mostra solo qui.
export default async function BankTransactionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/banca/movimenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<BankTransactionResponse>(`/bank-transactions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const row = result.data;
  const text = (value: string | null) => (value === null ? null : <span className="bank-text">{value}</span>);

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Movimento bancario"
          title={`${BANK_DIRECTION[row.direction]} del ${formatDate(row.bookingDate)}`}
          back={{ href: '/banca/movimenti', label: 'Movimenti' }}
          meta={
            <>
              <Pill tone={row.direction === 'incoming' ? 'success' : 'neutral'}>{BANK_DIRECTION[row.direction]}</Pill>
              {row.reversal && <Pill tone="warning">Storno</Pill>}
            </>
          }
        />
      }
    >
      <Card title="Movimento">
        <DataList
          items={[
            { label: 'Importo', value: <SignedAmount amount={row.amount} /> },
            { label: 'Valuta', value: row.currency },
            { label: 'Data di contabilizzazione', value: formatDate(row.bookingDate) },
            { label: 'Data valuta', value: row.valueDate ? formatDate(row.valueDate) : null },
            { label: 'Conto', value: <Link href={`/banca/conti/${row.accountId}`}>{row.accountName}</Link> },
            {
              label: 'Controparte',
              value: row.counterpartyName ? text(row.counterpartyName) : row.batchCount > 1 ? `Movimento cumulativo di ${row.batchCount} operazioni` : null,
            },
            { label: 'IBAN della controparte', value: row.counterpartyIban ? <span className="bank-iban bank-text">{groupIban(row.counterpartyIban)}</span> : null },
            { label: 'Causale', value: row.remittance ? <span className="bank-text bank-remittance">{row.remittance}</span> : null },
            { label: 'Riferimento del creditore', value: text(row.creditorReference) },
            { label: 'Storno', value: row.reversal ? 'Sì: la banca lo segna come storno di un movimento precedente' : 'No' },
          ]}
        />
      </Card>
      <Card title="Riferimenti della banca">
        <DataList
          items={[
            { label: 'Riferimento della banca', value: text(row.accountServicerRef) },
            { label: 'Identificativo end-to-end', value: text(row.endToEndId) },
            { label: 'Identificativo dell’operazione', value: text(row.transactionId) },
            { label: 'Codice dell’operazione', value: text(row.bankTransactionCode) },
            { label: 'Caricamento', value: <Link href={`/banca/caricamenti/${row.importId}`}>Apri il caricamento</Link> },
            { label: 'Registrato il', value: formatDateTime(row.createdAt) },
          ]}
        />
      </Card>
    </WorkPage>
  );
}
