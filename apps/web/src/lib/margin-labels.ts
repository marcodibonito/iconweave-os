// Costo giornaliero interno e margine di una trattativa visti dall'interfaccia. I numeri li calcola l'API
// (`GET /opportunities/{id}/margin`, regola pura `computeOfferMargin` di core) e qui si dicono in parole: importi e
// percentuali come arrivano, mai ricalcolati; un margine che non si calcola si dice col motivo, mai con uno zero. Il
// solo confronto fatto qui è quello della conferma del modulo (il costo sale o scende), in centesimi esatti. Logica pura,
// provata in margin-labels.test.ts.
import type { MarginPercentResponse, MarginReasonCodeValue, OpportunityMarginVersion } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { formatAmount } from './format';

export const INTERNAL_COST_HREF = '/amministrazione/costo-interno';

/** Listino filtrato sulle voci senza tipo. */
export const KIND_MISSING_HREF = '/crm/listino?tipo=missing';

/** Che cosa dice la pagina del costo interno, in cima. */
export const INTERNAL_COST_INTRO =
  'Il costo di una giornata di lavoro di una persona e la soglia di margine sotto la quale vuoi un avviso. Li decidi tu: nessun valore ' +
  'proposto, nessun aggiornamento automatico. Con le giornate stimate dal CTO il sistema calcola il costo e il margine di ogni ' +
  'versione dell’offerta, alla lettura, senza salvarli. Ogni cambio è una versione nuova con il motivo, nell’audit.';

/** Motivi del margine non calcolato, in parole, con che cosa fare. */
export const MARGIN_REASON_TEXT: Readonly<Record<MarginReasonCodeValue, { title: string; text: string; href?: string; linkLabel?: string }>> = {
  COST_NOT_SET: {
    title: 'Costo giornaliero non dichiarato',
    text: 'Senza il costo di una giornata il margine non si calcola. Lo dichiari tu, con un motivo.',
    href: INTERNAL_COST_HREF,
    linkLabel: 'Dichiara il costo giornaliero',
  },
  ESTIMATE_MISSING: {
    title: 'Nessuna stima del CTO',
    text: 'Senza le giornate stimate il costo del lavoro non si conosce: chiedi una stima al CTO.',
  },
  ESTIMATE_HAS_ERRORS: {
    title: 'Stime con errori gravi',
    text: 'Le stime completate hanno tutte errori gravi nei controlli del codice: nessuna entra nel calcolo. Chiedi una nuova stima.',
  },
  NO_AMOUNT: {
    title: 'Versione senza totale',
    text: 'La versione ha totale zero, o le sue righe di lavoro sommano zero: il margine non si calcola.',
  },
  ITEM_KIND_UNKNOWN: {
    title: 'Righe senza tipo',
    text:
      'Almeno una riga non dice se è un prodotto o un lavoro: il margine confronta il costo del lavoro con le sole righe di lavoro, ' +
      'quindi senza il tipo non si calcola. Indicalo nella voce del listino (le righe nuove a mano lo chiedono già).',
    href: KIND_MISSING_HREF,
    linkLabel: 'Voci del listino da indicare',
  },
  NO_WORK_ITEMS: {
    title: 'Solo prodotti',
    text: 'L’offerta è fatta solo di prodotti: non c’è lavoro da confrontare con il costo delle giornate, quindi il margine sul lavoro non si calcola.',
  },
  CURRENCY_UNSUPPORTED: {
    title: 'Valuta diversa dall’euro',
    text: 'Il costo giornaliero è in euro e la versione è in un’altra valuta: il sistema non converte.',
  },
  NON_POSITIVE_BASE: {
    title: 'Totale non positivo',
    text: 'La percentuale non si calcola su un totale zero o negativo.',
  },
};

export const marginReasonTitle = (code: string): string =>
  Object.hasOwn(MARGIN_REASON_TEXT, code) ? MARGIN_REASON_TEXT[code as MarginReasonCodeValue].title : `Motivo ${code}`;

