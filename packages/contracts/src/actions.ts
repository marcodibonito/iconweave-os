import { z } from 'zod';
import type { ApprovalStatusValue } from './approvals.js';
import { dateSchema, listQueryShape } from './common.js';
import {
  agentKeySchema,
  type AuditEventResponse,
  type AuditKind,
  type DecisionOutcome,
  type LedgerEntryResponse,
  type LedgerReconciliationResponse,
  type LedgerStatus,
  operationTypeSchema,
  RISK_LEVELS,
  type RiskLevel,
} from './governance.js';

// ---------------------------------------------------------------------------------------------------------------
// Azioni logiche (baseline v3.2, sezione 15: `GET /api/v1/actions/{id}` «stato e risultato autorizzati; nessuna nuova
// esecuzione», `POST /api/v1/actions/{id}/reconcile` «avvia verifica consentita; non equivale a retry dell'effetto»).
//
// Un'azione logica (`logical_action_id`) è la storia di una sola cosa che un agente ha chiesto di fare, dall'inizio
// alla fine: le decisioni del Governor (audit), il consenso del proprietario se serviva (`approvals`), la prenotazione
// nel registro (`external_action_ledger`, al più una riga per azione logica: vincolo unico del database), la chiamata
// al fornitore con il suo esito e l'eventuale riconciliazione. Qui c'è la sola composizione, pura e mai salvata: lo
// stesso stato per l'elenco e per la scheda. Le letture stanno in `packages/database` (`logical-actions.ts`), la
// verifica di un esito incerto passa dalla riconciliazione esistente (`requestVerification`). Nulla si crea, si
// modifica o si riesegue di qui; `POST /api/v1/actions` (la registrazione da parte di un agente) aspetta D04.
// ---------------------------------------------------------------------------------------------------------------

/** Forma di un'azione logica: la stessa dei CHECK del database (registro, consensi, email in uscita). */
export const LOGICAL_ACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

/** Identificativo nell'indirizzo (`/actions/{id}`): forma controllata, al più 200 caratteri. */
export const logicalActionIdSchema = z.string().regex(LOGICAL_ACTION_ID_PATTERN, 'Azione logica non valida');

/**
 * Stati di un'azione logica, ricavati da `actionStateOf` (mai salvati):
 * - `denied`: il Governor l'ha negata (nessun consenso, nessuna riga nel registro);
 * - `blocked`: consentita ma fermata prima della prenotazione (controllo del dominio non soddisfatto, fornitore assente);
 * - `awaiting_approval`: chiede il consenso del proprietario, non ancora deciso (anche in coda per il tetto giornaliero);
 * - `approved_not_executed`: consenso dato e non usato (in coda per il worker, o negata o fermata alla rivalutazione);
 * - `rejected`, `approval_expired`, `approval_revoked`: consenso rifiutato, scaduto (anche solo per il tempo), revocato;
 * - `queued`, `executing`: prenotata nel registro, non ancora partita o con la chiamata in corso (una lettura in volo);
 * - `completed`, `failed`: esito del fornitore (o della sua verifica) riuscito o con errore certo;
 * - `uncertain`, `reconciling`: esito incerto, verifica presso il fornitore in corso;
 * - `cancelled`: prenotazione annullata prima dell'effetto (per esempio dall'arresto di emergenza);
 * - `manually_reconciled`: chiusa a mano dal proprietario con la prova (avvenuta o non avvenuta);
 * - `no_outcome`: eventi registrati senza un esito riconoscibile (non dovrebbe accadere: si dice invece di indovinare).
 */
export const ACTION_STATES = [
  'denied',
  'blocked',
  'awaiting_approval',
  'approved_not_executed',
  'rejected',
  'approval_expired',
  'approval_revoked',
  'queued',
  'executing',
  'completed',
  'failed',
  'uncertain',
  'reconciling',
  'cancelled',
  'manually_reconciled',
  'no_outcome',
] as const;
export type ActionState = (typeof ACTION_STATES)[number];

/** Stati da guardare: in cima all'elenco ed evidenziati. */
export const UNCERTAIN_ACTION_STATES: readonly ActionState[] = ['uncertain', 'reconciling'];

/** Lettura (nessuna riga nel registro, l'esito resta nell'audit) o effetto (passa dal registro), da `OPERATIONS`. */
export const ACTION_EFFECTS = ['read', 'effect'] as const;
export type ActionEffect = (typeof ACTION_EFFECTS)[number];

