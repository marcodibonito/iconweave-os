import {
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  EVIDENCE_CERTAINTIES,
  INITIATIVE_JOURNAL_KINDS,
  INITIATIVE_STATUSES,
  PROPOSED_CONCURRENT_RESEARCH_CAP,
  PROPOSED_DAILY_INITIATIVE_CAP,
  WEEKLY_REVIEW_INPUT_LIMITS,
  type WeeklyReviewFacts,
  weeklyReviewFactsSchema,
  type WeeklyReviewInitiative,
} from '@iconweave/contracts';
import {
  canonicalJson,
  initiativeOverdue,
  type InitiativeStatus,
  redactForModel,
  REPORT_TEXT_PLACEHOLDERS,
  romeDate,
  spendingFromTotals,
  truncateText,
  WEEKLY_REVIEW_CLOSED_STATUSES,
  WEEKLY_REVIEW_OPEN_STATUSES,
  weeklyReviewDaysToDeadline,
  weeklyReviewRef,
  weeklyReviewWindow,
  type WeeklyReviewWindow,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { EMPTY_SPENDING_SUMS, readInitiativeSpendingSums } from './initiative-journal.js';
import { countActiveResearch, countAutonomousInitiatives } from './initiatives.js';

// Dati in ingresso della rassegna settimanale della ricerca (`rnd.weekly_review`): le iniziative della settimana di UNA
// azienda — aperte (AUTHORIZED, IN_PROGRESS, BLOCKED, UNDER_REVIEW) e arrivate a COMPLETED, CANCELLED o REJECTED negli
// ultimi 7 giorni nel fuso Europe/Rome — con il diario recente, il costo dal diario (stesse funzioni della scheda:
// `readInitiativeSpendingSums` e `spendingFromTotals`) e i tetti della regola 6 in uso.
//
// I testi li scrive il proprietario: escono ripuliti da `redactForModel` (indirizzi email, importi, telefoni ⇒ segnaposto),
// dal nome degli utenti dell'azienda (nome intero e parti di almeno 4 lettere ⇒ «[nome omesso]») e troncati. Mai email,
// telefoni, identificativi di utenti (`created_by`, `reviewed_by`, autori delle transizioni), evidenze, rischi, alternative,
// ambiente, consuntivo, lead o trattative collegati. La forma chiusa `weeklyReviewFactsSchema` lo ricontrolla prima di uscire.
//
// Tutto avviene in UNA transazione `repeatable read, read only`: le letture vedono la stessa fotografia del database.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export interface WeeklyReviewFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): il giorno di Roma che lo contiene è «oggi». */
  now: Date;
}

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const WEEKLY_REVIEW_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/**
 * Byte massimi dei dati (JSON canonico) inviati al modello: con istruzioni e schema della risposta la richiesta resta sotto
 * `AGENT_REPORT_MAX_INPUT_BYTES` (64 KiB). Oltre si tolgono prima le voci del diario più vecchie, poi le iniziative meno
 * recenti, contando quanto resta fuori (`journal.omitted`, `omittedInitiatives`).
 */
export const WEEKLY_REVIEW_FACTS_MAX_BYTES = 40_000;

/** Iniziative lette al più (le più recenti per attività); il resto è contato, non letto. */
const MAX_READ = 200;

/** Nessuna iniziativa da esaminare: la rassegna si nega senza chiamare il modello (`NOTHING_TO_REVIEW`). */
export class WeeklyReviewNothingToReview extends Error {
  readonly code = 'NOTHING_TO_REVIEW' as const;
  constructor() {
    super('Nessuna iniziativa da esaminare: né aperte né chiuse negli ultimi 7 giorni');
    this.name = 'WeeklyReviewNothingToReview';
  }
}

type Timestamp = string | Date | null;
const iso = (value: Timestamp): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());
const romeDay = (value: Timestamp): string | null => {
  const at = iso(value);
  return at === null ? null : romeDate(new Date(at));
};

/** Condizione SQL «iniziativa della settimana» sulla riga `i` con la data di chiusura `c.closed_at`. */
function eligible(window: WeeklyReviewWindow) {
  return sql`(i.status in (${sql.join(
    WEEKLY_REVIEW_OPEN_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  )}) or (i.status in (${sql.join(
    WEEKLY_REVIEW_CLOSED_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  )}) and c.closed_at >= ${window.start.toISOString()}::timestamptz and c.closed_at < ${window.end.toISOString()}::timestamptz))`;
}

