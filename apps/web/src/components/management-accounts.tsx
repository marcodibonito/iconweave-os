// Bilancio gestionale (puntata 60): tabelle con i dodici mesi e il totale, in `.ui-card-table` (a schede con le
// etichette sotto 56rem di riquadro). Importi e percentuali come arrivano dall'API, mai ricalcolati: qui solo il segno per
// il rosso e il «meno» e i rimandi agli elenchi da cui vengono i numeri.
import type {
  ManagementAccount,
  ManagementAccountsResponse,
  ManagementCashLine,
  ManagementCostCategoryRow,
  ManagementMonthlyRow,
  ManagementOpenPosition,
} from '@iconweave/contracts';
import type { FinanceRatio } from '@iconweave/contracts';
import Link from 'next/link';
import type { Label } from '../lib/crm-labels';
import {
  balancesStatus,
  BALANCE_REASON_TEXT,
  cashStatus,
  comparisonStatus,
  competenceStatus,
  CASH_LINE_LABEL,
  CASH_LINE_NOTE,
  COMPARISON_LABEL,
  COVERAGE_LABEL,
  COVERAGE_TONE,
  coverageSentence,
  expensesHref,
  invoicesHref,
  missingBalanceText,
  MONTH_NAMES,
  MANAGEMENT_SECTION_IDS,
  MONTH_SHORT,
  movementsHref,
  openInvoicesHref,
  openPositionsStatus,
  percentText,
  rateLabel,
  signedAmount,
  UNCLASSIFIED_HREF,
  VAT_RATES_HREF,
} from '../lib/management-accounts-labels';
import { countLabel, formatDate } from '../lib/format';
import { CollapsibleCard } from './collapsible-card';
import { Pill } from './ui';

/** Importo con il segno: negativo in rosso con il meno, anche in parole per i lettori di schermo. */
export function SignedAmount({ value }: { value: string }) {
  const shown = signedAmount(value);
  if (!shown.negative) return <>{shown.text}</>;
  return (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {shown.text}
    </span>
  );
}

function Ratio({ ratio }: { ratio: FinanceRatio }) {
  if (ratio.value === null) return <span className="ui-cell-detail">non calcolabile</span>;
  return ratio.value.startsWith('-') ? (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {percentText(ratio.value.slice(1))}
    </span>
  ) : (
    <>{percentText(ratio.value)}</>
  );
}

/** Cella d'importo con il rimando, se c'è; uno zero resta testo, senza rimando. */
function AmountCell({ value, href, label, total = false }: { value: string; href?: string | undefined; label: string; total?: boolean }) {
  const zero = !/[1-9]/.test(value);
  return (
    <td data-label={label} className={total ? 'ui-num mgmt-total' : 'ui-num'}>
      {href && !zero ? (
        <Link href={href}>
          <SignedAmount value={value} />
        </Link>
      ) : (
        <SignedAmount value={value} />
      )}
    </td>
  );
}

interface RowSpec {
  key: string;
  label: string;
  detail?: string | undefined;
  row: ManagementMonthlyRow;
  /** Rimando per un mese (1–12) o per l'anno (null). */
  href?: ((month: number | null) => string) | undefined;
  strong?: boolean;
  sub?: boolean;
}

