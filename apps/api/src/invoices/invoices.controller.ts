import { BadRequestException, Body, Controller, Get, Inject, Param, Patch, Query, UseGuards } from '@nestjs/common';
import {
  type InvoiceDetailResponse,
  type InvoiceListQuery,
  invoiceListQuerySchema,
  invoiceMonthlySummaryQuerySchema,
  type InvoiceMonthlySummaryResponse,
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

  /**
   * Riepilogo per mese di un anno (fascia dei mesi), con gli stessi filtri dell'elenco. Dichiarato prima di `:id`,
   * così `monthly-summary` non si legge come un identificativo.
   */
  @Get('monthly-summary')
  monthlySummary(@CurrentOwner() owner: OwnerContext, @Query() query: unknown): Promise<InvoiceMonthlySummaryResponse> {
    return this.invoices.monthlySummary(owner, parseMonthlySummaryQuery(query));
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

/** Richiesta del riepilogo per mese, controllata qui per rispondere 400 con il campo che non va (`field`). */
function parseMonthlySummaryQuery(query: unknown) {
  const parsed = invoiceMonthlySummaryQuerySchema.safeParse(query);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = typeof issue?.path[0] === 'string' ? issue.path[0] : undefined;
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: issue?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: parsed.error.issues.map((item) => item.message),
  });
}
