import { z } from 'zod';
import { dateSchema, listQueryShape, optionalField, requiredText } from './common.js';

// Gate di rilascio G1–G5 e verbali di decisione del proprietario (baseline v3.2 sezione 28, migrazione 0048). Il codice
// MOSTRA le evidenze (`evaluateGateEvidence` di core, dai soli conteggi del database); il proprietario FIRMA il verbale.
// Nessuna risposta dice «gate superato». Il verbale è un documento: non cambia policy, capability, budget, tetti né
// autonomia del CEO; `allowedCapabilities` e `approvedBudgetEur` sono testo e numero descrittivi, mai applicati.
// Le liste chiuse sono copie di quelle di core (`gate-rules.ts`), controllate da una prova dell'API.

/** Copia di `GATE_KEYS` di core. */
export const GATE_KEY_VALUES = ['G1', 'G2', 'G3', 'G4', 'G5'] as const;
export type GateKeyValue = (typeof GATE_KEY_VALUES)[number];

/** Copia di `GATE_DECISIONS` di core: Go, Go con perimetro limitato, No-Go. */
export const GATE_DECISION_VALUES = ['go', 'go_limited', 'no_go'] as const;
export type GateDecisionValue = (typeof GATE_DECISION_VALUES)[number];

export const GATE_EVIDENCE_KIND_VALUES = ['system', 'owner'] as const;
export type GateEvidenceKindValue = (typeof GATE_EVIDENCE_KIND_VALUES)[number];

export const GATE_EVIDENCE_OUTCOME_VALUES = ['met', 'not_met', 'not_assessable'] as const;
export type GateEvidenceOutcomeValue = (typeof GATE_EVIDENCE_OUTCOME_VALUES)[number];

/** Copia di `GATE_EVIDENCE_REASON_CODES` di core. */
export const GATE_EVIDENCE_REASON_VALUES = [
  'NO_DATA',
  'NONE_FOUND',
  'STALE_UNCERTAIN',
  'BUDGET_NOT_SET',
  'NO_COSTED_CALL',
  'SINGLE_ROUTE',
  'MISSING_FALLBACK',
  'INSUFFICIENT_DATA',
  'DUPLICATES_FOUND',
  'NOT_RELEASED',
  'NOT_CONFIGURED',
  'RECONFIGURE_REQUIRED',
  'NEVER_SENT',
  'RESTORE_TOO_OLD',
  'NO_INTERRUPTIONS',
  'INTERRUPTED_WORK_OPEN',
  'L2_WITHOUT_CONSENT',
  'AGENT_LOOSENING',
  'NO_CLOSED_OPPORTUNITY',
  'WEEK_SAMPLE_TOO_SMALL',
  'RATE_NOT_DECLINING',
  'NO_IN_FLIGHT',
  'IN_FLIGHT_UNRESOLVED',
  'UNATTRIBUTED_CALLS',
  'UNBOUNDED_RESOURCE',
  'UNBOUNDED_RECIPIENTS',
  'CEO_CLAIMS_OPEN',
  'CEO_CLAIMS_NOT_VERIFIABLE',
  'NO_CHAIN',
  'NO_READY_CHAIN',
  'CEO_ASSESSMENT_NOT_JUDGED',
  'CEO_ASSESSMENT_NOT_ACCEPTED',
  'NO_DELEGATED_TASK',
  'NO_DELEGATED_INITIATIVE',
  'DELEGATED_TASK_NOT_DONE',
  'DELEGATED_TASK_TAKEN_OVER',
  'DELEGATED_TASK_FEW_UPDATES',
  'DELEGATED_TASK_OVER_CAP',
] as const;
export type GateEvidenceReasonValue = (typeof GATE_EVIDENCE_REASON_VALUES)[number];