function MonthlyTable({ caption, first, rows, footer }: { caption: string; first: string; rows: RowSpec[]; footer?: RowSpec }) {
  const body = (spec: RowSpec, head = false) => {
    const Cell = head ? 'th' : 'td';
    return (
      <tr key={spec.key} className={spec.strong ? 'mgmt-strong' : spec.sub ? 'mgmt-sub' : undefined}>
        <Cell data-label={first} className="ui-cell-item" {...(head ? { scope: 'row' } : {})}>
          <span className="ui-cell-stack">
            <span>{spec.label}</span>
            {spec.detail && <span className="ui-cell-detail">{spec.detail}</span>}
          </span>
        </Cell>
        {spec.row.months.map((value, index) => (
          <AmountCell key={MONTH_SHORT[index]} value={value} label={MONTH_NAMES[index] ?? ''} href={spec.href?.(index + 1)} />
        ))}
        <AmountCell value={spec.row.total} label="Totale" href={spec.href?.(null)} total />
      </tr>
    );
  };
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table mgmt-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{first}</th>
            {MONTH_SHORT.map((month, index) => (
              <th key={month} scope="col" className="ui-num">
                <abbr title={MONTH_NAMES[index]}>{month}</abbr>
              </th>
            ))}
            <th scope="col" className="ui-num">
              Totale
            </th>
          </tr>
        </thead>
        <tbody>{rows.map((spec) => body(spec))}</tbody>
        {footer && <tfoot>{body(footer, true)}</tfoot>}
      </table>
    </div>
  );
}

const categoryName = (row: ManagementCostCategoryRow) => row.category ?? 'Da classificare';