/** Fasi della storia di un'azione, per raggrupparla in parole. */
export const ACTION_PHASES = ['decision', 'approval', 'execution', 'reconciliation', 'other'] as const;
export type ActionPhase = (typeof ACTION_PHASES)[number];

/** Codici d'errore propri degli indirizzi delle azioni (gli altri sono quelli della riconciliazione). */
export const ACTION_ERROR_CODES = ['ACTION_NOT_EXECUTED'] as const;
export type ActionErrorCode = (typeof ACTION_ERROR_CODES)[number];

/**
 * Perché la verifica presso il fornitore non si può avviare: l'azione non è mai arrivata al registro (negata, in
 * attesa di consenso, lettura), la riga non ha un esito incerto, una verifica è già in coda o in corso.
 */
export const ACTION_VERIFICATION_BLOCKS = ['NOT_EXECUTED', 'NOT_UNCERTAIN', 'VERIFICATION_PENDING'] as const;
export type ActionVerificationBlock = (typeof ACTION_VERIFICATION_BLOCKS)[number];

/**
 * Elenco delle azioni logiche: regola comune degli elenchi (pagine fino a `MAX_LIMIT`), filtri per stato, operazione,
 * agente, livello, lettura o effetto e periodo (giorno d'inizio nel fuso Europe/Rome, estremi compresi). Nessuna
 * ricerca testuale. Prima le incerte, poi dalla più recente.
 */
export const actionListQuerySchema = z
  .strictObject({
    limit: listQueryShape.limit,
    offset: listQueryShape.offset,
    state: z.enum(ACTION_STATES, 'Stato non valido').optional(),
    operationType: operationTypeSchema.optional(),
    agentKey: agentKeySchema.optional(),
    level: z.enum(RISK_LEVELS, 'Livello non valido: L0, L1, L2 o L3').optional(),
    effect: z.enum(ACTION_EFFECTS, 'Valore non valido: read o effect').optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Intervallo non valido: from deve precedere to',
    path: ['to'],
  });
export type ActionListQuery = z.output<typeof actionListQuerySchema>;

/** Avvio della verifica presso il fornitore: nessun dato (l'azione è nell'indirizzo, l'autore nella sessione). */
export const actionReconcileSchema = z.strictObject({});
export type ActionReconcileRequest = z.output<typeof actionReconcileSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Fatti di un'azione logica: ciò che le letture aggregate restituiscono, una riga per azione. Ingresso della
// composizione pura; nessuno di questi campi si salva.
// ---------------------------------------------------------------------------------------------------------------

/** Ultima decisione del Governor sull'azione (audit `governor_decision`, la più recente). */
export interface ActionDecisionFact {
  outcome: DecisionOutcome;
  ruleCode: string | null;
  reason: string | null;
  at: string;
}

/** Ultimo esito registrato nell'audit (`action_result`, campo `details.status`), con il codice del controllo se c'è. */
export interface ActionResultFact {
  status: string;
  code: string | null;
  reason: string | null;
  at: string;
}

export interface ActionFacts {
  logicalActionId: string;
  operationType: string | null;
  /** L'operazione è nel registro di `packages/core`: se no, «non più nel registro». */
  operationKnown: boolean;
  /** Lettura o effetto secondo il registro; null se l'operazione non c'è più. */
  registryEffect: ActionEffect | null;
  /** Lettura o effetto come l'ha scritto il Governor nella sua ultima decisione (per le operazioni tolte). */
  decisionEffect: string | null;
  riskLevel: RiskLevel | null;
  agentKey: string | null;
  resource: string | null;
  payloadHash: string | null;
  policyVersion: number | null;
  /** Primo e ultimo evento noto (audit, consenso, registro). */
  startedAt: string;
  lastActivityAt: string;
  /** Giorno d'inizio nel fuso Europe/Rome (`AAAA-MM-GG`), per il filtro del periodo. */
  startedOn: string;
  ledger: { id: string; status: LedgerStatus; manual: boolean } | null;
  /** `expiredByTime`: consenso APPROVED oltre la scadenza (lo calcola l'API con la regola del Governor). */
  approval: { id: string; status: ApprovalStatusValue; expiredByTime: boolean } | null;
  lastDecision: ActionDecisionFact | null;
  lastResult: ActionResultFact | null;
}

