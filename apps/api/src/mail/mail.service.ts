import { Inject, Injectable } from '@nestjs/common';
import {
  type ImportPermissionCheck,
  type ListResponse,
  MAIL_AGENT_KEYS,
  MAIL_DEFAULT_LEGAL_BASIS,
  MAIL_IMPORT_QUEUE,
  MAIL_OPERATIONS,
  MAIL_PAGE_SIZE,
  MAIL_PURPOSES,
  MAIL_QUEUED_EXPIRY_SECONDS,
  MAIL_RESOURCE,
  MAIL_RUN_STALE_SECONDS,
  type MailCandidateAccept,
  type MailCandidateAcceptResponse,
  type MailCandidateDiscard,
  type MailCandidateListQuery,
  type MailCandidateResponse,
  type MailCandidateStatus,
  type MailCandidateTriage,
  type MailConnectionResponse,
  type MailEnqueue,
  type MailEnqueueResponse,
  type MailOutcomeCode,
  type MailPurpose,
  type MailRunListQuery,
  type MailRunResponse,
  type MailRunStatus,
  type MailTrigger,
  type MailWarning,
  mailListPayload,
  mailTriageOutputSchema,
  parseMailTriageChecks,
} from '@iconweave/contracts';
import {
  activeMailRuns,
  type AgentReportRow,
  and,
  count,
  desc,
  enqueueMailRun,
  eq,
  inArray,
  isNull,
  latestMailTriages,
  mailTriageFilterCondition,
  type MailRunRow,
  or,
  schema,
} from '@iconweave/database';
import { evaluate } from '@iconweave/governor';
import { loadContext } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';
import { toLeadResponse } from '../leads/leads.service.js';

const { mailRuns, mailLeadCandidates, leads } = schema;

type CandidateRow = typeof mailLeadCandidates.$inferSelect;

export function toMailRunResponse(row: MailRunRow): MailRunResponse {
  const purpose = row.purpose as MailPurpose;
  return {
    id: row.id,
    purpose,
    agentKey: MAIL_AGENT_KEYS[purpose],
    trigger: row.trigger as MailTrigger,
    requestedBy: row.requestedBy,
    status: row.status as MailRunStatus,
    outcomeCode: row.outcomeCode as MailOutcomeCode | null,
    ruleCode: row.ruleCode,
    message: row.message,
    windowFrom: isoOrNull(row.windowFrom),
    windowTo: isoOrNull(row.windowTo),
    scanBefore: isoOrNull(row.scanBefore),
    cursorBefore: isoOrNull(row.cursorBefore),
    requestedAt: iso(row.requestedAt),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    counts: {
      messagesRead: row.messagesRead,
      messagesIgnored: row.messagesIgnored,
      messagesAlreadySeen: row.messagesAlreadySeen,
      candidatesCreated: row.candidatesCreated,
      attachmentsRead: row.attachmentsRead,
      draftsCreated: row.draftsCreated,
      draftsIncomplete: row.draftsIncomplete,
    },
    warnings: row.warnings as MailWarning[],
  };
}

/** Ultimo smistamento del candidato: esito, e per uno completato etichetta, motivo, azione e controlli ricontrollati. */
export function toMailCandidateTriage(report: AgentReportRow): MailCandidateTriage {
  const parsed = report.status === 'completed' ? mailTriageOutputSchema.safeParse(report.output) : null;
  const output = parsed?.success ? parsed.data : null;
  return {
    reportId: report.id,
    status: report.status as MailCandidateTriage['status'],
    outcomeCode: report.outcomeCode,
    label: output?.label ?? null,
    confidence: output?.confidence ?? null,
    reason: output?.reason ?? null,
    suggestedAction: output?.suggestedAction ?? null,
    discardReason: output?.discardReason ?? null,
    checks: report.status === 'completed' ? parseMailTriageChecks(report.outputChecks) : null,
    requestedAt: iso(report.requestedAt),
    finishedAt: isoOrNull(report.finishedAt),
  };
}

export function toMailCandidateResponse(row: CandidateRow, triage: AgentReportRow | undefined = undefined): MailCandidateResponse {
  return {
    id: row.id,
    runId: row.runId,
    messageId: row.messageId,
    threadId: row.threadId,
    senderName: row.senderName,
    senderAddress: row.senderAddress,
    subject: row.subject,
    receivedAt: iso(row.receivedAt),
    excerpt: row.excerpt,
    status: row.status as MailCandidateStatus,
    discardedReason: row.discardedReason,
    decidedBy: row.decidedBy,
    decidedAt: isoOrNull(row.decidedAt),
    leadId: row.leadId,
    createdAt: iso(row.createdAt),
    triage: triage ? toMailCandidateTriage(triage) : null,
  };
}

const RUN_NOT_FOUND = 'Lettura della posta non trovata.';
const CANDIDATE_NOT_FOUND = 'Candidato non trovato.';

/** Esiti che dicono qualcosa sulla configurazione del worker (gli altri si fermano prima del fornitore). */
const CONFIGURATION_OUTCOMES: MailOutcomeCode[] = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'MAILBOX_MISMATCH',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
];

