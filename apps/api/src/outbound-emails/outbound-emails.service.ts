import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type ApprovalStatusValue,
  type ClientWithoutAddress,
  type FinanceDataQuality,
  type LedgerStatus,
  type ListResponse,
  MAIL_RESOURCE,
  type MailSendConnectionResponse,
  OUTBOUND_EMAIL_AGENT_KEYS,
  OUTBOUND_EMAIL_NOTES,
  OUTBOUND_EMAIL_OWNER_ORIGINS,
  OUTBOUND_MAIL_OPERATION,
  type OutboundCounterparty,
  type OutboundCounterpartyKind,
  type OutboundEmailAttachmentResponse,
  type OutboundMailAttachmentRef,
  type OutboundEmailCreate,
  type OutboundEmailCreateResponse,
  type OutboundEmailDetailResponse,
  type OutboundEmailListQuery,
  type OutboundEmailOrigin,
  type OutboundEmailOwnerOrigin,
  type OutboundEmailResponse,
  type OutboundRecipientsQuery,
  type OutboundRecipientsResponse,
  type OutboundReminderItemResponse,
  outboundEmailState,
  outboundLogicalActionId,
  outboundMailPayload,
  PAYMENT_REMINDER_RECENT_DAYS,
  PROPOSAL_EMAIL_BLOCKER_CODES,
  type ProposalEmailBlocker,
  type ProposalEmailCreate,
  type ProposalEmailPreviewRequest,
  type ProposalEmailPreviewResponse,
  type ProposalStatus,
  type PaymentReminderCandidate,
  type PaymentReminderCandidatesResponse,
  type PaymentReminderPrepareRequest,
  type PaymentReminderPrepareResponse,
  type PaymentReminderPreviewRequest,
  type PaymentReminderPreviewResponse,
  readOutboundSendResult,
  type ReminderTemplateConfirm,
  type ReminderTemplateResponse,
  type ReminderTemplateUpdate,
  type ReminderTemplateVersionResponse,
  type SendPermission,
} from '@iconweave/contracts';
import {
  canonicalBody,
  canonicalSubject,
  checkOutboundContent,
  checkReminderTemplate,
  composeProposalEmail,
  DEFAULT_PAYMENT_REMINDER_TEMPLATE,
  formatCents,
  normalizeRecipient,
  overdueReminderInstallments,
  parseCents,
  paymentsNotRecorded,
  REMINDER_TEMPLATE_FIELDS,
  type ReminderInstallment,
  ReminderRenderError,
  type ReminderTemplate,
  reminderRecipient,
  renderPaymentReminder,
  romeDate,
  trailingPeriod,
  worstDueCoverage,
} from '@iconweave/core';
import {
  and,
  counterpartyAddress,
  desc,
  eq,
  inArray,
  insertOutboundEmailAttachment,
  installmentMatchedAtBankSql,
  loadPaymentMatchProposals,
  readBankCoverage,
  readOutboundEmailAttachment,
  OPEN_OPPORTUNITY_STAGE_CODES,
  type ProposalForEmail,
  readOutboundRecipients,
  readProposalForEmail,
  type SQL,
  schema,
  sql,
} from '@iconweave/database';
import { approvalTimeExpired, evaluate } from '@iconweave/governor';
import { loadContext, proposeApprovalAction, renderProposalPdf } from '@iconweave/integrations';
import { readAfterApproval } from '../approvals/approval-evaluation.js';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { ficEmailReading } from '../common/fic-email.js';
import { iso, isoOrNull, isUuid, type Transaction } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { clients, emailTemplates, organizations, outboundEmails } = schema;

const NOT_FOUND = 'Email in uscita non trovata.';
const TEMPLATE_KIND = 'payment_reminder';

/** Riga dell'elenco: email, consenso, registro, controparte (nome attuale), versione del modello. */
type EmailRow = {
  id: string;
  origin: OutboundEmailOrigin;
  agent_key: string;
  counterparty_kind: OutboundCounterpartyKind;
  client_id: string | null;
  client_contact_id: string | null;
  lead_id: string | null;
  supplier_id: string | null;
  counterparty_name: string | null;
  recipient: string;
  subject: string;
  body: string;
  template_version: number | null;
  item_count: number | null;
  invoice_count: number | null;
  total_amount: string | null;
  logical_action_id: string;
  approval_id: string;
  payload_hash: string;
  created_by: string;
  created_at: string | Date;
  approval_status: ApprovalStatusValue;
  approval_expires_at: string | Date | null;
  ledger_id: string | null;
  ledger_status: LedgerStatus | null;
  ledger_error: string | null;
  ledger_manual: boolean;
  remote_operation_id: string | null;
  ledger_result: unknown;
  ledger_updated_at: string | Date | null;
  proposal_id: string | null;
  proposal_opportunity_id: string | null;
  proposal_version: number | null;
  proposal_status: ProposalStatus | null;
  proposal_approval_request_id: string | null;
  opportunity_title: string | null;
  attachment_filename: string | null;
  attachment_size_bytes: number | null;
  attachment_sha256: string | null;
  agent_task_id: string | null;
  agent_task_title: string | null;
  agent_task_report_id: string | null;
};

/** PDF dell'offerta generato per l'email (byte e metadati). */
type ProposalPdf = { filename: string; contentType: 'application/pdf'; bytes: Uint8Array; sizeBytes: number; sha256: string };

/** Riferimento all'anagrafica di un destinatario. */
type CounterpartyRef = {
  kind: OutboundCounterpartyKind;
  clientId: string | null;
  clientContactId: string | null;
  leadId: string | null;
  supplierId: string | null;
};

/** Esito del controllo di una versione dell'offerta da inviare: testo composto, blocchi, destinatario ammesso. */
type ProposalCheck = {
  subject: string | null;
  body: string | null;
  contentHash: string | null;
  blockers: ProposalEmailBlocker[];
  recipient: { to: string; ref: CounterpartyRef } | null;
  /** Il PDF da allegare: null se la versione non si compone o il PDF non si genera (allora c'è il blocco). */
  pdf: ProposalPdf | null;
};

const attachmentRef = (pdf: ProposalPdf): OutboundMailAttachmentRef => ({
  filename: pdf.filename,
  contentType: pdf.contentType,
  sizeBytes: pdf.sizeBytes,
  sha256: pdf.sha256,
});

