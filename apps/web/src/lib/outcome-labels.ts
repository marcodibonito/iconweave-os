// Parole del consuntivo di una trattativa e degli indicatori dell'anno (UC 01). Solo forma: tempi, importi e percentuali
// arrivano dall'API (`GET /opportunities/{id}/outcome`, `GET /opportunities/outcomes/summary`) e qui si scrivono in
// italiano, mai ricalcolati. Un'offerta inviata non è un ricavo: nessuna parola di qui lo chiama così.
import {
  type MarginReasonCodeValue,
  type OutcomeAgentCost,
  type OutcomeDurationResponse,
  type OutcomeElapsed,
  type OutcomeExpectedMargin,
  type OutcomeIndicatorResponse,
  type OutcomeInterventions,
  type OutcomeReasonCodeValue,
  type OutcomeTaskKey,
  INVOICE_SUMMARY_MAX_YEAR,
  INVOICE_SUMMARY_MIN_YEAR,
} from '@iconweave/contracts';
import { type Label, OPPORTUNITY_STAGE } from './crm-labels';
import { MARGIN_REASON_TEXT, marginPercentText, moneyText } from './margin-labels';
import { eurText } from './model-budget-labels';
import type { SearchParams } from './list-params';

/** Pagina degli indicatori dell'anno, scheda del CRM. */
export const OUTCOMES_BASE = '/crm/consuntivi';

/** Indirizzo della pagina degli indicatori per un anno. */
export const outcomesYearHref = (year: number): string => `${OUTCOMES_BASE}?anno=${year}`;

/** Anno dall'indirizzo (`?anno=AAAA`, 2000–2099); altrimenti null (vale l'anno in corso, deciso dall'API). */
export function readOutcomeYear(searchParams: SearchParams): number | null {
  const raw = searchParams.anno;
  const text = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year >= INVOICE_SUMMARY_MIN_YEAR && year <= INVOICE_SUMMARY_MAX_YEAR ? year : null;
}

/** Valori ammessi del filtro `anno` (per la regola comune degli elenchi, che lo conserva nelle pagine). */
export const OUTCOME_YEAR_VALUES: readonly string[] = Array.from(
  { length: INVOICE_SUMMARY_MAX_YEAR - INVOICE_SUMMARY_MIN_YEAR + 1 },
  (_, index) => String(INVOICE_SUMMARY_MIN_YEAR + index),
);

/** Nome del compito nel consuntivo. */
export const OUTCOME_TASK_LABEL: Readonly<Record<OutcomeTaskKey, string>> = {
  'cmo.lead_qualification': 'Qualificazione del lead (CMO)',
  'cmo.offer_draft': 'Bozza d’offerta (CMO)',
  'cto.offer_estimate': 'Stima (CTO)',
  'cfo.offer_review': 'Parere (CFO)',
  'ceo.offer_assessment': 'Valutazione (CEO)',
};

export const outcomeTaskLabel = (taskKey: string): string =>
  Object.hasOwn(OUTCOME_TASK_LABEL, taskKey) ? OUTCOME_TASK_LABEL[taskKey as OutcomeTaskKey] : taskKey;

/** Perché un tempo o un indicatore manca, in parole. */
export const OUTCOME_REASON_TEXT: Readonly<Record<OutcomeReasonCodeValue, string>> = {
  NO_LEAD: 'la trattativa non viene da un lead',
  NOT_QUALIFIED: 'il CMO non ha ancora qualificato il lead',
  NOT_SENT: 'nessuna versione dell’offerta è stata inviata',
  NOT_CLOSED: 'la trattativa è ancora aperta',
  CLOSED_AT_MISSING: 'chiusa prima che il sistema registrasse la data di chiusura',
  ACTUALS_NOT_TRACKED: 'il sistema non registra le ore lavorate né i costi effettivi della commessa',
  INSUFFICIENT_DATA: 'dati insufficienti',
  NON_POSITIVE_BASE: 'nessuna trattativa vinta su cui dividere',
};

export const outcomeReasonText = (code: string | null): string =>
  code !== null && Object.hasOwn(OUTCOME_REASON_TEXT, code) ? OUTCOME_REASON_TEXT[code as OutcomeReasonCodeValue] : 'non calcolato';

const decimal = (value: string): string => value.replace('.', ',').replace(/^-/, '−');

/** Durata come arriva: in giorni da un giorno in su, altrimenti in ore («4,0 giorni», «12,0 ore»). */
export function elapsedText(elapsed: OutcomeElapsed): string {
  const days = Number(elapsed.days);
  if (Math.abs(days) >= 1) return `${decimal(elapsed.days)} giorni`;
  return `${decimal(elapsed.hours)} ${elapsed.hours === '1.0' ? 'ora' : 'ore'}`;
}

/** Tempo del consuntivo: la durata oppure «non misurabile: <motivo>». */
export function durationText(duration: OutcomeDurationResponse): string {
  return duration.value ? elapsedText(duration.value) : `non misurabile: ${outcomeReasonText(duration.reason)}`;
}

/** Costo degli agenti (euro con quattro decimali dall'API) in forma italiana. */
export const agentCostText = (amount: string): string => eurText(amount);

