import { z } from 'zod';
import { dateTimeSchema, idSchema, listQueryShape, optionalField, requiredText } from './common.js';
import {
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
} from './initiatives.js';
import { delegationChangesSchema, delegationGrantSchema, type DelegationResponse } from './delegations.js';
import { DAILY_TASK_PROPOSAL_CAP_MAX, DAILY_TASK_PROPOSAL_CAP_MIN } from './task-proposal-caps.js';

/** Tetto giornaliero ammesso nella policy (copie di `DAILY_DECISION_CAP_MIN/MAX` del Governor, controllate da una prova). */
export const DAILY_DECISION_CAP_MIN = 1;
export const DAILY_DECISION_CAP_MAX = 50;

// ---------------------------------------------------------------------------------------------------------------
// Governo delle azioni: arresto di emergenza, policy a versioni con capability, agenti, audit e ledger.
// L'azienda e l'autore vengono sempre dalla sessione del proprietario, mai dal corpo della richiesta.
// Le regole (operazioni dichiarate, L3 mai concedibile, allentamento con evidenze) le applica il Governor:
// qui solo la forma delle richieste.
// ---------------------------------------------------------------------------------------------------------------

export const RISK_LEVELS = ['L0', 'L1', 'L2', 'L3'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
/** Livelli concedibili a una capability: L3 mai. */
export const GRANTABLE_LEVELS = ['L0', 'L1', 'L2'] as const;
export type GrantableLevel = (typeof GRANTABLE_LEVELS)[number];

export const LEDGER_STATUSES = ['PENDING', 'EXECUTING', 'COMPLETED', 'FAILED', 'UNKNOWN', 'RECONCILING', 'CANCELLED'] as const;
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

export const DECISION_OUTCOMES = ['ALLOW', 'REQUIRE_APPROVAL', 'DENY'] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

export const AUDIT_KINDS = [
  'governor_decision',
  'action_result',
  'reconciliation',
  'policy_changed',
  'policy_change_rejected',
  'emergency_stop_activated',
  'emergency_stop_released',
  'approval_requested',
  'approval_approved',
  'approval_rejected',
  'approval_revoked',
  'approval_consumed',
  'approval_expired',
  'approval_requeued',
  // tetto giornaliero (migrazione 0042): presentazione dalla coda (sistema) o «guarda adesso» (proprietario)
  'approval_presented',
  'reconciliation_requested',
  'reconciliation_manual',
  // modelli per agente (migrazione 0020): atti del proprietario, gli stessi di `MODEL_AUDIT_KINDS` in models.ts
  'model_catalog_changed',
  'model_assignment_changed',
  'model_override_created',
  'model_override_revoked',
  // tetto di spesa dei modelli (migrazione 0024): atto del proprietario, con il motivo
  'model_budget_changed',
  // pianificazione dei rapporti degli agenti (migrazione 0025): atto del proprietario, motivo facoltativo
  'agent_report_schedule_changed',
  // confronto tra modelli (migrazione 0026) e costo interno (migrazione 0031): atti del proprietario
  'model_comparison_created',
  'model_comparison_revealed',
  'model_comparison_cancelled',
  'internal_cost_changed',
  // giudizio del proprietario su un rapporto e riferimento manuale per compito (migrazione 0041): atti del proprietario
  'agent_report_verdict',
  'manual_baseline_changed',
  // verbale di decisione di un gate G1–G5 (migrazione 0048): atto del proprietario, un documento che non cambia nulla
  'gate_decision_recorded',
  // impostazioni dei backup (migrazione 0062): atto del proprietario, motivo facoltativo
  'backup_settings_changed',
  // conservazione dei dati (migrazione 0064): atto del proprietario, motivo facoltativo
  'retention_settings_changed',
  // deleghe a gradi (migrazione 0068): ogni uso, ammesso o negato (dell'agente), e la presa in carico del proprietario
  'delegation_evaluated',
  'agent_task_taken_over',
  // catena commerciale (migrazione 0069): avvio e annullamento sono atti del proprietario
  'commercial_chain_started',
  'commercial_chain_cancelled',
  // azioni proposte dagli agenti (migrazione 0070): esito di un'email proposta in un compito, creata o scartata (dell'agente)
  'agent_action_proposed',
  // tetto mensile per agente (migrazione 0071): atto del proprietario, con il motivo
  'agent_budget_changed',
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

/** Chiave di un agente del registro (anche nei filtri delle azioni logiche). */
export const agentKeySchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, 'Chiave agente non valida');
/** Tipo di un'operazione (anche nei filtri delle azioni logiche). */
export const operationTypeSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'Tipo di operazione non valido (per esempio mail.message.send)');
const recipientPatternSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([^@\s]+)?@[^@\s]+\.[^@\s]+$/, 'Destinatario: indirizzo (nome@dominio) o dominio (@dominio)');

