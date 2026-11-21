// Parole del costo degli agenti confrontato con il lavoro manuale (migrazione 0041): giudizio del proprietario sui
// rapporti, riferimento manuale per compito e indicatori del periodo. Solo forma: conteggi, tassi e importi arrivano
// dall'API (`GET /agent-reports/costs`) e qui si scrivono in italiano, mai ricalcolati. La differenza è una stima sul
// campione dichiarato dal proprietario: qui non si chiama mai «risparmio».
import {
  AGENT_REPORT_VERDICT_FILTERS,
  AGENT_REPORT_VERDICT_VALUES,
  type AgentCostAmountResponse,
  type AgentCostMinutesResponse,
  type AgentCostRateResponse,
  type AgentCostReasonCodeValue,
  type AgentReportVerdictResponse,
  type AgentReportVerdictValue,
  type ManualBaselineVersionResponse,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import type { FilterSpec, SearchParams } from './list-params';
import { eurText } from './model-budget-labels';

export const AGENT_COSTS_HREF = '/rapporti/costi';
export const MANUAL_BASELINE_HREF = '/rapporti/costi/riferimento';

// ——— Giudizio ———

export const VERDICT_LABEL: Readonly<Record<AgentReportVerdictValue, { label: string; tone: PillTone; text: string }>> = {
  accepted: { label: 'Accettato', tone: 'success', text: 'Il risultato si usa così com’è.' },
  rework: { label: 'Da rifare', tone: 'warning', text: 'Il risultato serve, ma va corretto o richiesto di nuovo.' },
  rejected: { label: 'Scartato', tone: 'danger', text: 'Il risultato non si usa.' },
};

export const VERDICT_OPTIONS = AGENT_REPORT_VERDICT_VALUES.map((value) => ({ value, label: VERDICT_LABEL[value].label }));

/** Filtro dell'elenco dei rapporti per ultimo giudizio (`?giudizio=`), anche «non giudicati». */
export const VERDICT_FILTER: FilterSpec = { param: 'giudizio', apiParam: 'verdict', values: AGENT_REPORT_VERDICT_FILTERS };

export const VERDICT_FILTER_LABEL: Readonly<Record<(typeof AGENT_REPORT_VERDICT_FILTERS)[number], string>> = {
  accepted: 'Accettati',
  rework: 'Da rifare',
  rejected: 'Scartati',
  none: 'Non giudicati',
};

export const verdictLabel = (verdict: string) =>
  Object.hasOwn(VERDICT_LABEL, verdict) ? VERDICT_LABEL[verdict as AgentReportVerdictValue] : { label: verdict, tone: 'neutral' as const, text: '' };

/** Conferma del giudizio: dice il giudizio nuovo e, se c'è, quello che sostituisce. */
export function verdictConfirmText(current: AgentReportVerdictResponse | null, next: string): { title: string; message: string } {
  const label = Object.hasOwn(VERDICT_LABEL, next) ? VERDICT_LABEL[next as AgentReportVerdictValue].label : next;
  if (current === null) {
    return {
      title: `Giudicare il rapporto «${label}»?`,
      message: 'Il giudizio entra negli indicatori del costo degli agenti e nell’audit. Si può cambiare con un giudizio nuovo, mai cancellare.',
    };
  }
  const before = verdictLabel(current.verdict).label;
  return {
    title: current.verdict === next ? `Confermare «${label}» con un giudizio nuovo?` : `Cambiare il giudizio da «${before}» a «${label}»?`,
    message: 'Vale l’ultimo giudizio; quello di prima resta nella storia e nell’audit.',
  };
}

export const VERDICT_OUTCOMES = {
  'giudizio-salvato': { tone: 'success', text: 'Giudizio salvato: entra negli indicatori del costo degli agenti.' },
  'giudizio-in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo il giudizio di questo rapporto è cambiato: la pagina mostra quello di adesso. Rileggilo e, se serve, giudica di nuovo.',
  },
} as const;

// ——— Indicatori ———