/** Percentuale come arriva («31.1») ⇒ «31,1%»; null ⇒ il motivo breve. */
export function marginPercentText(percent: MarginPercentResponse | null): string {
  if (percent === null) return '—';
  if (percent.value === null) return percent.reason === 'NON_POSITIVE_BASE' ? 'non calcolabile' : '—';
  return `${percent.value.replace('.', ',').replace(/^-/, '−')}%`;
}

/** Soglia come arriva («25.00») ⇒ «25%», «12,5%». */
export function thresholdText(value: string): string {
  const clean = value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
  return `${clean.replace('.', ',')}%`;
}

/** Importo dell'API anche negativo («-1200.00» ⇒ «−1.200,00 €»): il segno resta, le cifre non passano da un float. */
export function moneyText(amount: string, currency = 'EUR'): string {
  return amount.startsWith('-') ? `−${formatAmount(amount.slice(1), currency)}` : formatAmount(amount, currency);
}

/**
 * Su che cosa si calcola il margine della versione: le sole righe di lavoro, oppure il totale (versione senza righe,
 * scritta a mano: non si sa che cosa contiene, avvertenza). Null quando non c'è niente da dire.
 */
export function marginBasisNote(version: Pick<OpportunityMarginVersion, 'basis' | 'productTotal' | 'currency'>): string | null {
  if (version.basis === 'version_total') {
    return 'Versione senza righe: il margine è calcolato sul totale, come se fosse tutto lavoro. Con le righe si distinguono prodotti e lavoro.';
  }
  if (version.productTotal !== null && version.productTotal !== '0.00') {
    return `I prodotti (${moneyText(version.productTotal, version.currency)}) restano fuori dal confronto con il costo del lavoro.`;
  }
  return null;
}

/** Margine di una versione in una riga: dal peggiore al migliore, o il motivo. */
export function marginRangeText(version: Pick<OpportunityMarginVersion, 'marginMin' | 'marginMax' | 'currency' | 'reason'>): string {
  if (version.marginMin === null || version.marginMax === null) return version.reason ? marginReasonTitle(version.reason) : '—';
  if (version.marginMin === version.marginMax) return moneyText(version.marginMin, version.currency);
  return `da ${moneyText(version.marginMin, version.currency)} a ${moneyText(version.marginMax, version.currency)}`;
}

/** Stato del margine di una versione: sotto la soglia è un avviso, non un blocco. */
export function marginState(version: Pick<OpportunityMarginVersion, 'belowThreshold' | 'marginMin' | 'reason'>): Label {
  if (version.belowThreshold === null) return { label: version.reason ? marginReasonTitle(version.reason) : 'Non calcolato', tone: 'neutral' };
  if (version.marginMin !== null && version.marginMin.startsWith('-')) return { label: 'In perdita nel caso peggiore', tone: 'danger' };
  return version.belowThreshold ? { label: 'Sotto la soglia', tone: 'warning' } : { label: 'Sopra la soglia', tone: 'success' };
}

// ——— Modulo del costo interno ———

/** Importo decimale («350», «320.50») ⇒ centesimi esatti; null se non si legge. */
function cents(value: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1] as string) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

/**
 * Testo della conferma del salvataggio: primo costo, aumento, riduzione o costo invariato (cambia solo la soglia o il
 * motivo). Il confronto è in centesimi esatti; un valore che non si legge lo dice (lo respingerà lo schema).
 */
export function internalCostConfirmText(
  current: { dailyCost: string; marginThresholdPercent: string } | null,
  next: { dailyCost: string; marginThresholdPercent: string },
): { kind: 'first' | 'increase' | 'decrease' | 'unchanged' | null; title: string; message: string } {
  const nextCents = cents(next.dailyCost);
  if (nextCents === null) return { kind: null, title: 'Salvare il costo giornaliero?', message: 'Controlla il costo: non si legge come importo in euro.' };
  const values = `${formatAmount(next.dailyCost)} al giorno, soglia di margine ${thresholdText(next.marginThresholdPercent || '0')}`;
  if (current === null) {
    return { kind: 'first', title: 'Dichiarare il costo giornaliero?', message: `Primo costo: ${values}. Da adesso il margine delle trattative con una stima si calcola.` };
  }
  const previous = cents(current.dailyCost) ?? 0n;
  const from = `prima ${formatAmount(current.dailyCost)}`;
  if (nextCents > previous) {
    return { kind: 'increase', title: 'Alzare il costo giornaliero?', message: `Il costo sale (${from}): ${values}. I margini calcolati scendono. Resta nell’audit con il tuo motivo.` };
  }
  if (nextCents < previous) {
    return { kind: 'decrease', title: 'Ridurre il costo giornaliero?', message: `Il costo scende (${from}): ${values}. I margini calcolati salgono. Resta nell’audit con il tuo motivo.` };
  }
  return { kind: 'unchanged', title: 'Salvare una versione nuova?', message: `Il costo resta uguale (${values}); cambiano solo la soglia o il motivo.` };
}

