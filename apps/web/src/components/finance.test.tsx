import {
  FINANCE_REASON_CODES,
  type FinanceAging,
  type FinanceSignal,
  type FinanceThresholds,
  type FinanceTrend,
  type FinanceTrendMonth,
  type FinanceTrendTotals,
} from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgingChart, BasisDetails, ConcentrationList, DataQualityNotices, FinLink, Money, RatioValue, SignalCard, SignalsSection, TrendChart, TrendTable, futureMonths } from './finance';

// Pezzi del cruscotto resi come testo: segnali con misurato, soglia e gravità in parole; valori mancanti con il motivo;
// rimandi con l'avviso quando l'elenco non ritrova il numero; grafici sensati con zero, negativi e mesi futuri; nessun
// markup dai testi dell'API.

const render = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/[  ]|&nbsp;/g, ' ');

const THRESHOLDS: FinanceThresholds = {
  minimumPaidInstallments: 5,
  cashWindowsDays: [30, 60, 90],
  payablesDueSoonDays: 30,
  renewalWindowsDays: [30, 60],
  trailingMonths: 12,
  signals: {
    OVERDUE_RECEIVABLES_HIGH: { attentionPercent: 20, warningPercent: 40 },
    CLIENT_CONCENTRATION: { attentionPercent: 30, warningPercent: 50, fewClients: 3 },
    COSTS_OUTPACING_REVENUE: { attentionPoints: 10 },
    SLOW_COLLECTION: { attentionDays: 60, worseningDays: 15 },
    NEGATIVE_CASH_OUTLOOK: { windowDays: 30 },
    REVENUE_DECLINE: { declinePercent: 15, months: 3 },
    PURCHASED_RENEWALS_SOON: { windowDays: 30, minimumCount: 1 },
    OVERDUE_PAYABLES: { minimumCount: 1 },
    PAYMENTS_NOT_RECORDED: { months: 12 },
  },
};

const signal: FinanceSignal = {
  code: 'OVERDUE_RECEIVABLES_HIGH',
  severity: 'warning',
  trigger: 'OVERDUE_SHARE',
  measured: { unit: 'percent', value: '62.5' },
  threshold: { unit: 'percent', value: '40.0' },
  period: null,
  note: null,
  message: 'Lo scaduto è il 62.5% del da incassare (soglia 40%). <img src=x onerror=alert(1)>',
  links: [
    { list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } },
    { list: 'invoices', query: { direction: 'issued', paymentStatus: 'unpaid' } },
  ],
};

