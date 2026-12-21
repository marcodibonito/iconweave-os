// Componenti dell'area Banca (puntata 55): importi col segno, tabelle di conti, caricamenti e movimenti. I numeri
// arrivano dall'API come stringhe esatte; qui solo il formato. Causali e nomi sono testo semplice (React li scrive come
// testo: un markup nella causale resta lettere).
import type { BankAccountResponse, BankStatementImportResponse, BankTransactionResponse, BankTransactionTotals } from '@iconweave/contracts';
import Link from 'next/link';
import { BANK_DIRECTION, accountLabel, detailsPreview } from '../lib/bank-labels';
import { isNegative } from '../lib/commission-labels';
import { countLabel, formatAmount, formatDate, formatDateTime } from '../lib/format';
import { BankIcon } from './icons';
import type { ReactNode } from 'react';
import { type Column, IconTile, Pill } from './ui';

/** Importo col segno: in uscita rosso con il meno, detto «meno» ai lettori di schermo. */
export function SignedAmount({ amount }: { amount: string }) {
  const magnitude = formatAmount(amount.trim().replace(/^-/, ''));
  if (!isNegative(amount)) return <>{magnitude}</>;
  return (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {magnitude}
    </span>
  );
}

/** Saldo di un estratto: negativo vuol dire a debito (scoperto). */
export function BalanceAmount({ amount }: { amount: string }) {
  return isNegative(amount) ? (
    <>
      <SignedAmount amount={amount} /> <span className="bank-note">a debito</span>
    </>
  ) : (
    <SignedAmount amount={amount} />
  );
}

export const accountColumns: ReadonlyArray<Column<BankAccountResponse>> = [
  {
    header: 'Conto',
    primary: true,
    cell: (account) => (
      <span className="ui-cell-with-icon">
        <IconTile tone="base">
          <BankIcon size={20} />
        </IconTile>
        <Link href={`/banca/conti/${account.id}`} className="ui-row-link">
          {account.name}
        </Link>
      </span>
    ),
  },
  { header: 'IBAN', cell: (account) => (account.ibanMasked === null ? 'Senza IBAN (PayPal)' : <span className="bank-iban">{account.ibanMasked}</span>) },
  {
    header: 'Saldo dell’ultimo estratto',
    numeric: true,
    cell: (account) => (account.lastStatement ? <BalanceAmount amount={account.lastStatement.closingBalance} /> : '—'),
  },
  { header: 'Saldo al', cell: (account) => (account.lastStatement ? formatDate(account.lastStatement.periodTo) : '—') },
  { header: 'Movimenti fino al', cell: (account) => (account.lastImport ? formatDate(account.lastImport.periodTo) : 'Nessun estratto') },
  { header: 'Movimenti', numeric: true, cell: (account) => String(account.transactionCount) },
  {
    header: 'Stato',
    cell: (account) => (account.active ? <Pill tone="success">Attivo</Pill> : <Pill tone="neutral">Disattivato</Pill>),
  },
];

export const importColumns: ReadonlyArray<Column<BankStatementImportResponse>> = [
  {
    header: 'Caricato il',
    primary: true,
    cell: (row) => (
      <Link href={`/banca/caricamenti/${row.id}`} className="ui-row-link">
        {formatDateTime(row.uploadedAt)}
      </Link>
    ),
  },
  { header: 'Conto', cell: (row) => accountLabel({ name: row.accountName, ibanMasked: row.ibanMasked }) },
  {
    header: 'File',
    cell: (row) => (
      <>
        <span className="bank-text">{row.statementCount > 1 ? `${row.fileName} (estratto ${row.statementIndex + 1} di ${row.statementCount})` : row.fileName}</span>
        {row.previousImport && (
          <span className="bank-note">
            {' '}
            · stesso file di prima{row.profileVersion !== null ? `, profilo versione ${row.profileVersion}` : ''}
          </span>
        )}
      </>
    ),
  },
  { header: 'Periodo', cell: (row) => `${formatDate(row.periodFrom)} – ${formatDate(row.periodTo)}` },
  {
    header: 'Movimenti',
    cell: (row) =>
      `${countLabel(row.entriesNew, 'nuovo', 'nuovi')}, ${countLabel(row.entriesExisting, 'già presente', 'già presenti')}` +
      (row.entriesEnriched > 0 ? `, ${countLabel(row.entriesEnriched, 'arricchito', 'arricchiti')}` : ''),
  },
  { header: 'Saldo finale', numeric: true, cell: (row) => (row.closingBalance === null ? <span className="bank-note">non scritto</span> : <BalanceAmount amount={row.closingBalance} />) },
];

