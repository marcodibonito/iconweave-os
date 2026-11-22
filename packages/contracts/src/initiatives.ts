import { z } from 'zod';
import { dateSchema, freeText, idSchema, listQueryShape, type ListResponse, optionalField, requiredText } from './common.js';
import type { InitiativeSpendingResponse } from './initiative-journal.js';

// Registro delle iniziative (migrazione 0043; baseline v3.2 sezioni 6, 16 e 19): ipotesi strategiche o di ricerca,
// distinte da lead e trattative (si possono collegare, mai generare in automatico). Ciclo di vita, requisiti e tetti li
// applicano l'API (con `initiative-rules.ts` di core e `initiative-caps.ts` del Governor) e il database; qui stanno le
// forme delle richieste e delle risposte. Oggi nessun agente crea iniziative: il CEO è al grado A, quindi l'API crea solo
// iniziative del proprietario (`origin: 'owner'`, mai scelta da chi chiama).
// Le liste chiuse sono copie di quelle di core (`initiative-rules.ts`), controllate da una prova.

export const INITIATIVE_ORIGINS = ['owner', 'ceo', 'rnd'] as const;
export type InitiativeOrigin = (typeof INITIATIVE_ORIGINS)[number];
export const INITIATIVE_KINDS = ['strategic', 'research'] as const;
export type InitiativeKind = (typeof INITIATIVE_KINDS)[number];
export const INITIATIVE_STATUSES = [
  'DRAFT',
  'PROPOSED',
  'EVALUATING',
  'AUTHORIZED',
  'IN_PROGRESS',
  'UNDER_REVIEW',
  'BLOCKED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
] as const;
export type InitiativeStatus = (typeof INITIATIVE_STATUSES)[number];
export const EVIDENCE_CERTAINTIES = ['fact', 'inference', 'hypothesis'] as const;
export type EvidenceCertainty = (typeof EVIDENCE_CERTAINTIES)[number];
export const INITIATIVE_OUTCOMES = ['goal_met', 'goal_not_met', 'stopped'] as const;
export type InitiativeOutcome = (typeof INITIATIVE_OUTCOMES)[number];
export const INITIATIVE_DECISIONS = ['continue_with_new_decision', 'stop'] as const;
export type InitiativeDecision = (typeof INITIATIVE_DECISIONS)[number];
export const INITIATIVE_BLOCKER_CODES = [
  'ALTERNATIVES_TOO_FEW',
  'MAX_COST_MISSING',
  'DEADLINE_MISSING',
  'DEADLINE_PASSED',
  'STOP_RULE_MISSING',
  'COMPLETION_CRITERION_MISSING',
  'EVIDENCE_MISSING',
  'REPORT_INCOMPLETE',
] as const;
export type InitiativeBlockerCode = (typeof INITIATIVE_BLOCKER_CODES)[number];

/** Tetti proposti e limiti ammessi (copie di `initiative-caps.ts` del Governor, controllate da una prova). */
export const PROPOSED_DAILY_INITIATIVE_CAP = 3;
export const DAILY_INITIATIVE_CAP_MIN = 1;
export const DAILY_INITIATIVE_CAP_MAX = 20;
export const PROPOSED_CONCURRENT_RESEARCH_CAP = 2;
export const CONCURRENT_RESEARCH_CAP_MIN = 1;
export const CONCURRENT_RESEARCH_CAP_MAX = 10;

/** Codici d'errore dell'API delle iniziative. */
export const INITIATIVE_ERROR_CODES = [
  'INITIATIVE_NOT_EDITABLE',
  'INITIATIVE_VERSION_CONFLICT',
  'INITIATIVE_TRANSITION_NOT_ALLOWED',
  'INITIATIVE_REQUIREMENTS_MISSING',
  'INITIATIVE_DAILY_CAP_REACHED',
  'INITIATIVE_RESEARCH_CAP_REACHED',
] as const;
export type InitiativeErrorCode = (typeof INITIATIVE_ERROR_CODES)[number];

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const INITIATIVE_TEXT_LIMITS = Object.freeze({
  title: 200,
  objective: 1000,
  environment: 1000,
  completionCriterion: 1000,
  stopRule: 1000,
  evidenceItems: 20,
  evidenceSource: 500,
  evidenceNote: 1000,
  listItems: 10,
  listItem: 500,
  reason: 500,
  report: 2000,
});
const L = INITIATIVE_TEXT_LIMITS;

const agentKeySchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, 'Agente non valido');

/** Importo in euro maggiore di zero, al più 10 cifre intere e 2 decimali (`numeric(12,2)`). */
const positiveEuroSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Importo non valido: per esempio "1500.00", al massimo 2 decimali')
  .refine((value) => /[1-9]/.test(value), 'Il costo massimo è maggiore di zero');