describe('segnali', () => {
  it('scheda: titolo, misurato e soglia affiancati, gravità in parole con icona, periodo, rimandi', () => {
    const html = render(<ul><SignalCard signal={signal} /></ul>);
    expect(html).toContain('Scaduto da incassare alto');
    expect(html).toContain('<strong>scaduto 62,5%</strong>');
    expect(html).toContain('soglia 40,0%');
    expect(html).toContain('Allarme');
    expect(html).toContain('<svg');
    expect(html).toContain('situazione a oggi');
    expect(html).toContain('href="/scadenze?vista=overdue&amp;tipo=invoice_collection"');
    expect(html).toContain('href="/fatture?stato=unpaid"');
    expect(html).toContain('fin-signal-warning');
  });

  it('i testi dell’API restano testo semplice', () => {
    const html = render(<ul><SignalCard signal={signal} /></ul>);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('attenzione con periodo e nota sui pochi clienti', () => {
    const html = render(
      <ul>
        <SignalCard
          signal={{
            ...signal,
            code: 'CLIENT_CONCENTRATION',
            severity: 'attention',
            trigger: 'TOP_CLIENT_SHARE',
            measured: { unit: 'percent', value: '71.0' },
            threshold: { unit: 'percent', value: '50.0' },
            period: { from: '2026-01-01', to: '2026-12-31' },
            note: 'FEW_CLIENTS',
            message: 'Il primo cliente vale il 71.0% dei ricavi.',
            links: [{ list: 'invoices', query: { direction: 'issued', clientId: '0b6f3c1e-2a4d-4c8e-9f10-1a2b3c4d5e6f', from: '2026-01-01', to: '2026-12-31' } }],
          }}
        />
      </ul>,
    );
    expect(html).toContain('Attenzione');
    expect(html).toContain('dal 1 gen 2026 al 31 dic 2026');
    expect(html).toContain('pochi clienti');
    expect(html).toContain('primo cliente 71,0%');
    // la pagina delle fatture filtra per cliente: il rimando è esatto, senza avvertenza
    expect(html).toContain('href="/fatture?anno=2026&amp;cliente=0b6f3c1e-2a4d-4c8e-9f10-1a2b3c4d5e6f"');
    expect(html).not.toContain('elenco non filtrato esattamente');
  });

  it('rimando con un intervallo che l’elenco non filtra: l’avvertenza resta', () => {
    const html = render(<FinLink link={{ list: 'invoices', query: { direction: 'issued', from: '2026-08-01', to: '2026-10-31' } }}>Fatture</FinLink>);
    expect(html).toContain('elenco non filtrato esattamente');
  });

  it('nessun segnale: lo dice senza festeggiare; non valutati con il motivo; soglie proposte', () => {
    const html = render(
      <SignalsSection
        signals={[]}
        notEvaluated={[{ code: 'SLOW_COLLECTION', reason: 'INSUFFICIENT_DATA', message: 'Tempo medio di incasso: non valutato, dati insufficienti.' }]}
        thresholds={THRESHOLDS}
      />,
    );
    expect(html).toContain('Nessun segnale con i dati di oggi.');
    expect(html).not.toMatch(/tutto bene|ottimo|complimenti/i);
    expect(html).toContain('Non valutati (1)');
    expect(html).toContain('Incassi lenti');
    expect(html).toContain('almeno 5 rate pagate');
    expect(html).toContain('Valori proposti, da confermare');
    expect(html).toContain('oltre il 40% (allarme)');
  });
});

describe('valori', () => {
  it('ogni motivo di un valore mancante si legge, mai uno zero', () => {
    for (const reason of FINANCE_REASON_CODES) {
      const html = render(<RatioValue ratio={{ value: null, reason }} />);
      expect(html).toContain('fin-missing');
      expect(html).not.toContain('0%');
    }
    expect(render(<RatioValue ratio={{ value: '12.3', reason: null }} kind="change" />)).toBe('+12,3%');
  });

  it('importi negativi con il meno e il rosso; «plain» solo con il meno', () => {
    expect(render(<Money amount="-122.00" />)).toContain('inv-negative');
    expect(render(<Money amount="-122.00" />)).toContain('meno');
    expect(render(<Money amount="-122.00" tone="plain" />)).toBe('−122,00 €');
    expect(render(<Money amount="0.00" />)).toBe('0,00 €');
  });

  it('rimando esatto senza avviso', () => {
    const html = render(<FinLink link={{ list: 'tax_payments', query: { status: 'draft' } }} />);
    expect(html).toBe('<a class="fin-link" href="/f24?stato=draft">F24 in bozza</a>');
  });
});

describe('base di calcolo e qualità dei dati', () => {
  it('«Cosa conta» con testo, conteggi ed esclusi in parole', () => {
    const html = render(
      <BasisDetails
        basis={{ codes: ['NET_AMOUNT'], text: 'Imponibile <b>letto</b>.', counted: 12, missingDocuments: 1, excluded: [{ code: 'OTHER_CURRENCY', count: 2, currency: 'USD', amount: null }] }}
        noun="documents"
      />,
    );
    expect(html).toContain('<details');
    expect(html).toContain('Cosa conta');
    expect(html).toContain('Imponibile &lt;b&gt;letto&lt;/b&gt;.');
    expect(html).toContain('12 documenti, di cui 1 non più presente');
    expect(html).toContain('2 record in USD');
  });

  it('avviso sugli incassi non registrati con che cosa fare', () => {
    const html = render(<DataQualityNotices items={[{ code: 'PAYMENTS_NOT_RECORDED', message: 'Nessun incasso registrato.' }]} />);
    expect(html).toContain('Dati non affidabili.');
    expect(html).toContain('Nessun incasso registrato.');
    expect(html).toContain('importa di nuovo');
    expect(render(<DataQualityNotices items={[]} />)).toBe('');
  });
});

// ——— Grafici ———

const zero: FinanceTrendTotals = { revenue: '0.00', costs: '0.00', margin: '0.00', issuedDocuments: 0, receivedDocuments: 0 };
const months = (values: Partial<Record<number, Partial<FinanceTrendTotals>>> = {}): FinanceTrendMonth[] =>
  Array.from({ length: 12 }, (_, i) => ({ month: i + 1, ...zero, ...values[i + 1] }));

function trend(overrides: { current?: FinanceTrendMonth[]; previous?: FinanceTrendMonth[]; comparable?: Partial<FinanceTrend['comparable']> } = {}): FinanceTrend {
  const ratio = { value: null, reason: 'NON_POSITIVE_BASE' as const };
  return {
    current: { year: 2026, months: overrides.current ?? months(), total: zero },
    previous: { year: 2025, months: overrides.previous ?? months(), total: zero },
    comparable: {
      throughMonth: 11,
      partial: true,
      future: false,
      period: { from: '2026-01-01', to: '2026-11-30' },
      previousPeriod: { from: '2025-01-01', to: '2025-11-30' },
      current: zero,
      previous: zero,
      change: { revenue: ratio, costs: ratio, margin: ratio },
      ...overrides.comparable,
    },
    links: { revenue: { list: 'invoice_monthly_summary', query: { direction: 'issued', year: '2026' } }, costs: { list: 'invoice_monthly_summary', query: { direction: 'received', year: '2026' } } },
    basis: { codes: [], text: '', counted: 0, missingDocuments: 0, excluded: [] },
  };
}

describe('andamento', () => {
  it('mesi futuri secondo l’API', () => {
    const partial = futureMonths(trend().comparable);
    expect([10, 11, 12].map(partial)).toEqual([false, false, true]);
    expect(futureMonths(trend({ comparable: { future: true, partial: false } }).comparable)(1)).toBe(true);
    expect(futureMonths(trend({ comparable: { partial: false, throughMonth: 12 } }).comparable)(12)).toBe(false);
  });

  it('dodici colonne; il mese futuro è distinto; tutto a zero ⇒ nessuna barra', () => {
    const html = render(<TrendChart trend={trend()} />);
    expect(html.match(/class="fin-trend-col/g)).toHaveLength(12);
    expect(html.match(/fin-future/g)).toHaveLength(1);
    expect(html).not.toContain('fin-bar ');
    expect(html).toContain('--above:1');
  });

  it('valori negativi sotto la linea dello zero, sulla stessa scala; anno precedente a tratteggio', () => {
    const html = render(
      <TrendChart
        trend={trend({
          current: months({ 1: { revenue: '300.00', costs: '100.00' }, 2: { revenue: '-100.00' } }),
          previous: months({ 1: { revenue: '150.00' } }),
        })}
      />,
    );
    expect(html).toContain('--above:0.75');
    // gennaio: ricavi pieni al massimo, costi a un terzo, anno prima a metà
    expect(html).toContain('class="fin-bar fin-in" style="--r:1"');
    expect(html).toContain('class="fin-bar fin-out" style="--r:0.333"');
    expect(html).toContain('class="fin-prev" style="--r:0.5"');
    // febbraio: ricavi negativi nella zona sotto
    expect(html).toMatch(/fin-trend-down"><span class="fin-slot"><span class="fin-bar fin-in" style="--r:1"/);
  });

  it('la tabella porta gli stessi numeri, con il mese futuro scritto', () => {
    const html = render(<TrendTable trend={trend({ current: months({ 3: { revenue: '1250.50', margin: '-20.00' } }) })} />);
    expect(html).toContain('Numeri in tabella');
    expect(html).toContain('1.250,50 €');
    expect(html).toContain('inv-negative');
    expect(html).toContain('dicembre<span class="fin-muted"> · mese futuro</span>');
  });
});

describe('fasce di anzianità e concentrazione', () => {
  const aging = (amounts: [string, string, string, string]): FinanceAging => ({
    open: '0.00',
    installments: 0,
    overdue: '0.00',
    overdueInstallments: 0,
    notOverdue: '0.00',
    undated: { amount: '0.00', installments: 0 },
    overdueShare: { value: null, reason: 'NON_POSITIVE_BASE' },
    buckets: amounts.map((amount, i) => ({
      code: (['days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const)[i] ?? 'days_1_30',
      fromDays: [1, 31, 61, 91][i] ?? 1,
      toDays: [30, 60, 90, null][i] ?? null,
      amount,
      installments: 1,
    })),
    dataQuality: [],
    basis: { codes: [], text: '', counted: 0, missingDocuments: 0, excluded: [] },
  });

  it('segmenti proporzionali con nomi e importi nella legenda', () => {
    const html = render(<AgingChart aging={aging(['50.00', '25.00', '25.00', '0.00'])} label="crediti" />);
    expect(html).toContain('fin-age fin-age-1" style="--r:0.5"');
    expect(html).toContain('fin-age fin-age-4" style="--r:0"');
    expect(html).toContain('1–30 giorni:');
    expect(html).toContain('91 giorni e oltre:');
    expect(html).toContain('Numeri in tabella');
  });

  it('nessuno scaduto: barra vuota, numeri comunque scritti', () => {
    const html = render(<AgingChart aging={aging(['0.00', '0.00', '0.00', '0.00'])} label="debiti" />);
    expect(html).toContain('fin-aging-empty');
    expect(html).toContain('0,00 €');
  });

  it('quota nulla: il motivo, e una barra vuota', () => {
    const html = render(
      <ConcentrationList
        kind="clients"
        side={{
          total: '0.00',
          counterparties: 1,
          top: [
            {
              id: 'c1',
              name: 'Alfa <Srl>',
              amount: '100.00',
              share: { value: null, reason: 'NON_POSITIVE_BASE' },
              cumulativeShare: { value: null, reason: 'NON_POSITIVE_BASE' },
              documents: 2,
              link: { list: 'invoices', query: { direction: 'issued', clientId: 'c1', from: '2026-01-01', to: '2026-12-31' } },
            },
          ],
        }}
      />,
    );
    expect(html).toContain('Alfa &lt;Srl&gt;');
    expect(html).toContain('style="--r:0"');
    expect(html).toContain('non calcolabile: base zero o negativa');
    expect(html).not.toContain('fin-conc-cum');
    expect(render(<ConcentrationList kind="suppliers" side={{ total: '0.00', counterparties: 0, top: [] }} />)).toContain('Nessun fornitore');
  });
});