/** Ultimo ingresso nello stato attuale (per le chiuse: quando sono arrivate nello stato finale). */
const CLOSED_AT = sql`left join lateral (
    select max(t.created_at) as closed_at from initiative_transitions t
    where t.organization_id = i.organization_id and t.initiative_id = i.id and t.to_status = i.status
  ) c on true`;

/** Quante iniziative la rassegna esaminerebbe adesso (richiesta, verifica preliminare e turno pianificato). */
export async function countWeeklyReviewInitiatives(db: Executor, organizationId: string, now: Date): Promise<number> {
  const window = weeklyReviewWindow(now);
  const [row] = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from initiatives i ${CLOSED_AT}
    where i.organization_id = ${organizationId} and ${eligible(window)}`);
  return row?.n ?? 0;
}

/** Legge i dati dell'azienda in una transazione di sola lettura (`WEEKLY_REVIEW_READ_TRANSACTION`). */
export async function readWeeklyReviewFacts(db: Database, input: WeeklyReviewFactsInput): Promise<WeeklyReviewFacts> {
  return db.transaction((tx) => readWeeklyReviewFactsIn(tx, input), WEEKLY_REVIEW_READ_TRANSACTION);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Toglie i nomi degli utenti dell'azienda: nome intero e parti di almeno 4 lettere, come parole a sé, senza maiuscole. */
export function redactNames(text: string, names: readonly string[]): { text: string; redacted: boolean } {
  const parts = new Set<string>();
  for (const name of names) {
    const trimmed = name.trim();
    if (trimmed.length === 0) continue;
    parts.add(trimmed);
    for (const part of trimmed.split(/\s+/u)) if ([...part].length >= 4) parts.add(part);
  }
  if (parts.size === 0) return { text, redacted: false };
  // Prima i più lunghi, così il nome intero si toglie in un colpo solo.
  const alternatives = [...parts].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  let redacted = false;
  const result = text.replace(pattern, () => {
    redacted = true;
    return REPORT_TEXT_PLACEHOLDERS.name;
  });
  return { text: result, redacted };
}

/**
 * Testo ripulito (importi, indirizzi, telefoni, nomi) e troncato; vuoto ⇒ null. Usato anche dal dossier dell'iniziativa
 * (`initiative-dossier-facts.ts`).
 */
export function cleanReportText(value: string | null, max: number, names: readonly string[]): { text: string | null; redacted: boolean } {
  if (value === null || value.trim() === '') return { text: null, redacted: false };
  const first = redactForModel(value);
  const second = redactNames(first.text, names);
  const text = truncateText(second.text.trim(), max).text.trim();
  return { text: text.length === 0 ? null : text, redacted: first.redacted || second.redacted };
}

/** Byte UTF-8 del JSON canonico. */
export function weeklyReviewFactsBytes(facts: WeeklyReviewFacts): number {
  return new TextEncoder().encode(canonicalJson(facts)).length;
}

/**
 * Riduce i dati sotto `maxBytes`: toglie la voce del diario più vecchia dell'iniziativa che ne ha di più (a pari numero
 * quella meno recente), poi, finite le voci, l'ultima iniziativa (la meno recente), mai la prima. I riferimenti restano in
 * fila («I1»…) perché si toglie sempre dalla coda. Pura.
 */
export function fitWeeklyReviewFacts(facts: WeeklyReviewFacts, maxBytes: number = WEEKLY_REVIEW_FACTS_MAX_BYTES): WeeklyReviewFacts {
  const result: WeeklyReviewFacts = {
    ...facts,
    initiatives: facts.initiatives.map((item) => ({ ...item, journal: { entries: [...item.journal.entries], omitted: item.journal.omitted } })),
  };
  while (weeklyReviewFactsBytes(result) > maxBytes) {
    let target: WeeklyReviewInitiative | null = null;
    for (const item of result.initiatives) {
      if (item.journal.entries.length > 0 && (target === null || item.journal.entries.length >= target.journal.entries.length)) target = item;
    }
    if (target !== null) {
      target.journal.entries.pop();
      target.journal.omitted += 1;
      continue;
    }
    if (result.initiatives.length <= 1) break;
    result.initiatives.pop();
    result.omittedInitiatives += 1;
  }
  return result;
}

/** Tetto in uso: quello della policy se intero nell'intervallo ammesso, altrimenti il proposto (stessa regola del Governor). */
export function capInUse(value: unknown, min: number, max: number, proposed: number): { limit: number; proposed: boolean } {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? { limit: value, proposed: false }
    : { limit: proposed, proposed: true };
}

const oneOf = <T extends readonly string[]>(values: T, value: string | null): T[number] | null =>
  value !== null && (values as readonly string[]).includes(value) ? (value as T[number]) : null;

/** Le letture, dentro una transazione già aperta dal chiamante (con `WEEKLY_REVIEW_READ_TRANSACTION`). */
export async function readWeeklyReviewFactsIn(tx: Transaction, input: WeeklyReviewFactsInput): Promise<WeeklyReviewFacts> {
  const { organizationId, now } = input;
  const window = weeklyReviewWindow(now);
  const today = window.today;
  const L = WEEKLY_REVIEW_INPUT_LIMITS;

  // --- iniziative della settimana, dalla più recente per attività (modifica o voce del diario) ---
  const rows = await tx.execute<{
    id: string;
    kind: string;
    status: string;
    origin: string;
    title: string;
    objective: string;
    completion_criterion: string | null;
    stop_rule: string | null;
    deadline: string | null;
    max_cost_eur: string | null;
    closed_at: Timestamp;
    last_activity: Timestamp;
  }>(sql`
    select i.id, i.kind, i.status, i.origin, i.title, i.objective, i.completion_criterion, i.stop_rule,
           i.deadline::text as deadline, i.max_cost_eur::text as max_cost_eur, c.closed_at,
           greatest(i.updated_at, j.last_entry) as last_activity
    from initiatives i ${CLOSED_AT}
    left join lateral (
      select max(e.created_at) as last_entry from initiative_journal_entries e
      where e.organization_id = i.organization_id and e.initiative_id = i.id
    ) j on true
    where i.organization_id = ${organizationId} and ${eligible(window)}
    order by last_activity desc, i.id
    limit ${MAX_READ}`);
  if (rows.length === 0) throw new WeeklyReviewNothingToReview();
  const eligibleTotal = await countWeeklyReviewInitiatives(tx, organizationId, now);
  const chosen = rows.slice(0, L.initiatives);
  const ids = chosen.map((row) => row.id);

  // --- nomi degli utenti dell'azienda: si tolgono dai testi ---
  const userRows = await tx.execute<{ full_name: string }>(sql`select full_name from users where organization_id = ${organizationId}`);
  const names = userRows.map((row) => row.full_name);

  // --- diario degli ultimi 7 giorni, dalla voce più recente ---
  const entryRows = await tx.execute<{
    initiative_id: string;
    kind: string;
    text: string;
    source: string | null;
    certainty: string | null;
    amount_eur: string | null;
    spent_on: string | null;
    created_at: Timestamp;
  }>(sql`
    select initiative_id, kind, text, source, certainty, amount_eur::text as amount_eur, spent_on::text as spent_on, created_at
    from initiative_journal_entries
    where organization_id = ${organizationId}
      and initiative_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and created_at >= ${window.start.toISOString()}::timestamptz and created_at < ${window.end.toISOString()}::timestamptz
    order by created_at desc, id desc`);

  // --- costo dal diario: le stesse funzioni della scheda ---
  const sums = await readInitiativeSpendingSums(tx, organizationId, ids);

  const initiatives: WeeklyReviewInitiative[] = chosen.map((row, index) => {
    const status = row.status as InitiativeStatus;
    const title = cleanReportText(row.title, L.title, names);
    const objective = cleanReportText(row.objective, L.objective, names);
    const criterion = cleanReportText(row.completion_criterion, L.completionCriterion, names);
    const stopRule = cleanReportText(row.stop_rule, L.stopRule, names);
    let redacted = title.redacted || objective.redacted || criterion.redacted || stopRule.redacted;
    const own = entryRows.filter((entry) => entry.initiative_id === row.id);
    const entries = own.slice(0, L.journalEntriesPerInitiative).map((entry) => {
      const text = cleanReportText(entry.text, L.entryText, names);
      const source = entry.kind === 'finding' ? cleanReportText(entry.source, L.entrySource, names) : { text: null, redacted: false };
      redacted = redacted || text.redacted || source.redacted;
      const money = entry.kind === 'expense' || entry.kind === 'expense_reversal';
      return {
        kind: oneOf(INITIATIVE_JOURNAL_KINDS, entry.kind) ?? 'note',
        createdOn: romeDay(entry.created_at) ?? today,
        text: text.text ?? REPORT_TEXT_PLACEHOLDERS.text,
        source: source.text,
        certainty: entry.kind === 'finding' ? oneOf(EVIDENCE_CERTAINTIES, entry.certainty) : null,
        amountEur: money ? entry.amount_eur : null,
        spentOn: money ? entry.spent_on : null,
      };
    });
    const spending = spendingFromTotals({ maxCostEur: row.max_cost_eur, ...(sums.get(row.id) ?? EMPTY_SPENDING_SUMS) });
    const final = (WEEKLY_REVIEW_CLOSED_STATUSES as readonly string[]).includes(status);
    return {
      ref: weeklyReviewRef(index),
      initiativeId: row.id,
      kind: row.kind as WeeklyReviewInitiative['kind'],
      status,
      origin: row.origin as WeeklyReviewInitiative['origin'],
      title: title.text ?? REPORT_TEXT_PLACEHOLDERS.title,
      objective: objective.text ?? REPORT_TEXT_PLACEHOLDERS.objective,
      completionCriterion: criterion.text,
      stopRule: stopRule.text,
      redacted,
      deadline: row.deadline,
      daysToDeadline: weeklyReviewDaysToDeadline(row.deadline, today),
      overdue: initiativeOverdue(row.deadline, status, today),
      closedOn: final ? romeDay(row.closed_at) : null,
      lastActivityOn: romeDay(row.last_activity) ?? today,
      spending: {
        maxCostEur: spending.maxCostEur,
        spentEur: spending.spentEur,
        remainingEur: spending.remainingEur,
        overMaxCost: spending.overMaxCost,
      },
      journal: { entries, omitted: own.length - entries.length },
    };
  });

  // --- le altre iniziative dell'azienda, per stato (solo conteggi) ---
  const otherRows = await tx.execute<{ status: string; n: number }>(sql`
    select i.status, count(*)::int as n from initiatives i ${CLOSED_AT}
    where i.organization_id = ${organizationId} and not coalesce(${eligible(window)}, false)
    group by 1`);
  const byStatus = INITIATIVE_STATUSES.flatMap((status) => {
    const n = otherRows.filter((row) => row.status === status).reduce((sum, row) => sum + row.n, 0);
    return n > 0 ? [{ code: status, count: n }] : [];
  });

  // --- tetti della regola 6: ultima versione della policy, valori validati come nel Governor ---
  const [policy] = await tx.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  const limits = ((policy?.document ?? null) as { limits?: Record<string, unknown> } | null)?.limits ?? {};
  const daily = capInUse(limits['dailyInitiativeCap'], DAILY_INITIATIVE_CAP_MIN, DAILY_INITIATIVE_CAP_MAX, PROPOSED_DAILY_INITIATIVE_CAP);
  const research = capInUse(
    limits['concurrentResearchCap'],
    CONCURRENT_RESEARCH_CAP_MIN,
    CONCURRENT_RESEARCH_CAP_MAX,
    PROPOSED_CONCURRENT_RESEARCH_CAP,
  );

  const facts: WeeklyReviewFacts = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    week: { from: window.from, to: window.today, timeZone: 'Europe/Rome' },
    currency: 'EUR',
    initiatives,
    omittedInitiatives: eligibleTotal - initiatives.length,
    otherInitiatives: { total: byStatus.reduce((sum, item) => sum + item.count, 0), byStatus },
    caps: {
      dailyInitiativeCap: { ...daily, usedToday: await countAutonomousInitiatives(tx, organizationId, today) },
      concurrentResearchCap: { ...research, active: await countActiveResearch(tx, organizationId) },
    },
  };
  return weeklyReviewFactsSchema.parse(fitWeeklyReviewFacts(facts));
}
