import { z } from 'zod';
import { idSchema, listQueryShape, requiredText } from './common.js';
import { LEAD_QUALIFICATION_TASK } from './lead-qualification.js';
import { OFFER_ASSESSMENT_TASK } from './offer-assessment.js';
import { OFFER_DRAFT_TASK } from './offer-draft.js';
import { OFFER_ESTIMATE_TASK } from './offer-estimate.js';
import { OFFER_REVIEW_TASK } from './offer-review.js';
import type { ModelDataRegion, ModelRouteValue } from './models.js';

// ---------------------------------------------------------------------------------------------------------------
// Catena commerciale (puntata 82; baseline sezione 17, UC 01: «CMO qualifica, CTO stima, CFO margine, offerta
// versionata, CEO valuta»)
// ---------------------------------------------------------------------------------------------------------------
// Il proprietario, per UNA trattativa aperta, avvia a mano la catena con un tetto in euro scritto da lui. I passi
// partono in fila sulla strada dei rapporti (coda `agent-report`, `ModelGateway`, tetto di spesa generale), ognuno
// accodato nella transazione che completa il precedente; la versione in bozza la crea il codice dalla bozza del CMO.
// La catena si ferma col motivo al primo problema, MAI un nuovo tentativo, e termina in `ready_for_consent`: non crea
// email, richieste di consenso né righe del registro delle azioni, e non cambia lo stato della trattativa (regole 1, 2,
// 3, 6, 7, 11).

/** Passo della creazione della versione in bozza: lo fa il codice, non un agente. */
export const COMMERCIAL_CHAIN_PROPOSAL_STEP = 'proposal_version' as const;

/** Passi in ordine fisso (lo stesso elenco del CHECK `commercial_chain_steps_valid` del database). */
export const COMMERCIAL_CHAIN_STEPS = [
  LEAD_QUALIFICATION_TASK,
  OFFER_DRAFT_TASK,
  COMMERCIAL_CHAIN_PROPOSAL_STEP,
  OFFER_ESTIMATE_TASK,
  OFFER_REVIEW_TASK,
  OFFER_ASSESSMENT_TASK,
] as const;
export type CommercialChainStep = (typeof COMMERCIAL_CHAIN_STEPS)[number];
/** I passi che sono rapporti degli agenti. */
export type CommercialChainReportStep = Exclude<CommercialChainStep, typeof COMMERCIAL_CHAIN_PROPOSAL_STEP>;
export const COMMERCIAL_CHAIN_REPORT_STEPS = COMMERCIAL_CHAIN_STEPS.filter(
  (step): step is CommercialChainReportStep => step !== COMMERCIAL_CHAIN_PROPOSAL_STEP,
);

export const isCommercialChainStep = (value: unknown): value is CommercialChainStep =>
  typeof value === 'string' && (COMMERCIAL_CHAIN_STEPS as readonly string[]).includes(value);
export const isCommercialChainReportStep = (value: unknown): value is CommercialChainReportStep =>
  isCommercialChainStep(value) && value !== COMMERCIAL_CHAIN_PROPOSAL_STEP;

/**
 * Passi di una catena: la qualificazione del lead solo se la trattativa ha un lead senza una qualificazione completata
 * con i controlli superati; poi sempre bozza, versione, stima, parere e valutazione.
 */
export function commercialChainPlan(needsQualification: boolean): CommercialChainStep[] {
  return COMMERCIAL_CHAIN_STEPS.filter((step) => needsQualification || step !== LEAD_QUALIFICATION_TASK);
}

/** Il passo dopo `current` nel piano, oppure null se è l'ultimo (o non è nel piano). */
export function commercialChainNextStep(plan: readonly CommercialChainStep[], current: CommercialChainStep): CommercialChainStep | null {
  const index = plan.indexOf(current);
  if (index === -1 || index === plan.length - 1) return null;
  return plan[index + 1] ?? null;
}