export const INTERNAL_COST_OUTCOMES = {
  'costo-salvato': { tone: 'success', text: 'Costo giornaliero salvato: è una versione nuova, nell’audit con il tuo motivo. I margini si ricalcolano alla lettura.' },
  'costo-in-conflitto': {
    tone: 'error',
    text: 'Il costo era stato cambiato da un’altra parte dopo che avevi aperto la pagina: niente è stato salvato. La pagina mostra ora la versione in vigore.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

// ——— Avviso in «Prepara l'invio» ———

export interface SendMarginWarning {
  tone: 'info' | 'error';
  text: string;
  href: string;
  linkLabel: string;
}

/**
 * Avviso non bloccante sopra l'invio di una versione: margine sotto la soglia o in perdita nel caso peggiore, margine
 * non calcolato col motivo (tipo delle righe da indicare ⇒ rimando al listino; soli prodotti), oppure margine calcolato
 * sul totale di una versione senza righe. Null se il margine è sopra la soglia sulle righe di lavoro o la versione non c'è.
 */
export function sendMarginWarning(
  margin: { opportunityId: string; versions: readonly Pick<OpportunityMarginVersion, 'proposalId' | 'version' | 'marginMin' | 'marginMinPercent' | 'belowThreshold' | 'reason' | 'currency' | 'basis'>[] },
  proposalId: string,
  thresholdPercent: string | null,
): SendMarginWarning | null {
  const row = margin.versions.find((version) => version.proposalId === proposalId);
  if (!row) return null;
  const opportunity = `/crm/trattative/${encodeURIComponent(margin.opportunityId)}`;
  if (row.belowThreshold === null) {
    const reason = row.reason ? MARGIN_REASON_TEXT[row.reason] : null;
    return {
      tone: 'info',
      text: `Margine della versione ${row.version} non calcolato: ${reason ? reason.title.toLowerCase() : 'dati mancanti'}. Puoi preparare l’invio lo stesso.`,
      href: reason?.href ?? opportunity,
      linkLabel: reason?.linkLabel ?? 'Stima del CTO e margine',
    };
  }
  if (row.marginMin !== null && row.marginMin.startsWith('-')) {
    return {
      tone: 'error',
      text: `Nel caso peggiore della stima la versione ${row.version} è in perdita (${moneyText(row.marginMin, row.currency)}). È un avviso: l’invio lo decidi tu.`,
      href: opportunity,
      linkLabel: 'Stima del CTO e margine',
    };
  }
  if (row.belowThreshold) {
    return {
      tone: 'info',
      text: `Nel caso peggiore della stima il margine della versione ${row.version} è ${marginPercentText(row.marginMinPercent)}${row.basis === 'work_items' ? ' sulle righe di lavoro' : ' sul totale (versione senza righe)'}, sotto la soglia${thresholdPercent ? ` del ${thresholdText(thresholdPercent)}` : ''}. È un avviso: l’invio lo decidi tu.`,
      href: opportunity,
      linkLabel: 'Stima del CTO e margine',
    };
  }
  if (row.basis === 'version_total') {
    return {
      tone: 'info',
      text: `La versione ${row.version} non ha righe: il margine è calcolato sul totale, come se fosse tutto lavoro, e i prodotti non si distinguono. È un avviso: l’invio lo decidi tu.`,
      href: opportunity,
      linkLabel: 'Stima del CTO e margine',
    };
  }
  return null;
}