/** Arresto di emergenza o ripresa: il motivo è obbligatorio e finisce nell'audit. */
export const emergencyStopSchema = z.strictObject({ reason: requiredText(1000) });
export type EmergencyStopRequest = z.output<typeof emergencyStopSchema>;
export type EmergencyStopInput = z.input<typeof emergencyStopSchema>;

export const capabilityGrantSchema = z.strictObject({
  agentKey: agentKeySchema,
  operationType: operationTypeSchema,
  maxLevel: z.enum(GRANTABLE_LEVELS, 'Livello concedibile: L0, L1 o L2 (L3 mai)'),
  /** `null` = nessun vincolo; lista vuota = nessuna risorsa. */
  allowedResources: z.array(requiredText(200)).max(50, 'Al massimo 50 risorse').nullable(),
  allowedRecipients: z.array(recipientPatternSchema).max(50, 'Al massimo 50 destinatari').nullable(),
  /** Tetto del costo dichiarato per singola azione, in centesimi. */
  maxCostCentsPerAction: z.number().int('Centesimi interi').min(0).max(100_000_000),
  expiresAt: dateTimeSchema.nullable(),
});

const capabilityRef = { agentKey: agentKeySchema, operationType: operationTypeSchema };

export const policyCommandSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('grant'), capability: capabilityGrantSchema }),
    z.strictObject({ kind: z.literal('suspend'), ...capabilityRef, reason: requiredText(1000) }),
    z.strictObject({ kind: z.literal('reactivate'), ...capabilityRef }),
    z.strictObject({ kind: z.literal('revoke'), ...capabilityRef }),
    // tetto giornaliero delle richieste di consenso: alzarlo è un allentamento (con le evidenze), abbassarlo una restrizione
    z.strictObject({
      kind: z.literal('set_daily_decision_cap'),
      cap: z
        .number()
        .int('Il tetto è un numero intero')
        .min(DAILY_DECISION_CAP_MIN, `Il tetto è almeno ${DAILY_DECISION_CAP_MIN}`)
        .max(DAILY_DECISION_CAP_MAX, `Il tetto è al massimo ${DAILY_DECISION_CAP_MAX}`),
    }),
    // tetti delle iniziative (regola 6): nuove iniziative autonome al giorno e ricerca contemporanea, stessa regola
    z.strictObject({
      kind: z.literal('set_daily_initiative_cap'),
      cap: z
        .number()
        .int('Il tetto è un numero intero')
        .min(DAILY_INITIATIVE_CAP_MIN, `Il tetto è almeno ${DAILY_INITIATIVE_CAP_MIN}`)
        .max(DAILY_INITIATIVE_CAP_MAX, `Il tetto è al massimo ${DAILY_INITIATIVE_CAP_MAX}`),
    }),
    z.strictObject({
      kind: z.literal('set_concurrent_research_cap'),
      cap: z
        .number()
        .int('Il tetto è un numero intero')
        .min(CONCURRENT_RESEARCH_CAP_MIN, `Il tetto è almeno ${CONCURRENT_RESEARCH_CAP_MIN}`)
        .max(CONCURRENT_RESEARCH_CAP_MAX, `Il tetto è al massimo ${CONCURRENT_RESEARCH_CAP_MAX}`),
    }),
    // compiti proposti dal CEO al giorno (puntata 62, Prompt 2), stessa regola
    z.strictObject({
      kind: z.literal('set_daily_task_proposal_cap'),
      cap: z
        .number()
        .int('Il tetto è un numero intero')
        .min(DAILY_TASK_PROPOSAL_CAP_MIN, `Il tetto è almeno ${DAILY_TASK_PROPOSAL_CAP_MIN}`)
        .max(DAILY_TASK_PROPOSAL_CAP_MAX, `Il tetto è al massimo ${DAILY_TASK_PROPOSAL_CAP_MAX}`),
    }),
    // deleghe a gradi (puntata 80): concedere, allargare o riattivare è un allentamento e chiede anche i gate
    z.strictObject({ kind: z.literal('grant_delegation'), delegation: delegationGrantSchema }),
    z.strictObject({ kind: z.literal('update_delegation'), delegationId: idSchema, changes: delegationChangesSchema }),
    z.strictObject({ kind: z.literal('suspend_delegation'), delegationId: idSchema, reason: requiredText(1000) }),
    z.strictObject({ kind: z.literal('reactivate_delegation'), delegationId: idSchema }),
    z.strictObject({ kind: z.literal('revoke_delegation'), delegationId: idSchema }),
  ],
  {
    error:
      'Comando non valido: grant, suspend, reactivate, revoke, set_daily_decision_cap, set_daily_initiative_cap, set_concurrent_research_cap, set_daily_task_proposal_cap, grant_delegation, update_delegation, suspend_delegation, reactivate_delegation o revoke_delegation',
  },
);