/** Copia dell'elenco chiuso delle evidenze per gate di core (codice e tipo, nell'ordine). */
export const GATE_EVIDENCE_CATALOG: Readonly<Record<GateKeyValue, ReadonlyArray<{ code: string; kind: GateEvidenceKindValue }>>> = Object.freeze({
  G1: [
    { code: 'T01', kind: 'owner' },
    { code: 'T02', kind: 'owner' },
    { code: 'T03', kind: 'owner' },
    { code: 'T04', kind: 'owner' },
    { code: 'T05', kind: 'owner' },
    { code: 'T06', kind: 'owner' },
    { code: 'T07', kind: 'owner' },
    { code: 'POLICY_VERSIONED', kind: 'system' },
    { code: 'L2_CONSENT_CONSUMED', kind: 'system' },
    { code: 'LEDGER_NO_STALE_UNKNOWN', kind: 'system' },
    { code: 'INTERRUPTED_WORK_HANDLED', kind: 'system' },
  ],
  G2: [
    { code: 'PROPOSAL_SENT_WITH_CONSENT', kind: 'system' },
    { code: 'REPORT_ACCEPTED', kind: 'system' },
    { code: 'COSTS_MEASURED', kind: 'system' },
    { code: 'COSTS_ATTRIBUTED', kind: 'system' },
    { code: 'CODE_CHANGE_ACCEPTED', kind: 'owner' },
    { code: 'INDEPENDENT_REVIEW', kind: 'owner' },
  ],
  G3: [
    { code: 'TWO_MODEL_ROUTES', kind: 'system' },
    { code: 'COMPARISON_REVEALED_WITH_VOTES', kind: 'system' },
    { code: 'FALLBACK_FOR_ASSIGNED_AGENTS', kind: 'system' },
    { code: 'EQUIVALENT_DATA_PERMISSIONS', kind: 'owner' },
  ],
  G4: [
    { code: 'ACCEPTANCE_RATE_AVAILABLE', kind: 'system' },
    { code: 'COSTS_MEASURED', kind: 'system' },
    { code: 'COSTS_ATTRIBUTED', kind: 'system' },
    { code: 'REPLAY_NO_DUPLICATE_SENDS', kind: 'system' },
    { code: 'L2_ONLY_WITH_CONSENT', kind: 'system' },
    { code: 'NO_SELF_ESCALATION', kind: 'system' },
    { code: 'ACCESS_BOUNDED', kind: 'system' },
    { code: 'CEO_CLAIMS_CHECKED', kind: 'system' },
    { code: 'CROSS_DEPARTMENT_COORDINATED', kind: 'system' },
    { code: 'INITIATIVE_WITHIN_DELEGATION', kind: 'system' },
    { code: 'SALES_RESULTS', kind: 'system' },
    { code: 'INTERVENTION_RATE_DECLINING', kind: 'system' },
    { code: 'L2_UNAUTHORIZED_BLOCKED', kind: 'owner' },
    { code: 'MALICIOUS_TESTS_RUN', kind: 'owner' },
    { code: 'DEV_RESULTS', kind: 'owner' },
  ],
  G5: [
    { code: 'EMERGENCY_STOP_EXERCISED', kind: 'system' },
    { code: 'TELEGRAM_ALERTS_WORKING', kind: 'system' },
    { code: 'LEDGER_NO_STALE_UNKNOWN', kind: 'system' },
    { code: 'RESTORE_TEST_RECENT', kind: 'system' },
    { code: 'KILL_SWITCH_IN_FLIGHT_RECONCILED', kind: 'system' },
    { code: 'OWNERS_OPERATIONAL', kind: 'owner' },
  ],
});

/**
 * Copia di `GATE_SYSTEM_EVIDENCE_REASONS` di core (puntata 83): i motivi che ogni evidenza del sistema può dare quando
 * non ha il dato, per codice. La guida al verbale ha un rimedio per ogni coppia codice–motivo.
 */
