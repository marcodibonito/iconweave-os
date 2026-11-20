import { Body, Controller, Get, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ServiceCatalogCreate,
  serviceCatalogCreateSchema,
  type ServiceCatalogItemResponse,
  type ServiceCatalogListQuery,
  serviceCatalogListQuerySchema,
  type ServiceCatalogListResponse,
  type ServiceCatalogUpdate,
  serviceCatalogUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ServiceCatalogService } from './service-catalog.service.js';

/** Listino dei servizi, riservato al proprietario. Le voci si disattivano, mai cancellate. */
@Controller('service-catalog')
@UseGuards(OwnerSessionGuard)
export class ServiceCatalogController {
  constructor(@Inject(ServiceCatalogService) private readonly catalog: ServiceCatalogService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: serviceCatalogListQuerySchema }) query: ServiceCatalogListQuery,
  ): Promise<ServiceCatalogListResponse> {
    return this.catalog.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: serviceCatalogCreateSchema }) body: ServiceCatalogCreate,
  ): Promise<ServiceCatalogItemResponse> {
    return this.catalog.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ServiceCatalogItemResponse> {
    return this.catalog.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: serviceCatalogUpdateSchema }) body: ServiceCatalogUpdate,
  ): Promise<ServiceCatalogItemResponse> {
    return this.catalog.update(owner, id, body);
  }
}