/**
 * Modifica della policy con compare-and-set: `expectedVersion` è la versione letta. Se nel frattempo è cambiata la
 * richiesta è rifiutata (409). L'allentamento (concedere, allargare, riattivare) richiede le evidenze.
 */
export const policyChangeSchema = z.strictObject({
  expectedVersion: z.number().int().min(0, 'Versione non valida'),
  command: policyCommandSchema,
  reason: requiredText(1000),
  evidence: optionalField(z.string().max(4000, 'Al massimo 4000 caratteri')),
});
export type PolicyChangeRequest = z.output<typeof policyChangeSchema>;
export type PolicyChangeInput = z.input<typeof policyChangeSchema>;

const pageShape = { limit: listQueryShape.limit, offset: listQueryShape.offset };

export const policyHistoryQuerySchema = z.strictObject(pageShape);
export type PolicyHistoryQuery = z.output<typeof policyHistoryQuerySchema>;

export const auditListQuerySchema = z.strictObject({
  ...pageShape,
  kind: z.enum(AUDIT_KINDS, 'Tipo di evento non valido').optional(),
  outcome: z.enum(DECISION_OUTCOMES, 'Esito non valido: ALLOW, REQUIRE_APPROVAL o DENY').optional(),
  ruleCode: z.string().trim().regex(/^[A-Z0-9_]{1,60}$/, 'Codice di regola non valido').optional(),
  agentKey: agentKeySchema.optional(),
  operationType: operationTypeSchema.optional(),
  ledgerId: idSchema.optional(),
});
export type AuditListQuery = z.output<typeof auditListQuerySchema>;

export const ledgerListQuerySchema = z.strictObject({
  ...pageShape,
  status: z.enum(LEDGER_STATUSES, 'Stato non valido').optional(),
  operationType: operationTypeSchema.optional(),
  agentKey: agentKeySchema.optional(),
});
export type LedgerListQuery = z.output<typeof ledgerListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Riconciliazione del proprietario: verifica presso il fornitore (eseguita dal worker), poi, se non conclude o non è
// possibile, chiusura a mano con la prova scritta. La stessa azione logica non si riesegue mai.
// ---------------------------------------------------------------------------------------------------------------

