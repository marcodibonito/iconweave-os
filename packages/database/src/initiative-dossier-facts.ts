import {
  EVIDENCE_CERTAINTIES,
  INITIATIVE_DOSSIER_INPUT_LIMITS,
  INITIATIVE_KINDS,
  INITIATIVE_ORIGINS,
  type InitiativeDossierEvidence,
  type InitiativeDossierFacts,
  initiativeDossierFactsSchema,
  type InitiativeDossierJournalEntry,
} from '@iconweave/contracts';
import {
  canonicalJson,
  dossierEvidenceRef,
  dossierJournalRef,
  initiativeDossierAllowed,
  initiativeOverdue,
  REPORT_TEXT_PLACEHOLDERS,
  type InitiativeStatus,
  romeDate,
  spendingFromTotals,
  weeklyReviewDaysToDeadline,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { EMPTY_SPENDING_SUMS, readInitiativeSpendingSums } from './initiative-journal.js';
import { cleanReportText } from './weekly-review-facts.js';

// Dati in ingresso del dossier dell'iniziativa (`rnd.initiative_dossier`): UNA iniziativa non finale di UNA azienda con le
// evidenze del proprietario («E1»…), i rischi e le alternative che lui ha scritto, i risultati e le note del diario («F1»…,
// dalla più recente, con un tetto e il conto di quelle rimaste fuori) e i numeri del diario (stesse funzioni della scheda:
// `readInitiativeSpendingSums` e `spendingFromTotals`). Spese e storni solo come totali: mai le singole voci di spesa.
//
// I testi li scrive il proprietario: escono ripuliti da `redactForModel` (indirizzi email, importi, telefoni ⇒ segnaposto),
// dal nome degli utenti dell'azienda e troncati (`cleanReportText`, la stessa regola della rassegna). Mai email, telefoni,
// identificativi di utenti, consuntivo, lead o trattative collegati. La forma chiusa `initiativeDossierFactsSchema` lo
// ricontrolla prima di uscire.
//
// Tutto avviene in UNA transazione `repeatable read, read only`: le letture vedono la stessa fotografia del database.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface InitiativeDossierFactsInput {
  organizationId: string;
  initiativeId: string;
  /** Istante di riferimento (orologio iniettabile): il giorno di Roma che lo contiene è «oggi». */
  now: Date;
}

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const INITIATIVE_DOSSIER_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/**
 * Byte massimi dei dati (JSON canonico) inviati al modello, come la rassegna: con istruzioni e schema della risposta la
 * richiesta resta sotto `AGENT_REPORT_MAX_INPUT_BYTES` (64 KiB). Oltre si tolgono prima le voci del diario più vecchie, poi
 * le ultime evidenze, contando quanto resta fuori.
 */
export const INITIATIVE_DOSSIER_FACTS_MAX_BYTES = 40_000;

/** L'iniziativa non c'è (o è di un'altra azienda): la richiesta risponde 404, il worker chiude `SUBJECT_MISSING`. */
export class InitiativeDossierSubjectMissing extends Error {
  readonly code = 'SUBJECT_MISSING' as const;
  constructor() {
    super('Iniziativa non trovata');
    this.name = 'InitiativeDossierSubjectMissing';
  }
}

/** L'iniziativa è conclusa, respinta o annullata: il dossier si nega senza chiamare il modello (`SUBJECT_CLOSED`). */
export class InitiativeDossierSubjectClosed extends Error {
  readonly code = 'SUBJECT_CLOSED' as const;
  constructor(readonly status: InitiativeStatus) {
    super(`Iniziativa in uno stato finale (${status}): nessun dossier`);
    this.name = 'InitiativeDossierSubjectClosed';
  }
}

type Timestamp = string | Date | null;
const iso = (value: Timestamp): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());

const oneOf = <T extends readonly string[]>(values: T, value: unknown): T[number] | null =>
  typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T[number]) : null;

/** Byte UTF-8 del JSON canonico (anche dei dati dei pareri, che partono dagli stessi). */
export function initiativeDossierFactsBytes(facts: InitiativeDossierFacts): number {
  return new TextEncoder().encode(canonicalJson(facts)).length;
}

/**
 * Riduce i dati sotto `maxBytes`: toglie la voce del diario più vecchia (l'ultima dell'elenco), poi, finite le voci,
 * l'ultima evidenza. I riferimenti restano in fila («E1»…, «F1»…) perché si toglie sempre dalla coda. Pura.
 */