/** Importo in euro non negativo (il costo effettivo può essere zero). */
const euroSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Importo non valido: per esempio "1500.00", al massimo 2 decimali');

export const initiativeEvidenceSchema = z.strictObject({
  source: requiredText(L.evidenceSource),
  certainty: z.enum(EVIDENCE_CERTAINTIES, 'Certezza: fatto, inferenza o ipotesi'),
  note: optionalField(freeText(L.evidenceNote)).transform((value) => value ?? null),
});
export type InitiativeEvidenceInput = z.input<typeof initiativeEvidenceSchema>;

const textList = (label: string) =>
  z.array(requiredText(L.listItem)).max(L.listItems, `${label}: al massimo ${L.listItems}`);

/** Contenuto di un'iniziativa: lo stesso alla creazione e alla modifica (dove ogni campo è facoltativo). */
const contentShape = {
  title: requiredText(L.title),
  objective: requiredText(L.objective),
  responsibleAgentKey: agentKeySchema,
  evidence: z.array(initiativeEvidenceSchema).max(L.evidenceItems, `Evidenze: al massimo ${L.evidenceItems}`),
  risks: textList('Rischi'),
  alternatives: textList('Alternative'),
  maxCostEur: optionalField(positiveEuroSchema),
  deadline: optionalField(dateSchema),
  environment: optionalField(freeText(L.environment)),
  completionCriterion: optionalField(freeText(L.completionCriterion)),
  stopRule: optionalField(freeText(L.stopRule)),
  leadId: optionalField(idSchema),
  opportunityId: optionalField(idSchema),
};

/**
 * Nuova iniziativa, sempre del proprietario: l'origine non si dichiara (un campo `origin` è rifiutato con 400). Nasce
 * DRAFT. Il tipo (strategica o ricerca) non cambia più.
 */
export const initiativeCreateSchema = z.strictObject({
  kind: z.enum(INITIATIVE_KINDS, 'Tipo: strategica o ricerca'),
  ...contentShape,
  evidence: contentShape.evidence.default([]),
  risks: contentShape.risks.default([]),
  alternatives: contentShape.alternatives.default([]),
});
export type InitiativeCreateRequest = z.output<typeof initiativeCreateSchema>;
export type InitiativeCreateInput = z.input<typeof initiativeCreateSchema>;

/** Modifica del contenuto, solo in DRAFT, PROPOSED o EVALUATING, con il compare-and-set sulla versione letta. */
export const initiativeUpdateSchema = z.strictObject({
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(1, 'Versione non valida'),
  title: contentShape.title.optional(),
  objective: contentShape.objective.optional(),
  responsibleAgentKey: contentShape.responsibleAgentKey.optional(),
  evidence: contentShape.evidence.optional(),
  risks: contentShape.risks.optional(),
  alternatives: contentShape.alternatives.optional(),
  maxCostEur: contentShape.maxCostEur,
  deadline: contentShape.deadline,
  environment: contentShape.environment,
  completionCriterion: contentShape.completionCriterion,
  stopRule: contentShape.stopRule,
  leadId: contentShape.leadId,
  opportunityId: contentShape.opportunityId,
});
export type InitiativeUpdateRequest = z.output<typeof initiativeUpdateSchema>;
export type InitiativeUpdateInput = z.input<typeof initiativeUpdateSchema>;

/**
 * Consuntivo scritto con l'ingresso in COMPLETED. I campi sono facoltativi nella forma perché i mancanti li dica l'API con
 * il codice `REPORT_INCOMPLETE` e il campo (`report.outcome`, …), come ogni altro requisito.
 */
export const initiativeReportSchema = z.strictObject({
  outcome: z.enum(INITIATIVE_OUTCOMES, 'Esito: obiettivo raggiunto, non raggiunto o fermata').optional(),
  actualCostEur: optionalField(euroSchema),
  decision: z.enum(INITIATIVE_DECISIONS, 'Decisione: proseguire con una decisione nuova o fermarsi').optional(),
  report: optionalField(freeText(L.report)),
});
export type InitiativeReportInput = z.input<typeof initiativeReportSchema>;

/** Cambio di stato con il compare-and-set sulla versione letta; il motivo dove serve, il consuntivo solo per chiudere. */
export const initiativeTransitionSchema = z.strictObject({
  to: z.enum(INITIATIVE_STATUSES, 'Stato non valido'),
  expectedVersion: z.number('Versione non valida').int('Versione non valida').min(1, 'Versione non valida'),
  reason: optionalField(freeText(L.reason)),
  report: initiativeReportSchema.optional(),
});
export type InitiativeTransitionRequest = z.output<typeof initiativeTransitionSchema>;
export type InitiativeTransitionInput = z.input<typeof initiativeTransitionSchema>;