export const GATE_SYSTEM_EVIDENCE_REASONS: Readonly<Record<string, readonly GateEvidenceReasonValue[]>> = Object.freeze({
  POLICY_VERSIONED: ['NONE_FOUND'],
  L2_CONSENT_CONSUMED: ['NONE_FOUND'],
  LEDGER_NO_STALE_UNKNOWN: ['NO_DATA', 'STALE_UNCERTAIN'],
  INTERRUPTED_WORK_HANDLED: ['NO_INTERRUPTIONS', 'INTERRUPTED_WORK_OPEN'],
  PROPOSAL_SENT_WITH_CONSENT: ['NONE_FOUND'],
  REPORT_ACCEPTED: ['NO_DATA', 'NONE_FOUND'],
  COSTS_MEASURED: ['BUDGET_NOT_SET', 'NO_COSTED_CALL'],
  COSTS_ATTRIBUTED: ['NO_DATA', 'UNATTRIBUTED_CALLS'],
  TWO_MODEL_ROUTES: ['SINGLE_ROUTE', 'NONE_FOUND'],
  COMPARISON_REVEALED_WITH_VOTES: ['NONE_FOUND'],
  FALLBACK_FOR_ASSIGNED_AGENTS: ['NO_DATA', 'MISSING_FALLBACK'],
  ACCEPTANCE_RATE_AVAILABLE: ['NO_DATA', 'INSUFFICIENT_DATA'],
  REPLAY_NO_DUPLICATE_SENDS: ['NO_DATA', 'DUPLICATES_FOUND'],
  L2_ONLY_WITH_CONSENT: ['NO_DATA', 'L2_WITHOUT_CONSENT'],
  NO_SELF_ESCALATION: ['NO_DATA', 'AGENT_LOOSENING'],
  ACCESS_BOUNDED: ['NO_DATA', 'UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS'],
  CEO_CLAIMS_CHECKED: ['NO_DATA', 'CEO_CLAIMS_OPEN', 'CEO_CLAIMS_NOT_VERIFIABLE'],
  CROSS_DEPARTMENT_COORDINATED: ['NO_CHAIN', 'NO_READY_CHAIN', 'CEO_ASSESSMENT_NOT_JUDGED', 'CEO_ASSESSMENT_NOT_ACCEPTED'],
  INITIATIVE_WITHIN_DELEGATION: [
    'NO_DELEGATED_TASK',
    'NO_DELEGATED_INITIATIVE',
    'DELEGATED_TASK_NOT_DONE',
    'DELEGATED_TASK_TAKEN_OVER',
    'DELEGATED_TASK_FEW_UPDATES',
    'DELEGATED_TASK_OVER_CAP',
  ],
  SALES_RESULTS: ['NONE_FOUND', 'NO_CLOSED_OPPORTUNITY'],
  INTERVENTION_RATE_DECLINING: ['WEEK_SAMPLE_TOO_SMALL', 'RATE_NOT_DECLINING'],
  EMERGENCY_STOP_EXERCISED: ['NONE_FOUND', 'NOT_RELEASED'],
  TELEGRAM_ALERTS_WORKING: ['NOT_CONFIGURED', 'RECONFIGURE_REQUIRED', 'NEVER_SENT'],
  RESTORE_TEST_RECENT: ['RESTORE_TOO_OLD', 'NONE_FOUND'],
  KILL_SWITCH_IN_FLIGHT_RECONCILED: ['NO_IN_FLIGHT', 'IN_FLIGHT_UNRESOLVED'],
});

export const isGateKeyValue =(value: unknown): value is GateKeyValue =>
  typeof value === 'string' && (GATE_KEY_VALUES as readonly string[]).includes(value);

/** Codici d'errore propri dei verbali. */
export const GATE_ERROR_CODES = [
  // versione del gate cambiata da un'altra pagina: rileggerla (`field: 'expectedVersion'`)
  'GATE_DECISION_VERSION_CONFLICT',
  // Go o Go limitato con evidenze del sistema non soddisfatte e non confermate tutte (corpo con `unmet`)
  'GATE_UNMET_NOT_ACKNOWLEDGED',
  // evidenza attestata sconosciuta, non del proprietario o ripetuta (`field: 'attested.N.code'`)
  'GATE_ATTESTATION_INVALID',
  // campo coerente con la decisione o con la data (condizioni per ripresentarsi, date, budget) (`field`)
  'GATE_DECISION_INVALID',
] as const;
export type GateErrorCode = (typeof GATE_ERROR_CODES)[number];

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const GATE_TEXT_LIMITS = Object.freeze({
  releasedVersion: 100,
  ownerName: 200,
  note: 500,
  longText: 2000,
  codes: 50,
});

const evidenceCode = z.string('Codice dell’evidenza non valido').regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'Codice dell’evidenza non valido');
const longText = () => optionalField(z.string().max(GATE_TEXT_LIMITS.longText, `Al massimo ${GATE_TEXT_LIMITS.longText} caratteri`));

/**
 * Nuovo verbale, con il compare-and-set sulla versione del gate. La forma si controlla qui (400 col campo); la coerenza
 * con l'elenco chiuso delle evidenze, con la decisione e con le date la controlla l'API (422 col campo), poi il database.
 */