export function fitInitiativeDossierFacts<T extends InitiativeDossierFacts>(facts: T, maxBytes: number = INITIATIVE_DOSSIER_FACTS_MAX_BYTES): T {
  const result: T = {
    ...facts,
    evidence: { items: [...facts.evidence.items], omitted: facts.evidence.omitted },
    journal: { ...facts.journal, entries: [...facts.journal.entries] },
  };
  while (initiativeDossierFactsBytes(result) > maxBytes) {
    if (result.journal.entries.length > 0) {
      result.journal.entries.pop();
      result.journal.omitted += 1;
      continue;
    }
    if (result.evidence.items.length === 0) break;
    result.evidence.items.pop();
    result.evidence.omitted += 1;
  }
  return result;
}

/**
 * Stato dell'iniziativa per la richiesta e la verifica preliminare: null se non c'è (o è di un'altra azienda). Si legge
 * `for share` dentro la transazione della richiesta, così non si chiude mentre il dossier nasce.
 */
export async function readInitiativeDossierSubject(
  db: Pick<Transaction, 'execute'>,
  organizationId: string,
  initiativeId: string,
  options: { lock?: boolean } = {},
): Promise<{ status: InitiativeStatus; allowed: boolean } | null> {
  const [row] = await db.execute<{ status: string }>(sql`
    select status from initiatives where organization_id = ${organizationId} and id = ${initiativeId}
    ${options.lock === true ? sql`for share` : sql``}`);
  if (row === undefined) return null;
  const status = row.status as InitiativeStatus;
  return { status, allowed: initiativeDossierAllowed(status) };
}

/** Legge i dati in una transazione di sola lettura (`INITIATIVE_DOSSIER_READ_TRANSACTION`). */
export async function readInitiativeDossierFacts(db: Database, input: InitiativeDossierFactsInput): Promise<InitiativeDossierFacts> {
  return db.transaction((tx) => readInitiativeDossierFactsIn(tx, input), INITIATIVE_DOSSIER_READ_TRANSACTION);
}