/** Esiti dell'audit che fermano un'azione consentita prima della prenotazione. */
const STOPPING_RESULTS: readonly string[] = ['PRECONDITION_FAILED', 'PROVIDER_NOT_REGISTERED'];

/** L'esito vale per l'ultima decisione solo se è registrato dopo (o insieme). */
const resultAfterDecision = (facts: Pick<ActionFacts, 'lastDecision' | 'lastResult'>): ActionResultFact | null => {
  const { lastDecision: decision, lastResult: result } = facts;
  if (result === null) return null;
  if (decision === null) return result;
  return Date.parse(result.at) >= Date.parse(decision.at) ? result : null;
};

/**
 * Lo stato di un'azione logica: UNA regola per elenco e scheda. Decide prima la riga del registro (se c'è, l'azione è
 * stata prenotata e il suo stato è quello della riga), poi il consenso, poi l'audit (decisione e ultimo esito dopo di
 * essa). Un'azione negata senza riga nel registro resta un'azione: `denied`.
 */
export function actionStateOf(facts: Pick<ActionFacts, 'ledger' | 'approval' | 'lastDecision' | 'lastResult' | 'registryEffect' | 'decisionEffect'>): ActionState {
  const { ledger, approval } = facts;
  if (ledger !== null) {
    switch (ledger.status) {
      case 'PENDING':
        return 'queued';
      case 'EXECUTING':
        return 'executing';
      case 'COMPLETED':
      case 'FAILED':
        if (ledger.manual) return 'manually_reconciled';
        return ledger.status === 'COMPLETED' ? 'completed' : 'failed';
      case 'UNKNOWN':
        return 'uncertain';
      case 'RECONCILING':
        return 'reconciling';
      case 'CANCELLED':
        return 'cancelled';
    }
  }
  if (approval !== null) {
    switch (approval.status) {
      case 'PENDING':
        return 'awaiting_approval';
      case 'REJECTED':
        return 'rejected';
      case 'EXPIRED':
        return 'approval_expired';
      case 'REVOKED':
        return 'approval_revoked';
      case 'APPROVED':
        return approval.expiredByTime ? 'approval_expired' : 'approved_not_executed';
      case 'CONSUMED':
        // Il consumo nasce con la prenotazione nella stessa transazione: senza riga, l'esito non è noto.
        return 'no_outcome';
    }
  }
  if (facts.lastDecision?.outcome === 'DENY') return 'denied';
  const result = resultAfterDecision(facts);
  if (result !== null) {
    if (result.status === 'READ_COMPLETED') return 'completed';
    if (result.status === 'READ_FAILED') return 'failed';
    if (STOPPING_RESULTS.includes(result.status)) return 'blocked';
  }
  // Lettura consentita senza esito: la chiamata è in volo (le letture non hanno riga nel registro).
  const effect = facts.registryEffect ?? facts.decisionEffect;
  if (facts.lastDecision?.outcome === 'ALLOW' && effect === 'read') return 'executing';
  return 'no_outcome';
}

/** Lettura o effetto: dal registro; per un'operazione tolta, dalla riga del registro o dall'ultima decisione. */
export function actionEffectOf(facts: Pick<ActionFacts, 'registryEffect' | 'decisionEffect' | 'ledger'>): ActionEffect | null {
  if (facts.registryEffect !== null) return facts.registryEffect;
  if (facts.ledger !== null) return 'effect';
  return facts.decisionEffect === 'read' || facts.decisionEffect === 'effect' ? facts.decisionEffect : null;
}

/** Che cosa ha fermato un'azione consentita prima della prenotazione (codice e motivo dall'audit), se è successo. */
export function actionStoppedBy(facts: Pick<ActionFacts, 'lastDecision' | 'lastResult' | 'ledger'>): { code: string; reason: string | null } | null {
  if (facts.ledger !== null) return null;
  const result = resultAfterDecision(facts);
  if (result === null || !STOPPING_RESULTS.includes(result.status)) return null;
  return { code: result.status === 'PRECONDITION_FAILED' ? (result.code ?? 'PRECONDITION_FAILED') : result.status, reason: result.reason };
}

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface ActionResponse {
  logicalActionId: string;
  state: ActionState;
  operationType: string | null;
  operationKnown: boolean;
  effect: ActionEffect | null;
  riskLevel: RiskLevel | null;
  agentKey: string | null;
  resource: string | null;
  payloadHash: string | null;
  policyVersion: number | null;
  startedAt: string;
  lastActivityAt: string;
  approvalId: string | null;
  approvalStatus: ApprovalStatusValue | null;
  ledgerId: string | null;
  ledgerStatus: LedgerStatus | null;
  /** Ultima decisione del Governor (regola e motivo, per dire perché è negata o non partita). */
  lastDecision: ActionDecisionFact | null;
  /** Controllo che l'ha fermata prima della prenotazione (`blocked`, o consenso dato e non partito). */
  stoppedBy: { code: string; reason: string | null } | null;
  /** Stato della riconciliazione della riga del registro, calcolato dall'API; null senza riga. */
  reconciliation: LedgerReconciliationResponse | null;
}