export const initiativeListQuerySchema = z.strictObject({
  ...listQueryShape,
  status: z.enum(INITIATIVE_STATUSES, 'Filtro dello stato non valido').optional(),
  kind: z.enum(INITIATIVE_KINDS, 'Filtro del tipo non valido: strategic o research').optional(),
  origin: z.enum(INITIATIVE_ORIGINS, "Filtro dell'origine non valido: owner, ceo o rnd").optional(),
});
export type InitiativeListQuery = z.output<typeof initiativeListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface InitiativeEvidence {
  source: string;
  certainty: EvidenceCertainty;
  note: string | null;
}

export interface InitiativeBlocker {
  code: InitiativeBlockerCode;
  field: string;
}

/** Tetti in uso e conteggi di adesso. `*IsProposed` vero se la policy non li fissa: vale il valore proposto. */
export interface InitiativeCapsResponse {
  dailyInitiativeCap: number;
  dailyIsProposed: boolean;
  /** Iniziative con origine diversa dal proprietario create oggi (fuso Europe/Rome). */
  autonomousToday: number;
  concurrentResearchCap: number;
  researchIsProposed: boolean;
  /** Iniziative di ricerca in AUTHORIZED, IN_PROGRESS, UNDER_REVIEW o BLOCKED. */
  researchActive: number;
  /** Oggi nel fuso Europe/Rome, `AAAA-MM-GG`. */
  today: string;
}

export interface InitiativeResponse {
  id: string;
  origin: InitiativeOrigin;
  kind: InitiativeKind;
  title: string;
  objective: string;
  responsibleAgentKey: string;
  evidence: InitiativeEvidence[];
  risks: string[];
  alternatives: string[];
  maxCostEur: string | null;
  deadline: string | null;
  environment: string | null;
  completionCriterion: string | null;
  stopRule: string | null;
  leadId: string | null;
  opportunityId: string | null;
  status: InitiativeStatus;
  outcome: InitiativeOutcome | null;
  actualCostEur: string | null;
  decision: InitiativeDecision | null;
  report: string | null;
  reviewedBy: string | null;
  completedAt: string | null;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Costo effettivo dichiarato oltre il costo massimo: calcolato alla lettura, mai salvato. */
  overBudget: boolean;
  /** Scadenza passata su un'iniziativa non finale (fuso Europe/Rome): calcolato alla lettura, mai salvato. */
  overdue: boolean;
  /** Totale speso dal diario (spese meno storni) e residuo rispetto al costo massimo: calcolati alla lettura. */
  spending: InitiativeSpendingResponse;
}

export interface InitiativeTransitionResponse {
  id: string;
  version: number;
  fromStatus: InitiativeStatus | null;
  toStatus: InitiativeStatus;
  reason: string | null;
  actorUserId: string | null;
  actorAgentKey: string | null;
  createdAt: string;
}

/** Un cambio di stato ammesso da quello di adesso, con ciò che chiede. */
export interface InitiativeNextTransition {
  to: InitiativeStatus;
  reasonRequired: boolean;
  /** Solo per COMPLETED: il consuntivo. */
  reportRequired: boolean;
  /** Requisiti mancanti del contenuto (per COMPLETED il consuntivo si scrive con la richiesta, quindi qui non compare). */
  blockers: InitiativeBlocker[];
}

export interface InitiativeDetailResponse extends InitiativeResponse {
  /** Storia dalla creazione, in ordine di versione. */
  transitions: InitiativeTransitionResponse[];
  allowedTransitions: InitiativeNextTransition[];
  /** Requisiti mancanti per il passo in avanti del ciclo (per esempio da EVALUATING ad AUTHORIZED). */
  blockers: InitiativeBlocker[];
  editable: boolean;
  /** Nome del lead collegato, se c'è (contatto o azienda). */
  lead: { id: string; name: string } | null;
  opportunity: { id: string; title: string } | null;
  caps: InitiativeCapsResponse;
  /** Il diario si scrive adesso: AUTHORIZED, IN_PROGRESS, BLOCKED o UNDER_REVIEW. */
  journalOpen: boolean;
  /**
   * Solo per un'iniziativa conclusa: costo effettivo dichiarato meno totale del diario (esatto). Null negli altri stati.
   * Il costo effettivo lo dichiara il proprietario: la differenza si mostra, non blocca nulla.
   */
  costDifference: { differenceEur: string; matches: boolean } | null;
}

export interface InitiativeListResponse extends ListResponse<InitiativeResponse> {
  caps: InitiativeCapsResponse;
}

export interface InitiativeSummaryResponse {
  byStatus: Record<InitiativeStatus, number>;
  total: number;
  caps: InitiativeCapsResponse;
}