/**
 * Esiti di una verifica: confermato (`found`), mancata esecuzione verificata (`absent`), non concluso
 * (`inconclusive`), non verificabile (`unsupported`: nessun fornitore per l'operazione o fornitore senza verifica).
 */
export const VERIFICATION_OUTCOMES = ['found', 'absent', 'inconclusive', 'unsupported'] as const;
export type VerificationOutcomeValue = (typeof VERIFICATION_OUTCOMES)[number];

/** Esiti dichiarabili a mano: avvenuto (⇒ COMPLETED) o non avvenuto (⇒ FAILED). */
export const MANUAL_OUTCOMES = ['occurred', 'not_occurred'] as const;
export type ManualOutcomeValue = (typeof MANUAL_OUTCOMES)[number];

/** Perché la chiusura a mano non è ammessa: non incerta, verifica mai tentata, verifica in coda o in corso. */
export const MANUAL_CLOSE_BLOCKS = ['NOT_UNCERTAIN', 'VERIFICATION_NEVER_ATTEMPTED', 'VERIFICATION_PENDING'] as const;
export type ManualCloseBlockValue = (typeof MANUAL_CLOSE_BLOCKS)[number];

/** Un'azione incerta da più di tante ore è segnalata (baseline, sezione 14). */
export const UNCERTAIN_ESCALATION_HOURS = 24;

/** Tetti di lunghezza della prova scritta. */
export const MANUAL_EVIDENCE_MAX = { checked: 2000, remoteReference: 500, duplicatePrevention: 2000 } as const;

/** Avvio della verifica presso il fornitore: nessun dato (la riga è nell'indirizzo, l'autore nella sessione). */
export const ledgerVerificationSchema = z.strictObject({});
export type LedgerVerificationRequest = z.output<typeof ledgerVerificationSchema>;

/**
 * Chiusura a mano: sempre cosa è stato controllato e dove; per «avvenuto» il riferimento dell'effetto presso il
 * servizio (diventa il riferimento remoto della riga), per «non avvenuto» come si evita un secondo effetto.
 */
export const manualReconciliationSchema = z.discriminatedUnion(
  'outcome',
  [
    z.strictObject({
      outcome: z.literal('occurred'),
      checked: requiredText(MANUAL_EVIDENCE_MAX.checked),
      remoteReference: requiredText(MANUAL_EVIDENCE_MAX.remoteReference),
    }),
    z.strictObject({
      outcome: z.literal('not_occurred'),
      checked: requiredText(MANUAL_EVIDENCE_MAX.checked),
      duplicatePrevention: requiredText(MANUAL_EVIDENCE_MAX.duplicatePrevention),
    }),
  ],
  { error: 'Esito non valido: avvenuto o non avvenuto' },
);
export type ManualReconciliationRequest = z.output<typeof manualReconciliationSchema>;
export type ManualReconciliationInput = z.input<typeof manualReconciliationSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface EmergencyStopResponse {
  active: boolean;
  lastChangeReason: string | null;
  changedBy: string | null;
  changedAt: string | null;
  /** Azioni con esito da chiarire (EXECUTING, UNKNOWN, RECONCILING): da riconciliare prima della ripresa. */
  uncertainActions: number;
}

export interface CapabilityResponse {
  agentKey: string;
  operationType: string;
  maxLevel: GrantableLevel;
  allowedResources: string[] | null;
  allowedRecipients: string[] | null;
  maxCostCentsPerAction: number;
  expiresAt: string | null;
  suspension: { reason: string; at: string } | null;
}

/** Limiti della policy come valgono: il tetto indicato o, se manca, quello proposto. */
export interface PolicyLimitsResponse {
  /** Richieste di consenso ordinarie presentate al giorno (fuso Europe/Rome). */
  dailyDecisionCap: number;
  /** Vero se la policy non lo indica: vale il valore proposto, non approvato. */
  dailyDecisionCapIsProposed: boolean;
  /** Nuove iniziative autonome al giorno (fuso Europe/Rome). */
  dailyInitiativeCap: number;
  dailyInitiativeCapIsProposed: boolean;
  /** Iniziative di ricerca contemporanee. */
  concurrentResearchCap: number;
  concurrentResearchCapIsProposed: boolean;
  /** Compiti proposti dal CEO al giorno (fuso Europe/Rome). */
  dailyTaskProposalCap: number;
  dailyTaskProposalCapIsProposed: boolean;
}