/** Senza la riconciliazione (che serve la coda delle verifiche, nell'API). */
export type ActionSummary = Omit<ActionResponse, 'reconciliation'>;

/** La composizione di un'azione logica dai suoi fatti. Pura: stessi fatti, stessa risposta. */
export function composeAction(facts: ActionFacts): ActionSummary {
  return {
    logicalActionId: facts.logicalActionId,
    state: actionStateOf(facts),
    operationType: facts.operationType,
    operationKnown: facts.operationKnown,
    effect: actionEffectOf(facts),
    riskLevel: facts.riskLevel,
    agentKey: facts.agentKey,
    resource: facts.resource,
    payloadHash: facts.payloadHash,
    policyVersion: facts.policyVersion,
    startedAt: facts.startedAt,
    lastActivityAt: facts.lastActivityAt,
    approvalId: facts.approval?.id ?? null,
    approvalStatus: facts.approval?.status ?? null,
    ledgerId: facts.ledger?.id ?? null,
    ledgerStatus: facts.ledger?.status ?? null,
    lastDecision: facts.lastDecision,
    stoppedBy: actionStoppedBy(facts),
  };
}

/** Filtri dell'elenco su un'azione composta (i filtri sono sui dati composti: una sola regola). */
export function actionMatches(action: ActionSummary & { startedOn: string }, query: Omit<ActionListQuery, 'limit' | 'offset'>): boolean {
  if (query.state && action.state !== query.state) return false;
  if (query.operationType && action.operationType !== query.operationType) return false;
  if (query.agentKey && action.agentKey !== query.agentKey) return false;
  if (query.level && action.riskLevel !== query.level) return false;
  if (query.effect && action.effect !== query.effect) return false;
  if (query.from && action.startedOn < query.from) return false;
  if (query.to && action.startedOn > query.to) return false;
  return true;
}

const isUncertainState = (state: ActionState): boolean => UNCERTAIN_ACTION_STATES.includes(state);

/** Ordine dell'elenco: prima le incerte, poi dalla più recente (inizio), a parità per identificativo. */
export function compareActions(a: Pick<ActionSummary, 'state' | 'startedAt' | 'logicalActionId'>, b: Pick<ActionSummary, 'state' | 'startedAt' | 'logicalActionId'>): number {
  const uncertain = Number(isUncertainState(b.state)) - Number(isUncertainState(a.state));
  if (uncertain !== 0) return uncertain;
  const time = Date.parse(b.startedAt) - Date.parse(a.startedAt);
  if (time !== 0) return time;
  return a.logicalActionId < b.logicalActionId ? -1 : a.logicalActionId > b.logicalActionId ? 1 : 0;
}

/** Fase di un evento della storia. */
export function actionPhaseOf(kind: AuditKind): ActionPhase {
  if (kind === 'governor_decision') return 'decision';
  if (kind.startsWith('approval_')) return 'approval';
  if (kind === 'action_result') return 'execution';
  if (kind === 'reconciliation' || kind === 'reconciliation_requested' || kind === 'reconciliation_manual') return 'reconciliation';
  return 'other';
}

export interface ActionHistoryItem extends AuditEventResponse {
  phase: ActionPhase;
}

/** La storia in ordine di tempo (a parità d'istante per identificativo dell'evento), con la fase di ciascun evento. */
export function actionHistory(events: readonly AuditEventResponse[]): ActionHistoryItem[] {
  return [...events]
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((event) => ({ ...event, phase: actionPhaseOf(event.kind) }));
}

/**
 * Verifica presso il fornitore: ammessa solo su una riga incerta senza una verifica già in coda o in corso (la regola è
 * quella della riconciliazione, `LedgerReconciliationResponse.verificationAllowed`); senza riga nel registro non c'è
 * nulla da verificare.
 */
