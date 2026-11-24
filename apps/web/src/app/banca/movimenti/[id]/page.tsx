import type { ReactNode } from 'react';
import type { BankTransactionResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SignedAmount, TransactionMarkers } from '../../../../components/bank';
import { Card, DataList, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { BANK_ACCOUNT_KIND_LABEL, BANK_DIRECTION, groupIban } from '../../../../lib/bank-labels';
import { formatAmount, formatDate, formatDateTime } from '../../../../lib/format';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';

const OPTIONAL_ROWS = new Set(['Importo d’origine', 'Commissione', 'Commissione di', 'Giroconto', 'Codice della transazione', 'Codice di riferimento', 'Tipo di transazione']);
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
  // righe che esistono solo per i movimenti PayPal (commissione, conversione, giroconto, codici): vuote ⇒ non si mostrano
  const optional = (items: ReadonlyArray<{ label: string; value: ReactNode }>) => items.filter((item) => !(OPTIONAL_ROWS.has(item.label) && item.value === null));

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow={row.accountKind === 'paypal' ? 'Movimento PayPal' : 'Movimento bancario'}
          title={`${row.entryKind === 'fee' ? 'Commissione' : BANK_DIRECTION[row.direction]} del ${formatDate(row.bookingDate)}`}
          back={{ href: '/banca/movimenti', label: 'Movimenti' }}
          meta={
            <>
              <Pill tone={row.direction === 'incoming' ? 'success' : 'neutral'}>{BANK_DIRECTION[row.direction]}</Pill>
              {row.reversal && <Pill tone="warning">Storno</Pill>}
              <TransactionMarkers row={row} />
            </>
          }
        />
      }
    >
      <Card title="Movimento">
        <DataList
          items={optional([
            { label: 'Importo', value: <SignedAmount amount={row.amount} /> },
            { label: 'Valuta', value: row.currency },
            {
              label: 'Importo d’origine',
              value:
                row.originalAmount !== null && row.originalCurrency !== null ? (
                  <>
                    {row.originalAmount.startsWith('-') ? '−' : ''}
                    {formatAmount(row.originalAmount.replace(/^-/, ''), row.originalCurrency)}
                    <span className="bank-note"> · convertito da PayPal in euro: l’importo in euro è quello sopra</span>
                  </>
                ) : null,
            },
            {
              label: 'Commissione',
              value: row.fee ? (
                <>
                  <SignedAmount amount={row.fee.amount} /> · <Link href={`/banca/movimenti/${row.fee.id}`}>apri la commissione</Link>
                  <span className="bank-note"> · l’importo sopra è il lordo, la commissione è un movimento a parte</span>
                </>
              ) : null,
            },
            {
              label: 'Commissione di',
              value: row.entryKind === 'fee' && row.parentTransactionId ? <Link href={`/banca/movimenti/${row.parentTransactionId}`}>apri il movimento della commissione</Link> : null,
            },
            {
              label: 'Giroconto',
              value: row.internalTransfer ? (
                <>
                  {row.internalTransfer.side === 'outgoing' ? 'Verso ' : 'Da '}
                  <Link href={`/banca/conti/${row.internalTransfer.otherAccountId}`}>{row.internalTransfer.otherAccountName}</Link>, movimento del{' '}
                  <Link href={`/banca/movimenti/${row.internalTransfer.otherTransactionId}`}>{formatDate(row.internalTransfer.otherBookingDate)}</Link>
                  <span className="bank-note"> · confermato il {formatDateTime(row.internalTransfer.createdAt)} · </span>
                  <Link href="/banca/giroconti?stato=confirmed">giroconti</Link>
                </>
              ) : null,
            },
            { label: 'Data di contabilizzazione', value: formatDate(row.bookingDate) },
            { label: 'Data valuta', value: row.valueDate ? formatDate(row.valueDate) : null },
            {
              label: 'Conto',
              value: (
                <>
                  <Link href={`/banca/conti/${row.accountId}`}>{row.accountName}</Link> <span className="bank-note">· {BANK_ACCOUNT_KIND_LABEL[row.accountKind]}</span>
                </>
              ),
            },
            {
              label: 'Controparte',
              value: row.counterpartyName ? text(row.counterpartyName) : row.batchCount > 1 ? `Movimento cumulativo di ${row.batchCount} operazioni` : null,
            },
            { label: 'IBAN della controparte', value: row.counterpartyIban ? <span className="bank-iban bank-text">{groupIban(row.counterpartyIban)}</span> : null },
            { label: 'Causale', value: row.remittance ? <span className="bank-text bank-remittance">{row.remittance}</span> : null },
            { label: 'Riferimento del creditore', value: text(row.creditorReference) },
            { label: 'Storno', value: row.reversal ? 'Sì: la banca lo segna come storno di un movimento precedente' : 'No' },
          ])}
        />
      </Card>
      <Card title={row.accountKind === 'paypal' ? 'Riferimenti di PayPal' : 'Riferimenti della banca'}>
        <DataList
          items={optional([
            { label: 'Codice della transazione', value: text(row.providerTransactionId) },
            { label: 'Codice di riferimento', value: text(row.providerReferenceId) },
            { label: 'Tipo di transazione', value: text(row.providerType) },
            { label: 'Riferimento della banca', value: text(row.accountServicerRef) },
            { label: 'Identificativo end-to-end', value: text(row.endToEndId) },
            { label: 'Identificativo dell’operazione', value: text(row.transactionId) },
            { label: 'Codice dell’operazione', value: text(row.bankTransactionCode) },
            { label: 'Caricamento', value: <Link href={`/banca/caricamenti/${row.importId}`}>Apri il caricamento</Link> },
            { label: 'Registrato il', value: formatDateTime(row.createdAt) },
          ])}
        />
      </Card>
    </WorkPage>
  );
}
