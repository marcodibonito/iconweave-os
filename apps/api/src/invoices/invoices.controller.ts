import { Body, Controller, Get, Inject, Param, Patch, Query, UseGuards } from '@nestjs/common';
import {
  type InvoiceDetailResponse,
  type InvoiceListQuery,
  invoiceListQuerySchema,
  type InvoiceResponse,
  type InvoiceUpdate,
  invoiceUpdateSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { InvoicesService } from './invoices.service.js';

/** Fatture importate da Fatture in Cloud, riservate al proprietario. Sola lettura, tranne i collegamenti. */
@Controller('invoices')
@UseGuards(OwnerSessionGuard)
export class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly invoices: InvoicesService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: invoiceListQuerySchema }) query: InvoiceListQuery,
  ): Promise<ListResponse<InvoiceResponse>> {
    return this.invoices.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<InvoiceDetailResponse> {
    return this.invoices.get(owner, id);
  }

  /** Solo il collegamento a contratto o abbonamento. */
  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: invoiceUpdateSchema }) body: InvoiceUpdate,
  ): Promise<InvoiceDetailResponse> {
    return this.invoices.update(owner, id, body);
  }
}