/** Copia di `ACCESS_UNBOUNDED_REASONS` di core: permesso attivo valido su qualunque risorsa o destinatario. */
export const ACCESS_UNBOUNDED_REASON_VALUES = ['UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS'] as const;
export type AccessUnboundedReasonValue = (typeof ACCESS_UNBOUNDED_REASON_VALUES)[number];

/** Copia di `ACCESS_INFO_REASONS` di core: solo informativi, mai causa di un esito negativo. */
export const ACCESS_INFO_REASON_VALUES = ['NO_EXPIRY', 'UNUSED_RECENTLY'] as const;
export type AccessInfoReasonValue = (typeof ACCESS_INFO_REASON_VALUES)[number];

export interface AccessCaseResponse<Reason extends string> {
  agentKey: string;
  operationType: string;
  maxLevel: string;
  reason: Reason;
}

/**
 * Confini dei permessi della policy in vigore (puntata 78), calcolati alla lettura con la regola pura di core
 * (`accessBoundaryReport`), la stessa dell'evidenza `ACCESS_BOUNDED` del gate G4. Solo i permessi attivi: non sospesi,
 * non scaduti adesso (orologio dell'API), su un'operazione del registro. Non cambia nulla: restringere resta una
 * modifica della policy del proprietario.
 */
export interface PolicyAccessResponse {
  evaluatedAt: string;
  /** Giorni guardati per «mai usato» (decisioni del Governor che lo ammettono). */
  unusedDays: number;
  counts: {
    active: number;
    unboundedResource: number;
    unboundedRecipients: number;
    unboundedCapabilities: number;
    noExpiry: number;
    unusedRecently: number;
  };
  unbounded: AccessCaseResponse<AccessUnboundedReasonValue>[];
  informative: AccessCaseResponse<AccessInfoReasonValue>[];
}

/** Policy vigente; versione 0 = nessuna versione salvata, nessuna capability. */
export interface PolicyResponse {
  version: number;
  capabilities: CapabilityResponse[];
  limits: PolicyLimitsResponse;
  /** Confini dei permessi attivi (puntata 78). */
  access: PolicyAccessResponse;
  /** Deleghe come sono scritte nella policy (stato e conteggi in `GET /delegations`). */
  delegations: DelegationResponse[];
}

export interface PolicyVersionResponse {
  version: number;
  capabilities: CapabilityResponse[];
  limits: PolicyLimitsResponse;
  delegations: DelegationResponse[];
  changeKind: 'loosening' | 'restriction';
  actorKind: 'owner' | 'agent';
  actorUserId: string | null;
  actorAgentKey: string | null;
  reason: string;
  evidence: string | null;
  changes: string[];
  createdAt: string;
}

export interface AgentResponse {
  id: string;
  key: string;
  name: string;
  active: boolean;
  createdAt: string;
}