const isoOf = (value: string | Date | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Condizione SQL di un gruppo di stati (lo stato preciso lo calcola `outboundEmailState`). */
function stateCondition(filter: OutboundEmailListQuery['state']): SQL | undefined {
  switch (filter) {
    case 'awaiting_approval':
      return sql`ap.status = 'PENDING'`;
    case 'approved':
      return sql`ap.status = 'APPROVED'`;
    case 'sent':
      return sql`l.status = 'COMPLETED'`;
    case 'uncertain':
      return sql`l.status in ('UNKNOWN', 'RECONCILING')`;
    case 'not_sent':
      return sql`(ap.status in ('REJECTED', 'EXPIRED', 'REVOKED') or l.status in ('FAILED', 'CANCELLED'))`;
    default:
      return undefined;
  }
}

type OverdueRow = {
  client_id: string;
  client_name: string;
  invoice_id: string;
  invoice_number: string;
  issue_date: string;
  document_type: string;
  currency: string;
  missing: boolean;
  matched_at_bank: boolean;
  installment_id: string;
  due_date: string | null;
  amount: string;
};

/**
 * Email in uscita con il consenso del proprietario. L'API crea l'email e la richiesta di consenso L2 nella stessa
 * transazione (Governor con la policy riletta dal database); non invia mai: invia il worker, tramite il Tool Gateway,
 * dopo l'approvazione. Destinatari solo dall'anagrafica, testo esatto, nessun contenuto interpretato.
 */
@Injectable()
export class OutboundEmailsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  // --- lettura ------------------------------------------------------------------------------------------------------

  private async rows(organizationId: string, where: SQL, page?: { limit: number; offset: number }): Promise<EmailRow[]> {
    const rows = await this.db.execute<EmailRow>(sql`
      select e.id, e.origin, e.agent_key, e.counterparty_kind, e.client_id, e.client_contact_id, e.lead_id, e.supplier_id,
        case e.counterparty_kind
          when 'client' then c.name
          when 'client_contact' then k.full_name
          when 'lead' then coalesce(nullif(btrim(coalesce(ld.contact_name, '')), ''), ld.company_name, ld.email)
          else s.name end as counterparty_name,
        e.recipient, e.subject, e.body, t.version as template_version, e.item_count,
        (select count(distinct x.invoice_id)::int from outbound_email_items x
          where x.organization_id = e.organization_id and x.outbound_email_id = e.id) as invoice_count,
        e.total_amount::text as total_amount, e.logical_action_id, e.approval_id, e.payload_hash, e.created_by, e.created_at,
        ap.status as approval_status, ap.expires_at as approval_expires_at,
        l.id as ledger_id, l.status as ledger_status, l.last_error as ledger_error, (l.reconciled_by is not null) as ledger_manual,
        l.remote_operation_id, l.result as ledger_result, l.updated_at as ledger_updated_at,
        e.proposal_id, pr.opportunity_id as proposal_opportunity_id, pr.version as proposal_version, pr.status as proposal_status,
        pr.approval_request_id as proposal_approval_request_id, op.title as opportunity_title,
        att.filename as attachment_filename, att.size_bytes as attachment_size_bytes, att.sha256 as attachment_sha256,
        e.agent_task_id, tk.title as agent_task_title, atp.report_id as agent_task_report_id
      from outbound_emails e
      join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
      left join external_action_ledger l on l.organization_id = e.organization_id and l.approval_id = e.approval_id
      left join clients c on c.organization_id = e.organization_id and c.id = e.client_id
      left join client_contacts k on k.organization_id = e.organization_id and k.id = e.client_contact_id
      left join leads ld on ld.organization_id = e.organization_id and ld.id = e.lead_id
      left join suppliers s on s.organization_id = e.organization_id and s.id = e.supplier_id
      left join email_templates t on t.organization_id = e.organization_id and t.id = e.template_id
      left join proposals pr on pr.organization_id = e.organization_id and pr.id = e.proposal_id
      left join opportunities op on op.organization_id = pr.organization_id and op.id = pr.opportunity_id
      left join outbound_email_attachments att on att.organization_id = e.organization_id and att.outbound_email_id = e.id
      left join agent_tasks tk on tk.organization_id = e.organization_id and tk.id = e.agent_task_id
      left join agent_task_action_proposals atp on atp.organization_id = e.organization_id and atp.outbound_email_id = e.id
      where e.organization_id = ${organizationId} and ${where}
      order by e.created_at desc, e.id desc
      ${page ? sql`limit ${page.limit} offset ${page.offset}` : sql``}`);
    return [...rows];
  }

  private async responses(organizationId: string, rows: readonly EmailRow[]): Promise<OutboundEmailResponse[]> {
    const after = await readAfterApproval(this.db, organizationId, rows.map((row) => row.approval_id));
    const now = this.clock.now();
    return rows.map((row) => {
      const evaluation = after.get(row.approval_id);
      const expiresAt = isoOf(row.approval_expires_at);
      const counterpartyId =
        row.counterparty_kind === 'client'
          ? row.client_id
          : row.counterparty_kind === 'client_contact'
            ? row.client_contact_id
            : row.counterparty_kind === 'lead'
              ? row.lead_id
              : row.supplier_id;
      const counterparty: OutboundCounterparty = {
        kind: row.counterparty_kind,
        id: counterpartyId as string,
        clientId: row.client_id,
        name: row.counterparty_name ?? '',
      };
      return {
        id: row.id,
        origin: row.origin,
        agentKey: row.agent_key,
        counterparty,
        to: row.recipient,
        subject: row.subject,
        createdAt: isoOf(row.created_at) as string,
        createdBy: row.created_by,
        logicalActionId: row.logical_action_id,
        approvalId: row.approval_id,
        payloadHash: row.payload_hash,
        approvalStatus: row.approval_status,
        approvalExpiresAt: expiresAt,
        ledgerId: row.ledger_id,
        ledgerStatus: row.ledger_status,
        remoteMessageId: row.remote_operation_id,
        // Due forme del risultato (cambiata il 16/11/2026): la vecchia `messageId` è l'identificativo proposto.
        sendResult: readOutboundSendResult(row.ledger_result),
        state: outboundEmailState({
          approvalStatus: row.approval_status,
          expiredByTime: row.approval_status === 'APPROVED' && approvalTimeExpired({ expiresAt }, now),
          ledgerStatus: row.ledger_status,
          ledgerManual: row.ledger_manual === true,
          ledgerError: row.ledger_error,
          lastEvaluation: evaluation?.lastEvaluation ?? null,
          lastRequeuedAt: evaluation?.lastRequeuedAt ?? null,
        }),
        reminder:
          row.origin === 'payment_reminder' && row.template_version !== null && row.total_amount !== null
            ? {
                templateVersion: row.template_version,
                totalAmount: row.total_amount,
                currency: 'EUR',
                invoiceCount: row.invoice_count ?? 0,
                installmentCount: row.item_count ?? 0,
              }
            : null,
        proposal:
          row.origin === 'proposal' && row.proposal_id && row.proposal_opportunity_id && row.proposal_version !== null && row.proposal_status
            ? {
                proposalId: row.proposal_id,
                opportunityId: row.proposal_opportunity_id,
                version: row.proposal_version,
                opportunityTitle: row.opportunity_title ?? '',
                proposalStatus: row.proposal_status,
                current: row.proposal_approval_request_id === row.approval_id,
              }
            : null,
        agentTask:
          row.origin === 'agent_task' && row.agent_task_id
            ? { agentTaskId: row.agent_task_id, title: row.agent_task_title ?? '', agentKey: row.agent_key, reportId: row.agent_task_report_id }
            : null,
        attachment:
          row.attachment_filename !== null && row.attachment_size_bytes !== null && row.attachment_sha256 !== null
            ? { filename: row.attachment_filename, contentType: 'application/pdf', sizeBytes: row.attachment_size_bytes, sha256: row.attachment_sha256 }
            : null,
      };
    });
  }

  /**
   * Byte del PDF allegato a un'email dell'azienda (quello salvato, mai rigenerato). Email inesistente, di un'altra
   * azienda o senza allegato ⇒ 404.
   */
  async attachment(owner: OwnerContext, id: string): Promise<OutboundEmailAttachmentResponse & { bytes: Uint8Array }> {
    if (!isUuid(id)) throw notFound(NOT_FOUND);
    const row = await readOutboundEmailAttachment(this.db, owner.organizationId, id);
    if (!row) throw notFound('Questa email non ha un allegato.');
    return { filename: row.filename, contentType: 'application/pdf', sizeBytes: row.sizeBytes, sha256: row.sha256, bytes: row.content };
  }

  async list(owner: OwnerContext, query: OutboundEmailListQuery): Promise<ListResponse<OutboundEmailResponse>> {
    const conditions: SQL[] = [sql`true`];
    if (query.origin) conditions.push(sql`e.origin = ${query.origin}`);
    if (query.clientId) conditions.push(sql`e.client_id = ${query.clientId}`);
    if (query.contactId) conditions.push(sql`e.client_contact_id = ${query.contactId}`);
    if (query.leadId) conditions.push(sql`e.lead_id = ${query.leadId}`);
    if (query.supplierId) conditions.push(sql`e.supplier_id = ${query.supplierId}`);
    if (query.proposalId) conditions.push(sql`e.proposal_id = ${query.proposalId}`);
    if (query.agentTaskId) conditions.push(sql`e.agent_task_id = ${query.agentTaskId}`);
    if (query.opportunityId) {
      conditions.push(sql`e.proposal_id in (select p.id from proposals p
        where p.organization_id = e.organization_id and p.opportunity_id = ${query.opportunityId})`);
    }
    const state = stateCondition(query.state);
    if (state) conditions.push(state);
    const where = sql.join(conditions, sql` and `);
    const [total] = await this.db.execute<{ n: number }>(sql`
      select count(*)::int as n from outbound_emails e
      join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
      left join external_action_ledger l on l.organization_id = e.organization_id and l.approval_id = e.approval_id
      where e.organization_id = ${owner.organizationId} and ${where}`);
    const rows = await this.rows(owner.organizationId, where, { limit: query.limit, offset: query.offset });
    return { items: await this.responses(owner.organizationId, rows), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async detail(owner: OwnerContext, id: string): Promise<OutboundEmailDetailResponse> {
    if (!isUuid(id)) throw notFound(NOT_FOUND);
    const [row] = await this.rows(owner.organizationId, sql`e.id = ${id}`);
    if (!row) throw notFound(NOT_FOUND);
    const [response] = await this.responses(owner.organizationId, [row]);
    const items = await this.db.execute<{
      position: number;
      invoice_id: string;
      invoice_number: string;
      issue_date: string;
      installment_id: string;
      due_date: string;
      amount: string;
      days_overdue: number;
    }>(sql`
      select x.position, x.invoice_id, i.number as invoice_number, i.issue_date::text as issue_date,
        x.invoice_payment_id as installment_id, x.due_date::text as due_date, x.amount::text as amount, x.days_overdue
      from outbound_email_items x
      join invoices i on i.organization_id = x.organization_id and i.id = x.invoice_id
      where x.organization_id = ${owner.organizationId} and x.outbound_email_id = ${id}
      order by x.position`);
    return {
      ...(response as OutboundEmailResponse),
      body: row.body,
      items: items.map(
        (item): OutboundReminderItemResponse => ({
          position: item.position,
          invoiceId: item.invoice_id,
          invoiceNumber: item.invoice_number,
          issueDate: item.issue_date,
          installmentId: item.installment_id,
          dueDate: item.due_date,
          amount: item.amount,
          daysOverdue: item.days_overdue,
        }),
      ),
      notes: OUTBOUND_EMAIL_NOTES,
    };
  }

  // --- destinatari ammessi ------------------------------------------------------------------------------------------

  async recipients(owner: OwnerContext, query: OutboundRecipientsQuery): Promise<OutboundRecipientsResponse> {
    // Una sola regola per l'API, i dati dei compiti e l'email proposta da un agente (`readOutboundRecipients`).
    const target = query.opportunityId
      ? { opportunityId: query.opportunityId }
      : query.clientId
        ? { clientId: query.clientId }
        : query.leadId
          ? { leadId: query.leadId }
          : { supplierId: query.supplierId ?? '' };
    const found = await readOutboundRecipients(this.db, owner.organizationId, target);
    if (!found) {
      throw notFound(
        'opportunityId' in target
          ? 'Trattativa non trovata.'
          : 'clientId' in target
            ? 'Cliente non trovato.'
            : 'leadId' in target
              ? 'Lead non trovato.'
              : 'Fornitore non trovato.',
      );
    }
    return found;
  }

  /**
   * Indirizzi di una trattativa: il suo cliente, i referenti del cliente e il lead da cui è nata (se c'è). Sono gli unici
   * destinatari di una email d'offerta (lo ricontrolla anche il database).
   */
  private async opportunityRecipients(executor: Pick<Transaction, 'execute'>, org: string, opportunityId: string): Promise<OutboundRecipientsResponse> {
    return (await readOutboundRecipients(executor, org, { opportunityId })) ?? { options: [], withoutAddress: [] };
  }

  // --- email di una versione dell'offerta ---------------------------------------------------------------------------

  /**
   * Controllo di una versione da inviare: in bozza, trattativa aperta, contenuto componibile (oggetto, testo, voci,
   * validità non passata a Roma, tetti delle email) e, se indicato, destinatario tra gli indirizzi della trattativa.
   * Il testo lo compone il codice (`composeProposalEmail`): il client non lo manda.
   */
  private async checkProposal(
    executor: Pick<Transaction, 'execute'>,
    org: string,
    proposal: ProposalForEmail,
    to: string | undefined,
  ): Promise<ProposalCheck> {
    const blockers: ProposalEmailBlocker[] = [];
    if (proposal.status === 'pending_approval') {
      blockers.push({
        code: PROPOSAL_EMAIL_BLOCKER_CODES.pending,
        field: 'proposalId',
        message: 'Questa versione aspetta già il tuo consenso per una sua email: decidi quella prima di prepararne un’altra.',
      });
    } else if (proposal.status !== 'draft') {
      blockers.push({
        code: PROPOSAL_EMAIL_BLOCKER_CODES.notDraft,
        field: 'proposalId',
        message: 'Si invia solo una versione in bozza: questa non lo è più. Per un nuovo invio crea una nuova versione.',
      });
    }
    if (!OPEN_OPPORTUNITY_STAGE_CODES.includes(proposal.opportunityStage)) {
      blockers.push({ code: PROPOSAL_EMAIL_BLOCKER_CODES.opportunityClosed, field: 'proposalId', message: 'La trattativa è chiusa: non riceve più offerte.' });
    }
    const composed = composeProposalEmail(proposal.content, romeDate(this.clock.now()));
    if (!composed.ok) blockers.push(...composed.blockers.map((b) => ({ code: b.code, field: b.field, message: b.message })));
    let recipient: ProposalCheck['recipient'] = null;
    if (to !== undefined && to.trim() !== '') {
      const address = normalizeRecipient(to);
      const { options } = await this.opportunityRecipients(executor, org, proposal.opportunityId);
      const option = address ? options.find((item) => item.address === address) : undefined;
      if (!option || !address) {
        blockers.push({
          code: PROPOSAL_EMAIL_BLOCKER_CODES.recipient,
          field: 'to',
          message: 'Il destinatario non è un indirizzo della trattativa in anagrafica (cliente, suoi referenti o lead).',
        });
      } else {
        recipient = {
          to: address,
          ref: {
            kind: option.counterpartyKind,
            clientId: option.counterpartyKind === 'lead' ? null : option.clientId,
            clientContactId: option.counterpartyKind === 'client_contact' ? option.counterpartyId : null,
            leadId: option.counterpartyKind === 'lead' ? option.counterpartyId : null,
            supplierId: null,
          },
        };
      }
    }
    const pdf = composed.ok ? await this.proposalPdf(proposal) : null;
    if (pdf && !pdf.ok) blockers.push(...pdf.blockers);
    return {
      subject: composed.ok ? composed.subject : null,
      body: composed.ok ? composed.body : null,
      contentHash: composed.ok ? composed.contentHash : null,
      blockers,
      recipient,
      pdf: pdf?.ok ? pdf.pdf : null,
    };
  }

  /**
   * PDF della versione, generato dal codice (`renderProposalPdf`): deterministico, con la data e i metadati
   * dall'istante di creazione della versione, mai dall'orologio.
   */
  private async proposalPdf(proposal: ProposalForEmail): Promise<{ ok: true; pdf: ProposalPdf } | { ok: false; blockers: ProposalEmailBlocker[] }> {
    const result = await renderProposalPdf({
      organizationName: proposal.organizationName,
      clientName: proposal.clientName,
      content: proposal.content,
      createdAt: proposal.createdAt,
    });
    if (!result.ok) return { ok: false, blockers: result.blockers.map((b) => ({ code: b.code, field: b.field, message: b.message })) };
    return {
      ok: true,
      pdf: { filename: result.filename, contentType: result.contentType, bytes: result.bytes, sizeBytes: result.sizeBytes, sha256: result.sha256 },
    };
  }

  /**
   * Il PDF che verrebbe allegato alla email della versione, senza salvare nulla. La versione deve comporsi (oggetto,
   * testo, voci) e il PDF generarsi; stato e destinatario non contano (è un'anteprima). Altrimenti 422
   * `PROPOSAL_NOT_SENDABLE` col campo del primo blocco.
   */
  async proposalPreviewPdf(owner: OwnerContext, input: ProposalEmailPreviewRequest): Promise<ProposalPdf> {
    const proposal = await readProposalForEmail(this.db, owner.organizationId, input.proposalId);
    if (!proposal) throw notFound('Offerta non trovata.');
    const composed = composeProposalEmail(proposal.content, romeDate(this.clock.now()));
    if (!composed.ok) {
      const [first] = composed.blockers;
      throw new DomainError('PROPOSAL_NOT_SENDABLE', first?.message ?? 'La versione non si può comporre.', first?.field);
    }
    const pdf = await this.proposalPdf(proposal);
    if (!pdf.ok) {
      const [first] = pdf.blockers;
      throw new DomainError('PROPOSAL_NOT_SENDABLE', first?.message ?? 'Il PDF non si può generare.', first?.field);
    }
    return pdf.pdf;
  }

  /** Anteprima esatta della email di una versione (oggetto e testo come partirebbero) e i blocchi; non crea nulla. */
  async proposalPreview(owner: OwnerContext, input: ProposalEmailPreviewRequest): Promise<ProposalEmailPreviewResponse> {
    const org = owner.organizationId;
    const proposal = await readProposalForEmail(this.db, org, input.proposalId);
    if (!proposal) throw notFound('Offerta non trovata.');
    const check = await this.checkProposal(this.db, org, proposal, input.to);
    return {
      proposalId: proposal.id,
      opportunityId: proposal.opportunityId,
      version: proposal.content.version,
      proposalStatus: proposal.status as ProposalStatus,
      subject: check.subject,
      body: check.body,
      contentHash: check.contentHash,
      blockers: check.blockers,
      to: check.recipient?.to ?? null,
      attachment: check.pdf ? { filename: check.pdf.filename, sizeBytes: check.pdf.sizeBytes, sha256: check.pdf.sha256 } : null,
    };
  }

  /**
   * Email di una versione dell'offerta: nella stessa transazione la richiesta di consenso L2 sul testo composto, la
   * versione in attesa del consenso (con la sua impronta) e la email. Trattativa e versione restano bloccate fino al
   * commit, così un cambio di stato a mano o una seconda preparazione aspettano. Negata dal Governor ⇒ nulla cambia
   * (resta l'audit della decisione) e 422 `OUTBOUND_EMAIL_DENIED`.
   */
  async createProposal(owner: OwnerContext, input: ProposalEmailCreate): Promise<OutboundEmailCreateResponse> {
    const org = owner.organizationId;
    const outcome = await this.db.transaction(async (tx) => {
      const [located] = await tx.execute<{ opportunity_id: string }>(
        sql`select opportunity_id from proposals where organization_id = ${org} and id = ${input.proposalId}`,
      );
      if (!located) throw invalidReference('proposalId', 'Offerta non trovata.');
      await tx.execute(sql`select id from opportunities where organization_id = ${org} and id = ${located.opportunity_id} for update`);
      const proposal = await readProposalForEmail(tx, org, input.proposalId, { lock: true });
      if (!proposal) throw invalidReference('proposalId', 'Offerta non trovata.');
      const check = await this.checkProposal(tx, org, proposal, input.to);
      const [first] = check.blockers;
      if (first) {
        if (first.code === PROPOSAL_EMAIL_BLOCKER_CODES.pending) throw new DomainError('PROPOSAL_SEND_PENDING', first.message, 'proposalId');
        if (first.code === PROPOSAL_EMAIL_BLOCKER_CODES.recipient) throw new DomainError('RECIPIENT_NOT_ALLOWED', first.message, 'to');
        throw new DomainError('PROPOSAL_NOT_SENDABLE', first.message, first.field);
      }
      if (!check.recipient || check.subject === null || check.body === null || check.contentHash === null) {
        throw new DomainError('RECIPIENT_NOT_ALLOWED', 'Scegli il destinatario tra gli indirizzi della trattativa.', 'to');
      }
      if (!check.pdf) throw new DomainError('PROPOSAL_NOT_SENDABLE', 'Il PDF dell’offerta non si può generare.', 'attachment');
      return this.propose(tx, owner, {
        origin: 'proposal',
        ref: check.recipient.ref,
        to: check.recipient.to,
        subject: check.subject,
        body: check.body,
        reminder: null,
        proposal: { id: proposal.id, contentHash: check.contentHash },
        attachment: check.pdf,
      });
    });
    if (outcome.kind === 'denied') {
      throw new DomainError('OUTBOUND_EMAIL_DENIED', deniedMessage(outcome.ruleCode, outcome.reason), undefined, undefined, outcome.ruleCode);
    }
    return { email: await this.detail(owner, outcome.emailId), approvalId: outcome.approvalId };
  }

  // --- email scritta dal proprietario -------------------------------------------------------------------------------

  /** Oggetto e testo in forma canonica, controllati con le regole di `@iconweave/core` (422 accanto al campo). */
  private content(input: { subject: string; body: string }) {
    const subject = canonicalSubject(input.subject);
    const body = canonicalBody(input.body);
    const [issue] = checkOutboundContent({ subject, body });
    if (issue) throw new DomainError('DATA_INVALID', issue.message, issue.field);
    return { subject, body };
  }

  async create(owner: OwnerContext, input: OutboundEmailCreate): Promise<OutboundEmailCreateResponse> {
    const { subject, body } = this.content(input);
    const to = normalizeRecipient(input.to);
    if (!to) throw new DomainError('RECIPIENT_NOT_ALLOWED', 'Destinatario non valido: un solo indirizzo email, senza nome.', 'to');
    const org = owner.organizationId;
    const outcome = await this.db.transaction(async (tx) => {
      const ref = await this.counterparty(tx, org, input.counterpartyKind, input.counterpartyId);
      const address = await counterpartyAddress(tx, org, ref);
      if (address !== to) {
        throw new DomainError(
          'RECIPIENT_NOT_ALLOWED',
          address === null
            ? 'Il record scelto non ha un indirizzo email in anagrafica: aggiungilo prima di scrivere.'
            : "Il destinatario non è l'indirizzo del record scelto in anagrafica.",
          'to',
        );
      }
      return this.propose(tx, owner, {
        origin: 'manual',
        ref,
        to,
        subject,
        body,
        reminder: null,
        proposal: null,
        attachment: null,
      });
    });
    if (outcome.kind === 'denied') {
      throw new DomainError('OUTBOUND_EMAIL_DENIED', deniedMessage(outcome.ruleCode, outcome.reason), undefined, undefined, outcome.ruleCode);
    }
    return { email: await this.detail(owner, outcome.emailId), approvalId: outcome.approvalId };
  }

  /** Il record dell'anagrafica indicato, nella stessa azienda; altrimenti 422 sul campo. */
  private async counterparty(tx: Transaction, org: string, kind: OutboundCounterpartyKind, id: string) {
    const missing = () => invalidReference('counterpartyId', 'Record dell’anagrafica non trovato.');
    if (kind === 'client_contact') {
      const [row] = await tx.execute<{ client_id: string }>(
        sql`select client_id from client_contacts where organization_id = ${org} and id = ${id}`,
      );
      if (!row) throw missing();
      return { kind, clientId: row.client_id, clientContactId: id, leadId: null, supplierId: null };
    }
    const table = kind === 'client' ? sql`clients` : kind === 'lead' ? sql`leads` : sql`suppliers`;
    const [row] = await tx.execute<{ id: string }>(sql`select id from ${table} where organization_id = ${org} and id = ${id}`);
    if (!row) throw missing();
    return {
      kind,
      clientId: kind === 'client' ? id : null,
      clientContactId: null,
      leadId: kind === 'lead' ? id : null,
      supplierId: kind === 'supplier' ? id : null,
    };
  }

  /**
   * Proposta al Governor e, se chiede il consenso, email e richiesta di consenso nella stessa transazione. Negata ⇒
   * resta solo l'audit della decisione (nessuna email, nessuna richiesta).
   */
  private async propose(
    tx: Transaction,
    owner: OwnerContext,
    input: {
      origin: OutboundEmailOwnerOrigin;
      ref: CounterpartyRef;
      to: string;
      subject: string;
      body: string;
      reminder: { templateId: string; items: readonly ReminderInstallment[]; totalCents: bigint } | null;
      /** Versione dell'offerta (origine `proposal`): passa in attesa del consenso prima della email. */
      proposal: { id: string; contentHash: string } | null;
      /** PDF dell'offerta: dichiarato nel payload (mai i byte) e salvato dopo la email, nella stessa transazione. */
      attachment: ProposalPdf | null;
    },
  ): Promise<{ kind: 'created'; emailId: string; approvalId: string } | { kind: 'denied'; ruleCode: string; reason: string }> {
    const emailId = randomUUID();
    const logicalActionId = outboundLogicalActionId(emailId);
    const agentKey = OUTBOUND_EMAIL_AGENT_KEYS[input.origin];
    const proposal = await proposeApprovalAction(
      tx,
      owner.organizationId,
      {
        organizationId: owner.organizationId,
        agentKey,
        logicalActionId,
        operationType: OUTBOUND_MAIL_OPERATION,
        payload: outboundMailPayload({
          to: input.to,
          subject: input.subject,
          body: input.body,
          ...(input.attachment ? { attachments: [attachmentRef(input.attachment)] } : {}),
        }),
        maxCostCents: 0,
      },
      this.clock.now(),
    );
    if (proposal.status === 'DENIED') return { kind: 'denied', ruleCode: proposal.decision.ruleCode, reason: proposal.decision.reason };
    if (proposal.status !== 'APPROVAL_REQUIRED' || !proposal.created) {
      throw new Error('Richiesta di consenso non creata per una email nuova');
    }
    if (input.proposal) {
      // Bozza → in attesa del consenso, con il consenso e la sua impronta (compare-and-set sullo stato).
      const [moved] = await tx.execute<{ id: string }>(sql`
        update proposals set status = 'pending_approval', approval_request_id = ${proposal.approval.id},
          payload_hash = ${proposal.approval.payloadHash}, updated_at = ${this.clock.now().toISOString()}
        where organization_id = ${owner.organizationId} and id = ${input.proposal.id} and status = 'draft'
        returning id`);
      if (!moved) {
        throw new DomainError('PROPOSAL_SEND_PENDING', 'La versione non è più in bozza: rileggi la trattativa.', 'proposalId');
      }
    }
    await tx.insert(outboundEmails).values({
      id: emailId,
      organizationId: owner.organizationId,
      origin: input.origin,
      agentKey,
      counterpartyKind: input.ref.kind,
      clientId: input.ref.clientId,
      clientContactId: input.ref.clientContactId,
      leadId: input.ref.leadId,
      supplierId: input.ref.supplierId,
      recipient: input.to,
      subject: input.subject,
      body: input.body,
      templateId: input.reminder?.templateId ?? null,
      itemCount: input.reminder ? input.reminder.items.length : null,
      totalAmount: input.reminder ? formatCents(input.reminder.totalCents) : null,
      logicalActionId,
      approvalId: proposal.approval.id,
      payloadHash: proposal.approval.payloadHash,
      proposalId: input.proposal?.id ?? null,
      proposalContentHash: input.proposal?.contentHash ?? null,
      createdBy: owner.userId,
    });
    if (input.attachment) {
      await insertOutboundEmailAttachment(tx, {
        organizationId: owner.organizationId,
        outboundEmailId: emailId,
        filename: input.attachment.filename,
        contentType: input.attachment.contentType,
        sizeBytes: input.attachment.sizeBytes,
        sha256: input.attachment.sha256,
        content: input.attachment.bytes,
      });
    }
    if (input.reminder) {
      let position = 1;
      for (const item of input.reminder.items) {
        await tx.execute(sql`
          insert into outbound_email_items
            (organization_id, outbound_email_id, position, invoice_id, invoice_payment_id, due_date, amount, days_overdue)
          values (${owner.organizationId}, ${emailId}, ${position}, ${item.invoiceId}, ${item.installmentId}, ${item.dueDate},
            ${formatCents(item.amountCents)}, ${item.daysOverdue})`);
        position += 1;
      }
    }
    return { kind: 'created', emailId, approvalId: proposal.approval.id };
  }

  // --- permessi e collegamento --------------------------------------------------------------------------------------

  /** Permesso d'invio di un agente: il Governor chiederebbe il consenso? Valutazione senza scrivere né eseguire. */
  private async permission(organizationId: string, origin: OutboundEmailOwnerOrigin): Promise<SendPermission> {
    const agentKey = OUTBOUND_EMAIL_AGENT_KEYS[origin];
    const context = await loadContext(this.db, organizationId, agentKey);
    const decision = evaluate({
      action: {
        organizationId,
        agentKey,
        logicalActionId: 'mail-send-check',
        operationType: OUTBOUND_MAIL_OPERATION,
        payload: outboundMailPayload({ to: 'verifica@esempio.invalid', subject: 'Verifica', body: 'Verifica' }),
        maxCostCents: 0,
      },
      organizationId,
      ...context,
      now: this.clock.now(),
    });
    return { origin, agentKey, allowed: decision.outcome === 'REQUIRE_APPROVAL', ruleCode: decision.ruleCode, reason: decision.reason };
  }

  async sendConnection(owner: OwnerContext): Promise<MailSendConnectionResponse> {
    const senders: SendPermission[] = [];
    for (const origin of OUTBOUND_EMAIL_OWNER_ORIGINS) senders.push(await this.permission(owner.organizationId, origin));
    // Il worker dice se ha il collegamento solo quando un'email approvata lo raggiunge: fornitore non registrato
    // (audit) oppure una riga del registro (fornitore registrato).
    const [last] = await this.db.execute<{ at: string | Date; configured: boolean }>(sql`
      (select e.created_at as at, false as configured from audit_events e
        where e.organization_id = ${owner.organizationId} and e.kind = 'action_result'
          and e.operation_type = ${OUTBOUND_MAIL_OPERATION} and e.details->>'status' = 'PROVIDER_NOT_REGISTERED'
        order by e.created_at desc limit 1)
      union all
      (select l.created_at as at, true as configured from external_action_ledger l
        where l.organization_id = ${owner.organizationId} and l.operation_type = ${OUTBOUND_MAIL_OPERATION}
        order by l.created_at desc limit 1)
      order by at desc limit 1`);
    return {
      resource: MAIL_RESOURCE,
      operationType: OUTBOUND_MAIL_OPERATION,
      configured: last ? (last.configured ? 'yes' : 'no') : 'unknown',
      configuredAt: last ? isoOf(last.at) : null,
      senders,
    };
  }

  // --- modello del sollecito ----------------------------------------------------------------------------------------

  private async templateVersions(executor: Pick<Transaction, 'select'>, organizationId: string) {
    const latestRows = await executor
      .select()
      .from(emailTemplates)
      .where(and(eq(emailTemplates.organizationId, organizationId), eq(emailTemplates.kind, TEMPLATE_KIND)))
      .orderBy(desc(emailTemplates.version))
      .limit(1);
    const confirmedRows = await executor
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.organizationId, organizationId),
          eq(emailTemplates.kind, TEMPLATE_KIND),
          sql`${emailTemplates.confirmedAt} is not null`,
        ),
      )
      .orderBy(desc(emailTemplates.version))
      .limit(1);
    return { latest: latestRows[0] ?? null, inUse: confirmedRows[0] ?? null };
  }

  private templateResponse(versions: Awaited<ReturnType<OutboundEmailsService['templateVersions']>>): ReminderTemplateResponse {
    const toVersion = (row: typeof emailTemplates.$inferSelect | null): ReminderTemplateVersionResponse | null =>
      row
        ? {
            version: row.version,
            subject: row.subject,
            body: row.body,
            createdAt: iso(row.createdAt),
            createdBy: row.createdBy,
            confirmedAt: isoOrNull(row.confirmedAt),
            confirmedBy: row.confirmedBy,
          }
        : null;
    return {
      kind: TEMPLATE_KIND,
      fields: Object.entries(REMINDER_TEMPLATE_FIELDS).map(([name, field]) => ({
        name,
        placeholder: `{{${name}}}`,
        description: field.description,
        multilineOnly: field.multiline,
      })),
      latest: toVersion(versions.latest),
      inUse: toVersion(versions.inUse),
      proposedDefault: { subject: DEFAULT_PAYMENT_REMINDER_TEMPLATE.subject, body: DEFAULT_PAYMENT_REMINDER_TEMPLATE.body },
    };
  }

  async getTemplate(owner: OwnerContext): Promise<ReminderTemplateResponse> {
    return this.templateResponse(await this.templateVersions(this.db, owner.organizationId));
  }

  /** Nuova versione (non confermata) sull'ultima letta. Campi sconosciuti ⇒ 422 accanto al campo. */
  async updateTemplate(owner: OwnerContext, input: ReminderTemplateUpdate): Promise<ReminderTemplateResponse> {
    const template = { subject: canonicalSubject(input.subject), body: canonicalBody(input.body) };
    const [issue] = checkReminderTemplate(template);
    if (issue) throw new DomainError('TEMPLATE_INVALID', issue.message, issue.field);
    await this.db.transaction(async (tx) => {
      await this.lockTemplate(tx, owner.organizationId);
      const { latest } = await this.templateVersions(tx, owner.organizationId);
      const current = latest?.version ?? 0;
      if (current !== input.expectedVersion) throw versionConflict();
      await tx.insert(emailTemplates).values({
        organizationId: owner.organizationId,
        kind: TEMPLATE_KIND,
        version: current + 1,
        subject: template.subject,
        body: template.body,
        createdBy: owner.userId,
      });
    });
    return this.getTemplate(owner);
  }

  /** Conferma dell'ultima versione; con `expectedVersion` 0 salva e conferma il modello predefinito. */
  async confirmTemplate(owner: OwnerContext, input: ReminderTemplateConfirm): Promise<ReminderTemplateResponse> {
    await this.db.transaction(async (tx) => {
      await this.lockTemplate(tx, owner.organizationId);
      const { latest } = await this.templateVersions(tx, owner.organizationId);
      const current = latest?.version ?? 0;
      if (current !== input.expectedVersion) throw versionConflict();
      const now = this.clock.now().toISOString();
      if (!latest) {
        await tx.insert(emailTemplates).values({
          organizationId: owner.organizationId,
          kind: TEMPLATE_KIND,
          version: 1,
          subject: DEFAULT_PAYMENT_REMINDER_TEMPLATE.subject,
          body: DEFAULT_PAYMENT_REMINDER_TEMPLATE.body,
          createdBy: owner.userId,
          createdAt: now,
          confirmedBy: owner.userId,
          confirmedAt: now,
        });
        return;
      }
      if (latest.confirmedAt !== null) return;
      await tx
        .update(emailTemplates)
        .set({ confirmedBy: owner.userId, confirmedAt: sql`greatest(now(), ${emailTemplates.createdAt})` })
        .where(and(eq(emailTemplates.organizationId, owner.organizationId), eq(emailTemplates.id, latest.id)));
    });
    return this.getTemplate(owner);
  }

  private async lockTemplate(tx: Transaction, organizationId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`iconweave:email-template:${organizationId}`}, 0))`);
  }

  // --- solleciti di pagamento ---------------------------------------------------------------------------------------

  /** Rate da pagare scadute delle fatture emesse (tutte, per i conteggi); quali si sollecitano lo dice `installmentsOf`. */
  private async overdueRows(executor: Pick<Transaction, 'execute'>, organizationId: string, today: string, clientIds?: readonly string[]) {
    const rows = await executor.execute<OverdueRow>(sql`
      select i.client_id, c.name as client_name, i.id as invoice_id, i.number as invoice_number, i.issue_date::text as issue_date,
        i.document_type, p.currency::text as currency, (i.missing_since is not null) as missing,
        ${installmentMatchedAtBankSql('p')} as matched_at_bank,
        p.id as installment_id, p.due_date::text as due_date, p.amount::text as amount
      from invoice_payments p
      join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
      join clients c on c.organization_id = i.organization_id and c.id = i.client_id
      where p.organization_id = ${organizationId} and i.direction = 'issued' and p.status = 'not_paid' and p.removed_at is null
        and p.due_date < ${today}
        ${clientIds ? sql`and i.client_id in (${sql.join(clientIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
      order by i.client_id, p.due_date, i.issue_date, i.number, p.id`);
    return [...rows];
  }

  /** Rate da sollecitare. `matchedAtBank`: quelle lasciate fuori perché già abbinate a un movimento della banca. */
  private installmentsOf(rows: readonly OverdueRow[], today: string, matchedAtBank = false): ReminderInstallment[] {
    return overdueReminderInstallments(
      rows
        .filter((row) => !row.missing && row.matched_at_bank === matchedAtBank)
        .map((row) => ({
          invoiceId: row.invoice_id,
          installmentId: row.installment_id,
          invoiceNumber: row.invoice_number,
          issueDate: row.issue_date,
          documentType: row.document_type,
          currency: row.currency,
          dueDate: row.due_date,
          amountCents: parseCents(row.amount),
        })),
      today,
    );
  }

  /** Indirizzo del sollecito: l'email del cliente, altrimenti quella del referente principale. */
  private async reminderRecipients(executor: Pick<Transaction, 'execute'>, organizationId: string, clientIds: readonly string[]) {
    const result = new Map<string, ReturnType<typeof reminderRecipient>>();
    if (clientIds.length === 0) return result;
    const rows = await executor.execute<{ id: string; email: string | null; contact_id: string | null; contact_email: string | null }>(sql`
      select c.id, c.email, k.id as contact_id, k.email as contact_email
      from clients c
      left join client_contacts k on k.organization_id = c.organization_id and k.client_id = c.id and k.is_primary
      where c.organization_id = ${organizationId} and c.id in (${sql.join(clientIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
    for (const row of rows) {
      result.set(
        row.id,
        reminderRecipient({ clientEmail: row.email, primaryContact: row.contact_id ? { id: row.contact_id, email: row.contact_email } : null }),
      );
    }
    return result;
  }

  async candidates(owner: OwnerContext): Promise<PaymentReminderCandidatesResponse> {
    const org = owner.organizationId;
    const today = romeDate(this.clock.now());
    const rows = await this.overdueRows(this.db, org, today);
    const trailing = trailingPeriod(today);
    const [paid] = await this.db.execute<{ n: number }>(sql`
      select count(*)::int as n from invoice_payments p
      join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
      where p.organization_id = ${org} and i.direction = 'issued' and p.status = 'paid' and p.removed_at is null
        and p.paid_on between ${trailing.from} and ${trailing.to}`);
    const dataQuality: FinanceDataQuality[] = paymentsNotRecorded(rows.length, paid?.n ?? 0)
      ? [
          {
            code: 'PAYMENTS_NOT_RECORDED',
            message:
              'Ci sono rate emesse scadute ma nessuna rata emessa risulta pagata negli ultimi 12 mesi: probabilmente gli incassi non sono registrati in Fatture in Cloud. Prima di sollecitare, controlla che le rate siano davvero da pagare.',
          },
        ]
      : [];
    const excluded = {
      otherCurrencyInstallments: rows.filter((row) => row.document_type === 'invoice' && row.currency !== 'EUR').length,
      missingDocumentInstallments: rows.filter((row) => row.document_type === 'invoice' && row.missing).length,
      matchedAtBankInstallments: this.installmentsOf(rows, today, true).length,
    };
    const byClient = new Map<string, OverdueRow[]>();
    for (const row of rows) byClient.set(row.client_id, [...(byClient.get(row.client_id) ?? []), row]);
    const eligible = [...byClient.entries()]
      .map(([clientId, clientRows]) => ({ clientId, name: clientRows[0]?.client_name ?? '', installments: this.installmentsOf(clientRows, today) }))
      .filter((entry) => entry.installments.length > 0);
    const ids = eligible.map((entry) => entry.clientId);
    const recipients = await this.reminderRecipients(this.db, org, ids);
    const history = await this.reminderHistory(org, ids);
    const coverage = (await readBankCoverage(this.db, org, today)).map((account) => account.periods);
    const matching = ids.length === 0 ? null : await loadPaymentMatchProposals(this.db, org);
    const recentFrom = this.clock.now().getTime() - PAYMENT_REMINDER_RECENT_DAYS * 86_400_000;
    const items: PaymentReminderCandidate[] = eligible.map((entry) => {
      const total = entry.installments.reduce((sum, item) => sum + item.amountCents, 0n);
      const recipient = recipients.get(entry.clientId) ?? null;
      const past = history.get(entry.clientId) ?? { pending: null, lastSent: null };
      const own = new Set(entry.installments.map((item) => item.installmentId));
      const reason = !recipient ? 'NO_ADDRESS' : past.pending ? 'PENDING_REMINDER' : null;
      return {
        clientId: entry.clientId,
        clientName: entry.name,
        overdueTotal: formatCents(total),
        currency: 'EUR',
        invoiceCount: new Set(entry.installments.map((item) => item.invoiceId)).size,
        installmentCount: entry.installments.length,
        oldestDueDate: entry.installments[0]?.dueDate as string,
        maxDaysOverdue: Math.max(...entry.installments.map((item) => item.daysOverdue)),
        recipient,
        remindable: reason === null,
        notRemindableReason: reason,
        pendingReminder: past.pending,
        lastSentReminder: past.lastSent,
        sentRecently: past.lastSent !== null && Date.parse(past.lastSent.sentAt) >= recentFrom,
        bankCoverage: worstDueCoverage(coverage, entry.installments.map((item) => item.dueDate), today),
        possiblePayments: matching?.proposals.filter((proposal) => proposal.lines.some((line) => own.has(line.installment.id))).length ?? 0,
      };
    });
    items.sort((a, b) => b.maxDaysOverdue - a.maxDaysOverdue || a.clientName.localeCompare(b.clientName, 'it'));
    const withoutAddress = await this.clientsWithoutAddress(org, items);
    const { inUse } = await this.templateVersions(this.db, org);
    const [read] = await this.db.execute<{ at: string | Date | null }>(sql`
      select max(finished_at) as at from import_runs
      where organization_id = ${org} and source = 'fatture_in_cloud' and status = 'completed' and client_emails_read`);
    return {
      today,
      items,
      dataQuality,
      templateVersion: inUse?.version ?? null,
      permission: await this.permission(org, 'payment_reminder'),
      excluded,
      possiblePaymentsIncomplete: matching?.truncated ?? false,
      withoutAddress: {
        count: withoutAddress.length,
        clientEmailsReadAt: read?.at ? new Date(read.at).toISOString() : null,
        clients: withoutAddress,
      },
    };
  }

  /** Candidati senza indirizzo, dallo scaduto più alto: com'è il campo in Fatture in Cloud e tra quali indirizzi scegliere. */
  private async clientsWithoutAddress(organizationId: string, items: readonly PaymentReminderCandidate[]): Promise<ClientWithoutAddress[]> {
    const missing = items.filter((item) => item.recipient === null);
    if (missing.length === 0) return [];
    const rows = await this.db
      .select({
        id: clients.id,
        ficEmail: clients.ficEmail,
        ficEmailState: clients.ficEmailState,
        ficEmailOptions: clients.ficEmailOptions,
      })
      .from(clients)
      .where(and(eq(clients.organizationId, organizationId), inArray(clients.id, missing.map((item) => item.clientId))));
    const readings = new Map(rows.map((row) => [row.id, ficEmailReading(row)]));
    return missing
      .map(({ clientId, clientName, overdueTotal, currency }) => ({
        clientId,
        clientName,
        overdueTotal,
        currency,
        ...(readings.get(clientId) ?? { ficEmail: null, ficEmailState: null, ficEmailOptions: [] }),
      }))
      .sort((a, b) => Number(b.overdueTotal) - Number(a.overdueTotal) || a.clientName.localeCompare(b.clientName, 'it'));
  }

  /** Per cliente: il sollecito in attesa di consenso e l'ultimo inviato (dalla riga del registro). */
  private async reminderHistory(organizationId: string, clientIds: readonly string[]) {
    const result = new Map<
      string,
      { pending: { id: string; approvalId: string; createdAt: string } | null; lastSent: { id: string; sentAt: string } | null }
    >();
    if (clientIds.length === 0) return result;
    const ids = sql.join(clientIds.map((id) => sql`${id}::uuid`), sql`, `);
    const pending = await this.db.execute<{ client_id: string; id: string; approval_id: string; created_at: string | Date }>(sql`
      select e.client_id, e.id, e.approval_id, e.created_at from outbound_emails e
      join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
      where e.organization_id = ${organizationId} and e.origin = 'payment_reminder' and ap.status = 'PENDING' and e.client_id in (${ids})`);
    const sent = await this.db.execute<{ client_id: string; id: string; sent_at: string | Date }>(sql`
      select distinct on (e.client_id) e.client_id, e.id, l.updated_at as sent_at from outbound_emails e
      join external_action_ledger l on l.organization_id = e.organization_id and l.approval_id = e.approval_id
      where e.organization_id = ${organizationId} and e.origin = 'payment_reminder' and l.status = 'COMPLETED' and e.client_id in (${ids})
      order by e.client_id, l.updated_at desc`);
    for (const id of clientIds) result.set(id, { pending: null, lastSent: null });
    for (const row of pending) {
      const entry = result.get(row.client_id);
      if (entry) entry.pending = { id: row.id, approvalId: row.approval_id, createdAt: isoOf(row.created_at) as string };
    }
    for (const row of sent) {
      const entry = result.get(row.client_id);
      if (entry) entry.lastSent = { id: row.id, sentAt: isoOf(row.sent_at) as string };
    }
    return result;
  }

  private async companyName(executor: Pick<Transaction, 'select'>, organizationId: string): Promise<string> {
    const [row] = await executor.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, organizationId));
    return row?.name ?? '';
  }

  /** Anteprima con il modello in uso (o, se nessuno è confermato, con l'ultima versione o il predefinito). */
  async preview(owner: OwnerContext, input: PaymentReminderPreviewRequest): Promise<PaymentReminderPreviewResponse> {
    const org = owner.organizationId;
    const [client] = await this.db.execute<{ id: string; name: string }>(
      sql`select id, name from clients where organization_id = ${org} and id = ${input.clientId}`,
    );
    if (!client) throw invalidReference('clientId', 'Cliente non trovato.');
    const today = romeDate(this.clock.now());
    const rows = await this.overdueRows(this.db, org, today, [client.id]);
    const installments = this.installmentsOf(rows, today);
    if (installments.length === 0) throw new DomainError('NOTHING_OVERDUE', nothingOverdue(rows), 'clientId');
    const { latest, inUse } = await this.templateVersions(this.db, org);
    const template: ReminderTemplate = inUse ?? latest ?? DEFAULT_PAYMENT_REMINDER_TEMPLATE;
    const rendered = this.render(template, { clientName: client.name, companyName: await this.companyName(this.db, org), today, installments });
    const recipients = await this.reminderRecipients(this.db, org, [client.id]);
    return {
      clientId: client.id,
      clientName: client.name,
      recipient: recipients.get(client.id) ?? null,
      subject: rendered.subject,
      body: rendered.body,
      items: installments.map((item) => ({
        invoiceId: item.invoiceId,
        invoiceNumber: item.invoiceNumber,
        issueDate: item.issueDate,
        installmentId: item.installmentId,
        dueDate: item.dueDate,
        amount: formatCents(item.amountCents),
        daysOverdue: item.daysOverdue,
      })),
      totalAmount: formatCents(rendered.totalCents),
      templateVersion: (inUse ?? latest)?.version ?? null,
      templateConfirmed: inUse !== null,
    };
  }

  private render(template: ReminderTemplate, data: Parameters<typeof renderPaymentReminder>[1]) {
    try {
      return renderPaymentReminder({ subject: template.subject, body: template.body }, data);
    } catch (error) {
      if (error instanceof ReminderRenderError) {
        if (error.code === 'NOTHING_OVERDUE') throw new DomainError('NOTHING_OVERDUE', error.message, 'clientId');
        throw new DomainError('TEMPLATE_INVALID', error.message);
      }
      throw error;
    }
  }

  /**
   * Un sollecito (e un consenso) per ogni cliente scelto, ognuno nella sua transazione: l'esito di uno non ferma gli
   * altri. Serve un modello confermato. Se uno dei clienti scelti ha già un sollecito in attesa di consenso, nessun
   * sollecito si prepara (409 `REMINDER_PENDING`, con i clienti in `counts`); una preparazione concorrente che arriva
   * dopo questo controllo finisce con l'esito `pending_exists` per quel cliente.
   */
  async prepare(owner: OwnerContext, input: PaymentReminderPrepareRequest): Promise<PaymentReminderPrepareResponse> {
    const org = owner.organizationId;
    const { inUse } = await this.templateVersions(this.db, org);
    if (!inUse) {
      throw new DomainError('TEMPLATE_NOT_CONFIRMED', 'Conferma il modello del sollecito prima di preparare i solleciti.');
    }
    const history = await this.reminderHistory(org, input.clientIds);
    const pendingClients = input.clientIds.filter((id) => history.get(id)?.pending);
    if (pendingClients.length > 0) {
      throw new DomainError(
        'REMINDER_PENDING',
        pendingClients.length === 1
          ? 'Uno dei clienti scelti ha già un sollecito in attesa del tuo consenso: decidi quello prima di prepararne un altro.'
          : `${pendingClients.length} dei clienti scelti hanno già un sollecito in attesa del tuo consenso: nessun sollecito preparato.`,
        'clientIds',
        { pending: pendingClients.length },
      );
    }
    const companyName = await this.companyName(this.db, org);
    const results: PaymentReminderPrepareResponse['results'] = [];
    for (const clientId of input.clientIds) {
      const outcome = await this.db.transaction(async (tx) => {
        // Lock della riga del cliente: due preparazioni per lo stesso cliente vanno in fila (lo ricontrolla anche il
        // database). Tutto si legge dopo il lock.
        const [client] = await tx.execute<{ id: string; name: string }>(
          sql`select id, name from clients where organization_id = ${org} and id = ${clientId} for update`,
        );
        if (!client) return { outcome: 'not_found' as const, message: 'Cliente non trovato.' };
        const [pending] = await tx.execute<{ id: string }>(sql`
          select e.id from outbound_emails e join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
          where e.organization_id = ${org} and e.client_id = ${clientId} and e.origin = 'payment_reminder' and ap.status = 'PENDING'`);
        if (pending) return { outcome: 'pending_exists' as const, message: 'Il cliente ha già un sollecito in attesa del tuo consenso.', emailId: pending.id };
        const today = romeDate(this.clock.now());
        const rows = await this.overdueRows(tx, org, today, [clientId]);
        const installments = this.installmentsOf(rows, today);
        if (installments.length === 0) return { outcome: 'nothing_overdue' as const, message: nothingOverdue(rows) };
        const recipient = (await this.reminderRecipients(tx, org, [clientId])).get(clientId) ?? null;
        if (!recipient) {
          return { outcome: 'no_address' as const, message: 'Né il cliente né il suo referente principale hanno un indirizzo email.' };
        }
        let rendered;
        try {
          rendered = renderPaymentReminder({ subject: inUse.subject, body: inUse.body }, { clientName: client.name, companyName, today, installments });
        } catch (error) {
          if (error instanceof ReminderRenderError) return { outcome: 'content_invalid' as const, message: error.message };
          throw error;
        }
        const created = await this.propose(tx, owner, {
          origin: 'payment_reminder',
          ref:
            recipient.source === 'client'
              ? { kind: 'client', clientId, clientContactId: null, leadId: null, supplierId: null }
              : { kind: 'client_contact', clientId, clientContactId: recipient.contactId, leadId: null, supplierId: null },
          to: recipient.address,
          subject: rendered.subject,
          body: rendered.body,
          reminder: { templateId: inUse.id, items: installments, totalCents: rendered.totalCents },
          proposal: null,
          attachment: null,
        });
        if (created.kind === 'denied') {
          return { outcome: 'denied' as const, message: deniedMessage(created.ruleCode, created.reason), ruleCode: created.ruleCode };
        }
        return { outcome: 'created' as const, message: 'Sollecito preparato: in attesa del tuo consenso.', emailId: created.emailId };
      });
      const emailId = 'emailId' in outcome ? outcome.emailId : null;
      const [email] = emailId ? await this.responses(org, await this.rows(org, sql`e.id = ${emailId}`)) : [];
      results.push({
        clientId,
        outcome: outcome.outcome,
        message: outcome.message,
        ruleCode: 'ruleCode' in outcome ? (outcome.ruleCode ?? null) : null,
        email: email ?? null,
      });
    }
    return { results };
  }
}

const nothingOverdue = (rows: readonly OverdueRow[]): string =>
  rows.some((row) => row.matched_at_bank)
    ? 'Nessuna rata scaduta da sollecitare: quelle abbinate a un movimento della banca non si sollecitano.'
    : 'Il cliente non ha rate scadute da sollecitare.';

const versionConflict = () =>
  new DomainError('TEMPLATE_VERSION_CONFLICT', 'Il modello è cambiato dopo che l’hai letto: ricarica e riprova.', 'expectedVersion');

/** Il rifiuto del Governor in parole, con il rimando al permesso da concedere. */
function deniedMessage(ruleCode: string, reason: string): string {
  if (ruleCode === 'CAPABILITY_MISSING') {
    return `Invio non permesso: l'agente non ha la capability mail.message.send (L2) sulla casella ${MAIL_RESOURCE}. Concedila da Impostazioni › Agenti e permessi. Nessuna email preparata.`;
  }
  return `Invio non permesso dal Governor (${ruleCode}): ${reason} Nessuna email preparata.`;
}