/** Competenza: ricavi, costi per categoria, risultato e margine. */
export function CompetenceTable({ data }: { data: ManagementAccountsResponse }) {
  const { competence, year } = data;
  const rows: RowSpec[] = [
    {
      key: 'revenue',
      label: 'Ricavi',
      detail: `imponibile delle fatture emesse meno le note di credito · ${countLabel(competence.revenue.documents, 'documento', 'documenti')}`,
      row: competence.revenue,
      href: (month) => invoicesHref('issued', year, month),
      strong: true,
    },
    {
      key: 'costs',
      label: 'Costi',
      detail: `fatture ricevute (imponibile vero) e spese senza fattura (imponibile presunto) · ${countLabel(competence.presumed.lines, 'riga presunta', 'righe presunte')}`,
      row: competence.costs,
      href: (month) => expensesHref(year, month),
      strong: true,
    },
    ...competence.costCategories.map((category) => ({
      key: `cost-${categoryName(category)}`,
      label: categoryName(category),
      detail:
        category.presumedLines > 0
          ? `${countLabel(category.presumedLines, 'riga con imponibile presunto', 'righe con imponibile presunto')} su ${category.lines}`
          : countLabel(category.lines, 'riga', 'righe'),
      row: category,
      href: (month: number | null) => expensesHref(year, month, { category: category.category }),
      sub: true,
    })),
  ];
  return (
    <>
      <MonthlyTable caption={`Competenza del ${year}: ricavi, costi per categoria e risultato`} first="Voce" rows={rows} footer={{ key: 'result', label: 'Risultato', detail: 'ricavi meno costi', row: competence.result, strong: true }} />
      <div className="ui-table-wrap ui-card-table">
        <table className="ui-table mgmt-table">
          <caption className="sr-only">Margine per mese: risultato sui ricavi</caption>
          <tbody>
            <tr>
              <td data-label="Voce" className="ui-cell-item">
                <span className="ui-cell-stack">
                  <span>Margine</span>
                  <span className="ui-cell-detail">risultato sui ricavi; non calcolabile senza ricavi</span>
                </span>
              </td>
              {competence.margin.months.map((ratio, index) => (
                <td key={MONTH_SHORT[index]} data-label={MONTH_NAMES[index]} className="ui-num">
                  <Ratio ratio={ratio} />
                </td>
              ))}
              <td data-label="Totale" className="ui-num mgmt-total">
                <Ratio ratio={competence.margin.total} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Che cosa la competenza esclude o presume: detto in parole, con i rimandi. */
export function CompetenceNotes({ data }: { data: ManagementAccountsResponse }) {
  const { competence, unclassifiedOutflows, year, presumedRates } = data;
  const { excluded, presumed } = competence;
  const notes: string[] = [];
  if (presumed.lines > 0) {
    notes.push(
      `${countLabel(presumed.lines, 'spesa senza fattura ha', 'spese senza fattura hanno')} l’imponibile presunto: ${presumed.ownerRate} con l’aliquota che hai indicato, ${presumed.defaultRate} con il ${rateLabel(presumedRates.defaultRate)} predefinito, ${presumed.fee} commissioni allo 0%.`,
    );
  }
  const reversed = excluded.issuedReversed + excluded.receivedReversed;
  const missing = excluded.issuedMissing + excluded.receivedMissing;
  if (reversed > 0) notes.push(`${countLabel(reversed, 'documento stornato escluso', 'documenti stornati esclusi')}.`);
  if (missing > 0) notes.push(`${countLabel(missing, 'documento non più presente in Fatture in Cloud escluso', 'documenti non più presenti in Fatture in Cloud esclusi')}.`);
  for (const other of competence.otherCurrencies) {
    notes.push(`${countLabel(other.documents, other.direction === 'issued' ? 'fattura emessa' : 'fattura ricevuta', other.direction === 'issued' ? 'fatture emesse' : 'fatture ricevute')} in ${other.currency}, contate a parte e mai convertite.`);
  }
  return (
    <ul className="mgmt-notes">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
      {unclassifiedOutflows.movements > 0 && (
        <li>
          {countLabel(unclassifiedOutflows.movements, 'uscita da classificare', 'uscite da classificare')} per <SignedAmount value={unclassifiedOutflows.total} /> non{' '}
          {unclassifiedOutflows.movements === 1 ? 'entra' : 'entrano'} nei costi finché non la classifichi: <Link href={UNCLASSIFIED_HREF}>classifica le uscite</Link>.
        </li>
      )}
      <li>
        Aliquote presunte per categoria: <Link href={VAT_RATES_HREF}>cambiale nelle categorie delle spese</Link>. Spese del {year}:{' '}
        <Link href={expensesHref(year, null)}>vedi l’elenco</Link>.
      </li>
    </ul>
  );
}

/** Cassa: entrate e uscite per origine, dai movimenti di banca e PayPal per data contabile. */
export function CashTable({ data }: { data: ManagementAccountsResponse }) {
  const { cash, year } = data;
  const line = (entry: ManagementCashLine): RowSpec => ({
    key: entry.key,
    label: CASH_LINE_LABEL[entry.key],
    detail: `${CASH_LINE_NOTE[entry.key]} · ${countLabel(entry.movements, 'movimento', 'movimenti')}`,
    row: entry,
    href: (month) => (entry.key === 'unclassified' ? UNCLASSIFIED_HREF : movementsHref(year, month)),
    sub: true,
  });
  const income = cash.lines.slice(0, 2).map(line);
  const outflow = cash.lines.slice(2).flatMap((entry) => [
    line(entry),
    ...(entry.key === 'expense'
      ? cash.expenseCategories.map((category) => ({
          key: `cash-${category.name}`,
          label: `· ${category.name}`,
          detail: countLabel(category.movements, 'movimento', 'movimenti'),
          row: category,
          href: (month: number | null) => expensesHref(year, month, { category: category.name }),
          sub: true,
        }))
      : []),
    ...(entry.key === 'not_expense'
      ? cash.notExpenseReasons.map((reason) => ({ key: `ne-${reason.name}`, label: `· ${reason.name}`, detail: countLabel(reason.movements, 'movimento', 'movimenti'), row: reason, sub: true }))
      : []),
  ]);
  return (
    <MonthlyTable
      caption={`Cassa del ${year}: entrate e uscite per origine`}
      first="Voce"
      rows={[
        { key: 'income', label: 'Entrate', row: cash.income, href: (month) => movementsHref(year, month), strong: true },
        ...income,
        { key: 'outflow', label: 'Uscite', row: cash.outflow, href: (month) => movementsHref(year, month), strong: true },
        ...outflow,
      ]}
      footer={{ key: 'net', label: 'Saldo netto', detail: 'entrate meno uscite', row: cash.net, strong: true }}
    />
  );
}

/** Copertura degli estratti per conto e mese, sempre in parole. */
export function CoverageTable({ data }: { data: ManagementAccountsResponse }) {
  return (
    <>
      <p className="card-note">{coverageSentence(data.accounts, data.coverage)}</p>
      {data.accounts.length > 0 && (
        <div className="ui-table-wrap ui-card-table">
          <table className="ui-table mgmt-table">
            <caption className="sr-only">Copertura degli estratti caricati, per conto e per mese</caption>
            <thead>
              <tr>
                <th scope="col">Conto</th>
                {MONTH_SHORT.map((month, index) => (
                  <th key={month} scope="col">
                    <abbr title={MONTH_NAMES[index]}>{month}</abbr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.accounts.map((account) => (
                <tr key={account.id}>
                  <td data-label="Conto" className="ui-cell-item">
                    <Link href={`/banca/conti/${encodeURIComponent(account.id)}`}>{account.name}</Link>
                  </td>
                  {account.coverage.map((state, index) => (
                    <td key={MONTH_SHORT[index]} data-label={MONTH_NAMES[index]}>
                      <Pill tone={COVERAGE_TONE[state]}>{COVERAGE_LABEL[state]}</Pill>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function BalanceValue({ balance, reason }: { balance: string | null; reason: keyof typeof BALANCE_REASON_TEXT | null }) {
  if (balance !== null) return <SignedAmount value={balance} />;
  return <span className="ui-cell-detail">{reason ? BALANCE_REASON_TEXT[reason] : 'non disponibile'}</span>;
}

/** Saldi a fine mese per conto e in totale; dove manca un saldo lo si dice, mai zero. */
export function BalancesTable({ data }: { data: ManagementAccountsResponse }) {
  if (data.accounts.length === 0) return <p className="card-note">Nessun conto: nessun saldo da mostrare.</p>;
  const accountRow = (account: ManagementAccount) => (
    <tr key={account.id}>
      <td data-label="Conto" className="ui-cell-item">
        {account.name}
      </td>
      {account.balances.map((cell, index) => (
        <td key={MONTH_SHORT[index]} data-label={MONTH_NAMES[index]} className="ui-num">
          {cell.balance !== null ? (
            <Link href={movementsHref(data.year, index + 1, account.id)}>
              <SignedAmount value={cell.balance} />
            </Link>
          ) : (
            <BalanceValue balance={null} reason={cell.reason} />
          )}
        </td>
      ))}
    </tr>
  );
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table mgmt-table">
        <caption className="sr-only">Saldi a fine mese per conto e totale</caption>
        <thead>
          <tr>
            <th scope="col">Conto</th>
            {MONTH_SHORT.map((month, index) => (
              <th key={month} scope="col" className="ui-num">
                <abbr title={MONTH_NAMES[index]}>{month}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{data.accounts.map(accountRow)}</tbody>
        <tfoot>
          <tr>
            <th scope="row" data-label="Conto" className="ui-cell-item">
              Totale dei conti
            </th>
            {data.totalBalances.map((cell, index) => (
              <td key={MONTH_SHORT[index]} data-label={MONTH_NAMES[index]} className="ui-num mgmt-total">
                {cell.balance !== null ? (
                  <SignedAmount value={cell.balance} />
                ) : cell.reason === 'MONTH_NOT_ENDED' ? (
                  <BalanceValue balance={null} reason={cell.reason} />
                ) : (
                  <span className="ui-cell-detail">{missingBalanceText(cell.missingAccountIds, data.accounts)}</span>
                )}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function OpenRow({ label, position, href }: { label: string; position: ManagementOpenPosition; href: string }) {
  const extra = [
    position.withoutInstallments.documents > 0 ? `${countLabel(position.withoutInstallments.documents, 'documento senza rate', 'documenti senza rate')}, contato per il totale` : null,
    position.missingDocuments > 0 ? countLabel(position.missingDocuments, 'documento non più presente escluso', 'documenti non più presenti esclusi') : null,
    ...position.otherCurrencies.map((other) => `${countLabel(other.documents, 'documento', 'documenti')} in ${other.currency} a parte`),
  ].filter((value): value is string => value !== null);
  return (
    <tr>
      <td data-label="Voce" className="ui-cell-item">
        <span className="ui-cell-stack">
          <Link href={href}>{label}</Link>
          {extra.length > 0 && <span className="ui-cell-detail">{extra.join(' · ')}</span>}
        </span>
      </td>
      <td data-label="Aperto" className="ui-num">
        <SignedAmount value={position.open} />
      </td>
      <td data-label="Scaduto" className="ui-num">
        <SignedAmount value={position.overdue} />
      </td>
      <td data-label="Documenti" className="ui-num">
        {position.documents}
      </td>
      <td data-label="Scaduti" className="ui-num">
        {position.overdueDocuments}
      </td>
    </tr>
  );
}

/** Crediti verso clienti e debiti verso fornitori aperti oggi, dalle rate di Fatture in Cloud. */
export function OpenPositionsTable({ data }: { data: ManagementAccountsResponse }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Crediti e debiti aperti al {formatDate(data.today, 'long')}</caption>
        <thead>
          <tr>
            <th scope="col">Voce</th>
            <th scope="col" className="ui-num">
              Aperto
            </th>
            <th scope="col" className="ui-num">
              Scaduto
            </th>
            <th scope="col" className="ui-num">
              Documenti
            </th>
            <th scope="col" className="ui-num">
              Scaduti
            </th>
          </tr>
        </thead>
        <tbody>
          <OpenRow label="Crediti verso clienti" position={data.open.receivables} href={openInvoicesHref('issued')} />
          <OpenRow label="Debiti verso fornitori" position={data.open.payables} href={openInvoicesHref('received')} />
        </tbody>
      </table>
    </div>
  );
}

/** Confronto con l'anno prima: stessi totali, differenza e variazione (nulla su base zero o negativa). */
export function ComparisonTable({ data }: { data: ManagementAccountsResponse }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">
          Confronto del {data.year} con il {data.comparison.previousYear}
        </caption>
        <thead>
          <tr>
            <th scope="col">Voce</th>
            <th scope="col" className="ui-num">
              {data.year}
            </th>
            <th scope="col" className="ui-num">
              {data.comparison.previousYear}
            </th>
            <th scope="col" className="ui-num">
              Differenza
            </th>
            <th scope="col" className="ui-num">
              Variazione
            </th>
          </tr>
        </thead>
        <tbody>
          {data.comparison.rows.map((row) => (
            <tr key={row.key}>
              <td data-label="Voce" className="ui-cell-item">
                {COMPARISON_LABEL[row.key]}
              </td>
              <td data-label={String(data.year)} className="ui-num">
                <SignedAmount value={row.current} />
              </td>
              <td data-label={String(data.comparison.previousYear)} className="ui-num">
                <SignedAmount value={row.previous} />
              </td>
              <td data-label="Differenza" className="ui-num">
                <SignedAmount value={row.difference} />
              </td>
              <td data-label="Variazione" className="ui-num">
                <Ratio ratio={row.change} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** «Come leggere questi numeri»: le regole del calcolo in parole. */
export function HowToReadManagement({ data }: { data: ManagementAccountsResponse }) {
  return (
    <ul className="mgmt-notes">
      <li>È un bilancio gestionale, non civilistico: serve a guardare l’andamento, non sostituisce il commercialista.</li>
      <li>Competenza: per data del documento o della spesa. I ricavi sono l’imponibile delle fatture emesse meno le note di credito; i costi l’imponibile delle fatture ricevute meno le note di credito, più le spese senza fattura.</li>
      <li>
        Le spese di banca, quelle a mano e le commissioni non hanno l’IVA separata: se ne scorpora un imponibile presunto (lordo diviso per uno più l’aliquota, arrotondato al centesimo) con l’aliquota della categoria, altrimenti il{' '}
        {rateLabel(data.presumedRates.defaultRate)} detto «presunto»; le commissioni PayPal valgono {rateLabel(data.presumedRates.feeRate)}.
      </li>
      <li>Cassa: per data contabile dei movimenti di banca e PayPal; i giroconti confermati tra i tuoi conti non sono né entrate né uscite. Ogni euro sta in una sola voce: la parte abbinata a una fattura sta negli incassi o nei pagamenti abbinati, il resto in «Altre entrate» o «Da classificare».</li>
      <li>I saldi a fine mese vengono da un estratto con i saldi che copre quel giorno; senza, il saldo non c’è e la pagina lo dice. Il totale si fa solo se tutti i conti hanno il saldo.</li>
      <li>Crediti e debiti aperti: il residuo delle rate non pagate in Fatture in Cloud al {formatDate(data.today, 'long')}; il giorno della scadenza non è scaduto. Un incasso visto in banca ma non registrato in Fatture in Cloud resta aperto qui.</li>
      <li>Solo euro: i documenti in altre valute sono contati a parte, mai convertiti.</li>
    </ul>
  );
}

const statusPills = (labels: Label[]) =>
  labels.map((item) => (
    <Pill key={item.label} tone={item.tone}>
      {item.label}
    </Pill>
  ));

/**
 * Le sei sezioni del bilancio come schede comprimibili (`CollapsibleCard`), chiuse all'apertura, con il titolo e lo stato
 * in breve nella riga chiusa (numeri dell'API come arrivano, `lib/management-accounts-labels.ts`); un'ancora `#<id>`
 * della sezione o di un elemento dentro la apre. Avvertenza, anno e CSV restano fuori, nella pagina. `idPrefix` tiene
 * distinti gli identificativi quando la pagina ne mostra più di una copia (le demo).
 */
export function ManagementSections({ data, idPrefix = '', className }: { data: ManagementAccountsResponse; idPrefix?: string; className?: string }) {
  const id = (section: keyof typeof MANAGEMENT_SECTION_IDS) => `${idPrefix}${MANAGEMENT_SECTION_IDS[section]}`;
  const card = { ...(className === undefined ? {} : { className }) };
  return (
    <>
      <CollapsibleCard id={id('competence')} title={`Competenza ${data.year}`} status={statusPills(competenceStatus(data))} {...card}>
        <p className="card-note">Ricavi e costi per data del documento o della spesa, imponibile in euro.</p>
        <CompetenceTable data={data} />
        <CompetenceNotes data={data} />
      </CollapsibleCard>
      <CollapsibleCard id={id('cash')} title={`Cassa ${data.year}`} status={statusPills(cashStatus(data))} {...card}>
        <p className="card-note">Entrate e uscite dei conti di banca e PayPal per data contabile; giroconti esclusi.</p>
        <CashTable data={data} />
        {data.cash.partiallyMatched.movements > 0 && (
          <p className="card-note">
            {data.cash.partiallyMatched.movements} movimenti abbinati in parte: la parte non abbinata sta in «Altre entrate» o «Da classificare».
          </p>
        )}
        <h3 className="fin-sub">Copertura degli estratti</h3>
        <CoverageTable data={data} />
      </CollapsibleCard>
      <CollapsibleCard id={id('balances')} title="Saldi a fine mese" status={statusPills(balancesStatus(data))} {...card}>
        <p className="card-note">Dal saldo finale di un estratto che copre il giorno, meno i movimenti successivi fino alla fine dell’estratto.</p>
        <BalancesTable data={data} />
      </CollapsibleCard>
      <CollapsibleCard id={id('open')} title={`Crediti e debiti aperti al ${formatDate(data.today, 'long')}`} status={statusPills(openPositionsStatus(data))} {...card}>
        <OpenPositionsTable data={data} />
      </CollapsibleCard>
      <CollapsibleCard id={id('comparison')} title={`Confronto con il ${data.comparison.previousYear}`} status={statusPills(comparisonStatus(data))} {...card}>
        <ComparisonTable data={data} />
      </CollapsibleCard>
      <CollapsibleCard id={id('howToRead')} title="Come leggere questi numeri" {...card}>
        <HowToReadManagement data={data} />
      </CollapsibleCard>
    </>
  );
}
