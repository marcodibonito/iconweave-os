import {
  type ManagementAccountsResponse,
  type ManagementBalanceReason,
  type ManagementCashLineKey,
  type ManagementComparisonKey,
  type ManagementCoverageState,
  type ManagementMonthlyRow,
  type ManagementOpenPosition,
  MANAGEMENT_ACCOUNTS_DISCLAIMER,
} from '@iconweave/contracts';

// CSV del bilancio gestionale (puntata 60), composto dall'API e solo inoltrato dall'interfaccia. Forma pensata per Excel
// in italiano: separatore `;`, decimali con la virgola e senza separatore delle migliaia, UTF-8 con il BOM, righe CRLF.
// Un blocco per sezione, ognuno con la sua riga d'intestazione (voce, dodici mesi, totale). Nessun nome di controparte né
// IBAN: solo voci, categorie, motivi «non è una spesa» in totale e nomi dei conti scritti dal proprietario.
// Protezione dalle formule: ogni testo che inizia con `=`, `+`, `-`, `@`, tabulazione o ritorno a capo prende un apostrofo
// davanti; gli importi negativi restano numeri (`-12,50`), perché sono numeri e non testi.

export const CSV_BOM = '﻿';
export const CSV_SEPARATOR = ';';
const EOL = '\r\n';

const MONTHS = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];

const CASH_LINE_TEXT: Record<ManagementCashLineKey, string> = {
  matched_issued: 'Incassi abbinati a fatture emesse',
  other_income: 'Altre entrate',
  matched_received: 'Pagamenti abbinati a fatture ricevute',
  expense: 'Spese classificate e a mano',
  fee: 'Commissioni',
  not_expense: 'Non è una spesa',
  unclassified: 'Da classificare',
};

const COMPARISON_TEXT: Record<ManagementComparisonKey, string> = {
  revenue: 'Ricavi',
  costs: 'Costi',
  result: 'Risultato',
  cash_income: 'Entrate di cassa',
  cash_outflow: 'Uscite di cassa',
  cash_net: 'Saldo di cassa',
};

const COVERAGE_TEXT: Record<ManagementCoverageState, string> = {
  covered: 'coperto',
  partial: 'in parte',
  none: 'nessun estratto',
  future: 'non ancora',
};

const BALANCE_TEXT: Record<ManagementBalanceReason, string> = {
  NO_COVERING_STATEMENT: 'nessun estratto con saldo',
  MONTH_NOT_ENDED: 'mese non concluso',
};

