// Pezzi del cruscotto dell'amministrazione: importi, valori mancanti, rimandi, «Cosa conta», avvisi sulla qualità dei
// dati, segnali e grafici disegnati a mano in HTML e CSS (nessuna libreria). Mostrano i valori dell'API così come
// arrivano: l'unico calcolo è la proporzione per disegnare (lib/finance-chart.ts). Ogni grafico ha titolo, descrizione
// e gli stessi numeri in una tabella; il grafico è nascosto ai lettori di schermo, che leggono la tabella. I testi
// dell'API sono testo semplice (React li scrive come testo, mai come markup).
import type {
  FinanceAging,
  FinanceBasis,
  FinanceCashOutlook,
  FinanceConcentrationSide,
  FinanceDataQuality,
  FinanceLink,
  FinanceNotEvaluated,
  FinanceRatio,
  FinanceSignal,
  FinanceThresholds,
  FinanceTrend,
  FinanceVatEstimate,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { cssRatio, percentRatio, positiveRatios, segmentRatios, signedScale } from '../lib/finance-chart';
import { financeHref, hrefCaveat } from '../lib/finance-links';
import {
  averageDaysText,
  type CountedNoun,
  countedText,
  exclusionText,
  formatDaysChange,
  formatEuro,
  linkLabel,
  MONTH_LONG,
  MONTH_SHORT,
  periodText,
  QUARTER_STATUS,
  ratioText,
  REASON_SHORT,
  reasonExplanation,
  SEVERITY,
  SIGNAL_NOTE,
  SIGNAL_TITLE,
  signalMeasureLine,
  thresholdRows,
  vatBalanceWord,
} from '../lib/finance-labels';
import { countLabel, formatDate } from '../lib/format';
import { DocumentAmount } from './amount';
import { AlertIcon, AttentionIcon } from './icons';
import { Pill } from './ui';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');
const ratioStyle = (ratio: number, name = '--r'): CSSProperties => ({ [name]: cssRatio(ratio) }) as CSSProperties;

// ——— Valori ———

/** Importo in euro con il segno; negativo con il meno tipografico e il rosso (`signed`), oppure solo con il meno. */
export function Money({ amount, tone = 'signed' }: { amount: string; tone?: 'signed' | 'plain' }) {
  if (tone === 'plain') return <>{formatEuro(amount)}</>;
  return <DocumentAmount amount={amount} currency="EUR" />;
}

/** Quota o variazione; un valore mancante si dice con il motivo, mai con uno zero. */
export function RatioValue({ ratio, kind = 'share' }: { ratio: FinanceRatio; kind?: 'share' | 'change' }) {
  const shown = ratioText(ratio, kind);
  return shown.missing ? <span className="fin-missing">{shown.text}</span> : <>{shown.text}</>;
}

/** Rimando a un elenco: il numero porta all'elenco da cui viene; se l'elenco non lo ritrova esattamente, lo dice. */
export function FinLink({ link, name, children }: { link: FinanceLink; name?: string; children?: ReactNode }) {
  const target = financeHref(link, name === undefined ? {} : { name });
  const caveat = hrefCaveat(target);
  return (
    <>
      <Link href={target.href} className="fin-link">
        {children ?? linkLabel(link)}
      </Link>
      {caveat !== null && (
        <span className="fin-caveat" title={caveat}>
          {' '}
          <span aria-hidden="true">(elenco non filtrato esattamente)</span>
          <span className="sr-only">{caveat}</span>
        </span>
      )}
    </>
  );
}

/** Elenco dei rimandi di un blocco o di un segnale. */
export function LinkList({ links, label }: { links: ReadonlyArray<{ link: FinanceLink; text?: string }>; label: string }) {
  if (links.length === 0) return null;
  return (
    <ul className="fin-links" aria-label={label}>
      {links.map((item, index) => (
        <li key={`${item.link.list}-${index}`}>
          <FinLink link={item.link}>{item.text}</FinLink>
        </li>
      ))}
    </ul>
  );
}

// ——— Struttura dei blocchi ———

/** Blocco del cruscotto: scheda con titolo, sottotitolo, contenuto e in fondo «Cosa conta». */
export function FinBlock({
  id,
  title,
  lead,
  basis,
  noun,
  className,
  children,
}: {
  id: string;
  title: string;
  lead?: ReactNode;
  basis?: FinanceBasis;
  noun?: CountedNoun;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cx('ui-card', 'fin-block', className)} aria-labelledby={`${id}-titolo`} id={id}>
      <header className="fin-block-head">
        <h2 className="ui-card-title" id={`${id}-titolo`}>
          {title}
        </h2>
        {lead !== undefined && <p className="fin-block-lead">{lead}</p>}
      </header>
      {children}
      {basis !== undefined && <BasisDetails basis={basis} noun={noun ?? 'records'} />}
    </section>
  );
}

