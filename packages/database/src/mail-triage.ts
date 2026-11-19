import {
  MAIL_TRIAGE_BATCH_MAX,
  MAIL_TRIAGE_BATCH_SKIPS,
  MAIL_TRIAGE_INPUT_LIMITS,
  MAIL_TRIAGE_TASK,
  type MailTriageBatchSkip,
  type MailTriageFacts,
  mailTriageFactsSchema,
  type MailTriageFilter,
} from '@iconweave/contracts';
import { emailDomain, isGenericMailDomain, normalizeAddress, romeDate, sourceRefIsAddress, truncateText } from '@iconweave/core';
import { and, count, desc, eq, inArray, isNotNull, ne, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { AgentReportError, type AgentReportRow, type AgentReportSend, expireStaleReports, requestAgentReportIn } from './agent-reports.js';
import { agentReports, clientContacts, clients, leads, mailLeadCandidates, suppliers } from './generated/schema.js';
import type { Database } from './index.js';

// Smistamento dei candidati della posta del CMO (`cmo.mail_triage`, dati personali), migrazione 0028.
//
// 1. Dati in ingresso: i dati MINIMI di un candidato in attesa e i controlli fatti dal codice, mai di più. Del messaggio
//    escono oggetto ed estratto già salvati (con i loro tetti) e la data; del mittente SOLO il dominio (con l'indicazione
//    se è una casella generica) e il nome visualizzato, trattenuto se contiene un indirizzo o un telefono. Mai l'indirizzo
//    intero. I controlli sono conteggi per tipo di record (clienti, referenti, fornitori, lead con lo stesso dominio, mai
//    per le caselle generiche; lead e altri candidati in attesa con lo stesso indirizzo): gli indirizzi si confrontano qui
//    e non escono. Una transazione `repeatable read, read only`; la forma chiusa `mailTriageFactsSchema` ricontrolla tutto.
// 2. Ultimo smistamento di ogni candidato, e il filtro dei candidati che lo usa (`?triage=`).
// 3. Lotto: un rapporto per ogni candidato in attesa il cui ultimo smistamento non è completato né in corso, dal più
//    recente, al più `MAIL_TRIAGE_BATCH_MAX`, tutti nella stessa transazione.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface MailTriageFactsInput {
  organizationId: string;
  candidateId: string;
  /** Istante di riferimento (orologio iniettabile). */
  now: Date;
}

export const MAIL_TRIAGE_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Il candidato non è (più) leggibile nell'azienda indicata. */
export class MailTriageSubjectMissing extends Error {
  constructor() {
    super('Candidato della posta non trovato in questa azienda');
    this.name = 'MailTriageSubjectMissing';
  }
}

/** Il candidato non è più in attesa (accettato o scartato): non si smista. */
export class MailTriageSubjectNotPending extends Error {
  constructor() {
    super('Candidato della posta non più in attesa');
    this.name = 'MailTriageSubjectNotPending';
  }
}