/** Testo protetto: apostrofo davanti ai caratteri che un foglio di calcolo leggerebbe come formula; sempre tra virgolette. */
export function csvText(value: string): string {
  const flat = value.replace(/\r\n|\r|\n/g, ' ');
  const safe = /^[=+\-@\t]/.test(flat) ? `'${flat}` : flat;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Importo decimale dell'API («-1234.56») ⇒ numero del CSV («-1234,56»). Rifiuta tutto ciò che non è un numero. */
export function csvAmount(value: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new RangeError('Importo non valido nel CSV');
  return value.replace('.', ',');
}

const row = (cells: string[]) => cells.join(CSV_SEPARATOR);
const header = (first: string) => row([csvText(first), ...MONTHS.map(csvText), csvText('Totale')]);
const monthly = (label: string, values: ManagementMonthlyRow) => row([csvText(label), ...values.months.map(csvAmount), csvAmount(values.total)]);

function romeDateTime(instant: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(instant))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

const italianDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

function openRows(label: string, position: ManagementOpenPosition): string {
  return row([csvText(label), csvAmount(position.open), csvAmount(position.overdue), String(position.documents), String(position.overdueDocuments)]);
}

/** Il CSV dell'anno, BOM compreso. */
export function managementAccountsCsv(data: ManagementAccountsResponse, organizationName: string): string {
  const lines: string[] = [];
  const blank = () => lines.push('');
  lines.push(row([csvText(MANAGEMENT_ACCOUNTS_DISCLAIMER)]));
  lines.push(row([csvText('Azienda'), csvText(organizationName)]));
  lines.push(row([csvText('Anno'), String(data.year)]));
  lines.push(row([csvText('Generato il'), csvText(romeDateTime(data.generatedAt))]));
  lines.push(row([csvText('Importi in euro; spese senza fattura con imponibile presunto (aliquota della categoria, altrimenti 22%; commissioni 0%)')]));
  blank();

  const competence = data.competence;
  lines.push(header('Competenza'));
  lines.push(monthly('Ricavi (fatture emesse meno note di credito, imponibile)', competence.revenue));
  lines.push(monthly('Costi', competence.costs));
  for (const category of competence.costCategories) lines.push(monthly(`Costi · ${category.category ?? 'Da classificare'}`, category));
  lines.push(monthly('Risultato', competence.result));
  lines.push(row([csvText('Margine %'), ...competence.margin.months.map((ratio) => (ratio.value === null ? '' : csvAmount(ratio.value))), competence.margin.total.value === null ? '' : csvAmount(competence.margin.total.value)]));
  lines.push(monthly('IVA presunta scorporata (solo informativa)', competence.presumedVat));
  lines.push(monthly('Uscite da classificare (fuori dai costi)', data.unclassifiedOutflows));
  blank();

  const cash = data.cash;
  lines.push(header('Cassa'));
  lines.push(monthly('Entrate', cash.income));
  for (const line of cash.lines.slice(0, 2)) lines.push(monthly(`Entrate · ${CASH_LINE_TEXT[line.key]}`, line));
  lines.push(monthly('Uscite', cash.outflow));
  for (const line of cash.lines.slice(2)) {
    lines.push(monthly(`Uscite · ${CASH_LINE_TEXT[line.key]}`, line));
    if (line.key === 'expense') for (const category of cash.expenseCategories) lines.push(monthly(`Uscite · Spese · ${category.name}`, category));
  }
  lines.push(monthly('Saldo netto (entrate meno uscite)', cash.net));
  blank();

  lines.push(header('Copertura degli estratti'));
  for (const account of data.accounts) lines.push(row([csvText(account.name), ...account.coverage.map((state) => csvText(COVERAGE_TEXT[state])), '']));
  blank();

  lines.push(header('Saldi a fine mese'));
  for (const account of data.accounts) {
    lines.push(row([csvText(account.name), ...account.balances.map((cell) => (cell.balance === null ? csvText(cell.reason ? BALANCE_TEXT[cell.reason] : 'non disponibile') : csvAmount(cell.balance))), '']));
  }
  lines.push(
    row([
      csvText('Totale dei conti'),
      ...data.totalBalances.map((cell) =>
        cell.balance !== null ? csvAmount(cell.balance) : csvText(cell.reason ? BALANCE_TEXT[cell.reason] : `manca il saldo di ${cell.missingAccountIds.length} conti`),
      ),
      '',
    ]),
  );
  blank();

  lines.push(row([csvText(`Crediti e debiti aperti al ${italianDate(data.today)}`), csvText('Aperto'), csvText('Scaduto'), csvText('Documenti'), csvText('Documenti scaduti')]));
  lines.push(openRows('Crediti verso clienti', data.open.receivables));
  lines.push(openRows('Debiti verso fornitori', data.open.payables));
  blank();

  lines.push(row([csvText(`Confronto con il ${data.comparison.previousYear}`), csvText(String(data.year)), csvText(String(data.comparison.previousYear)), csvText('Differenza'), csvText('Variazione %')]));
  for (const comparison of data.comparison.rows) {
    lines.push(
      row([
        csvText(COMPARISON_TEXT[comparison.key]),
        csvAmount(comparison.current),
        csvAmount(comparison.previous),
        csvAmount(comparison.difference),
        comparison.change.value === null ? '' : csvAmount(comparison.change.value),
      ]),
    );
  }
  return CSV_BOM + lines.join(EOL) + EOL;
}

/** Nome del file: solo ASCII. */
export const managementAccountsCsvFilename = (year: number) => `bilancio-gestionale-${year}.csv`;
