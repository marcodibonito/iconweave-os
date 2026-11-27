import { Body, Controller, Get, Header, Inject, Param, Put, Query, StreamableFile, UseGuards } from '@nestjs/common';
import {
  type CategoryVatRateResponse,
  type CategoryVatRatesResponse,
  type CategoryVatRateUpdate,
  categoryVatRateUpdateSchema,
  type ManagementAccountsQuery,
  managementAccountsQuerySchema,
  type ManagementAccountsResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { managementAccountsCsv, managementAccountsCsvFilename } from './management-accounts-csv.js';
import { ManagementAccountsService } from './management-accounts.service.js';

/** Bilancio gestionale dell'anno (puntata 60): calcolato alla lettura, non civilistico. */
@Controller('management-accounts')
@UseGuards(OwnerSessionGuard)
export class ManagementAccountsController {
  constructor(@Inject(ManagementAccountsService) private readonly service: ManagementAccountsService) {}

  @Get()
  async read(@CurrentOwner() owner: OwnerContext, @Query({ schema: managementAccountsQuerySchema }) query: ManagementAccountsQuery): Promise<ManagementAccountsResponse> {
    return (await this.service.read(owner, query)).data;
  }

  /** Lo stesso bilancio in CSV per Excel (`;`, virgola decimale, BOM): mai in cache. */
  @Get('export.csv')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async csv(@CurrentOwner() owner: OwnerContext, @Query({ schema: managementAccountsQuerySchema }) query: ManagementAccountsQuery): Promise<StreamableFile> {
    const { data, organizationName } = await this.service.read(owner, query);
    const bytes = Buffer.from(managementAccountsCsv(data, organizationName), 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${managementAccountsCsvFilename(data.year)}"`,
      length: bytes.length,
    });
  }
}

/** Aliquota presunta per categoria delle spese: versioni in sola aggiunta, vale l'ultima. */
@Controller('expenses/categories')
@UseGuards(OwnerSessionGuard)
export class ExpenseCategoryVatRatesController {
  constructor(@Inject(ManagementAccountsService) private readonly service: ManagementAccountsService) {}

  @Get('vat-rates')
  list(@CurrentOwner() owner: OwnerContext): Promise<CategoryVatRatesResponse> {
    return this.service.vatRates(owner);
  }

  @Get(':id/vat-rate')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CategoryVatRateResponse> {
    return this.service.vatRate(owner, id);
  }

  @Put(':id/vat-rate')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: categoryVatRateUpdateSchema }) body: CategoryVatRateUpdate,
  ): Promise<CategoryVatRateResponse> {
    return this.service.updateVatRate(owner, id, body);
  }
}
