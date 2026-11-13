import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type MailCandidateAccept,
  type MailCandidateAcceptResponse,
  mailCandidateAcceptSchema,
  type MailCandidateDiscard,
  mailCandidateDiscardSchema,
  type MailCandidateListQuery,
  mailCandidateListQuerySchema,
  type MailCandidateResponse,
  type MailConnectionResponse,
  type MailEnqueue,
  type MailEnqueueResponse,
  mailEnqueueSchema,
  type MailRunListQuery,
  mailRunListQuerySchema,
  type MailRunResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { MailService } from './mail.service.js';

/**
 * Posta in sola lettura, riservata al proprietario; l'azienda viene dalla sessione. La richiesta accoda soltanto:
 * legge il worker, tramite il Tool Gateway e con le capability concesse dal proprietario. Nessun `DELETE`.
 */
@Controller('mail')
@UseGuards(OwnerSessionGuard)
export class MailController {
  constructor(@Inject(MailService) private readonly mail: MailService) {}

  /** Accoda le letture richieste (predefinite entrambe), o restituisce quelle già attive. */
  @Post('imports')
  @HttpCode(202)
  enqueue(@CurrentOwner() owner: OwnerContext, @Body({ schema: mailEnqueueSchema }) body: MailEnqueue): Promise<MailEnqueueResponse> {
    return this.mail.enqueue(owner, body);
  }

  /** Stato del collegamento: permessi, configurazione, ultime letture. Mai le credenziali né l'indirizzo. */
  @Get('connection')
  connection(@CurrentOwner() owner: OwnerContext): Promise<MailConnectionResponse> {
    return this.mail.connection(owner);
  }

  @Get('imports')
  listRuns(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: mailRunListQuerySchema }) query: MailRunListQuery,
  ): Promise<ListResponse<MailRunResponse>> {
    return this.mail.listRuns(owner, query);
  }

  @Get('imports/:id')
  getRun(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<MailRunResponse> {
    return this.mail.getRun(owner, id);
  }

  @Get('candidates')
  listCandidates(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: mailCandidateListQuerySchema }) query: MailCandidateListQuery,
  ): Promise<ListResponse<MailCandidateResponse>> {
    return this.mail.listCandidates(owner, query);
  }

  @Get('candidates/:id')
  getCandidate(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<MailCandidateResponse> {
    return this.mail.getCandidate(owner, id);
  }

  /** Accetta: nasce il lead con origine `email`, nella stessa transazione. */
  @Post('candidates/:id/accept')
  @HttpCode(200)
  accept(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: mailCandidateAcceptSchema }) body: MailCandidateAccept,
  ): Promise<MailCandidateAcceptResponse> {
    return this.mail.accept(owner, id, body);
  }

  @Post('candidates/:id/discard')
  @HttpCode(200)
  discard(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: mailCandidateDiscardSchema }) body: MailCandidateDiscard,
  ): Promise<MailCandidateResponse> {
    return this.mail.discard(owner, id, body);
  }
}