export function actionVerificationOf(
  ledger: Pick<LedgerEntryResponse, 'status' | 'reconciliation'> | null,
): { allowed: boolean; blockedBy: ActionVerificationBlock | null } {
  if (ledger === null) return { allowed: false, blockedBy: 'NOT_EXECUTED' };
  if (ledger.reconciliation.verificationAllowed) return { allowed: true, blockedBy: null };
  if (ledger.reconciliation.verificationPending || ledger.status === 'RECONCILING') return { allowed: false, blockedBy: 'VERIFICATION_PENDING' };
  return { allowed: false, blockedBy: 'NOT_UNCERTAIN' };
}

/**
 * Record del dominio che l'azione logica indica, verificati nella stessa azienda: l'email in uscita (`mail:send:<id>`),
 * la registrazione di un incasso o pagamento su Fatture in Cloud con la sua fattura (`fic:payment:<id>`), la notifica
 * Telegram (`notification:<id>`), la scadenza scritta sul calendario (`calendar:<create|update|cancel>:<id>:<n>`) e le
 * esecuzioni di importazione, lettura della posta e sincronizzazione del calendario (`fic-import:<id>:…`,
 * `mail:<id>:…`, `calendar:<id>:…`).
 */
export type ActionSubject =
  | { kind: 'outbound_email'; outboundEmailId: string }
  | { kind: 'invoice_payment'; updateId: string; invoiceId: string }
  | { kind: 'notification'; messageId: string }
  | { kind: 'calendar_deadline'; deadlineId: string }
  | { kind: 'calendar_sync'; runId: string }
  | { kind: 'mail_import'; runId: string }
  | { kind: 'fic_import'; runId: string };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Candidato letto dalla sola forma dell'azione logica: il database conferma che esiste nella stessa azienda. */
export interface ActionSubjectCandidate {
  kind: ActionSubject['kind'];
  id: string;
}

const SUBJECT_PATTERNS: ReadonlyArray<{ kind: ActionSubjectCandidate['kind']; pattern: RegExp }> = [
  { kind: 'outbound_email', pattern: new RegExp(`^mail:send:(${UUID})$`) },
  { kind: 'invoice_payment', pattern: new RegExp(`^fic:payment:(${UUID})$`) },
  { kind: 'notification', pattern: new RegExp(`^notification:(${UUID})$`) },
  { kind: 'calendar_deadline', pattern: new RegExp(`^calendar:(?:create|update|cancel):(${UUID}):\\d+$`) },
  { kind: 'calendar_sync', pattern: new RegExp(`^calendar:(${UUID}):`) },
  { kind: 'mail_import', pattern: new RegExp(`^mail:(${UUID}):`) },
  { kind: 'fic_import', pattern: new RegExp(`^fic-import:(${UUID}):`) },
];

/** Il record che la forma dell'azione logica indica, se ne indica uno (da confermare nel database). */
export function actionSubjectCandidate(logicalActionId: string): ActionSubjectCandidate | null {
  for (const { kind, pattern } of SUBJECT_PATTERNS) {
    const match = pattern.exec(logicalActionId);
    if (match?.[1]) return { kind, id: match[1] };
  }
  return null;
}

/** Il consenso come lo mostra la scheda dell'azione (il resto è in `/approvals/{id}`). */
export interface ActionApprovalView {
  id: string;
  status: ApprovalStatusValue;
  expiredByTime: boolean;
  version: number;
  requestedAt: string;
  presentedAt: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  consumedAt: string | null;
  expiredAt: string | null;
}

export interface ActionDetailResponse extends ActionResponse {
  /**
   * Il payload esatto: dalla riga del registro o dal consenso (la stessa impronta). Null quando l'azione non è arrivata
   * né al registro né al consenso (negata, fermata, lettura): l'audit conserva solo l'impronta.
   */
  payload: Record<string, unknown> | null;
  payloadSource: 'ledger' | 'approval' | null;
  /** Gli eventi d'audit dell'azione logica, dal più vecchio. */
  history: ActionHistoryItem[];
  approval: ActionApprovalView | null;
  /** La riga del registro con lo stato della riconciliazione, se l'azione è stata prenotata. */
  ledger: LedgerEntryResponse | null;
  subject: ActionSubject | null;
  /** Se si può chiedere adesso la verifica presso il fornitore, o perché no. */
  verification: { allowed: boolean; blockedBy: ActionVerificationBlock | null };
}
