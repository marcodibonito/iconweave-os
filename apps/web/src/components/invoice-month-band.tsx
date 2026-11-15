// Fascia dei mesi della pagina delle fatture: anno precedente, dodici mesi, anno successivo e «Seleziona tutto».
// Ogni colonna è un collegamento vero (funziona senza JavaScript); conteggi e importi vengono dall'API
// (`GET /invoices/monthly-summary`), le colonne le prepara `lib/invoice-period.ts`.
import type { InvoiceMonthlySummaryResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { countLabel } from '../lib/format';
import {
  bandColumns,
  bandCurrency,
  type BandColumn,
  columnName,
  formatBandAmount,
  type InvoicePeriod,
  otherCurrencyRows,
  summaryCurrencies,
} from '../lib/invoice-period';
import { BandScroll } from './band-scroll';
import { buttonClass } from './ui';

function ColumnBody({ column }: { column: BandColumn }) {
  return (
    <>
      <span className="inv-month-name">{column.label}</span>
      <span className="inv-month-count">{column.countText}</span>
      <span className="inv-month-amount">
        {column.amountText}
        {column.otherCurrency && <span aria-hidden="true">*</span>}
      </span>
    </>
  );
}

export function InvoiceMonthBand({
  summary,
  selected,
  hrefFor,
  allYearsHref,
}: {
  summary: InvoiceMonthlySummaryResponse;
  /** Periodo scelto; null: tutti gli anni (solo con il filtro per controparte). */
  selected: InvoicePeriod | null;
  hrefFor: (period: InvoicePeriod) => string;
  /** Collegamento «Tutti gli anni», presente solo con il filtro per controparte. */
  allYearsHref?: string;
}) {
  const columns = bandColumns(summary, selected, hrefFor);
  const currency = bandCurrency(summary);
  const currencies = summaryCurrencies(summary);
  const others = currencies.filter((code) => code !== currency);
  const otherRows = others.length > 0 ? otherCurrencyRows(summary) : [];
  const allSelected = selected !== null && selected.year === summary.year && selected.month === null;
  const yearAmount = formatBandAmount(summary.total, currency);
  return (
    <div className="inv-band-wrap">
      <nav className="inv-band" aria-label={`Mesi del ${summary.year}`}>
        <BandScroll selectedKey={selected === null ? 'tutti-gli-anni' : `${selected.year}-${selected.month ?? 'tutto'}`} className="inv-band-scroll">
          <ol className="inv-band-list">
            {columns.map((column) => (
              <li key={column.key} className="inv-band-item">
                {column.href === null ? (
                  <span className="inv-month inv-month-side inv-month-off" aria-label={`${column.name} (fuori dall'intervallo consultabile)`}>
                    <ColumnBody column={column} />
                  </span>
                ) : (
                  <Link
                    href={column.href}
                    className={column.side ? 'inv-month inv-month-side' : 'inv-month'}
                    aria-label={column.name}
                    aria-current={column.current ? 'page' : undefined}
                    style={column.side ? undefined : ({ '--bar': String(column.ratio) } as CSSProperties)}
                  >
                    <ColumnBody column={column} />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </BandScroll>
        <Link
          href={hrefFor({ year: summary.year, month: null })}
          className={buttonClass(allSelected ? 'primary' : 'secondary', 'sm')}
          aria-current={allSelected ? 'page' : undefined}
          aria-label={`Seleziona tutto: ${columnName(`tutto il ${summary.year}`, summary.total.count, yearAmount, others.length > 0)}`}
        >
          Seleziona tutto
        </Link>
        {allYearsHref !== undefined && (
          <Link
            href={allYearsHref}
            className={buttonClass(selected === null ? 'primary' : 'secondary', 'sm')}
            aria-current={selected === null ? 'page' : undefined}
          >
            Tutti gli anni
          </Link>
        )}
      </nav>
      <p className="card-note">
        Per ogni mese: documenti con la data del documento in quel mese e somma dei loro totali; le note di credito si contano e
        il loro importo si sottrae. Ai lati, l&apos;anno precedente e il successivo.
        {others.length > 0 && (
          <>
            {' '}
            <strong>Ci sono anche importi in {others.join(', ')}</strong>: gli importi della fascia sono solo in {currency} (segnati con *),
            i documenti si contano tutti; nessuna conversione.
          </>
        )}
      </p>
      {otherRows.length > 0 && (
        <details className="inv-band-details">
          <summary>Importi in altra valuta</summary>
          <table className="ui-table">
            <caption className="sr-only">Importi in altra valuta, per periodo</caption>
            <thead>
              <tr>
                <th scope="col">Periodo</th>
                <th scope="col">Valuta</th>
                <th scope="col" className="ui-num">Documenti</th>
                <th scope="col" className="ui-num">Importo</th>
              </tr>
            </thead>
            <tbody>
              {otherRows.map((row) => (
                <tr key={row.key}>
                  <td data-label="Periodo">{row.period}</td>
                  <td data-label="Valuta">{row.currency}</td>
                  <td data-label="Documenti" className="ui-num">
                    {countLabel(row.count, 'documento', 'documenti')}
                  </td>
                  <td data-label="Importo" className="ui-num">
                    {row.amount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
