// Parti condivise della sezione Provvigioni: viste, etichette di stato e anomalia, importi con il segno, riepilogo per
// agente, elenco delle righe e segnalazioni del ricalcolo. Somme, residui e stati vengono dall'API: qui si mostrano.
// Lo stile sta in globals.css (classi "ui-" e "cm-").
import type { CommissionNotice, CommissionResponse, CommissionSummaryItem } from '@iconweave/contracts';
import Link from 'next/link';
import {
  ANOMALY,
  commissionOrigin,
  commissionStateLabel,
  formatSignedAmount,
  isNegative,
  NOTICE,
  residualText,
} from '../lib/commission-labels';
import { formatAmount, formatDate } from '../lib/format';
import { type Column, DataTable, Pill } from './ui';

// ——— Viste ———

export type CommissionTab = 'righe' | 'esaminare' | 'accordi' | 'pagamenti';

export function CommissionTabs({ active, attention }: { active: CommissionTab; attention?: number }) {
  const items: ReadonlyArray<{ key: CommissionTab; href: string; label: string }> = [
    { key: 'righe', href: '/provvigioni', label: 'Maturato' },
    { key: 'esaminare', href: '/provvigioni/da-esaminare', label: attention ? `Da esaminare (${attention})` : 'Da esaminare' },
    { key: 'accordi', href: '/provvigioni/accordi', label: 'Accordi' },
    { key: 'pagamenti', href: '/provvigioni/pagamenti', label: 'Pagamenti' },
  ];
  return (
    <nav className="ui-tabs" aria-label="Viste delle provvigioni">
      {items.map((item) => (
        <Link key={item.key} href={item.href} className="ui-tab" aria-current={item.key === active ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

// ——— Etichette ———

export function CommissionStatePill({ row }: { row: Pick<CommissionResponse, 'kind' | 'state'> }) {
  const label = commissionStateLabel(row);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

export function AnomalyPill({ anomaly }: { anomaly: CommissionResponse['anomaly'] }) {
  if (anomaly === null) return null;
  return <Pill tone="orange">{ANOMALY[anomaly.code].label}</Pill>;
}

/** Importo con il segno; i negativi (storni) in evidenza. */
export function SignedAmount({ amount, currency }: { amount: string; currency: string }) {
  return <span className={isNegative(amount) ? 'cm-negative' : undefined}>{formatSignedAmount(amount, currency)}</span>;
}

/** Residuo da pagare; negativo = somma che l'agente deve restituire. */
export function Residual({ amount, currency }: { amount: string; currency: string }) {
  const view = residualText(amount, currency);
  return <span className={view.owed ? 'cm-owed' : undefined}>{view.text}</span>;
}

// ——— Riepilogo per agente ———

/** Totali per agente e valuta, come li calcola l'API dalle righe. */
export function SummaryTable({ items, caption }: { items: readonly CommissionSummaryItem[]; caption: string }) {
  const columns: ReadonlyArray<Column<CommissionSummaryItem>> = [
    {
      header: 'Agente',
      primary: true,
      cell: (item) => (
        <span className="ui-cell-stack">
          <Link href={`/provvigioni?agente=${encodeURIComponent(item.supplierId)}`} className="ui-row-link">
            {item.supplierName}
          </Link>
          {item.anomalies > 0 && (
            <Link href={`/provvigioni?agente=${encodeURIComponent(item.supplierId)}&anomalia=true`}>
              <Pill tone="orange">{item.anomalies === 1 ? '1 anomalia' : `${item.anomalies} anomalie`}</Pill>
            </Link>
          )}
        </span>
      ),
    },
    { header: 'Maturato', numeric: true, cell: (item) => formatAmount(item.accrued, item.currency) },
    { header: 'Stornato', numeric: true, cell: (item) => formatAmount(item.reversed, item.currency) },
    { header: 'Pagato', numeric: true, cell: (item) => formatAmount(item.paid, item.currency) },
    { header: 'In attesa', numeric: true, cell: (item) => formatAmount(item.pending, item.currency) },
    { header: 'Liquidabile', numeric: true, cell: (item) => <strong>{formatAmount(item.payable, item.currency)}</strong> },
    { header: 'Residuo', numeric: true, cell: (item) => <Residual amount={item.residual} currency={item.currency} /> },
  ];
  return <DataTable caption={caption} rows={items} columns={columns} rowKey={(item) => `${item.supplierId}|${item.currency}`} />;
}

export function SummaryNote() {
  return (
    <p className="card-note">
      In attesa: maturato non ancora liquidabile. Liquidabile: si può pagare all&apos;agente. Residuo: maturato meno stornato meno
      pagato; se è negativo, è una somma già pagata e poi stornata che l&apos;agente deve restituire. Un agente con righe in più
      valute ha una riga per valuta.
    </p>
  );
}

// ——— Righe ———

export interface OriginNames {
  invoices: ReadonlyMap<string, string>;
  contracts: ReadonlyMap<string, string>;
}

/** Fatto d'origine della riga con la sua scheda; per uno storno, la riga stornata. */
export function OriginLink({ row, names }: { row: CommissionResponse; names?: OriginNames }) {
  const origin = commissionOrigin(row);
  if (!origin) return <>—</>;
  const label =
    origin.kind === 'invoice'
      ? (names?.invoices.get(row.invoiceId ?? '') ?? 'Fattura')
      : `Contratto ${names?.contracts.get(row.contractId ?? '') ?? ''}`.trim();
  return (
    <Link href={origin.href}>
      {label}
      {row.invoicePaymentId !== null && ' · rata incassata'}
    </Link>
  );
}

export function CommissionRowsTable({
  rows,
  caption,
  names,
  showAgent = true,
}: {
  rows: readonly CommissionResponse[];
  caption: string;
  names?: OriginNames;
  showAgent?: boolean;
}) {
  const columns: Array<Column<CommissionResponse>> = [
    {
      header: 'Riga',
      primary: true,
      cell: (row) => (
        <span className="ui-cell-stack">
          <Link href={`/provvigioni/${encodeURIComponent(row.id)}`} className="ui-row-link">
            {row.kind === 'reversal' ? 'Storno' : 'Maturato'} del {formatDate(row.accruedOn)}
          </Link>
          <span className="inv-tags">
            <CommissionStatePill row={row} />
            <AnomalyPill anomaly={row.anomaly} />
          </span>
        </span>
      ),
    },
  ];
  if (showAgent) {
    columns.push({
      header: 'Agente',
      cell: (row) => <Link href={`/fornitori/${encodeURIComponent(row.supplierId)}`}>{row.supplierName}</Link>,
    });
  }
  columns.push(
    {
      header: 'Origine',
      cell: (row) =>
        row.kind === 'reversal' && row.reversesId ? (
          <Link href={`/provvigioni/${encodeURIComponent(row.reversesId)}`}>Riga stornata</Link>
        ) : (
          <OriginLink row={row} names={names} />
        ),
    },
    { header: 'Base', numeric: true, cell: (row) => (row.kind === 'reversal' ? '—' : formatAmount(row.baseAmount, row.currency)) },
    { header: 'Importo', numeric: true, cell: (row) => <SignedAmount amount={row.amount} currency={row.currency} /> },
    { header: 'Pagato', numeric: true, cell: (row) => (row.kind === 'reversal' ? '—' : formatAmount(row.paidAmount, row.currency)) },
    {
      header: 'Residuo',
      numeric: true,
      cell: (row) => (row.kind === 'reversal' ? '—' : <Residual amount={row.residual} currency={row.currency} />),
    },
  );
  return <DataTable caption={caption} rows={rows} columns={columns} rowKey={(row) => row.id} />;
}

// ——— Segnalazioni del ricalcolo ———

/** Fatti dentro un accordo che oggi non maturano: detti in parole, con il documento che li riguarda. */
export function NoticeList({ notices, showAgreement = true }: { notices: readonly CommissionNotice[]; showAgreement?: boolean }) {
  return (
    <ul className="cm-notices">
      {notices.map((notice) => (
        <li key={`${notice.code}|${notice.agreementId}|${notice.invoiceId ?? ''}|${notice.contractId ?? ''}`}>
          <Pill tone="medium">{NOTICE[notice.code].label}</Pill> <span>{NOTICE[notice.code].meaning}</span>{' '}
          {notice.invoiceId && <Link href={`/fatture/${encodeURIComponent(notice.invoiceId)}`}>Apri la fattura</Link>}
          {notice.contractId && <Link href={`/contratti/${encodeURIComponent(notice.contractId)}`}>Apri il contratto</Link>}
          {showAgreement && (
            <>
              {' · '}
              <Link href={`/provvigioni/accordi/${encodeURIComponent(notice.agreementId)}`}>Accordo</Link>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
