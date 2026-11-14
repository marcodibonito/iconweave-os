import { BadRequestException, Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { financeDashboardQuerySchema, type FinanceDashboardResponse } from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { FinanceService } from './finance.service.js';

/** Cruscotto dell'amministrazione, riservato al proprietario. Sola lettura. */
@Controller('finance')
@UseGuards(OwnerSessionGuard)
export class FinanceController {
  constructor(@Inject(FinanceService) private readonly finance: FinanceService) {}

  @Get('dashboard')
  dashboard(@CurrentOwner() owner: OwnerContext, @Query() query: unknown): Promise<FinanceDashboardResponse> {
    return this.finance.dashboard(owner, parseDashboardQuery(query));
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