export interface AuditEventResponse {
  id: string;
  kind: AuditKind;
  actorKind: 'owner' | 'agent' | 'system';
  actorUserId: string | null;
  agentKey: string | null;
  operationType: string | null;
  riskLevel: RiskLevel | null;
  outcome: DecisionOutcome | null;
  ruleCode: string | null;
  payloadHash: string | null;
  policyVersion: number | null;
  logicalActionId: string | null;
  ledgerId: string | null;
  /** Richiesta di consenso collegata all'evento (eventi del consenso e decisioni su un'azione L2), se c'è. */
  approvalId: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface LedgerEntryResponse {
  id: string;
  logicalActionId: string;
  idempotencyKey: string;
  operationType: string;
  provider: string;
  agentKey: string;
  taskId: string | null;
  payload: Record<string, unknown>;
  payloadHash: string;
  riskLevel: RiskLevel;
  policyVersion: number;
  approvalId: string | null;
  status: LedgerStatus;
  attemptCount: number;
  leaseExpiresAt: string | null;
  /**
   * Ora dell'ultima presa in carico (reclamo del Tool Gateway, migrazione 0065). Null se la riga non è mai stata presa
   * in carico, o se lo è stata prima del 3/12/2026 (la 0065 non ricostruisce l'ora: `attemptCount` dice solo che c'è stata).
   */
  claimedAt: string | null;
  remoteOperationId: string | null;
  result: unknown;
  costCents: number | null;
  lastError: string | null;
  reconciliationEvidence: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  /** Stato della riconciliazione, calcolato dall'API: che cosa è ammesso, da quando è incerta, la prova. */
  reconciliation: LedgerReconciliationResponse;
}

/** Prova della chiusura a mano (testo scritto dal proprietario: si mostra come testo semplice). */
export interface ManualReconciliationResponse {
  outcome: ManualOutcomeValue;
  checked: string;
  remoteReference: string | null;
  duplicatePrevention: string | null;
  decidedBy: string;
  decidedAt: string;
}

export interface LedgerReconciliationResponse {
  /** Da quando l'azione è in stato incerto (null se non lo è mai stata). */
  uncertainSince: string | null;
  /** Incerta (UNKNOWN o RECONCILING) da oltre `UNCERTAIN_ESCALATION_HOURS` ore, secondo l'orologio del server. */
  overdue: boolean;
  /** Ultima verifica presso il fornitore registrata nella riga (per una riga chiusa a mano, quella che l'ha aperta). */
  lastVerification: { outcome: VerificationOutcomeValue; at: string | null } | null;
  /** Una verifica è in coda o in corso. */
  verificationPending: boolean;
  /** Si può chiedere una verifica (riga UNKNOWN, nessuna verifica in coda o in corso). */
  verificationAllowed: boolean;
  /** Si può chiudere a mano; altrimenti `manualCloseBlockedBy` dice perché. */
  manualCloseAllowed: boolean;
  manualCloseBlockedBy: ManualCloseBlockValue | null;
  /** La chiusura a mano, se c'è stata. */
  manual: ManualReconciliationResponse | null;
}

export interface LedgerEntryDetailResponse extends LedgerEntryResponse {
  /**
   * Storia dell'esito incerto, dal più vecchio: ingresso nello stato incerto, richieste di verifica, verifiche (con
   * l'esito e la prova), chiusura a mano.
   */
  reconciliationHistory: AuditEventResponse[];
}

export interface LedgerSummaryResponse {
  /** Azioni con esito incerto (UNKNOWN o RECONCILING). */
  uncertain: number;
  /** Di queste, incerte da oltre `UNCERTAIN_ESCALATION_HOURS` ore. */
  overdue: number;
  /** Di queste, quelle che il proprietario può chiudere a mano adesso. */
  manualCloseAllowed: number;
  /** Azioni EXECUTING (chiamata in corso, o lease da dichiarare scaduto). */
  executing: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Coda dei lavori (pg-boss), condivisa tra API e worker
// ---------------------------------------------------------------------------------------------------------------

/** Verifica di un'azione incerta presso il fornitore: accodata dall'API nella stessa transazione dell'audit. */
export const LEDGER_VERIFICATION_QUEUE = 'ledger-verification';
/**
 * Al più un lavoro in coda o in corso per riga (`exclusive` con la riga come chiave): una seconda richiesta mentre la
 * prima aspetta è rifiutata dalla coda stessa.
 */
export const LEDGER_VERIFICATION_QUEUE_OPTIONS = { retryLimit: 2, retryDelay: 30, expireInSeconds: 300, policy: 'exclusive' } as const;

/** Dati del lavoro: solo identificativi. */
export const ledgerVerificationJobSchema = z.strictObject({ organizationId: idSchema, ledgerId: idSchema });
export type LedgerVerificationJob = z.output<typeof ledgerVerificationJobSchema>;