/**
 * Stati: in corso; pronta per il consenso (tutti i passi fatti, versione in bozza creata: l'invio resta del
 * proprietario); ferma col motivo; annullata dal proprietario.
 */
export const COMMERCIAL_CHAIN_STATUSES = ['running', 'ready_for_consent', 'stopped', 'cancelled'] as const;
export type CommercialChainStatus = (typeof COMMERCIAL_CHAIN_STATUSES)[number];

/** Codici d'arresto (stessi del CHECK `commercial_chains_stop_code_ck`). */
export const COMMERCIAL_CHAIN_STOP_CODES = [
  /** Il rapporto del passo è stato negato (modello non assegnato, tetto di spesa generale, regione…): `stopDetail`. */
  'STEP_DENIED',
  /** Il rapporto del passo non è riuscito (errore del modello, risposta fuori forma…): `stopDetail`. */
  'STEP_FAILED',
  /** Il rapporto del passo si è interrotto (lease scaduto, coda persa, worker fermato o perso): mai ripreso da solo. */
  'STEP_INTERRUPTED',
  /** I controlli deterministici sulla risposta hanno trovato errori gravi. */
  'CHECKS_FAILED',
  /** La bozza del CMO non si può usare per la versione (voci non attive o senza aliquota): `stopDetail`. */
  'DRAFT_NOT_USABLE',
  /** La versione non si è potuta scrivere (regole di importi, IVA o listino): `stopDetail`. */
  'PROPOSAL_INVALID',
  /** Il margine della versione non si calcola (costo interno mancante, voci senza tipo, soli prodotti…): `stopDetail`. */
  'MARGIN_NOT_AVAILABLE',
  /** La trattativa si è chiusa. */
  'OPPORTUNITY_CLOSED',
  /** Arresto di emergenza attivo. */
  'EMERGENCY_STOP',
  /** Il costo massimo del passo non sta nel residuo del tetto della catena (o una chiamata non ci stava). */
  'CHAIN_BUDGET_REACHED',
  /** Il passo successivo non può partire (nessun modello ammesso, tetto di spesa assente, un rapporto già in corso…). */
  'STEP_NOT_STARTABLE',
  /**
   * L'avanzamento dopo un passo completato non è riuscito per un errore inatteso (del database o del codice): il rapporto
   * del passo resta completato, la catena si ferma qui. Non dipende dalla configurazione del proprietario: si chiede di
   * nuovo la catena quando il problema è risolto.
   */
  'ADVANCE_FAILED',
] as const;
export type CommercialChainStopCode = (typeof COMMERCIAL_CHAIN_STOP_CODES)[number];

/** Codice d'esito di un rapporto che dice «interrotto» (stessi della ripresa dopo un crash, più la coda persa). */
export const COMMERCIAL_CHAIN_INTERRUPTION_OUTCOMES = ['WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED', 'QUEUE_EXPIRED'] as const;

/** Codice d'esito con cui l'annullamento chiude un passo accodato e non ancora preso (rapporto `denied`). */
export const COMMERCIAL_CHAIN_CANCELLED_OUTCOME = 'CHAIN_CANCELLED' as const;
/** Codice della porta dei modelli: la chiamata non ci sta nel residuo del tetto della catena (riga `denied`). */
export const COMMERCIAL_CHAIN_BUDGET_DENY_CODE = 'CHAIN_BUDGET_REACHED' as const;

/**
 * Da un rapporto della catena chiuso senza completarsi al codice d'arresto: la stessa regola del trigger
 * `agent_reports_chain_stop` del database (una prova le confronta). Null = nessun arresto (l'annullamento, che ha già
 * chiuso la catena).
 */