/** Riga dei costi: rapporti e chiamate in parole. */
export function costCountsText(row: Pick<OutcomeAgentCost, 'reports' | 'calls'>): string {
  return `${row.reports === 1 ? '1 rapporto' : `${row.reports} rapporti`}, ${row.calls === 1 ? '1 chiamata' : `${row.calls} chiamate`}`;
}

/** Interventi del proprietario, una voce per tipo (solo quelli presenti). */
export function interventionLines(interventions: OutcomeInterventions): string[] {
  const lines: string[] = [];
  const add = (count: number, one: string, many: string) => {
    if (count > 0) lines.push(count === 1 ? one : `${count} ${many}`);
  };
  add(interventions.versionsCreated, '1 versione dell’offerta creata', 'versioni dell’offerta create');
  add(interventions.approvalsApproved, '1 invio approvato', 'invii approvati');
  add(interventions.approvalsRejected, '1 invio rifiutato', 'invii rifiutati');
  add(interventions.approvalsRevoked, '1 consenso revocato', 'consensi revocati');
  add(interventions.manualReports, '1 rapporto chiesto a mano', 'rapporti chiesti a mano');
  return lines;
}

/** Perché il margine previsto non c'è, in parole (primo motivo per importanza). */
export function expectedMarginReasonText(reasons: OutcomeExpectedMargin['reasons']): string {
  if (reasons.length === 0) return '';
  return reasons
    .map((code) =>
      code === 'NOT_SENT'
        ? 'nessuna versione dell’offerta è stata inviata'
        : Object.hasOwn(MARGIN_REASON_TEXT, code)
          ? MARGIN_REASON_TEXT[code as MarginReasonCodeValue].title.toLowerCase()
          : code,
    )
    .join('; ');
}

/** Margine previsto in breve: «da 300,00 € (20,0%) a 900,00 € (60,0%)» o il motivo. */
export function expectedMarginText(margin: OutcomeExpectedMargin): string {
  if (!margin.value) return `non calcolato: ${expectedMarginReasonText(margin.reasons)}`;
  const { value } = margin;
  return `da ${moneyText(value.marginMin, value.currency)} (${marginPercentText(value.marginMinPercent)}) a ${moneyText(value.marginMax, value.currency)} (${marginPercentText(value.marginMaxPercent)})`;
}

/** Percentuali del margine previsto in breve, per l'elenco: «20,0% – 60,0%» o «—». */
export function expectedMarginPercentText(margin: OutcomeExpectedMargin): string {
  if (!margin.value) return '—';
  return `${marginPercentText(margin.value.marginMinPercent)} – ${marginPercentText(margin.value.marginMaxPercent)}`;
}

/** Nota fissa: un'offerta inviata non è un ricavo. */
export const NOT_REVENUE_NOTE =
  'Un’offerta inviata o accettata non è un ricavo: il margine previsto viene dalla stima del CTO e dal costo giornaliero, non da fatture.';

/** Nota fissa sul margine effettivo. */
export const ACTUAL_MARGIN_NOTE =
  'Non ancora misurabile: il sistema non registra le ore lavorate né i costi effettivi della commessa, quindi non c’è un margine effettivo da confrontare con quello previsto.';

/** Indicatore: il valore già scritto, oppure il motivo con il numero dei casi e la soglia proposta. */
export function indicatorText(indicator: OutcomeIndicatorResponse, format: (value: string) => string, minSample: number): string {
  if (indicator.value !== null) return format(indicator.value);
  if (indicator.reason === 'INSUFFICIENT_DATA') {
    const cases = indicator.sample === 1 ? '1 caso' : `${indicator.sample} casi`;
    return `Dati insufficienti: ${cases}, ne servono almeno ${minSample} (soglia proposta)`;
  }
  if (indicator.reason === 'NON_POSITIVE_BASE') return 'Non calcolabile: nessuna trattativa vinta nell’anno';
  return 'Non calcolato';
}

export const percentText = (value: string): string => `${decimal(value)}%`;
export const hoursText = (value: string): string => `${decimal(value)} ore`;
export const countText = (value: string): string => decimal(value);

/** Spiegazione della soglia dei casi (proposta). */
export const minSampleNote = (minSample: number): string =>
  `Medie e quote si calcolano solo con almeno ${minSample} casi: è una soglia proposta, da confermare. Sotto, il valore manca e si dice quanti casi ci sono.`;

/** Le chiuse senza data, in parole. */
export function closedWithoutDateText(counts: { total: number; won: number; lost: number }): string | null {
  if (counts.total === 0) return null;
  const which = `${counts.won === 1 ? '1 vinta' : `${counts.won} vinte`} e ${counts.lost === 1 ? '1 persa' : `${counts.lost} perse`}`;
  return `${counts.total === 1 ? '1 trattativa è stata chiusa' : `${counts.total} trattative sono state chiuse`} prima che il sistema registrasse la data di chiusura (${which}): non si attribuiscono a nessun anno e non entrano negli indicatori.`;
}

/** Fase di chiusura in parole. */
export const closedStageLabel = (stage: 'won' | 'lost'): Label => OPPORTUNITY_STAGE[stage];
