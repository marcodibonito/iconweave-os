// Regole pure delle iniziative (baseline v3.2 sezione 16 «Workflow task e iniziative» e sezione 19 «UC 03 Iniziative
// del CEO e Ricerca»): ciclo di vita, requisiti per entrare in uno stato, motivo obbligatorio, scostamenti calcolati
// (costo oltre il massimo, scadenza passata), mai salvati. Le stesse regole le impone il database (migrazione 0043);
// qui servono all'API per rispondere con i codici e i campi prima di scrivere, e all'interfaccia per spiegarle.
// Nessun modello decide: un'iniziativa la crea, la autorizza e la chiude una persona (oggi il CEO è al grado A).

/** Chi l'ha proposta: il proprietario, il CEO (dal grado C) o la Ricerca. */
export const INITIATIVE_ORIGINS = ['owner', 'ceo', 'rnd'] as const;
export type InitiativeOrigin = (typeof INITIATIVE_ORIGINS)[number];

/** Ipotesi strategica o di ricerca: solo le seconde contano nel tetto della ricerca contemporanea. */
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

/** Grado di certezza di un'evidenza: il dossier distingue fatti, inferenze e ipotesi. */
export const EVIDENCE_CERTAINTIES = ['fact', 'inference', 'hypothesis'] as const;
export type EvidenceCertainty = (typeof EVIDENCE_CERTAINTIES)[number];

/** Esito del consuntivo: obiettivo raggiunto, non raggiunto, fermata per la regola di arresto o per scelta. */
export const INITIATIVE_OUTCOMES = ['goal_met', 'goal_not_met', 'stopped'] as const;
export type InitiativeOutcome = (typeof INITIATIVE_OUTCOMES)[number];

/** Decisione del consuntivo: proseguire chiede una decisione nuova (una fase successiva è un'iniziativa nuova). */
export const INITIATIVE_DECISIONS = ['continue_with_new_decision', 'stop'] as const;
export type InitiativeDecision = (typeof INITIATIVE_DECISIONS)[number];