export function commercialChainStopForReport(status: 'failed' | 'denied', outcomeCode: string | null): CommercialChainStopCode | null {
  if (outcomeCode === COMMERCIAL_CHAIN_CANCELLED_OUTCOME) return null;
  if (outcomeCode === 'EMERGENCY_STOP') return 'EMERGENCY_STOP';
  if (outcomeCode === COMMERCIAL_CHAIN_BUDGET_DENY_CODE) return 'CHAIN_BUDGET_REACHED';
  if (outcomeCode === 'SUBJECT_CLOSED') return 'OPPORTUNITY_CLOSED';
  if (outcomeCode === 'MARGIN_NOT_AVAILABLE') return 'MARGIN_NOT_AVAILABLE';
  if (outcomeCode !== null && (COMMERCIAL_CHAIN_INTERRUPTION_OUTCOMES as readonly string[]).includes(outcomeCode)) return 'STEP_INTERRUPTED';
  return status === 'denied' ? 'STEP_DENIED' : 'STEP_FAILED';
}

/** Tipi degli esiti della catena (sola aggiunta, `commercial_chain_events`). */
export const COMMERCIAL_CHAIN_EVENT_KINDS = ['started', 'step_queued', 'proposal_created', 'ready_for_consent', 'stopped', 'cancelled'] as const;
export type CommercialChainEventKind = (typeof COMMERCIAL_CHAIN_EVENT_KINDS)[number];

/** Ostacoli dell'avvio (anteprima e avvio): con uno qualsiasi la catena non parte. */
export const COMMERCIAL_CHAIN_BLOCKERS = [
  /** La trattativa è chiusa (vinta o persa). */
  'OPPORTUNITY_CLOSED',
  /** C'è già una catena in corso per questa trattativa (`runningChainId`). */
  'CHAIN_RUNNING',
  /** Arresto di emergenza attivo. */
  'EMERGENCY_STOP',
  /** Nessun tetto di spesa dei modelli: nessuna chiamata parte. */
  'BUDGET_NOT_SET',
  /** Per un passo nessun modello è ammesso (agente senza modello, regione, forzatura scaduta…): vedi il passo. */
  'STEP_MODEL_DENIED',
  /** Per un passo il costo massimo non si calcola (strada senza tetto d'uscita, valuta senza cambio): vedi il passo. */
  'STEP_COST_UNKNOWN',
  /** Costo giornaliero interno non dichiarato: il margine non si calcolerebbe e il CFO non partirebbe. */
  'INTERNAL_COST_NOT_SET',
  /** Nessuna voce attiva nel listino nella valuta della trattativa: niente bozza d'offerta. */
  'CATALOG_EMPTY',
  /** Uno dei rapporti dei passi è già in coda o in corso per questa trattativa (o per il suo lead). */
  'REPORT_PENDING',
  /**
   * Il costo massimo dei passi di un agente non sta nel residuo del suo tetto mensile, o il suo tetto è zero (puntata
   * 86): la catena si fermerebbe a quel passo. Quali agenti: `agentsOverBudget`.
   */
  'BUDGET_AGENT_MONTH_EXCEEDED',
] as const;
export type CommercialChainBlocker = (typeof COMMERCIAL_CHAIN_BLOCKERS)[number];

/** Avvisi dell'anteprima: non fermano l'avvio, ma il proprietario li vede. */
export const COMMERCIAL_CHAIN_WARNINGS = [
  /** Voci attive del listino nella valuta senza tipo o senza aliquota: se la bozza le usa, la catena si ferma. */
  'CATALOG_ITEMS_INCOMPLETE',
  /** Il costo massimo in tutto supera il residuo del mese del tetto di spesa generale. */
  'TOTAL_OVER_MONTH_REMAINING',
  /** Il costo massimo in tutto supera il residuo del giorno del tetto di spesa generale. */
  'TOTAL_OVER_DAY_REMAINING',
] as const;
export type CommercialChainWarning = (typeof COMMERCIAL_CHAIN_WARNINGS)[number];

/** Perché la qualificazione del lead non è tra i passi. */
export const COMMERCIAL_CHAIN_QUALIFICATION_SKIPS = ['NO_LEAD', 'ALREADY_QUALIFIED'] as const;
export type CommercialChainQualificationSkip = (typeof COMMERCIAL_CHAIN_QUALIFICATION_SKIPS)[number];