export const AGENT_COST_REASON_TEXT: Readonly<Record<AgentCostReasonCodeValue, string>> = {
  INSUFFICIENT_DATA: 'troppo pochi rapporti giudicati',
  NO_ACCEPTED: 'nessun rapporto accettato',
  BASELINE_NOT_SET: 'riferimento manuale non dichiarato',
  HOURLY_COST_NOT_SET: 'costo orario non dichiarato',
  NON_POSITIVE_BASE: 'nessun valore su cui dividere',
};

export const agentCostReasonText = (code: string | null): string =>
  code !== null && Object.hasOwn(AGENT_COST_REASON_TEXT, code) ? AGENT_COST_REASON_TEXT[code as AgentCostReasonCodeValue] : 'non calcolato';

/** Tasso con numeratore e denominatore: «66,7% (2 su 3)» oppure «non calcolato: <motivo> (1 su 1)». */
export function rateText(rate: AgentCostRateResponse): string {
  const fraction = `${rate.numerator} su ${rate.denominator}`;
  if (rate.value === null) return `non calcolato: ${agentCostReasonText(rate.reason)} (${fraction})`;
  return `${rate.value.replace('.', ',')}% (${fraction})`;
}

/** Importo dell'API o «non calcolato: <motivo>». */
export const amountText = (amount: AgentCostAmountResponse): string =>
  amount.value === null ? `non calcolato: ${agentCostReasonText(amount.reason)}` : eurText(amount.value);

/** Differenza stimata: il segno detto in parole, mai «risparmio». */
export function differenceText(amount: AgentCostAmountResponse): string {
  if (amount.value === null) return `non calcolata: ${agentCostReasonText(amount.reason)}`;
  const negative = amount.value.startsWith('-');
  const value = eurText(amount.value.replace(/^-/, ''));
  if (/^-?0(\.0+)?$/.test(amount.value)) return `${value}: nessuna differenza stimata`;
  return negative ? `${value} in più con l’agente` : `${value} in meno con l’agente`;
}

/** Minuti in ore e minuti: «1 h 30 min», «45 min». */
export function durationMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export const minutesText = (value: AgentCostMinutesResponse): string =>
  value.value === null ? `non calcolati: ${agentCostReasonText(value.reason)}` : durationMinutes(value.value);

/** Nota fissa della pagina: che cosa dicono e che cosa non dicono questi numeri. */
export const AGENT_COST_NOTE =
  'La differenza è una stima sul campione dichiarato nel riferimento manuale, non una misura del lavoro fatto. Il tempo che dedichi a chiedere, leggere e giudicare i rapporti non è misurato: lo contano solo i numeri degli interventi.';

export const MIN_SAMPLE_NOTE = (minSample: number): string =>
  `Tassi e costo per risultato si calcolano da ${minSample} rapporti giudicati in su (soglia proposta).`;

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

export const monthName = (month: number): string => MONTHS[month - 1] ?? String(month);

/** Periodo in parole: «novembre 2026» o «tutto il 2026». */
export const periodText = (year: number, month: number | null): string => (month === null ? `tutto il ${year}` : `${monthName(month)} ${year}`);

export interface CostPeriod {
  year: number | null;
  month: number | null;
}

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/** Anno e mese dall'indirizzo (`?anno=AAAA&mese=MM`): valori fuori regola ignorati (vale il predefinito dell'API). */
export function readCostPeriod(search: SearchParams): CostPeriod {
  const yearText = one(search.anno);
  const monthText = one(search.mese);
  const year = /^\d{4}$/.test(yearText) && Number(yearText) >= 2000 && Number(yearText) <= 2099 ? Number(yearText) : null;
  const month = year !== null && /^\d{1,2}$/.test(monthText) && Number(monthText) >= 1 && Number(monthText) <= 12 ? Number(monthText) : null;
  return { year, month };
}

/** Indirizzo della pagina per un periodo. */
export function costsHref(year: number, month: number | null): string {
  return `${AGENT_COSTS_HREF}?anno=${year}${month === null ? '' : `&mese=${month}`}`;
}

