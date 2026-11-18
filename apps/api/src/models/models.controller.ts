import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type ModelBudgetResponse,
  modelBudgetUpdateSchema,
  type ModelBudgetVersionResponse,
  type ModelBudgetVersionsQuery,
  modelBudgetVersionsQuerySchema,
  type ModelAssignmentHistoryItem,
  type ModelAssignmentHistoryQuery,
  modelAssignmentHistoryQuerySchema,
  type ModelAssignmentsResponse,
  type ModelAssignmentUpdateResponse,
  modelAssignmentUpdateSchema,
  type ModelCallListQuery,
  modelCallListQuerySchema,
  type ModelCallResponse,
  modelCatalogCreateSchema,
  type ModelCatalogEntryResponse,
  type ModelCatalogListQuery,
  modelCatalogListQuerySchema,
  type ModelCatalogUpdateResponse,
  modelCatalogUpdateSchema,
  type ModelConnectionResponse,
  type ModelOverrideListQuery,
  modelOverrideListQuerySchema,
  modelOverrideRenewSchema,
  type ModelOverrideResponse,
  modelOverrideRevokeSchema,
  type ModelSummaryResponse,
  type ModelTaskResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ModelBudgetService } from './model-budget.service.js';
import { parseBody } from './model-view.js';
import { ModelsService } from './models.service.js';

/**
 * Un modello per agente, riservato al proprietario; azienda e autore vengono dalla sessione. I corpi si validano qui
 * con `parseBody` per indicare nel 400 il campo esatto (per esempio `routeConfig.awsRegion` o `force.reason`).
 * Nessun `DELETE`: una voce si disattiva, un'assegnazione si sostituisce con una versione nuova, una forzatura si revoca.
 */
@Controller('models')
@UseGuards(OwnerSessionGuard)
export class ModelsController {
  constructor(
    @Inject(ModelsService) private readonly service: ModelsService,
    @Inject(ModelBudgetService) private readonly budgetService: ModelBudgetService,
  ) {}

  @Get('tasks')
  tasks(): ListResponse<ModelTaskResponse> {
    return this.service.listTasks();
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<ModelSummaryResponse> {
    return this.service.summary(owner);
  }

  @Get('connection')
  connection(@CurrentOwner() owner: OwnerContext): Promise<ModelConnectionResponse> {
    return this.service.connection(owner);
  }

  @Get('catalog')
  catalog(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: modelCatalogListQuerySchema }) query: ModelCatalogListQuery,
  ): Promise<ListResponse<ModelCatalogEntryResponse>> {
    return this.service.listCatalog(owner, query);
  }

  @Post('catalog')
  createCatalogEntry(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<ModelCatalogEntryResponse> {
    return this.service.createCatalogEntry(owner, parseBody(modelCatalogCreateSchema, body));
  }

  @Get('catalog/:id')
  catalogEntry(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ModelCatalogEntryResponse> {
    return this.service.getCatalogEntry(owner, id);
  }

  @Patch('catalog/:id')
  updateCatalogEntry(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body() body: unknown): Promise<ModelCatalogUpdateResponse> {
    return this.service.updateCatalogEntry(owner, id, parseBody(modelCatalogUpdateSchema, body));
  }

  @Get('assignments')
  assignments(@CurrentOwner() owner: OwnerContext): Promise<ModelAssignmentsResponse> {
    return this.service.listAssignments(owner);
  }

  @Get('assignments/:agentKey/history')
  history(
    @CurrentOwner() owner: OwnerContext,
    @Param('agentKey') agentKey: string,
    @Query({ schema: modelAssignmentHistoryQuerySchema }) query: ModelAssignmentHistoryQuery,
  ): Promise<ListResponse<ModelAssignmentHistoryItem>> {
    return this.service.history(owner, agentKey, query);
  }

  @Put('assignments/:agentKey')
  updateAssignment(
    @CurrentOwner() owner: OwnerContext,
    @Param('agentKey') agentKey: string,
    @Body() body: unknown,
  ): Promise<ModelAssignmentUpdateResponse> {
    return this.service.updateAssignment(owner, agentKey, parseBody(modelAssignmentUpdateSchema, body));
  }

  @Get('overrides')
  overrides(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: modelOverrideListQuerySchema }) query: ModelOverrideListQuery,
  ): Promise<ListResponse<ModelOverrideResponse>> {
    return this.service.listOverrides(owner, query);
  }

  @Get('overrides/:id')
  override(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ModelOverrideResponse> {
    return this.service.getOverride(owner, id);
  }

  @Post('overrides/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body() body: unknown): Promise<ModelOverrideResponse> {
    return this.service.revokeOverride(owner, id, parseBody(modelOverrideRevokeSchema, body).note ?? null);
  }

  @Post('overrides/:id/renew')
  renew(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body() body: unknown): Promise<ModelOverrideResponse> {
    return this.service.renewOverride(owner, id, parseBody(modelOverrideRenewSchema, body).reason);
  }

  @Get('budget')
  budget(@CurrentOwner() owner: OwnerContext): Promise<ModelBudgetResponse> {
    return this.budgetService.budget(owner);
  }

  /** Nuova versione del tetto (sostituzione completa, `expectedVersion`): forma 400 col campo, coerenza 422 col campo. */
  @Put('budget')
  updateBudget(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<ModelBudgetResponse> {
    return this.budgetService.update(owner, parseBody(modelBudgetUpdateSchema, body));
  }

  @Get('budget/versions')
  budgetVersions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: modelBudgetVersionsQuerySchema }) query: ModelBudgetVersionsQuery,
  ): Promise<ListResponse<ModelBudgetVersionResponse>> {
    return this.budgetService.versions(owner, query);
  }

  @Get('calls')
  calls(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: modelCallListQuerySchema }) query: ModelCallListQuery,
  ): Promise<ListResponse<ModelCallResponse>> {
    return this.service.listCalls(owner, query);
  }

  @Get('calls/:id')
  call(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ModelCallResponse> {
    return this.service.getCall(owner, id);
  }
}