/** Le letture, dentro una transazione già aperta dal chiamante (con `INITIATIVE_DOSSIER_READ_TRANSACTION`). */
export async function readInitiativeDossierFactsIn(tx: Transaction, input: InitiativeDossierFactsInput): Promise<InitiativeDossierFacts> {
  const { organizationId, initiativeId, now } = input;
  const today = romeDate(now);
  const L = INITIATIVE_DOSSIER_INPUT_LIMITS;

  const [row] = await tx.execute<{
    id: string;
    version: number;
    kind: string;
    status: string;
    origin: string;
    title: string;
    objective: string;
    completion_criterion: string | null;
    stop_rule: string | null;
    environment: string | null;
    deadline: string | null;
    max_cost_eur: string | null;
    evidence: unknown;
    risks: unknown;
    alternatives: unknown;
  }>(sql`
    select id, version, kind, status, origin, title, objective, completion_criterion, stop_rule, environment,
           deadline::text as deadline, max_cost_eur::text as max_cost_eur, evidence, risks, alternatives
    from initiatives where organization_id = ${organizationId} and id = ${initiativeId}`);
  if (row === undefined) throw new InitiativeDossierSubjectMissing();
  const status = row.status as InitiativeStatus;
  if (!initiativeDossierAllowed(status)) throw new InitiativeDossierSubjectClosed(status);

  // --- nomi degli utenti dell'azienda: si tolgono dai testi ---
  const userRows = await tx.execute<{ full_name: string }>(sql`select full_name from users where organization_id = ${organizationId}`);
  const names = userRows.map((user) => user.full_name);
  let redacted = false;
  const clean = (value: string | null, max: number): string | null => {
    const result = cleanReportText(value, max, names);
    redacted = redacted || result.redacted;
    return result.text;
  };

  // --- evidenze del proprietario, nell'ordine della scheda ---
  const rawEvidence = Array.isArray(row.evidence) ? (row.evidence as unknown[]) : [];
  const evidence: InitiativeDossierEvidence[] = [];
  rawEvidence.slice(0, L.evidence).forEach((item, index) => {
    const value = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const source = clean(typeof value['source'] === 'string' ? value['source'] : null, L.evidenceSource);
    evidence.push({
      ref: dossierEvidenceRef(index),
      evidenceIndex: index,
      source: source ?? REPORT_TEXT_PLACEHOLDERS.source,
      certainty: oneOf(EVIDENCE_CERTAINTIES, value['certainty']) ?? 'hypothesis',
      note: clean(typeof value['note'] === 'string' ? value['note'] : null, L.evidenceNote),
    });
  });
  const textList = (value: unknown, max: number): string[] =>
    (Array.isArray(value) ? value : [])
      .slice(0, max)
      .flatMap((item) => (typeof item === 'string' ? [clean(item, L.ownerListItem)] : []))
      .filter((item): item is string => item !== null);

  // --- risultati e note del diario, dalla più recente ---
  const entryRows = await tx.execute<{
    id: string;
    kind: string;
    text: string;
    source: string | null;
    certainty: string | null;
    created_at: Timestamp;
  }>(sql`
    select id, kind, text, source, certainty, created_at from initiative_journal_entries
    where organization_id = ${organizationId} and initiative_id = ${initiativeId} and kind in ('finding', 'note')
    order by created_at desc, id desc
    limit ${L.journalEntries}`);
  const [journalCounts] = await tx.execute<{ written: number; total: number; last_at: Timestamp }>(sql`
    select count(*) filter (where kind in ('finding', 'note'))::int as written, count(*)::int as total,
           max(created_at) as last_at
    from initiative_journal_entries where organization_id = ${organizationId} and initiative_id = ${initiativeId}`);
  const entries: InitiativeDossierJournalEntry[] = entryRows.map((entry, index) => {
    const finding = entry.kind === 'finding';
    return {
      ref: dossierJournalRef(index),
      entryId: entry.id,
      kind: finding ? 'finding' : 'note',
      createdOn: romeDate(new Date(iso(entry.created_at) ?? now.toISOString())),
      text: clean(entry.text, L.entryText) ?? REPORT_TEXT_PLACEHOLDERS.text,
      source: finding ? clean(entry.source, L.entrySource) : null,
      certainty: finding ? oneOf(EVIDENCE_CERTAINTIES, entry.certainty) : null,
    };
  });

  // --- costo dal diario: le stesse funzioni della scheda ---
  const sums = await readInitiativeSpendingSums(tx, organizationId, [initiativeId]);
  const spending = spendingFromTotals({ maxCostEur: row.max_cost_eur, ...(sums.get(initiativeId) ?? EMPTY_SPENDING_SUMS) });

  const title = clean(row.title, L.title);
  const objective = clean(row.objective, L.objective);
  const completionCriterion = clean(row.completion_criterion, L.completionCriterion);
  const stopRule = clean(row.stop_rule, L.stopRule);
  const environment = clean(row.environment, L.environment);
  const ownerRisks = textList(row.risks, L.ownerRisks);
  const ownerAlternatives = textList(row.alternatives, L.ownerAlternatives);

  const facts: InitiativeDossierFacts = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    today,
    timeZone: 'Europe/Rome',
    currency: 'EUR',
    initiative: {
      initiativeId: row.id,
      version: row.version,
      kind: oneOf(INITIATIVE_KINDS, row.kind) ?? 'research',
      status,
      origin: oneOf(INITIATIVE_ORIGINS, row.origin) ?? 'owner',
      title: title ?? REPORT_TEXT_PLACEHOLDERS.title,
      objective: objective ?? REPORT_TEXT_PLACEHOLDERS.objective,
      completionCriterion,
      stopRule,
      environment,
      redacted,
      deadline: row.deadline,
      daysToDeadline: weeklyReviewDaysToDeadline(row.deadline, today),
      overdue: initiativeOverdue(row.deadline, status, today),
      maxCostEur: spending.maxCostEur,
    },
    evidence: { items: evidence, omitted: Math.max(0, rawEvidence.length - evidence.length) },
    ownerRisks,
    ownerAlternatives,
    journal: {
      entries,
      omitted: Math.max(0, (journalCounts?.written ?? 0) - entries.length),
      totalEntries: journalCounts?.total ?? 0,
      lastEntryAt: iso(journalCounts?.last_at ?? null),
    },
    spending: {
      maxCostEur: spending.maxCostEur,
      spentEur: spending.spentEur,
      remainingEur: spending.remainingEur,
      overMaxCost: spending.overMaxCost,
      expenseCount: spending.expenseCount,
      reversedCount: spending.reversedCount,
    },
  };
  return initiativeDossierFactsSchema.parse(fitInitiativeDossierFacts(facts));
}