/** Domanda all'API per il periodo letto dall'indirizzo. */
export function costsApiPath(period: CostPeriod): string {
  if (period.year === null) return '/agent-reports/costs';
  return `/agent-reports/costs?year=${period.year}${period.month === null ? '' : `&month=${period.month}`}`;
}

/** Periodo prima e dopo, nei limiti 2000–2099: mese per mese, oppure anno per anno. */
export function neighbourPeriods(year: number, month: number | null): { prev: { year: number; month: number | null } | null; next: { year: number; month: number | null } | null } {
  if (month === null) {
    return { prev: year > 2000 ? { year: year - 1, month: null } : null, next: year < 2099 ? { year: year + 1, month: null } : null };
  }
  const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return { prev: prev.year >= 2000 ? prev : null, next: next.year <= 2099 ? next : null };
}

// ——— Riferimento manuale ———

export const MANUAL_BASELINE_INTRO =
  'Quanto tempo serve a una persona per ottenere a mano lo stesso risultato di un rapporto, preparazione, revisione e rilavorazione comprese. Lo misuri tu su un campione e lo dichiari qui: nessun valore proposto, nessun valore predefinito.';

export const baselineSummary = (baseline: ManualBaselineVersionResponse | null): string =>
  baseline === null
    ? 'non dichiarato'
    : `${durationMinutes(baseline.minutesPerResult)} per risultato, ${baseline.hourlyCost === null ? 'costo orario non dichiarato' : `${eurText(baseline.hourlyCost)} l’ora`}`;

/** Importo in centesimi esatti per il confronto («40», «40.0», «40.00» sono uguali); null se vuoto o non leggibile. */
function cents(value: string | null): string | null {
  if (value === null) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return value.trim();
  return (BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0'))).toString();
}

/** Conferma del riferimento: dice che cosa cambia rispetto alla versione in vigore. */
export function baselineConfirmText(
  current: ManualBaselineVersionResponse | null,
  next: { minutesPerResult: string; hourlyCost: string },
  taskTitle: string,
): { title: string; message: string } {
  const minutes = /^\d+$/.test(next.minutesPerResult.trim()) ? Number(next.minutesPerResult.trim()) : null;
  const hourly = next.hourlyCost.trim() === '' ? null : next.hourlyCost.trim();
  const minutesWords = minutes === null ? `«${next.minutesPerResult}» minuti` : durationMinutes(minutes);
  const hourlyWords = hourly === null ? 'nessun costo orario' : `${eurText(hourly)} l’ora`;
  if (current === null) {
    return {
      title: `Dichiarare il riferimento di «${taskTitle}»?`,
      message: `${minutesWords} per risultato, ${hourlyWords}. Entra negli indicatori e nell’audit con il motivo.`,
    };
  }
  const changes: string[] = [];
  if (minutes !== current.minutesPerResult) changes.push(`minuti da ${durationMinutes(current.minutesPerResult)} a ${minutesWords}`);
  if (cents(hourly) !== cents(current.hourlyCost)) {
    changes.push(`costo orario da ${current.hourlyCost === null ? 'non dichiarato' : eurText(current.hourlyCost)} a ${hourly === null ? 'non dichiarato' : eurText(hourly)}`);
  }
  return {
    title: `Salvare la versione ${current.version + 1} del riferimento di «${taskTitle}»?`,
    message:
      changes.length === 0
        ? 'Minuti e costo orario restano uguali: cambiano solo campione o motivo. La versione di prima resta nella storia.'
        : `Cambia: ${changes.join('; ')}. La versione di prima resta nella storia.`,
  };
}

export const BASELINE_OUTCOMES = {
  'riferimento-salvato': { tone: 'success', text: 'Riferimento salvato in una versione nuova: gli indicatori lo usano da adesso.' },
  'riferimento-in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo il riferimento di questo compito è cambiato: la pagina mostra la versione di adesso. Rileggila e, se serve, salva di nuovo.',
  },
} as const;
