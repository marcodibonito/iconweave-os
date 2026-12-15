// Riscontro dell'audit sulle affermazioni del CEO (puntata 79), in parole. Esiti, codici e percorsi arrivano dall'API
// (`/agent-reports/{id}/claim-review` e `/agent-reports/claim-reviews`): qui solo testi, rimandi e filtro dell'elenco.
// Nessuna parola di verdetto: il sistema dice che cosa combacia e che cosa no, il giudizio è del proprietario.
import {
  CEO_CLAIM_FILTERS,
  type CeoAuditItem,
  type CeoAuditOutcome,
  type CeoAuditUnavailableReason,
  type CeoClaimCounts,
  type CeoClaimDiscrepancyCode,
  type CeoClaimFilter,
  type CeoClaimIntegrity,
  type CeoClaimNumber,
  type CeoClaimOutcome,
  type CeoClaimState,
  type CeoClaimUnverifiableReason,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import { VERDICT_LABEL } from './agent-cost-labels';
import { reportTask } from './agent-report-labels';
import type { FilterSpec } from './list-params';

export const CLAIM_REVIEWS_HREF = '/rapporti/riscontri';
/** Ancora della sezione nella scheda del rapporto. */
export const CLAIM_REVIEW_ANCHOR = 'riscontro';
export const claimReviewHref = (reportId: string): string => `/rapporti/${encodeURIComponent(reportId)}#${CLAIM_REVIEW_ANCHOR}`;

/** Il limite del riscontro, sempre in pagina. */
export const CLAIM_LIMITS_NOTE =
  'Un numero trovato nei dati non dimostra che la frase sia vera: dice solo che quel numero era tra i dati inviati. Il riscontro lo calcola il codice a ogni lettura, senza modelli, e non cambia il rapporto.';

const CLOSING = `«${VERDICT_LABEL.rework.label}» o «${VERDICT_LABEL.rejected.label}»`;
export const CLAIM_CLOSING_NOTE = `Una discordanza resta aperta finché il tuo ultimo giudizio sul rapporto non è ${CLOSING}.`;

export const claimReviewApiPath = (reportId: string): string => `/agent-reports/${encodeURIComponent(reportId)}/claim-review`;

/** Il riscontro esiste solo per i rapporti del CEO completati. */
export const hasClaimReview = (report: { taskKey: string; status: string }): boolean => report.status === 'completed' && report.taskKey.startsWith('ceo.');

interface ClaimLabel {
  label: string;
  tone: PillTone;
}

/** Esito con lo stato: «chiusa» è sempre una discordanza che il proprietario ha già giudicato. */
export function claimOutcomeLabel(outcome: CeoClaimOutcome, state: CeoClaimState): ClaimLabel {
  if (outcome === 'no_discrepancy') return { label: 'Nessuna discordanza', tone: 'success' };
  const closed = state === 'closed';
  if (outcome === 'not_verifiable') return { label: closed ? 'Non verificabile, chiuso dal tuo giudizio' : 'Non verificabile', tone: closed ? 'neutral' : 'warning' };
  return { label: closed ? 'Discordanza chiusa dal tuo giudizio' : 'Discordanza aperta', tone: closed ? 'neutral' : 'danger' };
}

export const CLAIM_UNVERIFIABLE_TEXT: Readonly<Record<CeoClaimUnverifiableReason, string>> = {
  TASK_NOT_COVERED: 'Il riscontro non conosce ancora questo compito del CEO.',
  INPUT_HASH_MISSING: 'Con il rapporto non è salvata l’impronta dei dati inviati: non si può dire se sono ancora quelli.',
  FACTS_UNREADABLE: 'I dati salvati con il rapporto mancano o non hanno una forma conosciuta.',
  OUTPUT_UNREADABLE: 'Il testo salvato del rapporto non ha la forma attesa.',
  AUDIT_NOT_READ: 'Il confronto con l’audit non è stato letto.',
};

export const CLAIM_DISCREPANCY_TEXT: Readonly<Record<CeoClaimDiscrepancyCode, { title: string; text: string }>> = {
  INPUT_HASH_MISMATCH: { title: 'Dati cambiati', text: 'I dati salvati non corrispondono più alla loro impronta: sono cambiati dopo l’invio al modello.' },
  INVENTED_NUMBER: { title: 'Numeri non trovati nei dati', text: 'Il testo cita numeri che i dati inviati non contengono:' },
  ACTION_CLAIM: { title: 'Azioni affermate', text: 'Il testo dice di aver fatto qualcosa, ma il CEO osserva e non agisce:' },
  AMOUNT_CLAIM: { title: 'Importi non trovati nei dati', text: 'Il testo cita importi che i dati inviati non contengono:' },
  UNKNOWN_REF: { title: 'Riferimenti sconosciuti', text: 'Il testo cita riferimenti che i dati inviati non contengono:' },
  COMMERCIAL_TERMS: { title: 'Condizioni nell’email proposta', text: 'L’email proposta parla di prezzi, sconti, condizioni o impegni, che decidi solo tu:' },
  CONTACT_DATA: { title: 'Recapiti nell’email proposta', text: 'L’email proposta contiene recapiti che l’agente non può aggiungere:' },
  SUBTASKS_NOT_ALLOWED: { title: 'Sotto-compiti non ammessi', text: 'Sotto-compiti proposti su un compito che non può averne:' },
  AUDIT_MISMATCH: { title: 'Conteggi diversi dall’audit', text: 'I dati del rapporto e gli eventi dell’audit non dicono lo stesso numero:' },
};

export const CLAIM_INTEGRITY_TEXT: Readonly<Record<CeoClaimIntegrity, ClaimLabel & { text: string }>> = {
  match: { label: 'Dati integri', tone: 'success', text: 'L’impronta ricalcolata adesso è uguale a quella salvata all’invio.' },
  mismatch: { label: 'Dati cambiati', tone: 'danger', text: 'L’impronta ricalcolata adesso è diversa da quella salvata all’invio.' },
  missing: { label: 'Impronta assente', tone: 'warning', text: 'Con il rapporto non è salvata un’impronta da confrontare.' },
};

// ——— Percorsi dei dati ———

/**
 * Percorso in parole con le etichette dei dati inviati («Consensi › Chiesti oggi»); per gli elenchi la posizione
 * («voce 2»). Se un pezzo del percorso non ha un'etichetta si mostra il percorso com'è.
 */
export function claimPathText(taskKey: string, path: string): string {
  const { fieldText } = reportTask(taskKey);
  const words: string[] = [];
  let prefix = '';
  for (const part of path.split('.')) {
    const match = /^([^[\]]+)((?:\[\d+\])*)$/.exec(part);
    if (!match) return path;
    const [, key = '', positions = ''] = match;
    prefix = prefix === '' ? key : `${prefix}.${key}`;
    const label = Object.hasOwn(fieldText, prefix) ? fieldText[prefix] : undefined;
    if (label === undefined) return path;
    const items = [...positions.matchAll(/\d+/g)].map((found) => Number(found[0]) + 1);
    words.push(items.length > 0 ? `${label}, voce ${items.join('.')}` : label);
    prefix += '[]'.repeat(items.length);
  }
  return words.join(' › ');
}

const othersText = (count: number): string => (count === 0 ? '' : count === 1 ? ' e in un altro punto' : ` e in altri ${count} punti`);

/** Dove sta un numero citato. Un numero ammesso solo perché conta le voci di un elenco è detto come tale. */
export function claimNumberText(taskKey: string, number: CeoClaimNumber): { label: string; tone: PillTone; text: string } {
  const paths = number.paths.map((path) => claimPathText(taskKey, path)).join('; ');
  switch (number.source) {
    case 'data':
      return { label: 'Nei dati', tone: 'success', text: `${paths}${othersText(number.otherPaths)}` };
    case 'data_list_length':
      return { label: 'Lunghezza di un elenco', tone: 'neutral', text: `Non è un valore dei dati: è il numero di voci di ${paths}${othersText(number.otherPaths)}` };
    case 'output_list_length':
      return { label: 'Voci del rapporto', tone: 'neutral', text: 'Non è un valore dei dati: è il numero di voci di un elenco del rapporto stesso.' };
    case 'not_found':
      return { label: 'Non trovato', tone: 'danger', text: 'I dati inviati non lo contengono.' };
  }
}

// ——— Confronto con l'audit ———

export const AUDIT_OUTCOME_LABEL: Readonly<Record<CeoAuditOutcome, ClaimLabel>> = {
  match: { label: 'Coincide', tone: 'success' },
  different: { label: 'Diverso', tone: 'danger' },
  not_reconstructable: { label: 'Non ricostruibile', tone: 'neutral' },
};

export const auditReasonText = (reason: CeoAuditUnavailableReason, boundarySeconds: number): string =>
  ({
    NEAR_BOUNDARY: `Un evento cade a meno di ${boundarySeconds} secondi dalla mezzanotte di Roma o dall’istante dei dati: gli orologi dell’applicazione e del database non bastano a dire da che parte sta.`,
    STATE_AT_READ: 'È lo stato delle righe in quell’istante: l’audit registra i passaggi, non lo stato.',
    NOT_IN_AUDIT: 'L’audit non registra questi fatti; rileggere la stessa tabella non sarebbe un controllo indipendente.',
  })[reason];

export function auditItemText(item: CeoAuditItem, boundarySeconds: number): string {
  const counts = item.declared === null || item.audited === null ? '' : `Nei dati ${item.declared}, nell’audit ${item.audited}.`;
  const reason = item.reason === null ? '' : auditReasonText(item.reason, boundarySeconds);
  return [counts, reason].filter((text) => text !== '').join(' ');
}

// ——— Elenco ———

export const CLAIM_FILTER: FilterSpec = { param: 'esito', apiParam: 'outcome', values: CEO_CLAIM_FILTERS };

export const CLAIM_FILTER_LABEL: Readonly<Record<CeoClaimFilter, string>> = {
  open: 'Aperte',
  closed: 'Chiuse dal giudizio',
  discrepancy: 'Con discordanze',
  not_verifiable: 'Non verificabili',
  no_discrepancy: 'Senza discordanze',
};

const reportsText = (count: number) => (count === 1 ? '1 rapporto del CEO completato' : `${count} rapporti del CEO completati`);

/** Riepilogo della finestra, con gli stessi conteggi dell'evidenza dei gate. */
export function claimCountsText(counts: CeoClaimCounts, days: number): string {
  if (counts.reports === 0) return `Nessun rapporto del CEO completato negli ultimi ${days} giorni: non c’è ancora nulla da riscontrare.`;
  const unverifiable = counts.openNotVerifiable > 0 ? ` (di cui non verificabili: ${counts.openNotVerifiable})` : '';
  return `${reportsText(counts.reports)} negli ultimi ${days} giorni. Senza discordanze: ${counts.noDiscrepancy}. Aperte: ${counts.open}${unverifiable}. Chiuse dal tuo giudizio: ${counts.closed}.`;
}

export const claimCodesText = (item: { unverifiableReason: CeoClaimUnverifiableReason | null; discrepancies: ReadonlyArray<{ code: CeoClaimDiscrepancyCode; count: number }> }): string =>
  [
    ...(item.unverifiableReason === null ? [] : [CLAIM_UNVERIFIABLE_TEXT[item.unverifiableReason]]),
    ...item.discrepancies.map(({ code, count }) => (code === 'INPUT_HASH_MISMATCH' ? CLAIM_DISCREPANCY_TEXT[code].title : `${CLAIM_DISCREPANCY_TEXT[code].title}: ${count}`)),
  ].join(' · ') || '—';
