import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type FicEmailChoice,
  ficEmailChoiceSchema,
  type ListResponse,
  type SupplierCreate,
  supplierCreateSchema,
  type SupplierListQuery,
  supplierListQuerySchema,
  type SupplierResponse,
  type SupplierUpdate,
  supplierUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { SuppliersService } from './suppliers.service.js';

/** Fornitori e agenti umani di vendita, riservati al proprietario. Si disattivano con lo stato, mai cancellati. */
@Controller('suppliers')
@UseGuards(OwnerSessionGuard)
export class SuppliersController {
  constructor(@Inject(SuppliersService) private readonly suppliers: SuppliersService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: supplierListQuerySchema }) query: SupplierListQuery,
  ): Promise<ListResponse<SupplierResponse>> {
    return this.suppliers.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: supplierCreateSchema }) body: SupplierCreate,
  ): Promise<SupplierResponse> {
    return this.suppliers.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<SupplierResponse> {
    return this.suppliers.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: supplierUpdateSchema }) body: SupplierUpdate,
  ): Promise<SupplierResponse> {
    return this.suppliers.update(owner, id, body);
  }

  @Post(':id/fic-email')
  @HttpCode(200)
  chooseFicEmail(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: ficEmailChoiceSchema }) body: FicEmailChoice,
  ): Promise<SupplierResponse> {
    return this.suppliers.chooseFicEmail(owner, id, body);
  }
}
