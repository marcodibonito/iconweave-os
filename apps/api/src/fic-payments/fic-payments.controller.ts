import { Body, Controller, Get, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type BankAccountFicLink,
  bankAccountFicLinkSchema,
  type FicPaymentAccountsResponse,
  type FicWriteConnectionResponse,
  type InvoicePaymentUpdateCreate,
  type InvoicePaymentUpdateCreateResponse,
  invoicePaymentUpdateCreateSchema,
  type InvoicePaymentUpdateListQuery,
  invoicePaymentUpdateListQuerySchema,
  type InvoicePaymentUpdateListResponse,
  type InvoicePaymentUpdateResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { FicPaymentsService } from './fic-payments.service.js';

/**
 * Incassi, pagamenti e storni delle rate su Fatture in Cloud (puntata 58): la richiesta nasce con il consenso L2, la
 * decisione resta `POST /approvals/{id}/decision`, la scrittura la fa il worker. Conti di Fatture in Cloud e stato onesto
 * del collegamento di scrittura.
 */
@Controller()
@UseGuards(OwnerSessionGuard)
export class FicPaymentsController {
  constructor(@Inject(FicPaymentsService) private readonly payments: FicPaymentsService) {}

  @Post('invoice-payment-updates')
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: invoicePaymentUpdateCreateSchema }) body: InvoicePaymentUpdateCreate,
  ): Promise<InvoicePaymentUpdateCreateResponse> {
    return this.payments.create(owner, body);
  }

  @Get('invoice-payment-updates')
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: invoicePaymentUpdateListQuerySchema }) query: InvoicePaymentUpdateListQuery,
  ): Promise<InvoicePaymentUpdateListResponse> {
    return this.payments.list(owner, query);
  }

  @Get('invoice-payment-updates/:id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<InvoicePaymentUpdateResponse> {
    return this.payments.get(owner, id);
  }

  @Get('fic/payment-accounts')
  paymentAccounts(@CurrentOwner() owner: OwnerContext): Promise<FicPaymentAccountsResponse> {
    return this.payments.paymentAccounts(owner);
  }

  @Get('fic/write-connection')
  writeConnection(@CurrentOwner() owner: OwnerContext): Promise<FicWriteConnectionResponse> {
    return this.payments.writeConnection(owner);
  }

  @Put('bank-accounts/:id/fic-payment-account')
  link(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: bankAccountFicLinkSchema }) body: BankAccountFicLink,
  ): Promise<FicPaymentAccountsResponse> {
    return this.payments.linkBankAccount(owner, id, body);
  }
}