/** Errori della catena (oltre a 400 e 404). */
export const COMMERCIAL_CHAIN_ERROR_CODES = [
  /** Un ostacolo dell'avvio: `blockers` dice quali (422). */
  'COMMERCIAL_CHAIN_BLOCKED',
  /** Una catena è già in corso per la trattativa (409, con `chainId`). */
  'COMMERCIAL_CHAIN_RUNNING',
  /** Il costo massimo ricalcolato non è quello confermato: rileggere l'anteprima (409, con `maxCostEur`). */
  'COMMERCIAL_CHAIN_COST_CHANGED',
  /** Tetto sotto il costo massimo senza la conferma esplicita (422, `field: 'capEur'`). */
  'COMMERCIAL_CHAIN_CAP_BELOW_MAX',
  /** Annullamento di una catena già finita (409). */
  'COMMERCIAL_CHAIN_NOT_RUNNING',
] as const;
export type CommercialChainErrorCode = (typeof COMMERCIAL_CHAIN_ERROR_CODES)[number];

/** Tetto della catena in euro: maggiore di zero, al più 10 000, al più due decimali (lo stesso del confronto). */
export const COMMERCIAL_CHAIN_CAP_MAX_EUR = 10_000;
export const commercialChainCapSchema = z
  .string('Tetto non valido')
  .trim()
  .regex(/^\d{1,5}(?:\.\d{1,2})?$/, 'Tetto in euro con il punto e al più due decimali, per esempio 5.00')
  .refine((value) => Number(value) > 0 && Number(value) <= COMMERCIAL_CHAIN_CAP_MAX_EUR, 'Tetto maggiore di zero e al più 10000 euro');

/** Anteprima: la trattativa. Nessuna scrittura. */
export const commercialChainPreviewQuerySchema = z.strictObject({ opportunityId: idSchema });
export type CommercialChainPreviewQuery = z.output<typeof commercialChainPreviewQuerySchema>;

/**
 * Avvio: la trattativa, il tetto scritto dal proprietario (nessun valore proposto) e il costo massimo in tutto che ha
 * visto nell'anteprima (`expectedMaxCostEur`, quattro decimali): se il ricalcolo è diverso ⇒ 409
 * `COMMERCIAL_CHAIN_COST_CHANGED`. Un tetto sotto il costo massimo vuole `acceptCapBelowMax: true` (la catena potrebbe
 * fermarsi prima della fine con `CHAIN_BUDGET_REACHED`).
 */
export const commercialChainStartSchema = z.strictObject({
  opportunityId: idSchema,
  capEur: commercialChainCapSchema,
  expectedMaxCostEur: z.string('Costo massimo non valido').trim().regex(/^\d{1,12}\.\d{4}$/, 'Costo massimo non valido'),
  acceptCapBelowMax: z.boolean('Indica sì o no').default(false),
});
export type CommercialChainStartRequest = z.output<typeof commercialChainStartSchema>;
export type CommercialChainStartInput = z.input<typeof commercialChainStartSchema>;

/** Annullamento: il motivo è obbligatorio e finisce nell'audit. */
export const commercialChainCancelSchema = z.strictObject({ reason: requiredText(500) });
export type CommercialChainCancelRequest = z.output<typeof commercialChainCancelSchema>;

export const commercialChainListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  opportunityId: idSchema.optional(),
  status: z.enum(COMMERCIAL_CHAIN_STATUSES, 'Stato non valido').optional(),
});
export type CommercialChainListQuery = z.output<typeof commercialChainListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Una voce del modello che il passo userebbe (principale, poi riserva), con il suo costo massimo. */
export interface CommercialChainStepCandidate {
  role: 'primary' | 'fallback';
  entryId: string;
  route: ModelRouteValue;
  modelId: string;
  region: ModelDataRegion;
  /** Ammessa solo con una forzatura del proprietario. */
  forced: boolean;
  /** Costo massimo di una chiamata a questa voce (quattro decimali), o null se non si calcola. */
  maxCostEur: string | null;
}

