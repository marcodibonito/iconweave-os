import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Put, Query, StreamableFile, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type MailSendConnectionResponse,
  type OutboundEmailCreate,
  type OutboundEmailCreateResponse,
  outboundEmailCreateSchema,
  type OutboundEmailDetailResponse,
  type OutboundEmailListQuery,
  outboundEmailListQuerySchema,
  type OutboundEmailResponse,
  type OutboundRecipientsQuery,
  outboundRecipientsQuerySchema,
  type OutboundRecipientsResponse,
  type PaymentReminderCandidatesResponse,
  type PaymentReminderPrepareRequest,
  type PaymentReminderPrepareResponse,
  paymentReminderPrepareSchema,
  type PaymentReminderPreviewRequest,
  type PaymentReminderPreviewResponse,
  paymentReminderPreviewSchema,
  type ProposalEmailCreate,
  proposalEmailCreateSchema,
  type ProposalEmailPreviewRequest,
  type ProposalEmailPreviewResponse,
  proposalEmailPreviewSchema,
  type ReminderTemplateConfirm,
  reminderTemplateConfirmSchema,
  type ReminderTemplateResponse,
  type ReminderTemplateUpdate,
  reminderTemplateUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { OutboundEmailsService } from './outbound-emails.service.js';

/**
 * Email in uscita, riservate al proprietario; l'azienda viene dalla sessione. Creare un'email crea anche la richiesta di
 * consenso: la decisione resta `POST /approvals/{id}/decision`, l'invio lo fa il worker dopo l'approvazione. Nessun
 * `PUT`, `PATCH` o `DELETE`: testo o destinatario diversi sono una nuova email.
 */
@Controller('outbound-emails')
@UseGuards(OwnerSessionGuard)
export class OutboundEmailsController {
  constructor(@Inject(OutboundEmailsService) private readonly emails: OutboundEmailsService) {}

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: outboundEmailCreateSchema }) body: OutboundEmailCreate,
  ): Promise<OutboundEmailCreateResponse> {
    return this.emails.create(owner, body);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: outboundEmailListQuerySchema }) query: OutboundEmailListQuery,
  ): Promise<ListResponse<OutboundEmailResponse>> {
    return this.emails.list(owner, query);
  }

  /**
   * Email di una versione dell'offerta: il client manda solo versione e destinatario, il testo lo compone l'API. Nasce
   * con la richiesta di consenso e la versione passa in attesa; parte solo dopo l'approvazione.
   */
  @Post('proposal')
  createProposal(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: proposalEmailCreateSchema }) body: ProposalEmailCreate,
  ): Promise<OutboundEmailCreateResponse> {
    return this.emails.createProposal(owner, body);
  }

  /** Anteprima esatta della email di una versione (oggetto, testo, blocchi). Non crea nulla. */
  @Post('proposal-preview')
  @HttpCode(200)
  proposalPreview(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: proposalEmailPreviewSchema }) body: ProposalEmailPreviewRequest,
  ): Promise<ProposalEmailPreviewResponse> {
    return this.emails.proposalPreview(owner, body);
  }

  /**
   * Il PDF che verrebbe allegato alla email della versione (stesso corpo dell'anteprima), senza salvare nulla.
   * Versione non componibile o PDF non generabile ⇒ 422 `PROPOSAL_NOT_SENDABLE` col campo.
   */
  @Post('proposal-preview/pdf')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async proposalPreviewPdf(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: proposalEmailPreviewSchema }) body: ProposalEmailPreviewRequest,
  ): Promise<StreamableFile> {
    const pdf = await this.emails.proposalPreviewPdf(owner, body);
    return pdfFile(pdf.bytes, pdf.filename);
  }

  /** Indirizzi a cui si può scrivere per un record dell'anagrafica (prima di `:id`, che altrimenti li catturerebbe). */
  @Get('recipients')
  recipients(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: outboundRecipientsQuerySchema }) query: OutboundRecipientsQuery,
  ): Promise<OutboundRecipientsResponse> {
    return this.emails.recipients(owner, query);
  }

  /** I byte esatti del PDF allegato a un'email (quelli salvati e coperti dal consenso). Senza allegato ⇒ 404. */
  @Get(':id/attachment')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async attachment(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<StreamableFile> {
    const file = await this.emails.attachment(owner, id);
    return pdfFile(file.bytes, file.filename);
  }

  @Get(':id')
  detail(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<OutboundEmailDetailResponse> {
    return this.emails.detail(owner, id);
  }
}

/** Risposta con un PDF da scaricare: il nome è già sicuro (ASCII, senza spazi né virgolette), lo si ricontrolla. */
function pdfFile(bytes: Uint8Array, filename: string): StreamableFile {
  const safe = /^[a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/.test(filename) ? filename : 'offerta.pdf';
  return new StreamableFile(Buffer.from(bytes), {
    type: 'application/pdf',
    disposition: `attachment; filename="${safe}"`,
    length: bytes.length,
  });
}

/** Solleciti di pagamento: il proprietario sceglie i clienti, il sistema compone il testo dal modello confermato. */
@Controller('payment-reminders')
@UseGuards(OwnerSessionGuard)
export class PaymentRemindersController {
  constructor(@Inject(OutboundEmailsService) private readonly emails: OutboundEmailsService) {}

  @Get('candidates')
  candidates(@CurrentOwner() owner: OwnerContext): Promise<PaymentReminderCandidatesResponse> {
    return this.emails.candidates(owner);
  }

  @Post('preview')
  @HttpCode(200)
  preview(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: paymentReminderPreviewSchema }) body: PaymentReminderPreviewRequest,
  ): Promise<PaymentReminderPreviewResponse> {
    return this.emails.preview(owner, body);
  }

  @Post()
  prepare(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: paymentReminderPrepareSchema }) body: PaymentReminderPrepareRequest,
  ): Promise<PaymentReminderPrepareResponse> {
    return this.emails.prepare(owner, body);
  }
}

/** Modello del sollecito e stato del collegamento d'invio (sotto `/mail`, accanto alla lettura della posta). */
@Controller('mail')
@UseGuards(OwnerSessionGuard)
export class MailSendController {
  constructor(@Inject(OutboundEmailsService) private readonly emails: OutboundEmailsService) {}

  @Get('templates/payment-reminder')
  template(@CurrentOwner() owner: OwnerContext): Promise<ReminderTemplateResponse> {
    return this.emails.getTemplate(owner);
  }

  @Put('templates/payment-reminder')
  updateTemplate(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: reminderTemplateUpdateSchema }) body: ReminderTemplateUpdate,
  ): Promise<ReminderTemplateResponse> {
    return this.emails.updateTemplate(owner, body);
  }

  @Post('templates/payment-reminder/confirm')
  @HttpCode(200)
  confirmTemplate(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: reminderTemplateConfirmSchema }) body: ReminderTemplateConfirm,
  ): Promise<ReminderTemplateResponse> {
    return this.emails.confirmTemplate(owner, body);
  }

  /** Permessi dei due agenti e collegamento d'invio del worker. Mai le credenziali né l'indirizzo della casella. */
  @Get('send-connection')
  sendConnection(@CurrentOwner() owner: OwnerContext): Promise<MailSendConnectionResponse> {
    return this.emails.sendConnection(owner);
  }
}