/** «Cosa conta»: base di calcolo dell'API, quanti record e gli esclusi in parole. Richiudibile. */
export function BasisDetails({ basis, noun }: { basis: FinanceBasis; noun: CountedNoun }) {
  return (
    <details className="fin-basis">
      <summary>Cosa conta</summary>
      <p>{basis.text}</p>
      <p>{countedText(basis.counted, basis.missingDocuments, noun)}</p>
      {basis.excluded.length > 0 ? (
        <>
          <p>Esclusi:</p>
          <ul>
            {basis.excluded.map((item) => (
              <li key={`${item.code}-${item.currency ?? ''}`}>{exclusionText(item)}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>Nessun record escluso.</p>
      )}
    </details>
  );
}

/** Avvisi sulla qualità dei dati in testa al blocco: i numeri ci sono, ma non sono affidabili. */
export function DataQualityNotices({ items }: { items: readonly FinanceDataQuality[] }) {
  if (items.length === 0) return null;
  return (
    <div className="fin-quality" role="note">
      {items.map((item, index) => (
        <p key={`${item.code}-${index}`}>
          <AttentionIcon size={16} />
          <span>
            <strong>Dati non affidabili.</strong> {item.message}{' '}
            {item.code === 'PAYMENTS_NOT_RECORDED' && 'Registra gli incassi e i pagamenti in Fatture in Cloud, poi importa di nuovo.'}
          </span>
        </p>
      ))}
    </div>
  );
}

/** Avvertenza obbligatoria accanto ai numeri (cassa attesa, IVA). */
export function Disclaimer({ children }: { children: ReactNode }) {
  return <p className="fin-disclaimer">{children}</p>;
}

/** Coppie «etichetta: valore» dei numeri di un blocco. */
export function Figures({ items, label }: { items: ReadonlyArray<{ label: string; value: ReactNode; detail?: ReactNode }>; label?: string }) {
  return (
    <dl className="fin-figures" aria-label={label}>
      {items.map((item) => (
        <div key={item.label} className="fin-figure">
          <dt>{item.label}</dt>
          <dd>
            <span className="fin-figure-value">{item.value}</span>
            {item.detail !== undefined && <span className="fin-figure-detail">{item.detail}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Tabella dei numeri di un grafico, richiudibile. */
export function ChartTable({ caption, children, open = false }: { caption: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="fin-table" open={open}>
      <summary>Numeri in tabella</summary>
      <div className="ui-table-wrap">
        <table className="ui-table">
          <caption className="sr-only">{caption}</caption>
          {children}
        </table>
      </div>
    </details>
  );
}

/** Figura di un grafico: titolo e descrizione in parole, poi il disegno (nascosto ai lettori di schermo), poi la tabella. */
export function ChartFigure({ title, description, legend, chart, table }: { title: string; description: ReactNode; legend?: ReactNode; chart: ReactNode; table: ReactNode }) {
  return (
    <figure className="fin-chart">
      <figcaption>
        <span className="fin-chart-title">{title}</span>
        <span className="fin-chart-desc">{description}</span>
      </figcaption>
      {legend}
      <div aria-hidden="true">{chart}</div>
      {table}
    </figure>
  );
}

// ——— Segnali ———

function SeverityPill({ severity }: { severity: FinanceSignal['severity'] }) {
  const info = SEVERITY[severity];
  return (
    <Pill tone={info.tone}>
      {severity === 'warning' ? <AlertIcon size={14} /> : <AttentionIcon size={14} />}
      {info.label}
    </Pill>
  );
}

/** Un segnale: titolo, messaggio dell'API, misurato e soglia affiancati, gravità in parole, periodo e rimandi. */
export function SignalCard({ signal }: { signal: FinanceSignal }) {
  const line = signalMeasureLine(signal);
  return (
    <li className={cx('fin-signal', `fin-signal-${signal.severity}`)}>
      <div className="fin-signal-top">
        <SeverityPill severity={signal.severity} />
        <span className="fin-signal-period">{periodText(signal.period)}</span>
      </div>
      <h3 className="fin-signal-title">{SIGNAL_TITLE[signal.code]}</h3>
      <p className="fin-signal-measure">
        <strong>{line.measured}</strong>
        <span aria-hidden="true"> · </span>
        <span className="sr-only">, </span>
        <span>{line.threshold}</span>
      </p>
      <p className="fin-signal-message">{signal.message}</p>
      {signal.note !== null && <p className="fin-signal-note">{SIGNAL_NOTE[signal.note]}</p>}
      <LinkList links={signal.links.map((link) => ({ link }))} label={`Dove guardare: ${SIGNAL_TITLE[signal.code]}`} />
    </li>
  );
}

/** Segnali scattati, poi (richiudibili) le regole non valutate con il motivo e le soglie in uso. */
export function SignalsSection({
  signals,
  notEvaluated,
  thresholds,
}: {
  signals: readonly FinanceSignal[];
  notEvaluated: readonly FinanceNotEvaluated[];
  thresholds: FinanceThresholds;
}) {
  return (
    <section className="ui-card fin-block fin-signals" aria-labelledby="segnali-titolo" id="segnali">
      <header className="fin-block-head">
        <h2 className="ui-card-title" id="segnali-titolo">
          Segnali
        </h2>
        <p className="fin-block-lead">
          Regole dichiarate che indicano dove guardare. Ogni segnale mostra il numero misurato e la soglia superata; non è un
          giudizio, e le decisioni restano tue.
        </p>
      </header>
      {signals.length === 0 ? (
        <p className="fin-no-signals">Nessun segnale con i dati di oggi.</p>
      ) : (
        <ul className="fin-signal-list">
          {signals.map((signal) => (
            <SignalCard key={`${signal.code}-${signal.trigger}`} signal={signal} />
          ))}
        </ul>
      )}
      {notEvaluated.length > 0 && (
        <details className="fin-basis">
          <summary>Non valutati ({notEvaluated.length})</summary>
          <ul className="fin-not-evaluated">
            {notEvaluated.map((item) => (
              <li key={item.code}>
                <strong>{SIGNAL_TITLE[item.code]}</strong>: {REASON_SHORT[item.reason]}. {reasonExplanation(item.reason, thresholds)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="fin-basis">
        <summary>Soglie in uso</summary>
        <p>Valori proposti, da confermare: li decide il proprietario, non il sistema.</p>
        <div className="ui-table-wrap">
          <table className="ui-table">
            <caption className="sr-only">Soglie dei segnali in uso</caption>
            <thead>
              <tr>
                <th scope="col">Regola</th>
                <th scope="col">Soglia</th>
              </tr>
            </thead>
            <tbody>
              {thresholdRows(thresholds).map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="ui-cell-primary">
                    {row.rule}
                  </th>
                  <td data-label="Soglia">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

// ——— Andamento ———

/** Mesi futuri secondo l'API: tutti se l'anno non è cominciato, dopo il mese corrente se l'anno è in corso. */
export function futureMonths(comparable: FinanceTrend['comparable']): (month: number) => boolean {
  if (comparable.future) return () => true;
  if (comparable.partial) return (month) => month > comparable.throughMonth;
  return () => false;
}

function TrendSlot({ bar, prev, kind, zone }: { bar: { ratio: number; negative: boolean }; prev: { ratio: number; negative: boolean }; kind: 'in' | 'out'; zone: 'up' | 'down' }) {
  const inZone = (item: { ratio: number; negative: boolean }) => item.ratio > 0 && item.negative === (zone === 'down');
  return (
    <span className="fin-slot">
      {inZone(bar) && <span className={`fin-bar fin-${kind}`} style={ratioStyle(bar.ratio)} />}
      {inZone(prev) && <span className="fin-prev" style={ratioStyle(prev.ratio)} />}
    </span>
  );
}

/** Dodici coppie di barre ricavi/costi con la linea dello zero; l'anno precedente come tratteggio sulle stesse barre. */
export function TrendChart({ trend }: { trend: FinanceTrend }) {
  const current = trend.current.months;
  const previous = trend.previous.months;
  const values = current.flatMap((month, index) => {
    const prev = previous[index];
    return [month.revenue, month.costs, prev?.revenue ?? '0', prev?.costs ?? '0'];
  });
  const scale = signedScale(values);
  const isFuture = futureMonths(trend.comparable);
  const empty = { ratio: 0, negative: false };
  return (
    <div className="fin-trend" style={ratioStyle(scale.above, '--above')}>
      {current.map((month, index) => {
        const [rev, cost, prevRev, prevCost] = [0, 1, 2, 3].map((k) => scale.bars[index * 4 + k] ?? empty) as [
          typeof empty,
          typeof empty,
          typeof empty,
          typeof empty,
        ];
        return (
          <div key={month.month} className={cx('fin-trend-col', isFuture(month.month) && 'fin-future')}>
            <div className="fin-trend-plot">
              <div className="fin-trend-up">
                <TrendSlot bar={rev} prev={prevRev} kind="in" zone="up" />
                <TrendSlot bar={cost} prev={prevCost} kind="out" zone="up" />
              </div>
              <div className="fin-trend-down">
                <TrendSlot bar={rev} prev={prevRev} kind="in" zone="down" />
                <TrendSlot bar={cost} prev={prevCost} kind="out" zone="down" />
              </div>
            </div>
            <span className="fin-trend-label">{MONTH_SHORT[month.month - 1]}</span>
          </div>
        );
      })}
    </div>
  );
}

export function TrendLegend({ year, previousYear }: { year: number; previousYear: number }) {
  return (
    <ul className="fin-legend" aria-hidden="true">
      <li>
        <span className="fin-swatch fin-in" /> Ricavi {year} (barra piena, a sinistra)
      </li>
      <li>
        <span className="fin-swatch fin-out" /> Costi {year} (barra a righe, a destra)
      </li>
      <li>
        <span className="fin-swatch fin-swatch-prev" /> {previousYear} (tratteggio sulla barra)
      </li>
      <li>
        <span className="fin-swatch fin-swatch-future" /> Mese futuro (fondo a puntini)
      </li>
    </ul>
  );
}

export function TrendTable({ trend }: { trend: FinanceTrend }) {
  const year = trend.current.year;
  const prevYear = trend.previous.year;
  const isFuture = futureMonths(trend.comparable);
  return (
    <ChartTable caption={`Ricavi, costi e margine da fatture per mese, ${year} e ${prevYear}`}>
      <thead>
        <tr>
          <th scope="col">Mese</th>
          <th scope="col" className="ui-num">Ricavi {year}</th>
          <th scope="col" className="ui-num">Costi {year}</th>
          <th scope="col" className="ui-num">Margine da fatture {year}</th>
          <th scope="col" className="ui-num">Ricavi {prevYear}</th>
          <th scope="col" className="ui-num">Costi {prevYear}</th>
        </tr>
      </thead>
      <tbody>
        {trend.current.months.map((month, index) => {
          const prev = trend.previous.months[index];
          return (
            <tr key={month.month}>
              <th scope="row" className="ui-cell-primary">
                {MONTH_LONG[month.month - 1]}
                {isFuture(month.month) && <span className="fin-muted"> · mese futuro</span>}
              </th>
              <td data-label={`Ricavi ${year}`} className="ui-num">
                <Money amount={month.revenue} />
              </td>
              <td data-label={`Costi ${year}`} className="ui-num">
                <Money amount={month.costs} />
              </td>
              <td data-label={`Margine da fatture ${year}`} className="ui-num">
                <Money amount={month.margin} />
              </td>
              <td data-label={`Ricavi ${prevYear}`} className="ui-num">
                {prev ? <Money amount={prev.revenue} /> : '—'}
              </td>
              <td data-label={`Costi ${prevYear}`} className="ui-num">
                {prev ? <Money amount={prev.costs} /> : '—'}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="ui-table-total">
          <th scope="row" className="ui-cell-primary">
            Tutto l&apos;anno
          </th>
          <td data-label={`Ricavi ${year}`} className="ui-num">
            <Money amount={trend.current.total.revenue} />
          </td>
          <td data-label={`Costi ${year}`} className="ui-num">
            <Money amount={trend.current.total.costs} />
          </td>
          <td data-label={`Margine da fatture ${year}`} className="ui-num">
            <Money amount={trend.current.total.margin} />
          </td>
          <td data-label={`Ricavi ${prevYear}`} className="ui-num">
            <Money amount={trend.previous.total.revenue} />
          </td>
          <td data-label={`Costi ${prevYear}`} className="ui-num">
            <Money amount={trend.previous.total.costs} />
          </td>
        </tr>
      </tfoot>
    </ChartTable>
  );
}

// ——— Crediti e debiti: fasce di anzianità ———

/** Nome della fascia: "1–30 giorni", "91 giorni e oltre". */
export function bucketLabel(bucket: { fromDays: number; toDays: number | null }): string {
  return bucket.toDays === null ? `${bucket.fromDays} giorni e oltre` : `${bucket.fromDays}–${bucket.toDays} giorni`;
}

/** Barra dello scaduto divisa nelle fasce di anzianità, con la legenda che porta i numeri. */
export function AgingChart({ aging, label }: { aging: FinanceAging; label: string }) {
  const ratios = segmentRatios(aging.buckets.map((bucket) => bucket.amount));
  const anything = ratios.some((ratio) => ratio > 0);
  return (
    <ChartFigure
      title={`Scaduto per anzianità (${label})`}
      description="Giorni passati dalla scadenza della rata. Una fascia lunga indica dove si concentra lo scaduto."
      chart={
        anything ? (
          <div className="fin-aging">
            {aging.buckets.map((bucket, index) => (
              <span key={bucket.code} className={`fin-age fin-age-${index + 1}`} style={ratioStyle(ratios[index] ?? 0)} />
            ))}
          </div>
        ) : (
          <div className="fin-aging fin-aging-empty" />
        )
      }
      legend={
        <ul className="fin-legend fin-legend-aging">
          {aging.buckets.map((bucket, index) => (
            <li key={bucket.code}>
              <span className={`fin-swatch fin-age-${index + 1}`} aria-hidden="true" />
              <span>{bucketLabel(bucket)}:</span> <Money amount={bucket.amount} />
              <span className="fin-muted"> · {countLabel(bucket.installments, 'rata', 'rate')}</span>
            </li>
          ))}
        </ul>
      }
      table={
        <ChartTable caption={`Scaduto per anzianità (${label})`}>
          <thead>
            <tr>
              <th scope="col">Fascia</th>
              <th scope="col" className="ui-num">Importo</th>
              <th scope="col" className="ui-num">Rate</th>
            </tr>
          </thead>
          <tbody>
            {aging.buckets.map((bucket) => (
              <tr key={bucket.code}>
                <th scope="row" className="ui-cell-primary">
                  {bucketLabel(bucket)}
                </th>
                <td data-label="Importo" className="ui-num">
                  <Money amount={bucket.amount} />
                </td>
                <td data-label="Rate" className="ui-num">
                  {countLabel(bucket.installments, 'rata', 'rate')}
                </td>
              </tr>
            ))}
          </tbody>
        </ChartTable>
      }
    />
  );
}

/** Tempo medio di incasso o di pagamento: valore o motivo, periodo, rate e confronto con i 12 mesi prima. */
export function AverageDays({ current, previous, changeDays }: { current: Parameters<typeof averageDaysText>[0]; previous: Parameters<typeof averageDaysText>[0]; changeDays: number | null }) {
  const now = averageDaysText(current);
  const before = averageDaysText(previous);
  return (
    <>
      {now.missing ? <span className="fin-missing">{now.text}</span> : now.text}
      <span className="fin-figure-detail">
        {periodText(current.period)}, {countLabel(current.installments, 'rata pagata', 'rate pagate')}. Prima ({periodText(previous.period)}):{' '}
        {before.missing ? <span className="fin-missing">{before.text}</span> : before.text}
        {changeDays !== null && ` · variazione: ${formatDaysChange(changeDays)}`}
      </span>
    </>
  );
}

// ——— Cassa attesa ———

export function CashChart({ cash }: { cash: FinanceCashOutlook }) {
  const ratios = positiveRatios(cash.windows.flatMap((window) => [window.inflows, window.outflows.total]));
  return (
    <div className="fin-cash">
      {cash.windows.map((window, index) => (
        <div key={window.days} className="fin-cash-window">
          <p className="fin-cash-head">
            <strong>Entro {window.days} giorni</strong> <span className="fin-muted">fino al {formatDate(window.period.to)}</span>
          </p>
          <HBar label="Entrate" kind="in" ratio={ratios[index * 2] ?? 0} value={<Money amount={window.inflows} />} />
          <HBar label="Uscite" kind="out" ratio={ratios[index * 2 + 1] ?? 0} value={<Money amount={window.outflows.total} />} />
          <p className="fin-cash-balance">
            Saldo atteso <Money amount={window.balance} />
          </p>
        </div>
      ))}
    </div>
  );
}

/** Barra orizzontale con etichetta in parole e valore scritto: il colore non porta da solo la distinzione. */
export function HBar({ label, kind, ratio, value }: { label: string; kind: 'in' | 'out'; ratio: number; value: ReactNode }) {
  return (
    <div className="fin-hbar">
      <span className="fin-hbar-label">{label}</span>
      <span className="fin-hbar-track">
        <span className={`fin-hbar-fill fin-${kind}`} style={ratioStyle(ratio)} />
      </span>
      <span className="fin-hbar-value">{value}</span>
    </div>
  );
}

// ——— IVA ———

export function VatChart({ vat }: { vat: FinanceVatEstimate }) {
  const ratios = positiveRatios(vat.quarters.flatMap((quarter) => [quarter.issuedVat, quarter.receivedVat]));
  return (
    <ol className="fin-vat">
      {vat.quarters.map((quarter, index) => {
        const status = QUARTER_STATUS[quarter.status];
        return (
          <li key={quarter.quarter} className={cx('fin-vat-quarter', quarter.status === 'future' && 'fin-future')}>
            <p className="fin-vat-head">
              <strong>{quarter.quarter}° trimestre</strong> <Pill tone={status.tone}>{status.label}</Pill>
            </p>
            <p className="fin-muted fin-small">{periodText(quarter.period)}</p>
            <HBar label="Emesse" kind="in" ratio={ratios[index * 2] ?? 0} value={<Money amount={quarter.issuedVat} tone="plain" />} />
            <HBar label="Ricevute" kind="out" ratio={ratios[index * 2 + 1] ?? 0} value={<Money amount={quarter.receivedVat} tone="plain" />} />
            <p className="fin-vat-balance">
              Saldo stimato <Money amount={quarter.balance} tone="plain" /> <span className="fin-muted">{vatBalanceWord(quarter.balance)}</span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

// ——— Concentrazione ———

export function ConcentrationList({ side, kind }: { side: FinanceConcentrationSide; kind: 'clients' | 'suppliers' }) {
  if (side.top.length === 0) {
    return <p className="fin-muted">{kind === 'clients' ? 'Nessun cliente con ricavi positivi nell’anno.' : 'Nessun fornitore con costi positivi nell’anno.'}</p>;
  }
  return (
    <ol className="fin-conc">
      {side.top.map((item) => {
        const share = ratioText(item.share);
        const cumulative = ratioText(item.cumulativeShare);
        return (
          <li key={item.id} className="fin-conc-row">
            <span className="fin-conc-name">
              <FinLink link={item.link} name={item.name}>
                {item.name}
              </FinLink>
            </span>
            <span className="fin-conc-track" aria-hidden="true">
              <span className="fin-conc-fill fin-in" style={ratioStyle(percentRatio(item.share.value))} />
              {item.cumulativeShare.value !== null && <span className="fin-conc-cum" style={ratioStyle(percentRatio(item.cumulativeShare.value))} />}
            </span>
            <span className="fin-conc-facts">
              <Money amount={item.amount} />
              <span className="fin-muted">
                {' '}
                · quota {share.missing ? <span className="fin-missing">{share.text}</span> : share.text} · cumulata{' '}
                {cumulative.missing ? <span className="fin-missing">{cumulative.text}</span> : cumulative.text} · {countLabel(item.documents, 'documento', 'documenti')}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
