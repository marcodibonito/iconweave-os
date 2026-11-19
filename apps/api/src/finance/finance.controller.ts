import { BadRequestException, Body, Controller, Get, Inject, Put, Query, UseGuards } from '@nestjs/common';
import {
  financeDashboardQuerySchema,
  type FinanceDashboardResponse,
  type InternalCostResponse,
  internalCostUpdateSchema,
  type InternalCostVersionResponse,
  type InternalCostVersionsQuery,
  internalCostVersionsQuerySchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseBody } from '../models/model-view.js';
import { FinanceService } from './finance.service.js';
import { InternalCostService } from './internal-cost.service.js';

/**
 * Cruscotto dell'amministrazione (sola lettura) e costo giornaliero interno con la soglia di margine (versioni in sola
 * aggiunta), riservati al proprietario.
 */
@Controller('finance')
@UseGuards(OwnerSessionGuard)
export class FinanceController {
  constructor(
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(InternalCostService) private readonly internalCost: InternalCostService,
  ) {}

  @Get('dashboard')
  dashboard(@CurrentOwner() owner: OwnerContext, @Query() query: unknown): Promise<FinanceDashboardResponse> {
    return this.finance.dashboard(owner, parseDashboardQuery(query));
  }

  @Get('internal-cost')
  internalCostCurrent(@CurrentOwner() owner: OwnerContext): Promise<InternalCostResponse> {
    return this.internalCost.current(owner);
  }

  /** Nuova versione (sostituzione completa, `expectedVersion`): forma 400 col campo, coerenza 422 col campo. */
  @Put('internal-cost')
  updateInternalCost(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<InternalCostResponse> {
    return this.internalCost.update(owner, parseBody(internalCostUpdateSchema, body));
  }

  @Get('internal-cost/versions')
  internalCostVersions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: internalCostVersionsQuerySchema }) query: InternalCostVersionsQuery,
  ): Promise<ListResponse<InternalCostVersionResponse>> {
    return this.internalCost.versions(owner, query);
  }
}

/** Richiesta controllata qui per rispondere 400 con il campo che non va (`field`), come il riepilogo per mese. */
function parseDashboardQuery(query: unknown) {
  const parsed = financeDashboardQuerySchema.safeParse(query);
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