/** Legge i dati del candidato in una transazione di sola lettura. */
export async function readMailTriageFacts(db: Database, input: MailTriageFactsInput): Promise<MailTriageFacts> {
  return db.transaction((tx) => readMailTriageFactsIn(tx, input), MAIL_TRIAGE_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();

function limited(value: string | null | undefined, max: number): { text: string | null; truncated: boolean } {
  if (typeof value !== 'string' || value.trim() === '') return { text: null, truncated: false };
  return truncateText(value, max);
}

/** Indirizzo e dominio in forma di confronto, calcolati nel database come in `normalizeAddress` (minuscolo, senza spazi). */
const addressOf = (column: AnyPgColumn) => sql<string>`lower(btrim(${column}))`;
const domainOf = (column: AnyPgColumn) => sql<string>`split_part(lower(btrim(${column})), '@', 2)`;

export async function readMailTriageFactsIn(tx: Transaction, input: MailTriageFactsInput): Promise<MailTriageFacts> {
  const { organizationId, candidateId, now } = input;
  const [candidate] = await tx
    .select()
    .from(mailLeadCandidates)
    .where(and(eq(mailLeadCandidates.organizationId, organizationId), eq(mailLeadCandidates.id, candidateId)))
    .limit(1);
  if (!candidate) throw new MailTriageSubjectMissing();
  if (candidate.status !== 'pending') throw new MailTriageSubjectNotPending();

  const address = normalizeAddress(candidate.senderAddress);
  const domain = emailDomain(candidate.senderAddress);
  const generic = domain !== null && isGenericMailDomain(domain);

  const byDomain = (column: AnyPgColumn): SQL => sql`${domainOf(column)} = ${domain}`;
  const sameDomain =
    domain === null || generic
      ? null
      : await Promise.all([
          tx.select({ n: count() }).from(clients).where(and(eq(clients.organizationId, organizationId), isNotNull(clients.email), byDomain(clients.email))),
          tx
            .select({ n: count() })
            .from(clientContacts)
            .where(and(eq(clientContacts.organizationId, organizationId), isNotNull(clientContacts.email), byDomain(clientContacts.email))),
          tx
            .select({ n: count() })
            .from(suppliers)
            .where(and(eq(suppliers.organizationId, organizationId), isNotNull(suppliers.email), byDomain(suppliers.email))),
          tx.select({ n: count() }).from(leads).where(and(eq(leads.organizationId, organizationId), isNotNull(leads.email), byDomain(leads.email))),
        ]).then(([[c], [cc], [s], [l]]) => ({ clients: c?.n ?? 0, clientContacts: cc?.n ?? 0, suppliers: s?.n ?? 0, leads: l?.n ?? 0 }));

  const [[sameAddressLeads], [samePending]] =
    address === null
      ? [[{ n: 0 }], [{ n: 0 }]]
      : await Promise.all([
          tx
            .select({ n: count() })
            .from(leads)
            .where(and(eq(leads.organizationId, organizationId), isNotNull(leads.email), sql`${addressOf(leads.email)} = ${address}`)),
          tx
            .select({ n: count() })
            .from(mailLeadCandidates)
            .where(
              and(
                eq(mailLeadCandidates.organizationId, organizationId),
                ne(mailLeadCandidates.id, candidateId),
                eq(mailLeadCandidates.status, 'pending'),
                sql`${addressOf(mailLeadCandidates.senderAddress)} = ${address}`,
              ),
            ),
        ]);

  const subject = limited(candidate.subject, MAIL_TRIAGE_INPUT_LIMITS.subject);
  const excerpt = limited(candidate.excerpt, MAIL_TRIAGE_INPUT_LIMITS.excerpt);
  const rawName = candidate.senderName !== null && candidate.senderName.trim() !== '' ? candidate.senderName : null;
  const nameWithheld = rawName !== null && sourceRefIsAddress(rawName);
  const displayName = nameWithheld ? { text: null } : limited(rawName, MAIL_TRIAGE_INPUT_LIMITS.senderName);

  const facts: MailTriageFacts = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    today: romeDate(now),
    message: {
      subject: subject.text,
      subjectTruncated: subject.truncated,
      excerpt: excerpt.text,
      excerptTruncated: excerpt.truncated,
      receivedAt: iso(candidate.receivedAt),
    },
    sender: {
      domain,
      genericMailbox: generic,
      displayName: displayName.text,
      displayNameWithheld: nameWithheld,
    },
    checks: {
      sameDomain,
      sameDomainSkipped: domain === null ? 'NO_DOMAIN' : generic ? 'GENERIC_MAILBOX' : null,
      sameAddressLeads: sameAddressLeads?.n ?? 0,
      samePendingCandidates: samePending?.n ?? 0,
    },
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return mailTriageFactsSchema.parse(facts);
}

// ---------------------------------------------------------------------------------------------------------------
// Ultimo smistamento e filtro
// ---------------------------------------------------------------------------------------------------------------

/** Ultimo rapporto di smistamento di ogni candidato indicato (per richiesta, poi per identificativo), nell'azienda. */
export async function latestMailTriages(
  db: Pick<Database, 'selectDistinctOn'>,
  organizationId: string,
  candidateIds: readonly string[],
): Promise<Map<string, AgentReportRow>> {
  if (candidateIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([agentReports.mailCandidateId])
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        eq(agentReports.taskKey, MAIL_TRIAGE_TASK),
        inArray(agentReports.mailCandidateId, [...new Set(candidateIds)]),
      ),
    )
    .orderBy(agentReports.mailCandidateId, desc(agentReports.requestedAt), desc(agentReports.id));
  return new Map(rows.flatMap((row) => (row.mailCandidateId === null ? [] : [[row.mailCandidateId, row] as const])));
}

/**
 * Stato e etichetta dell'ultimo smistamento del candidato della riga di `mail_lead_candidates` (sottoquery correlata,
 * con l'indice `agent_reports_mail_candidate_idx`): `<stato>:<etichetta>` (etichetta vuota se non completato), o null.
 * Le colonne del candidato si scrivono con il nome della tabella: dentro un `select` Drizzle le renderebbe senza, e
 * nella sottoquery `organization_id` e `id` si legherebbero ad `agent_reports` (provato in smistamento-posta.db.test.ts).
 */
const latestTriageKey = sql<string | null>`(
  select r.status || ':' || coalesce(r.output->>'label', '')
  from ${agentReports} r
  where r.organization_id = ${sql.raw('"mail_lead_candidates"."organization_id"')}
    and r.mail_candidate_id = ${sql.raw('"mail_lead_candidates"."id"')}
    and r.task_key = ${MAIL_TRIAGE_TASK}
  order by r.requested_at desc, r.id desc
  limit 1)`;

/**
 * Condizione sui candidati per il filtro dello smistamento, sull'ultimo smistamento: un'etichetta (completato con quella
 * etichetta), `pending` (in coda o in corso), `none` (mai smistato, o l'ultimo non è riuscito).
 */
export function mailTriageFilterCondition(filter: MailTriageFilter): SQL {
  if (filter === 'pending') return sql`${latestTriageKey} in ('queued:', 'running:')`;
  if (filter === 'none') return sql`coalesce(split_part(${latestTriageKey}, ':', 1), 'none') in ('none', 'failed', 'denied')`;
  return sql`${latestTriageKey} = ${`completed:${filter}`}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Lotto
// ---------------------------------------------------------------------------------------------------------------

export interface MailTriageBatchPlan {
  /** Candidati che partirebbero, dal più recente (al più `limit`). */
  eligibleIds: string[];
  /** Candidati in attesa il cui ultimo smistamento non è completato né in corso, in tutto. */
  eligibleTotal: number;
  skipped: Record<MailTriageBatchSkip, number>;
  limit: number;
}

const emptySkips = (): Record<MailTriageBatchSkip, number> =>
  Object.fromEntries(MAIL_TRIAGE_BATCH_SKIPS.map((skip) => [skip, 0])) as Record<MailTriageBatchSkip, number>;

/**
 * Che cosa farebbe il lotto adesso: i candidati in attesa, dal più recente, divisi per ultimo smistamento. Si legge
 * anche dalla verifica preventiva (senza scrivere); i rapporti rimasti a metà contano per quello che dice la riga (la
 * richiesta li chiude prima di decidere).
 */
export async function planMailTriageBatch(
  db: Pick<Database, 'select'>,
  input: { organizationId: string; limit?: number },
): Promise<MailTriageBatchPlan> {
  const limit = input.limit ?? MAIL_TRIAGE_BATCH_MAX;
  const rows = await db
    .select({ id: mailLeadCandidates.id, latest: latestTriageKey })
    .from(mailLeadCandidates)
    .where(and(eq(mailLeadCandidates.organizationId, input.organizationId), eq(mailLeadCandidates.status, 'pending')))
    .orderBy(desc(mailLeadCandidates.receivedAt), desc(mailLeadCandidates.id));
  const skipped = emptySkips();
  const eligible: string[] = [];
  for (const row of rows) {
    const status = row.latest === null ? null : row.latest.split(':')[0];
    if (status === 'completed') skipped.ALREADY_TRIAGED += 1;
    else if (status === 'queued' || status === 'running') skipped.IN_PROGRESS += 1;
    else eligible.push(row.id);
  }
  skipped.OVER_LIMIT = Math.max(0, eligible.length - limit);
  return { eligibleIds: eligible.slice(0, limit), eligibleTotal: eligible.length, skipped, limit };
}

export interface MailTriageBatchResult {
  rows: AgentReportRow[];
  skipped: Record<MailTriageBatchSkip, number>;
  limit: number;
}

/**
 * Lotto dello smistamento: in UNA transazione, un rapporto (riga `queued` e lavoro accodato) per ogni candidato del
 * piano, con la stessa richiesta di un candidato solo (`requestAgentReportIn`: lock per candidato, candidato ancora in
 * attesa, nessuno in corso). Due lotti insieme si mettono in fila (lock consultivo del lotto). Un candidato deciso o
 * smistato a mano nel frattempo si salta con il suo motivo; ogni altro errore annulla il lotto intero.
 */
export async function requestMailTriageBatch(
  db: Database,
  send: AgentReportSend,
  input: { organizationId: string; userId: string; now: Date; limit?: number },
): Promise<MailTriageBatchResult> {
  const { organizationId, userId, now } = input;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agent-report:${organizationId}:${MAIL_TRIAGE_TASK}:batch`}))`);
    await expireStaleReports(tx, { organizationId, taskKey: MAIL_TRIAGE_TASK, now });
    const plan = await planMailTriageBatch(tx, { organizationId, ...(input.limit === undefined ? {} : { limit: input.limit }) });
    const skipped = { ...plan.skipped };
    const rows: AgentReportRow[] = [];
    for (const mailCandidateId of plan.eligibleIds) {
      try {
        rows.push(await requestAgentReportIn(tx, send, { organizationId, userId, taskKey: MAIL_TRIAGE_TASK, mailCandidateId, now }));
      } catch (error) {
        if (error instanceof AgentReportError && error.code === 'AGENT_REPORT_PENDING') skipped.IN_PROGRESS += 1;
        else if (error instanceof AgentReportError && error.code === 'AGENT_REPORT_SUBJECT_NOT_PENDING') skipped.NOT_PENDING += 1;
        else throw error;
      }
    }
    return { rows, skipped, limit: plan.limit };
  });
}
