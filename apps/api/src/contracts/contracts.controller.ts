import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ContractCreate,
  contractCreateSchema,
  type ContractDetailResponse,
  type ContractListQuery,
  contractListQuerySchema,
  type ContractResponse,
  type ContractStatusChange,
  contractStatusChangeSchema,
  type ContractUpdate,
  contractUpdateSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ContractsService } from './contracts.service.js';

/** Contratti, riservati al proprietario. Nessuna cancellazione: un contratto cessa o scade. */
@Controller('contracts')
@UseGuards(OwnerSessionGuard)
export class ContractsController {
  constructor(@Inject(ContractsService) private readonly contracts: ContractsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: contractListQuerySchema }) query: ContractListQuery,
  ): Promise<ListResponse<ContractResponse>> {
    return this.contracts.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: contractCreateSchema }) body: ContractCreate,
  ): Promise<ContractResponse> {
    return this.contracts.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ContractDetailResponse> {
    return this.contracts.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: contractUpdateSchema }) body: ContractUpdate,
  ): Promise<ContractResponse> {
    return this.contracts.update(owner, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  setStatus(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: contractStatusChangeSchema }) body: ContractStatusChange,
  ): Promise<ContractResponse> {
    return this.contracts.setStatus(owner, id, body);
  }
}