/**
 * Dettagli dell'operazione negli elenchi (puntata 57, prompt 4): accorciati alla vista, interi al passaggio del
 * puntatore e nella scheda del movimento; come testo semplice. Possono contenere nomi e IBAN: solo nelle pagine riservate.
 */
export function TransactionDetails({ details, full = false }: { details: string | null; full?: boolean }) {
  if (details === null) return null;
  if (full) return <span className="bank-text bank-details bank-details-full">{details}</span>;
  const preview = detailsPreview(details);
  return (
    <span className="bank-text bank-note bank-details" title={preview.truncated ? details : undefined}>
      {preview.text}
      {preview.truncated && <span className="sr-only"> (accorciati: interi nella scheda del movimento)</span>}
    </span>
  );
}

/** Colonne dei movimenti; senza il conto quando l'elenco è già di un conto solo. */
export function transactionColumns(withAccount: boolean): ReadonlyArray<Column<BankTransactionResponse>> {
  const columns: Array<Column<BankTransactionResponse>> = [
    {
      header: 'Data',
      primary: true,
      cell: (row) => (
        <Link href={`/banca/movimenti/${row.id}`} className="ui-row-link">
          {formatDate(row.bookingDate)}
        </Link>
      ),
    },
    {
      header: 'Controparte',
      cell: (row) => <span className="bank-text">{row.counterpartyName ?? (row.batchCount > 1 ? `Movimento cumulativo (${row.batchCount})` : '—')}</span>,
    },
    {
      header: 'Causale',
      cell: (row) => (
        <>
          <span className="bank-text bank-remittance">{row.remittance ?? (row.entryKind === 'fee' ? 'Commissione PayPal' : row.details === null ? '—' : '')}</span>
          <TransactionDetails details={row.details} />
          <TransactionMarkers row={row} />
        </>
      ),
    },
    {
      header: 'Importo',
      numeric: true,
      cell: (row) => (
        <>
          <SignedAmount amount={row.amount} />
          {row.originalAmount !== null && row.originalCurrency !== null && (
            <span className="bank-note bank-original"> (in origine {formatAmount(row.originalAmount.replace(/^-/, ''), row.originalCurrency)})</span>
          )}
        </>
      ),
    },
  ];
  if (withAccount) columns.splice(1, 0, { header: 'Conto', cell: (row) => row.accountName });
  return columns;
}

/** Segni accanto alla causale: commissione collegata, movimento con commissione, giroconto confermato. */
export function TransactionMarkers({ row }: { row: BankTransactionResponse }) {
  const marks: Array<{ key: string; node: ReactNode }> = [];
  if (row.entryKind === 'fee') marks.push({ key: 'fee', node: <Pill tone="neutral">Commissione</Pill> });
  if (row.fee) marks.push({ key: 'with-fee', node: <Pill tone="neutral">Con commissione</Pill> });
  if (row.internalTransfer) marks.push({ key: 'transfer', node: <Pill tone="accent">Giroconto</Pill> });
  if (marks.length === 0) return null;
  return (
    <span className="bank-markers">
      {marks.map((mark) => (
        <span key={mark.key}>{mark.node}</span>
      ))}
    </span>
  );
}

/** Totali di tutti i movimenti filtrati (dall'API): entrate, uscite e saldo, una riga ciascuno. */
export function TransactionTotalsFooter({ totals, leading, shown }: { totals: BankTransactionTotals; leading: number; shown: number }) {
  const more = totals.count > shown ? ` (tutti i ${totals.count} movimenti filtrati, non solo questa pagina)` : '';
  const rows = [
    { key: 'in', label: `Entrate${more}`, amount: totals.incoming },
    { key: 'out', label: `Uscite${more}`, amount: totals.outgoing },
    { key: 'net', label: `Saldo dei movimenti${more}`, amount: totals.net },
  ];
  return (
    <>
      {rows.map((row) => (
        <tr key={row.key} className="ui-table-total">
          <th scope="row" colSpan={leading} className="ui-cell-primary">
            {row.label}
          </th>
          <td data-label="Importo" className="ui-num">
            <SignedAmount amount={row.amount} />
          </td>
        </tr>
      ))}
    </>
  );
}

export const directionLabel = (row: BankTransactionResponse): string => BANK_DIRECTION[row.direction];