/** Un passo nell'anteprima: chi lo fa, con quale modello e regione, e quanto costa al più. */
export interface CommercialChainPreviewStep {
  step: CommercialChainStep;
  /** Agente del passo (null per la versione, che fa il codice). */
  agentKey: string | null;
  /** Modello ammesso adesso (null per la versione). */
  allowed: boolean | null;
  /** Codice del rifiuto della decisione o del costo (`BUDGET_*`, `MODEL_*`…), se il passo non partirebbe. */
  denyCode: string | null;
  candidates: CommercialChainStepCandidate[];
  /** Costo massimo del passo: la somma dei costi massimi delle voci che proverebbe (quattro decimali); 0 per la versione. */
  maxCostEur: string | null;
}

export interface CommercialChainPreviewResponse {
  opportunityId: string;
  currency: string;
  steps: CommercialChainPreviewStep[];
  /** La qualificazione del lead non è tra i passi: perché. */
  qualificationSkipped: CommercialChainQualificationSkip | null;
  /** Costo massimo in tutto (quattro decimali), null se un passo non si calcola. */
  maxCostEur: string | null;
  budget: {
    configured: boolean;
    monthRemainingEur: string | null;
    dayRemainingEur: string | null;
  };
  emergencyStopActive: boolean;
  runningChainId: string | null;
  blockers: CommercialChainBlocker[];
  warnings: CommercialChainWarning[];
  /** Agenti il cui tetto mensile non regge il costo massimo dei loro passi (puntata 86); assente nelle risposte di prima. */
  agentsOverBudget?: string[];
  canStart: boolean;
  /** Sempre vero: nulla parte verso il cliente (nessuna email, nessuna richiesta di consenso). */
  sendsNothing: true;
}

/** Stato di un passo, calcolato alla lettura dalla catena e dal suo rapporto. */
export const COMMERCIAL_CHAIN_STEP_STATES = ['pending', 'queued', 'running', 'completed', 'failed', 'denied', 'not_reached'] as const;
export type CommercialChainStepState = (typeof COMMERCIAL_CHAIN_STEP_STATES)[number];

export interface CommercialChainStepView {
  step: CommercialChainStep;
  state: CommercialChainStepState;
  /** Rapporto del passo (null per la versione e per i passi non ancora accodati). */
  reportId: string | null;
  outcomeCode: string | null;
  /** Controlli sulla risposta superati (null se il passo non ne ha, o non è completato). */
  checksPassed: boolean | null;
  /** Costo massimo controllato all'accodamento (quattro decimali). */
  maxCostEur: string | null;
  /** Addebitato e ancora prenotato delle chiamate del rapporto (quattro decimali). */
  chargedEur: string;
  reservedEur: string;
  queuedAt: string | null;
  finishedAt: string | null;
}

export interface CommercialChainEventView {
  kind: CommercialChainEventKind;
  step: CommercialChainStep | null;
  reportId: string | null;
  proposalId: string | null;
  code: string | null;
  maxCostEur: string | null;
  committedEur: string | null;
  at: string;
}

export interface CommercialChainResponse {
  id: string;
  opportunityId: string;
  status: CommercialChainStatus;
  plannedSteps: CommercialChainStep[];
  currentStep: CommercialChainStep;
  capEur: string;
  /** Costo massimo in tutto confermato all'avvio. */
  maxCostEur: string;
  /** Addebitato più prenotato delle chiamate dei rapporti della catena, e le due parti, e il residuo del tetto. */
  committedEur: string;
  chargedEur: string;
  reservedEur: string;
  remainingEur: string;
  startedAt: string;
  startedBy: string;
  finishedAt: string | null;
  stopCode: CommercialChainStopCode | null;
  stopDetail: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  /** Versione in bozza creata dalla catena. */
  proposalId: string | null;
  proposalVersion: number | null;
  steps: CommercialChainStepView[];
  events: CommercialChainEventView[];
}

export type CommercialChainListItem = Omit<CommercialChainResponse, 'events'>;