/** Payload d'esempio per valutare il permesso senza eseguire: stessa forma di quelli del worker. */
function samplePayload(operationType: string, purpose: MailPurpose) {
  if (operationType === 'mail.attachment.get') {
    return { mailbox: MAIL_RESOURCE, messageId: 'verifica', attachmentId: 'verifica' };
  }
  return mailListPayload({ purpose, after: 0, before: 1, pageToken: null, limit: MAIL_PAGE_SIZE });
}

/**
 * Posta in sola lettura vista dal proprietario: richiesta delle letture (accodate per il worker), registro, stato del
 * collegamento, candidati lead da accettare o scartare. L'API non conosce le credenziali né l'indirizzo della casella
 * e non chiama Google: legge il worker. Le bozze di F24 stanno nel modulo `tax-payments`.
 */
@Injectable()
export class MailService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async enqueue(owner: OwnerContext, input: MailEnqueue): Promise<MailEnqueueResponse> {
    const send = await this.queue.ready(MAIL_IMPORT_QUEUE);
    const runs: MailEnqueueResponse['runs'] = [];
    // Una lettura per scopo, ognuna con la sua riga e il suo lavoro: una negata non ferma l'altra.
    for (const purpose of input.purposes) {
      const { run, alreadyActive } = await enqueueMailRun(
        this.db,
        {
          organizationId: owner.organizationId,
          purpose,
          trigger: 'manual',
          requestedBy: owner.userId,
          now: this.clock.now(),
          staleSeconds: MAIL_RUN_STALE_SECONDS,
          queuedExpirySeconds: MAIL_QUEUED_EXPIRY_SECONDS,
        },
        send,
      );
      runs.push({ run: toMailRunResponse(run), alreadyActive });
    }
    return { runs };
  }

  async listRuns(owner: OwnerContext, query: MailRunListQuery): Promise<ListResponse<MailRunResponse>> {
    const where = and(
      eq(mailRuns.organizationId, owner.organizationId),
      query.status ? eq(mailRuns.status, query.status) : undefined,
      query.purpose ? eq(mailRuns.purpose, query.purpose) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(mailRuns).where(where);
    const rows = await this.db
      .select()
      .from(mailRuns)
      .where(where)
      .orderBy(desc(mailRuns.requestedAt), desc(mailRuns.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toMailRunResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async getRun(owner: OwnerContext, id: string): Promise<MailRunResponse> {
    if (!isUuid(id)) throw notFound(RUN_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(mailRuns)
      .where(and(eq(mailRuns.organizationId, owner.organizationId), eq(mailRuns.id, id)))
      .limit(1);
    if (!row) throw notFound(RUN_NOT_FOUND);
    return toMailRunResponse(row);
  }

  /**
   * Stato del collegamento: per ciascuna lettura il permesso (valutazione del Governor, senza eseguire né scrivere
   * audit), l'ultima e quella attiva; «configurata» dall'ultima lettura arrivata al fornitore.
   */
  async connection(owner: OwnerContext): Promise<MailConnectionResponse> {
    const now = this.clock.now();
    const reads: MailConnectionResponse['reads'] = [];
    for (const purpose of MAIL_PURPOSES) {
      const agentKey = MAIL_AGENT_KEYS[purpose];
      const context = await loadContext(this.db, owner.organizationId, agentKey);
      const checks: ImportPermissionCheck[] = MAIL_OPERATIONS[purpose].map((operationType) => {
        const decision = evaluate({
          action: {
            organizationId: owner.organizationId,
            agentKey,
            logicalActionId: 'mail-connection-check',
            operationType,
            payload: samplePayload(operationType, purpose),
            maxCostCents: 0,
          },
          organizationId: owner.organizationId,
          ...context,
          now,
        });
        return { operationType, allowed: decision.outcome === 'ALLOW', ruleCode: decision.ruleCode, reason: decision.reason };
      });
      const ofPurpose = and(eq(mailRuns.organizationId, owner.organizationId), eq(mailRuns.purpose, purpose));
      const [lastRun] = await this.db.select().from(mailRuns).where(ofPurpose).orderBy(desc(mailRuns.requestedAt)).limit(1);
      const [active] = await activeMailRuns(this.db, {
        organizationId: owner.organizationId,
        purpose,
        now,
        staleSeconds: MAIL_RUN_STALE_SECONDS,
        queuedExpirySeconds: MAIL_QUEUED_EXPIRY_SECONDS,
      });
      reads.push({
        purpose,
        agentKey,
        permission: { allowed: checks.every((check) => check.allowed), checks },
        lastRun: lastRun ? toMailRunResponse(lastRun) : null,
        activeRun: active ? toMailRunResponse(active) : null,
      });
    }
    const [informative] = await this.db
      .select()
      .from(mailRuns)
      .where(
        and(
          eq(mailRuns.organizationId, owner.organizationId),
          inArray(mailRuns.status, ['completed', 'failed']),
          or(isNull(mailRuns.outcomeCode), inArray(mailRuns.outcomeCode, CONFIGURATION_OUTCOMES)),
        ),
      )
      .orderBy(desc(mailRuns.finishedAt))
      .limit(1);
    const configured: MailConnectionResponse['configured'] = !informative
      ? 'unknown'
      : informative.outcomeCode === 'NOT_CONFIGURED'
        ? 'no'
        : 'yes';
    return { resource: MAIL_RESOURCE, configured, reads };
  }

  // --- candidati ----------------------------------------------------------------------------------------------------

  async listCandidates(owner: OwnerContext, query: MailCandidateListQuery): Promise<ListResponse<MailCandidateResponse>> {
    const where = and(
      eq(mailLeadCandidates.organizationId, owner.organizationId),
      query.status ? eq(mailLeadCandidates.status, query.status) : undefined,
      query.triage ? mailTriageFilterCondition(query.triage) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(mailLeadCandidates).where(where);
    const rows = await this.db
      .select()
      .from(mailLeadCandidates)
      .where(where)
      .orderBy(desc(mailLeadCandidates.receivedAt), desc(mailLeadCandidates.id))
      .limit(query.limit)
      .offset(query.offset);
    const triages = await latestMailTriages(this.db, owner.organizationId, rows.map((row) => row.id));
    return {
      items: rows.map((row) => toMailCandidateResponse(row, triages.get(row.id))),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Il candidato con il suo ultimo smistamento. */
  private async withTriage(row: CandidateRow): Promise<MailCandidateResponse> {
    const triages = await latestMailTriages(this.db, row.organizationId, [row.id]);
    return toMailCandidateResponse(row, triages.get(row.id));
  }

  private async findCandidate(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<CandidateRow> {
    if (!isUuid(id)) throw notFound(CANDIDATE_NOT_FOUND);
    const query = executor
      .select()
      .from(mailLeadCandidates)
      .where(and(eq(mailLeadCandidates.organizationId, owner.organizationId), eq(mailLeadCandidates.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(CANDIDATE_NOT_FOUND);
    return row;
  }

  async getCandidate(owner: OwnerContext, id: string): Promise<MailCandidateResponse> {
    return this.withTriage(await this.findCandidate(this.db, owner, id));
  }

  private assertPending(row: CandidateRow): void {
    if (row.status !== 'pending') {
      throw new DomainError('STATE_CONFLICT', `Il candidato è già ${row.status === 'accepted' ? 'accettato' : 'scartato'}: la decisione non si ripete.`);
    }
  }

  /**
   * Accettazione: nella stessa transazione nasce il lead (origine `email`, riferimento l'id del messaggio) e il
   * candidato passa ad `accepted`. Un lead con lo stesso messaggio esiste già ⇒ 409 (`leads_source_uq`).
   */
  async accept(owner: OwnerContext, id: string, input: MailCandidateAccept): Promise<MailCandidateAcceptResponse> {
    const result = await this.db.transaction(async (tx) => {
      const candidate = await this.findCandidate(tx, owner, id, true);
      this.assertPending(candidate);
      const now = this.clock.now().toISOString();
      const message = [candidate.subject, candidate.excerpt].filter((part): part is string => Boolean(part)).join('\n\n');
      const [lead] = await tx
        .insert(leads)
        .values({
          organizationId: owner.organizationId,
          source: 'email',
          sourceRef: candidate.messageId,
          receivedAt: candidate.receivedAt,
          contactName: input.contactName ?? candidate.senderName,
          companyName: input.companyName ?? null,
          email: candidate.senderAddress,
          phone: null,
          message: message || null,
          legalBasis: input.legalBasis ?? MAIL_DEFAULT_LEGAL_BASIS,
          status: 'new',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!lead) throw new Error('Inserimento del lead senza risultato');
      const [updated] = await tx
        .update(mailLeadCandidates)
        .set({ status: 'accepted', leadId: lead.id, decidedBy: owner.userId, decidedAt: now, updatedAt: now })
        .where(and(eq(mailLeadCandidates.organizationId, owner.organizationId), eq(mailLeadCandidates.id, candidate.id)))
        .returning();
      if (!updated) throw new Error('Aggiornamento del candidato senza risultato');
      return { candidate: updated, lead: toLeadResponse(lead) };
    });
    return { candidate: await this.withTriage(result.candidate), lead: result.lead };
  }

  async discard(owner: OwnerContext, id: string, input: MailCandidateDiscard): Promise<MailCandidateResponse> {
    const updated = await this.db.transaction(async (tx) => {
      const candidate = await this.findCandidate(tx, owner, id, true);
      this.assertPending(candidate);
      const now = this.clock.now().toISOString();
      const [updated] = await tx
        .update(mailLeadCandidates)
        .set({ status: 'discarded', discardedReason: input.reason ?? null, decidedBy: owner.userId, decidedAt: now, updatedAt: now })
        .where(and(eq(mailLeadCandidates.organizationId, owner.organizationId), eq(mailLeadCandidates.id, candidate.id)))
        .returning();
      if (!updated) throw new Error('Aggiornamento del candidato senza risultato');
      return updated;
    });
    return this.withTriage(updated);
  }
}
