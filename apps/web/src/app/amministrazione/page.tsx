// Cruscotto dell'amministrazione: come sta l'azienda, come sta andando, dove guardare. Tutti i numeri li calcola l'API
// (`GET /finance/dashboard?year=AAAA`, codice deterministico sui dati registrati); la pagina li mostra nell'ordine delle
// tre domande, con i limiti dove servono, la base di calcolo di ogni blocco e i rimandi agli elenchi da cui vengono.
// Nessuna somma, differenza o percentuale ricavata qui: solo le proporzioni per disegnare (lib/finance-chart.ts).
import {
  FINANCE_CASH_DISCLAIMER,
  FINANCE_VAT_DISCLAIMER,
  type FinanceDashboardResponse,
  type FinanceRatio,
  INVOICE_SUMMARY_MAX_YEAR,
  INVOICE_SUMMARY_MIN_YEAR,
} from '@iconweave/contracts';
import Link from 'next/link';
import {
  AgingChart,
  AverageDays,
  CashChart,
  ChartFigure,
  ChartTable,
  ConcentrationList,
  DataQualityNotices,
  Disclaimer,
  Figures,
  FinBlock,
  FinLink,
  LinkList,
  Money,
  RatioValue,
  SignalsSection,
  TrendChart,
  TrendLegend,
  TrendTable,
  VatChart,
} from '../../components/finance';
import { DataAgeBanner } from '../../components/data-age';
import { CommissionsBlock, CommissionsKeyFigure } from '../../components/finance-commissions';
import { buttonClass, Notice, PageHeader, Pill } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { SUBSCRIPTION_PERIOD } from '../../lib/accounting-labels';
import { CfoCommentarySection } from '../../components/cfo-commentary-section';
import { apiGet } from '../../lib/api-data';
import { getConnections } from '../../lib/connection-data';
import { comparableLabel, periodText, QUARTER_STATUS, vatBalanceWord } from '../../lib/finance-labels';
import { countLabel, formatDate, formatDateTime } from '../../lib/format';
import { readFinanceYear } from '../../lib/finance-links';
import { INTERNAL_COST_HREF } from '../../lib/margin-labels';
import type { SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cruscotto · Iconweave OS' };

const BASE = '/amministrazione';

export default async function FinanceDashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const year = readFinanceYear(await searchParams);
  const [result, connections] = await Promise.all([
    apiGet<FinanceDashboardResponse>(`/finance/dashboard${year === null ? '' : `?year=${year}`}`),
    getConnections(),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={year === null ? BASE : `${BASE}?anno=${year}`} />;
  if (result.kind === 'error') {
    return (
      <WorkPage section="amministrazione" header={<PageHeader eyebrow="Amministrazione" title="Cruscotto" />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const data = result.data;
  return (
    <WorkPage section="amministrazione" header={<Header data={data} />}>
      <DataAgeBanner connections={connections} area="dashboard" />
      <SignalsSection signals={data.signals} notEvaluated={data.notEvaluated} thresholds={data.thresholds} />
      <KeyFigures data={data} />
      <TrendBlock data={data} />
      <div className="fin-pair">
        <ReceivablesBlock data={data} />
        <PayablesBlock data={data} />
      </div>
      <CommissionsBlock commissions={data.commissions} />
      <CashBlock data={data} />
      <VatBlock data={data} />
      <ConcentrationBlock data={data} />
      <RecurringBlock data={data} />
      <PipelineBlock data={data} />
      <FinBlock
        id="commento-cfo"
        title={`Commento del CFO sul ${data.year}`}
        lead="Il CFO legge i numeri di questa pagina, già calcolati dal sistema e senza nomi, e li commenta. È un dato da leggere: non decide nulla."
      >
        <CfoCommentarySection dashboard={data} />
      </FinBlock>
      <HowToRead data={data} />
    </WorkPage>
  );
}

// ——— 1. Intestazione ———

function Header({ data }: { data: FinanceDashboardResponse }) {
  const yearHref = (target: number) => `${BASE}?anno=${target}`;
  const prev = data.year - 1;
  const next = data.year + 1;
  const when = data.year === data.currentYear ? 'anno in corso' : data.year < data.currentYear ? 'anno concluso' : 'anno non ancora cominciato';
  return (
    <PageHeader
      eyebrow="Amministrazione · calcolato dai dati registrati"
      title={`Cruscotto ${data.year}`}
      meta={
        <>
          <span>
            Dati al {formatDate(data.today, 'long')} · {when}
          </span>
          <span>Calcolato il {formatDateTime(data.generatedAt)}</span>
          <Link href={INTERNAL_COST_HREF}>Costo giornaliero interno</Link>
        </>
      }
      actions={
        <nav className="fin-years" aria-label="Anno del cruscotto">
          {prev >= INVOICE_SUMMARY_MIN_YEAR && (
            <Link href={yearHref(prev)} className={buttonClass('secondary', 'sm')} aria-label={`Anno precedente: ${prev}`}>
              <span aria-hidden="true">←</span> {prev}
            </Link>
          )}
          {data.year !== data.currentYear && (
            <Link href={BASE} className={buttonClass('ghost', 'sm')}>
              Anno in corso ({data.currentYear})
            </Link>
          )}
          {next <= INVOICE_SUMMARY_MAX_YEAR && (
            <Link href={yearHref(next)} className={buttonClass('secondary', 'sm')} aria-label={`Anno successivo: ${next}`}>
              {next} <span aria-hidden="true">→</span>
            </Link>
          )}
        </nav>
      }
    />
  );
}

// ——— 3. Numeri principali ———

function KeyFigures({ data }: { data: FinanceDashboardResponse }) {
  const { trend, receivables, cashOutlook } = data;
  const comparable = trend.comparable;
  const period = comparable.future ? null : comparableLabel(trend.current.year, comparable.throughMonth);
  const previousPeriod = comparable.future ? null : comparableLabel(trend.previous.year, comparable.throughMonth);
  const cash30 = cashOutlook.windows.find((window) => window.days === 30) ?? cashOutlook.windows[0];
  const unreliable = receivables.dataQuality.length > 0;
  return (
    <section className="fin-keys" aria-label="Numeri principali">
      <article className="fin-key">
        <h2 className="fin-key-label">Ricavi {period ?? data.year}</h2>
        <p className="fin-key-value">{comparable.future ? <span className="fin-missing">anno non ancora cominciato</span> : <Money amount={comparable.current.revenue} />}</p>
        <ChangeLine ratio={comparable.change.revenue} against={previousPeriod} />
        <p className="fin-key-link">
          <FinLink link={trend.links.revenue}>Fatture emesse</FinLink>
        </p>
      </article>
      <article className="fin-key">
        <h2 className="fin-key-label">Margine da fatture {period ?? data.year}</h2>
        <p className="fin-key-value">{comparable.future ? <span className="fin-missing">anno non ancora cominciato</span> : <Money amount={comparable.current.margin} />}</p>
        <ChangeLine ratio={comparable.change.margin} against={previousPeriod} />
        <p className="fin-key-note">Ricavi meno costi delle sole fatture: niente personale, imposte né banca. Non è un utile.</p>
      </article>
      <article className="fin-key">
        <h2 className="fin-key-label">Da incassare</h2>
        <p className="fin-key-value">
          <Money amount={receivables.open} />
        </p>
        <p className="fin-key-detail">
          di cui scaduto <Money amount={receivables.overdue} /> (<RatioValue ratio={receivables.overdueShare} />)
        </p>
        {unreliable && (
          <p className="fin-key-warn">
            <Pill tone="orange">Dati non affidabili</Pill> incassi non registrati
          </p>
        )}
        <p className="fin-key-link">
          <FinLink link={receivables.links.overdue}>Incassi scaduti</FinLink>
        </p>
      </article>
      <article className="fin-key">
        <h2 className="fin-key-label">Saldo atteso{cash30 ? ` a ${cash30.days} giorni` : ''}</h2>
        <p className="fin-key-value">{cash30 ? <Money amount={cash30.balance} /> : <span className="fin-missing">nessun dato</span>}</p>
        {cash30 && (
          <p className="fin-key-detail">
            entrate <Money amount={cash30.inflows} /> · uscite <Money amount={cash30.outflows.total} />
          </p>
        )}
        <p className="fin-key-note">Non è un saldo di banca: rate, F24 e provvigioni registrati.</p>
      </article>
      <CommissionsKeyFigure commissions={data.commissions} />
    </section>
  );
}

/** Variazione sull'anno prima: il numero con il periodo di confronto, oppure il motivo per cui manca. */
function ChangeLine({ ratio, against }: { ratio: FinanceRatio; against: string | null }) {
  return (
    <p className="fin-key-detail">
      {ratio.value === null ? (
        <>
          Variazione: <RatioValue ratio={ratio} kind="change" />
        </>
      ) : (
        <>
          <RatioValue ratio={ratio} kind="change" />
          {against !== null && <> rispetto a {against}</>}
        </>
      )}
    </p>
  );
}

// ——— 4. Andamento ———

function TrendBlock({ data }: { data: FinanceDashboardResponse }) {
  const { trend } = data;
  const c = trend.comparable;
  const noDocuments = trend.current.total.issuedDocuments === 0 && trend.current.total.receivedDocuments === 0;
  return (
    <FinBlock id="andamento" title="Andamento" lead={`Ricavi e costi da fatture, mese per mese, ${trend.current.year} contro ${trend.previous.year}.`} basis={trend.basis} noun="documents">
      <ChartFigure
        title={`Ricavi e costi per mese, ${trend.current.year}`}
        description={
          noDocuments
            ? `Nessun documento registrato nel ${trend.current.year}: le barre sono vuote.`
            : `Per ogni mese la barra piena sono i ricavi, quella a righe i costi; il tratteggio è lo stesso mese del ${trend.previous.year}. Sotto la linea dello zero i mesi in cui le note di credito superano le fatture.`
        }
        legend={<TrendLegend year={trend.current.year} previousYear={trend.previous.year} />}
        chart={<TrendChart trend={trend} />}
        table={<TrendTable trend={trend} />}
      />
      <Figures
        label="Totali dell'anno"
        items={[
          {
            label: `Ricavi ${trend.current.year}`,
            value: <Money amount={trend.current.total.revenue} />,
            detail: countLabel(trend.current.total.issuedDocuments, 'documento emesso', 'documenti emessi'),
          },
          {
            label: `Costi ${trend.current.year}`,
            value: <Money amount={trend.current.total.costs} />,
            detail: countLabel(trend.current.total.receivedDocuments, 'documento ricevuto', 'documenti ricevuti'),
          },
          { label: `Margine da fatture ${trend.current.year}`, value: <Money amount={trend.current.total.margin} />, detail: 'Solo fatture: non è un utile di bilancio' },
          {
            label: `Ricavi ${trend.previous.year}`,
            value: <Money amount={trend.previous.total.revenue} />,
            detail: countLabel(trend.previous.total.issuedDocuments, 'documento emesso', 'documenti emessi'),
          },
          {
            label: `Costi ${trend.previous.year}`,
            value: <Money amount={trend.previous.total.costs} />,
            detail: countLabel(trend.previous.total.receivedDocuments, 'documento ricevuto', 'documenti ricevuti'),
          },
          { label: `Margine da fatture ${trend.previous.year}`, value: <Money amount={trend.previous.total.margin} /> },
        ]}
      />
      <div className="fin-compare">
        <h3 className="fin-sub">Confronto alla pari</h3>
        {c.future ? (
          <p className="fin-muted">L&apos;anno scelto non è ancora cominciato: nessun periodo da confrontare.</p>
        ) : (
          <>
            <p className="fin-muted">
              {comparableLabel(trend.current.year, c.throughMonth)} ({periodText(c.period)}) contro {comparableLabel(trend.previous.year, c.throughMonth)} (
              {periodText(c.previousPeriod)}){c.partial ? ': l’anno è in corso, si confrontano gli stessi mesi.' : '.'}
            </p>
            <Figures
              items={[
                { label: 'Ricavi', value: <Money amount={c.current.revenue} />, detail: <>prima <Money amount={c.previous.revenue} /> · <RatioValue ratio={c.change.revenue} kind="change" /></> },
                { label: 'Costi', value: <Money amount={c.current.costs} />, detail: <>prima <Money amount={c.previous.costs} /> · <RatioValue ratio={c.change.costs} kind="change" /></> },
                { label: 'Margine da fatture', value: <Money amount={c.current.margin} />, detail: <>prima <Money amount={c.previous.margin} /> · <RatioValue ratio={c.change.margin} kind="change" /></> },
              ]}
            />
          </>
        )}
      </div>
      <LinkList
        label="Elenchi dell'andamento"
        links={[
          { link: trend.links.revenue, text: `Fatture emesse del ${trend.current.year}` },
          { link: trend.links.costs, text: `Fatture ricevute del ${trend.current.year}` },
        ]}
      />
      <p className="card-note">
        Nella pagina Fatture l&apos;imponibile del periodo è nella riga di totale (colonna «Imponibile (I.V.A.)»); la fascia dei mesi
        mostra invece i totali lordi, IVA compresa.
      </p>
    </FinBlock>
  );
}

// ——— 5. Crediti e debiti ———

function ReceivablesBlock({ data }: { data: FinanceDashboardResponse }) {
  const r = data.receivables;
  return (
    <FinBlock id="crediti" title="Crediti" lead="Rate delle fatture emesse ancora da incassare." basis={r.basis} noun="installments">
      <DataQualityNotices items={r.dataQuality} />
      <Figures
        items={[
          { label: 'Da incassare', value: <Money amount={r.open} />, detail: countLabel(r.installments, 'rata', 'rate') },
          {
            label: 'Scaduto',
            value: <Money amount={r.overdue} />,
            detail: (
              <>
                {countLabel(r.overdueInstallments, 'rata', 'rate')} · <RatioValue ratio={r.overdueShare} /> del da incassare
              </>
            ),
          },
          {
            label: 'Non scaduto',
            value: <Money amount={r.notOverdue} />,
            detail: r.undated.installments > 0 ? <>di cui senza scadenza <Money amount={r.undated.amount} /> ({countLabel(r.undated.installments, 'rata', 'rate')})</> : undefined,
          },
          {
            label: 'Tempo medio di incasso',
            value: <AverageDays current={r.collectionDays.current} previous={r.collectionDays.previous} changeDays={r.collectionDays.changeDays} />,
          },
        ]}
      />
      <AgingChart aging={r} label="crediti" />
      <h3 className="fin-sub">Clienti con più scaduto</h3>
      {r.topOverdueClients.length === 0 ? (
        <p className="fin-muted">Nessun cliente con rate scadute.</p>
      ) : (
        <ol className="fin-rank">
          {r.topOverdueClients.map((client) => (
            <li key={client.clientId}>
              <FinLink link={client.link}>
                {client.name}
              </FinLink>
              <span className="fin-rank-facts">
                <Money amount={client.overdue} /> · {countLabel(client.installments, 'rata', 'rate')} · la più vecchia dal {formatDate(client.oldestDueDate)}
              </span>
            </li>
          ))}
        </ol>
      )}
      <LinkList label="Elenchi dei crediti" links={[{ link: r.links.open }, { link: r.links.overdue }]} />
    </FinBlock>
  );
}

function PayablesBlock({ data }: { data: FinanceDashboardResponse }) {
  const p = data.payables;
  return (
    <FinBlock id="debiti" title="Debiti" lead="Rate delle fatture ricevute ancora da pagare." basis={p.basis} noun="installments">
      <DataQualityNotices items={p.dataQuality} />
      <Figures
        items={[
          { label: 'Da pagare', value: <Money amount={p.open} />, detail: countLabel(p.installments, 'rata', 'rate') },
          {
            label: 'Scaduto',
            value: <Money amount={p.overdue} />,
            detail: (
              <>
                {countLabel(p.overdueInstallments, 'rata', 'rate')} · <RatioValue ratio={p.overdueShare} /> del da pagare
              </>
            ),
          },
          {
            label: `In scadenza entro ${p.dueSoon.days} giorni`,
            value: <Money amount={p.dueSoon.amount} />,
            detail: `${countLabel(p.dueSoon.installments, 'rata', 'rate')} · ${periodText(p.dueSoon.period)}`,
          },
          {
            label: 'Tempo medio di pagamento',
            value: <AverageDays current={p.paymentDays.current} previous={p.paymentDays.previous} changeDays={p.paymentDays.changeDays} />,
          },
        ]}
      />
      <AgingChart aging={p} label="debiti" />
      <h3 className="fin-sub">Fornitori con più da pagare</h3>
      {p.topSuppliers.length === 0 ? (
        <p className="fin-muted">Nessun fornitore con rate da pagare.</p>
      ) : (
        <ol className="fin-rank">
          {p.topSuppliers.map((supplier) => (
            <li key={supplier.supplierId}>
              <FinLink link={supplier.link}>
                {supplier.name}
              </FinLink>
              <span className="fin-rank-facts">
                <Money amount={supplier.open} /> · scaduto <Money amount={supplier.overdue} /> · {countLabel(supplier.installments, 'rata', 'rate')}
                {supplier.oldestDueDate !== null ? ` · prima scadenza ${formatDate(supplier.oldestDueDate)}` : ' · senza scadenza'}
              </span>
            </li>
          ))}
        </ol>
      )}
      <LinkList label="Elenchi dei debiti" links={[{ link: p.links.open }, { link: p.links.overdue }]} />
    </FinBlock>
  );
}

// ——— 6. Cassa attesa ———

function CashBlock({ data }: { data: FinanceDashboardResponse }) {
  const cash = data.cashOutlook;
  const already = cash.alreadyOverdue;
  return (
    <FinBlock id="cassa" title="Cassa attesa" lead="Entrate e uscite che scadono nei prossimi giorni, da oggi compreso." basis={cash.basis} noun="records">
      <Disclaimer>{cash.disclaimer || FINANCE_CASH_DISCLAIMER}</Disclaimer>
      <DataQualityNotices items={cash.dataQuality} />
      <ChartFigure
        title="Entrate e uscite attese per finestra"
        description="Finestre cumulative da oggi: ogni finestra comprende le precedenti. Barra piena le entrate, a righe le uscite; sotto, il saldo della finestra."
        chart={<CashChart cash={cash} />}
        table={
          <ChartTable caption="Cassa attesa per finestra">
            <thead>
              <tr>
                <th scope="col">Finestra</th>
                <th scope="col" className="ui-num">Entrate</th>
                <th scope="col" className="ui-num">Rate fornitori</th>
                <th scope="col" className="ui-num">F24</th>
                <th scope="col" className="ui-num">Provvigioni</th>
                <th scope="col" className="ui-num">Uscite</th>
                <th scope="col" className="ui-num">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {cash.windows.map((window) => (
                <tr key={window.days}>
                  <th scope="row" className="ui-cell-primary">
                    Entro {window.days} giorni <span className="fin-muted">({periodText(window.period)})</span>
                  </th>
                  <td data-label="Entrate" className="ui-num">
                    <Money amount={window.inflows} /> <span className="fin-muted">· {countLabel(window.inflowInstallments, 'rata', 'rate')}</span>
                  </td>
                  <td data-label="Rate fornitori" className="ui-num">
                    <Money amount={window.outflows.supplierInstallments} /> <span className="fin-muted">· {countLabel(window.outflowInstallments, 'rata', 'rate')}</span>
                  </td>
                  <td data-label="F24" className="ui-num">
                    <Money amount={window.outflows.taxPayments} /> <span className="fin-muted">· {countLabel(window.taxPaymentCount, 'F24', 'F24')}</span>
                  </td>
                  <td data-label="Provvigioni" className="ui-num">
                    <Money amount={window.outflows.commissions} />
                  </td>
                  <td data-label="Uscite" className="ui-num">
                    <Money amount={window.outflows.total} />
                  </td>
                  <td data-label="Saldo" className="ui-num">
                    <Money amount={window.balance} />
                  </td>
                </tr>
              ))}
            </tbody>
          </ChartTable>
        }
      />
      <h3 className="fin-sub">Fuori dalle finestre</h3>
      <Figures
        items={[
          {
            label: 'Già scaduto da incassare',
            value: <Money amount={already.receivables} />,
            detail: countLabel(already.receivableInstallments, 'rata', 'rate'),
          },
          {
            label: 'Già scaduto da pagare',
            value: <Money amount={already.payables} />,
            detail: countLabel(already.payableInstallments, 'rata', 'rate'),
          },
          {
            label: 'F24 scaduti non pagati',
            value: <Money amount={already.taxPayments} />,
            detail: `${countLabel(already.taxPaymentCount, 'F24', 'F24')} (anche senza importo)`,
          },
          {
            label: 'Provvigioni liquidabili non pagate',
            value: <Money amount={cash.commissionsPayable.amount} />,
            detail: (
              <>
                {countLabel(cash.commissionsPayable.rows, 'riga', 'righe')}, contate in ogni finestra · <FinLink link={cash.commissionsPayable.link} />
              </>
            ),
          },
          {
            label: 'F24 da compilare',
            value: countLabel(cash.taxPaymentsToComplete.count, 'F24', 'F24'),
            detail: (
              <>
                senza importo o scadenza: non sommati · <FinLink link={cash.taxPaymentsToComplete.link} />
              </>
            ),
          },
        ]}
      />
      <LinkList
        label="Elenchi della cassa attesa"
        links={[
          { link: cash.links.deadlines },
          { link: cash.links.taxPayments },
        ]}
      />
    </FinBlock>
  );
}

// ——— 7. IVA ———

function VatBlock({ data }: { data: FinanceDashboardResponse }) {
  const vat = data.vatEstimate;
  return (
    <FinBlock id="iva" title={`IVA ${vat.year}, stima per trimestre`} lead="IVA delle fatture emesse e di quelle ricevute, per data del documento." basis={vat.basis} noun="documents">
      <Disclaimer>{vat.disclaimer || FINANCE_VAT_DISCLAIMER}</Disclaimer>
      <ChartFigure
        title="IVA emessa e ricevuta per trimestre"
        description="Barra piena l'IVA delle emesse, a righe quella delle ricevute; il saldo è a debito se positivo, a credito se negativo, secondo la stima."
        chart={<VatChart vat={vat} />}
        table={
          <ChartTable caption={`Stima dell'IVA per trimestre, ${vat.year}`}>
            <thead>
              <tr>
                <th scope="col">Trimestre</th>
                <th scope="col">Stato</th>
                <th scope="col" className="ui-num">IVA emesse</th>
                <th scope="col" className="ui-num">IVA ricevute</th>
                <th scope="col" className="ui-num">Saldo stimato</th>
              </tr>
            </thead>
            <tbody>
              {vat.quarters.map((quarter) => (
                <tr key={quarter.quarter}>
                  <th scope="row" className="ui-cell-primary">
                    {quarter.quarter}° trimestre <span className="fin-muted">({periodText(quarter.period)})</span>
                  </th>
                  <td data-label="Stato">{QUARTER_STATUS[quarter.status].label}</td>
                  <td data-label="IVA emesse" className="ui-num">
                    <Money amount={quarter.issuedVat} tone="plain" /> <span className="fin-muted">· {countLabel(quarter.issuedDocuments, 'documento', 'documenti')}</span>
                  </td>
                  <td data-label="IVA ricevute" className="ui-num">
                    <Money amount={quarter.receivedVat} tone="plain" /> <span className="fin-muted">· {countLabel(quarter.receivedDocuments, 'documento', 'documenti')}</span>
                  </td>
                  <td data-label="Saldo stimato" className="ui-num">
                    <Money amount={quarter.balance} tone="plain" /> {vatBalanceWord(quarter.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="ui-table-total">
                <th scope="row" colSpan={2} className="ui-cell-primary">
                  Tutto l&apos;anno
                </th>
                <td data-label="IVA emesse" className="ui-num">
                  <Money amount={vat.total.issuedVat} tone="plain" />
                </td>
                <td data-label="IVA ricevute" className="ui-num">
                  <Money amount={vat.total.receivedVat} tone="plain" />
                </td>
                <td data-label="Saldo stimato" className="ui-num">
                  <Money amount={vat.total.balance} tone="plain" /> {vatBalanceWord(vat.total.balance)}
                </td>
              </tr>
            </tfoot>
          </ChartTable>
        }
      />
      <p className="fin-total-line">
        Tutto l&apos;anno: emesse <Money amount={vat.total.issuedVat} tone="plain" /> · ricevute <Money amount={vat.total.receivedVat} tone="plain" /> · saldo stimato{' '}
        <strong>
          <Money amount={vat.total.balance} tone="plain" />
        </strong>{' '}
        {vatBalanceWord(vat.total.balance)}
      </p>
    </FinBlock>
  );
}

// ——— 8. Concentrazione ———

function ConcentrationBlock({ data }: { data: FinanceDashboardResponse }) {
  const conc = data.concentration;
  const table = (side: typeof conc.clients, who: string) => (
    <ChartTable caption={`Primi ${who} del ${conc.year}`}>
      <thead>
        <tr>
          <th scope="col">Nome</th>
          <th scope="col" className="ui-num">Importo</th>
          <th scope="col" className="ui-num">Quota</th>
          <th scope="col" className="ui-num">Cumulata</th>
          <th scope="col" className="ui-num">Documenti</th>
        </tr>
      </thead>
      <tbody>
        {side.top.map((item) => (
          <tr key={item.id}>
            <th scope="row" className="ui-cell-primary">
              {item.name}
            </th>
            <td data-label="Importo" className="ui-num">
              <Money amount={item.amount} />
            </td>
            <td data-label="Quota" className="ui-num">
              <RatioValue ratio={item.share} />
            </td>
            <td data-label="Cumulata" className="ui-num">
              <RatioValue ratio={item.cumulativeShare} />
            </td>
            <td data-label="Documenti" className="ui-num">
              {item.documents}
            </td>
          </tr>
        ))}
      </tbody>
    </ChartTable>
  );
  return (
    <FinBlock id="concentrazione" title={`Concentrazione ${conc.year}`} lead="Quanto dipendono ricavi e costi dai primi clienti e fornitori." basis={conc.basis} noun="documents">
      <div className="fin-pair fin-pair-inner">
        <ChartFigure
          title="Primi clienti per ricavi"
          description={
            <>
              Ricavi dell&apos;anno <Money amount={conc.clients.total} /> da {countLabel(conc.clients.counterparties, 'cliente', 'clienti')}. Barra: quota sul totale;
              tratteggio verticale: quota cumulata.
            </>
          }
          chart={<ConcentrationList side={conc.clients} kind="clients" />}
          table={conc.clients.top.length > 0 ? table(conc.clients, 'clienti') : null}
        />
        <ChartFigure
          title="Primi fornitori per costi"
          description={
            <>
              Costi dell&apos;anno <Money amount={conc.suppliers.total} /> da {countLabel(conc.suppliers.counterparties, 'fornitore', 'fornitori')}. Barra: quota sul
              totale; tratteggio verticale: quota cumulata.
            </>
          }
          chart={<ConcentrationList side={conc.suppliers} kind="suppliers" />}
          table={conc.suppliers.top.length > 0 ? table(conc.suppliers, 'fornitori') : null}
        />
      </div>
    </FinBlock>
  );
}

// ——— 9. Ricorrente ———

function RecurringBlock({ data }: { data: FinanceDashboardResponse }) {
  const rec = data.recurring;
  const side = (title: string, s: typeof rec.sold, who: 'venduti' | 'acquistati') => (
    <div className="fin-side">
      <h3 className="fin-sub">{title}</h3>
      <Figures
        items={[
          { label: 'Al mese', value: <Money amount={s.monthly} />, detail: `${countLabel(s.active, `abbonamento attivo`, `abbonamenti attivi`)} ${who}` },
          { label: "All'anno", value: <Money amount={s.annual} /> },
          { label: 'Sospesi', value: countLabel(s.suspended, 'abbonamento', 'abbonamenti'), detail: 'fuori dagli importi' },
        ]}
      />
      {s.byPeriod.length > 0 && (
        <div className="ui-table-wrap">
          <table className="ui-table fin-compact">
            <caption className="sr-only">Abbonamenti {who} attivi per periodicità</caption>
            <thead>
              <tr>
                <th scope="col">Periodicità</th>
                <th scope="col" className="ui-num">Numero</th>
                <th scope="col" className="ui-num">Per periodo</th>
                <th scope="col" className="ui-num">All&apos;anno</th>
              </tr>
            </thead>
            <tbody>
              {s.byPeriod.map((row) => (
                <tr key={row.period}>
                  <th scope="row" className="ui-cell-primary">
                    {SUBSCRIPTION_PERIOD[row.period]}
                  </th>
                  <td data-label="Numero" className="ui-num">
                    {row.count}
                  </td>
                  <td data-label="Per periodo" className="ui-num">
                    <Money amount={row.periodAmount} />
                  </td>
                  <td data-label="All'anno" className="ui-num">
                    <Money amount={row.annual} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fin-key-link">
        <FinLink link={s.link} />
      </p>
    </div>
  );
  return (
    <FinBlock id="ricorrente" title="Ricorrente" lead="Abbonamenti attivi in euro, riportati al mese e all'anno." basis={rec.basis} noun="subscriptions">
      <div className="fin-pair fin-pair-inner">
        {side('Ricavo ricorrente (venduti)', rec.sold, 'venduti')}
        {side('Costo ricorrente (acquistati)', rec.purchased, 'acquistati')}
      </div>
      <p className="fin-total-line">
        Differenza venduti meno acquistati: <Money amount={rec.difference.monthly} /> al mese · <Money amount={rec.difference.annual} /> all&apos;anno
      </p>
      <h3 className="fin-sub">Rinnovi in arrivo</h3>
      <div className="ui-table-wrap">
        <table className="ui-table fin-compact">
          <caption className="sr-only">Rinnovi di abbonamenti attivi in arrivo</caption>
          <thead>
            <tr>
              <th scope="col">Finestra</th>
              <th scope="col" className="ui-num">Venduti</th>
              <th scope="col" className="ui-num">Acquistati</th>
            </tr>
          </thead>
          <tbody>
            {rec.renewals.map((window) => (
              <tr key={window.days}>
                <th scope="row" className="ui-cell-primary">
                  Entro {window.days} giorni <span className="fin-muted">({periodText(window.period)})</span>
                </th>
                <td data-label="Venduti" className="ui-num">
                  {countLabel(window.sold.count, 'rinnovo', 'rinnovi')} · <Money amount={window.sold.amount} />
                </td>
                <td data-label="Acquistati" className="ui-num">
                  {countLabel(window.purchased.count, 'rinnovo', 'rinnovi')} · <Money amount={window.purchased.amount} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="card-note">Importo di un rinnovo: l&apos;importo del periodo dell&apos;abbonamento.</p>
    </FinBlock>
  );
}

// ——— 10. Vendite in arrivo ———

function PipelineBlock({ data }: { data: FinanceDashboardResponse }) {
  const pipe = data.pipeline;
  return (
    <FinBlock id="vendite" title="Vendite in arrivo" lead="Trattative aperte, trattative chiuse negli ultimi 12 mesi e lead da qualificare." basis={pipe.basis} noun="opportunities">
      <Figures
        items={[
          {
            label: 'Trattative aperte',
            value: <Money amount={pipe.open.value} />,
            detail: (
              <>
                valore stimato di {countLabel(pipe.open.count, 'trattativa', 'trattative')}
                {pipe.open.withoutValue > 0 && <>, di cui {countLabel(pipe.open.withoutValue, 'senza valore', 'senza valore')}</>} · <FinLink link={pipe.open.link} />
              </>
            ),
          },
          {
            label: 'Vinte',
            value: <Money amount={pipe.closed.won.value} />,
            detail: (
              <>
                {countLabel(pipe.closed.won.count, 'trattativa', 'trattative')} · <FinLink link={pipe.closed.links.won} />
              </>
            ),
          },
          {
            label: 'Perse',
            value: <Money amount={pipe.closed.lost.value} />,
            detail: (
              <>
                {countLabel(pipe.closed.lost.count, 'trattativa', 'trattative')} · <FinLink link={pipe.closed.links.lost} />
              </>
            ),
          },
          {
            label: 'Quota di vinte',
            value: <RatioValue ratio={pipe.closed.winRate} />,
            detail: `per numero, sulle chiuse ${periodText(pipe.closed.period)}`,
          },
          {
            label: 'Lead da qualificare',
            value: countLabel(pipe.leadsToQualify.count, 'lead', 'lead'),
            detail: (
              <>
                {pipe.leadsToQualify.new} nuovi, {pipe.leadsToQualify.qualifying} in qualifica · <FinLink link={pipe.leadsToQualify.link} />
              </>
            ),
          },
        ]}
      />
    </FinBlock>
  );
}

// ——— 11. Come leggere ———

function HowToRead({ data }: { data: FinanceDashboardResponse }) {
  return (
    <FinBlock id="come-leggere" title="Come leggere questi numeri">
      <ul className="fin-howto">
        <li>
          Tutti i numeri li calcola il sistema con regole fisse sui dati registrati (fatture e rate lette da Fatture in Cloud,
          F24, abbonamenti, provvigioni, trattative): nessun modello AI, nessuna stima inventata.
        </li>
        <li>
          Le provvigioni sono le stesse della pagina Provvigioni: da pagare solo ciò che è liquidabile; il maturato non ancora
          pagabile e le somme da restituire restano voci separate, e il sistema non paga.
        </li>
        <li>
          Importi in euro, sull&apos;imponibile e non sul lordo; le note di credito si sottraggono. I documenti in altre valute si
          contano a parte, senza conversioni (in «Cosa conta» di ogni blocco).
        </li>
        <li>
          «Oggi» è il {formatDate(data.today, 'long')} a Roma: scaduto, finestre e trimestri si contano da lì.
        </li>
        <li>
          Il margine delle trattative (giornate stimate dal CTO per il <Link href={INTERNAL_COST_HREF}>costo giornaliero interno</Link> che
          dichiari tu) si calcola nella scheda di ogni trattativa, alla lettura, e non entra in questi numeri.
        </li>
        <li>
          Un numero che i dati non permettono di calcolare si dice con il motivo (per esempio «dati insufficienti»), mai con
          uno zero.
        </li>
        <li>
          Il margine è «da fatture»: non comprende personale, imposte e banca. La cassa attesa non è un saldo di banca.
          L&apos;IVA è una stima, non la liquidazione.
        </li>
        <li>
          Le soglie dei segnali sono valori proposti, da confermare. Il cruscotto legge, non sostituisce la contabilità: le
          decisioni restano tue.
        </li>
        <li>
          Ogni numero con un rimando porta all&apos;elenco da cui viene. Dove l&apos;elenco non sa applicare lo stesso filtro, il rimando
          lo dice.
        </li>
      </ul>
    </FinBlock>
  );
}