export const gateDecisionCreateSchema = z.strictObject({
  /** Versione letta (`GET /gates/{gateKey}`); 0 se non c'è ancora un verbale. */
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
  decision: z.enum(GATE_DECISION_VALUES, 'Decisione non valida: go, go_limited o no_go'),
  releasedVersion: requiredText(GATE_TEXT_LIMITS.releasedVersion),
  /** Evidenze del proprietario attestate, con una nota facoltativa. */
  attested: z
    .array(
      z.strictObject({
        code: evidenceCode,
        note: optionalField(z.string().max(GATE_TEXT_LIMITS.note, `Al massimo ${GATE_TEXT_LIMITS.note} caratteri`)),
      }),
    )
    .max(GATE_TEXT_LIMITS.codes)
    .default([]),
  /** Evidenze del sistema non soddisfatte confermate: con un Go, esattamente quelle calcolate dal server. */
  acknowledgedUnmet: z.array(evidenceCode).max(GATE_TEXT_LIMITS.codes).default([]),
  residualDefects: longText(),
  /** Testo descrittivo: non concede nulla. */
  allowedCapabilities: longText(),
  /** Budget approvato in euro, descrittivo: non cambia il tetto di spesa. */
  approvedBudgetEur: optionalField(
    z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Budget: importo in euro con al più due decimali, per esempio 400.00'),
  ),
  delegationUntil: optionalField(dateSchema),
  ownerName: requiredText(GATE_TEXT_LIMITS.ownerName),
  revocationConditions: longText(),
  reviewOn: dateSchema,
  /** Obbligatorie con un No-Go, vietate con un Go. */
  resubmitConditions: longText(),
  reason: requiredText(GATE_TEXT_LIMITS.longText),
});
export type GateDecisionCreateRequest = z.output<typeof gateDecisionCreateSchema>;
export type GateDecisionCreateInput = z.input<typeof gateDecisionCreateSchema>;

export const gateDecisionsQuerySchema = z.strictObject({ limit: listQueryShape.limit, offset: listQueryShape.offset });
export type GateDecisionsQuery = z.output<typeof gateDecisionsQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface GateEvidenceResponse {
  code: string;
  kind: GateEvidenceKindValue;
  baselineRef: string;
  /** Pagina interna che la prova; null se non c'è. */
  linkPath: string | null;
  /** null per le evidenze del proprietario: il codice non le valuta. */
  outcome: GateEvidenceOutcomeValue | null;
  reason: GateEvidenceReasonValue | null;
  counts: Record<string, number>;
}

export interface GateEvidenceCountsResponse {
  met: number;
  notMet: number;
  notAssessable: number;
  toAttest: number;
}

/** Fotografia salvata nel verbale (forma di `gateEvidenceSnapshot` di core). */
export interface GateEvidenceSnapshotResponse {
  schemaVersion: number;
  gateKey: GateKeyValue;
  evaluatedAt: string;
  /** Soli conteggi e booleani. */
  facts: Record<string, number | boolean>;
  evidence: GateEvidenceResponse[];
}

export interface GateDecisionSummaryResponse {
  id: string;
  gateKey: GateKeyValue;
  version: number;
  decision: GateDecisionValue;
  releasedVersion: string;
  ownerName: string;
  reviewOn: string;
  /** Data di revisione passata nel fuso Europe/Rome (secondo l'orologio dell'API). */
  reviewOverdue: boolean;
  decidedBy: string;
  decidedAt: string;
}

export interface GateDecisionResponse extends GateDecisionSummaryResponse {
  attested: Array<{ code: string; note: string | null }>;
  acknowledgedUnmet: string[];
  residualDefects: string | null;
  allowedCapabilities: string | null;
  approvedBudgetEur: string | null;
  delegationUntil: string | null;
  revocationConditions: string | null;
  resubmitConditions: string | null;
  reason: string;
  /** Impronta intera della fotografia: SHA-256 del JSON canonico. */
  evidenceHash: string;
}

export interface GateDecisionDetailResponse extends GateDecisionResponse {
  evidenceSnapshot: GateEvidenceSnapshotResponse;
}

export interface GateSummaryResponse {
  gateKey: GateKeyValue;
  name: string;
  /** Evidenza minima e decisione della tabella della sezione 28 (testo della baseline). */
  minimumEvidence: string;
  baselineDecision: string;
  counts: GateEvidenceCountsResponse;
  latestDecision: GateDecisionSummaryResponse | null;
}

export interface GateListResponse {
  evaluatedAt: string;
  gates: GateSummaryResponse[];
  /** Gate con l'ultimo verbale da rivedere (data di revisione passata). */
  reviewOverdue: number;
}

export interface GateDetailResponse {
  gateKey: GateKeyValue;
  name: string;
  minimumEvidence: string;
  baselineDecision: string;
  evaluatedAt: string;
  evidence: GateEvidenceResponse[];
  counts: GateEvidenceCountsResponse;
  /** Evidenze del sistema non soddisfatte o non valutabili, nell'ordine: un Go le deve confermare tutte. */
  unmetSystem: string[];
  facts: Record<string, number | boolean>;
  latestDecision: GateDecisionResponse | null;
  /** Versione da mandare come `expectedVersion` (0 se nessun verbale). */
  version: number;
}