/** Transizioni ammesse. CANCELLED da ogni stato non finale; la revisione negativa riporta a IN_PROGRESS. */
export const INITIATIVE_TRANSITIONS: Readonly<Record<InitiativeStatus, readonly InitiativeStatus[]>> = Object.freeze({
  DRAFT: ['PROPOSED', 'CANCELLED'],
  PROPOSED: ['EVALUATING', 'CANCELLED'],
  EVALUATING: ['AUTHORIZED', 'REJECTED', 'CANCELLED'],
  AUTHORIZED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['UNDER_REVIEW', 'BLOCKED', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'CANCELLED'],
  UNDER_REVIEW: ['COMPLETED', 'IN_PROGRESS', 'CANCELLED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
});

/** Stati finali: immutabili. */
export const FINAL_INITIATIVE_STATUSES: readonly InitiativeStatus[] = ['COMPLETED', 'REJECTED', 'CANCELLED'];
/** Stati in cui il contenuto si modifica (con la versione attesa). */
export const EDITABLE_INITIATIVE_STATUSES: readonly InitiativeStatus[] = ['DRAFT', 'PROPOSED', 'EVALUATING'];
/** Stati in cui un'iniziativa di ricerca conta nel tetto della ricerca contemporanea: autorizzata e non conclusa. */
export const ACTIVE_RESEARCH_STATUSES: readonly InitiativeStatus[] = ['AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED'];

/** Alternative minime per autorizzare (sezione 19: «almeno tre alternative»). */
export const MIN_INITIATIVE_ALTERNATIVES = 3;

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const INITIATIVE_LIMITS = Object.freeze({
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

export const isInitiativeStatus = (value: unknown): value is InitiativeStatus =>
  typeof value === 'string' && (INITIATIVE_STATUSES as readonly string[]).includes(value);
export const isFinalInitiativeStatus = (status: InitiativeStatus): boolean => FINAL_INITIATIVE_STATUSES.includes(status);
export const isEditableInitiativeStatus = (status: InitiativeStatus): boolean => EDITABLE_INITIATIVE_STATUSES.includes(status);

export const canTransitionInitiative = (from: InitiativeStatus, to: InitiativeStatus): boolean =>
  INITIATIVE_TRANSITIONS[from].includes(to);

/** Il cambio di stato chiede un motivo: rifiuto, blocco, annullamento e revisione negativa. */
export const initiativeReasonRequired = (from: InitiativeStatus, to: InitiativeStatus): boolean =>
  to === 'REJECTED' || to === 'BLOCKED' || to === 'CANCELLED' || (from === 'UNDER_REVIEW' && to === 'IN_PROGRESS');

/** Codici chiusi dei requisiti mancanti per entrare in uno stato. */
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

export interface InitiativeBlocker {
  code: InitiativeBlockerCode;
  /** Campo della richiesta o del contenuto da completare. */
  field: string;
}

/** Ciò che serve sapere di un'iniziativa per i requisiti. */
export interface InitiativeRequirementInput {
  alternatives: readonly string[];
  evidence: readonly unknown[];
  maxCostEur: string | null;
  /** `AAAA-MM-GG`. */
  deadline: string | null;
  stopRule: string | null;
  completionCriterion: string | null;
}

/** Consuntivo scritto alla chiusura: tutti i campi obbligatori. */
export interface InitiativeReportInput {
  outcome?: InitiativeOutcome | null | undefined;
  actualCostEur?: string | null | undefined;
  decision?: InitiativeDecision | null | undefined;
  report?: string | null | undefined;
}

const blank = (value: string | null | undefined): boolean => value === null || value === undefined || value.trim() === '';

/**
 * Requisiti mancanti per entrare nello stato `to`, nell'ordine in cui la pagina li dice. Per AUTHORIZED: almeno tre
 * alternative, costo massimo, scadenza non passata (`today` nel fuso Europe/Rome), regola di arresto, criterio di
 * conclusione e almeno un'evidenza. Per COMPLETED: esito, costo effettivo, decisione e rapporto del consuntivo. Gli altri
 * stati non chiedono nulla oltre al contenuto obbligatorio di sempre (obiettivo e responsabile) e, dove serve, il motivo.
 */
export function initiativeBlockers(
  initiative: InitiativeRequirementInput,
  to: InitiativeStatus,
  context: { today: string; report?: InitiativeReportInput | undefined },
): InitiativeBlocker[] {
  const blockers: InitiativeBlocker[] = [];
  if (to === 'AUTHORIZED') {
    if (initiative.alternatives.length < MIN_INITIATIVE_ALTERNATIVES) blockers.push({ code: 'ALTERNATIVES_TOO_FEW', field: 'alternatives' });
    if (blank(initiative.maxCostEur)) blockers.push({ code: 'MAX_COST_MISSING', field: 'maxCostEur' });
    if (blank(initiative.deadline)) blockers.push({ code: 'DEADLINE_MISSING', field: 'deadline' });
    else if ((initiative.deadline as string) < context.today) blockers.push({ code: 'DEADLINE_PASSED', field: 'deadline' });
    if (blank(initiative.stopRule)) blockers.push({ code: 'STOP_RULE_MISSING', field: 'stopRule' });
    if (blank(initiative.completionCriterion)) blockers.push({ code: 'COMPLETION_CRITERION_MISSING', field: 'completionCriterion' });
    if (initiative.evidence.length < 1) blockers.push({ code: 'EVIDENCE_MISSING', field: 'evidence' });
  }
  if (to === 'COMPLETED') {
    const report = context.report;
    const missing = [
      ...(report?.outcome ? [] : ['report.outcome']),
      ...(blank(report?.actualCostEur) ? ['report.actualCostEur'] : []),
      ...(report?.decision ? [] : ['report.decision']),
      ...(blank(report?.report) ? ['report.report'] : []),
    ];
    for (const field of missing) blockers.push({ code: 'REPORT_INCOMPLETE', field });
  }
  return blockers;
}

/** Importo decimale non negativo (`"1250.5"`, `"12"`) in centesimi esatti; null se non è un importo. */
export function initiativeAmountCents(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined) return null;
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1] as string) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

/** Costo effettivo dichiarato oltre il costo massimo (confronto esatto in centesimi). Senza uno dei due: false. */
export function initiativeOverBudget(maxCostEur: string | null, actualCostEur: string | null): boolean {
  const max = initiativeAmountCents(maxCostEur);
  const actual = initiativeAmountCents(actualCostEur);
  return max !== null && actual !== null && actual > max;
}

/** Scadenza passata su un'iniziativa non finale (`today` nel fuso Europe/Rome; il giorno stesso non è passato). */
export function initiativeOverdue(deadline: string | null, status: InitiativeStatus, today: string): boolean {
  return deadline !== null && !isFinalInitiativeStatus(status) && deadline < today;
}
