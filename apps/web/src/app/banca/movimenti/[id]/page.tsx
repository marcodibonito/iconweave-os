import type { ReactNode } from 'react';
import type { BankTransactionClassificationResponse, BankTransactionResponse, ExpenseCategoriesResponse, PaymentMatchInstallmentListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SignedAmount, TransactionDetails, TransactionMarkers } from '../../../../components/bank';
import { MovementExpenseSection } from '../../../../components/expenses';
import { ManualMatchForm } from '../../../../components/payment-match-manual-form';
import { MovementReconciliation } from '../../../../components/payment-matches';
import { ButtonLink, Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { confirmManualPaymentMatch } from '../../../banca/riconciliazione/actions';
import { cancelClassification, classifyMovement } from '../../../spese/actions';
import { categoryOptions, expenseOutcome } from '../../../../lib/expense-labels';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { BANK_ACCOUNT_KIND_LABEL, BANK_DIRECTION, groupIban } from '../../../../lib/bank-labels';
import { formatAmount, formatDate, formatDateTime } from '../../../../lib/format';
import { LOOKUP_LIMIT } from '../../../../lib/list-params';
import { manualMatchResidual, manualMatchRows } from '../../../../lib/payment-match-forms';
import { manualMatchWarningTexts, matchOutcome, OPEN_INSTALLMENT_RULE } from '../../../../lib/payment-match-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';

const OPTIONAL_ROWS = new Set(['Importo d’origine', 'Commissione', 'Commissione di', 'Giroconto', 'Codice della transazione', 'Codice di riferimento', 'Tipo di transazione', 'Dettagli dell’operazione']);
export const metadata = { title: 'Movimento bancario · Iconweave OS' };

// Scheda di un movimento: tutto ciò che l'estratto diceva, come testo semplice. L'IBAN della controparte è un dato
// personale: si mostra solo qui.
export default async function BankTransactionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const raw = await searchParams;
  const href = `/banca/movimenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<BankTransactionResponse>(`/bank-transactions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const row = result.data;
  // abbinamento a mano: solo un movimento vero (non una commissione) fuori da un giroconto confermato
  const matchable = row.entryKind === 'transaction' && row.internalTransfer === null;
  const [candidates, classification, categories] = await Promise.all([
    matchable
      ? apiGet<PaymentMatchInstallmentListResponse>(`/payment-matches/installments?transactionId=${encodeURIComponent(row.id)}&limit=${LOOKUP_LIMIT}`)
      : Promise.resolve(null),
    apiGet<BankTransactionClassificationResponse>(`/bank-transactions/${encodeURIComponent(row.id)}/classification`),
    apiGet<ExpenseCategoriesResponse>('/expenses/categories'),
  ]);
  const esito = raw.esito;
  const outcome = matchOutcome(Array.isArray(esito) ? esito[0] : esito);
  // l'esito della classificazione (puntata 59) si dice nella sezione «Spesa»
  const expenseNotice = expenseOutcome(Array.isArray(esito) ? esito[0] : esito);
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
            {
              label: 'Dettagli dell’operazione',
              value: row.details ? (
                <>
                  <TransactionDetails details={row.details} full />
                  {row.detailsImportId && (
                    <span className="bank-note">
                      {' '}
                      Aggiunti dopo, dal <Link href={`/banca/caricamenti/${row.detailsImportId}`}>caricamento che li ha portati</Link>.
                    </span>
                  )}
                </>
              ) : null,
            },
            { label: 'Riferimento del creditore', value: text(row.creditorReference) },
            { label: 'Storno', value: row.reversal ? 'Sì: la banca lo segna come storno di un movimento precedente' : 'No' },
          ])}
        />
      </Card>
      <Card title="Riconciliazione" id="riconciliazione">
        {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
        <MovementReconciliation reconciliation={row.reconciliation} incoming={row.direction === 'incoming'} />
        {matchable && candidates && <ManualMatch row={row} candidates={candidates} />}
        <ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>
      </Card>
      <Card title="Spesa" id="spesa">
        {expenseNotice && <Notice tone={expenseNotice.tone}>{expenseNotice.text}</Notice>}
        {classification.kind === 'ok' ? (
          <MovementExpenseSection
            classification={classification.data}
            categories={categories.kind === 'ok' ? categoryOptions(categories.data) : []}
            classifyAction={classifyMovement.bind(null, row.id)}
            cancelAction={cancelClassification.bind(null, row.id)}
          />
        ) : (
          <Notice tone="error">La classificazione del movimento non si legge in questo momento.</Notice>
        )}
        <ButtonLink href="/spese">Spese</ButtonLink>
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

/** Abbinamento a mano: le rate compatibili con un residuo; niente modulo se il movimento è già coperto o non ce ne sono. */
function ManualMatch({ row, candidates }: { row: BankTransactionResponse; candidates: Awaited<ReturnType<typeof apiGet<PaymentMatchInstallmentListResponse>>> }) {
  if (candidates.kind !== 'ok') return <Notice tone="error">Le rate da abbinare non si leggono in questo momento.</Notice>;
  // avvisi per rata (il movimento cita un'altra fattura, o precede l'emissione): la rata resta si può scegliere
  const warnings = manualMatchWarningTexts(candidates.data.items, candidates.data.warnings, row.reconciliation.citations, row.bookingDate);
  const rows = manualMatchRows(candidates.data.items, warnings);
  const currency = rows[0]?.currency ?? row.reconciliation.allocatedCurrency ?? row.currency;
  const residual = manualMatchResidual(row, currency);
  if (row.reconciliation.situation === 'matched' || residual === '0.00') return <p className="ui-form-note">Il movimento è coperto per intero da rate: per cambiarlo annulla prima un abbinamento.</p>;
  if (rows.length === 0)
    return (
      <p className="ui-form-note">
        Nessuna rata aperta del verso e della valuta di questo movimento: le rate già pagate in Fatture in Cloud e quelle di documenti stornati o non
        più presenti non si abbinano. Può essere una spesa senza fattura o un incasso da chiarire; se la fattura non è ancora stata importata da
        Fatture in Cloud, importala e torna qui.
      </p>
    );
  return (
    <>
      <h3 className="report-subtitle">Abbina a mano</h3>
      <p className="ui-form-note">{OPEN_INSTALLMENT_RULE}</p>
      {row.details && (
        <p className="ui-form-note">
          Dettagli dell’operazione: <TransactionDetails details={row.details} full />
        </p>
      )}
      <ManualMatchForm action={confirmManualPaymentMatch.bind(null, row.id)} transactionId={row.id} rows={rows} currency={currency} residual={residual} warnings={warnings} />
    </>
  );
}
