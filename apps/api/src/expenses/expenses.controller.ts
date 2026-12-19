import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type BankTransactionClassificationResponse,
  type ExpenseCategoriesResponse,
  type ExpenseClassificationBatch,
  expenseClassificationBatchSchema,
  type ExpenseClassificationBatchResponse,
  type ExpenseClassificationCancel,
  expenseClassificationCancelSchema,
  type ExpenseClassificationCreate,
  expenseClassificationCreateSchema,
  type ExpenseGroupDetailResponse,
  type ExpenseGroupListResponse,
  type ExpenseGroupQuery,
  expenseGroupQuerySchema,
  type ExpenseListQuery,
  expenseListQuerySchema,
  type ExpenseListResponse,
  type ExpenseSummaryQuery,
  expenseSummaryQuerySchema,
  type ExpenseSummaryResponse,
  type ExpenseUnclassifiedQuery,
  expenseUnclassifiedQuerySchema,
  type ManualExpenseCancel,
  manualExpenseCancelSchema,
  type ManualExpenseCreate,
  manualExpenseCreateSchema,
  type ManualExpenseResponse,
  type UnclassifiedListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ExpenseGroupsService } from './expense-groups.service.js';
import { ExpensesService } from './expenses.service.js';

/**
 * Spese (puntata 59): elenco unico per mese e categoria, riepilogo dell'anno, categorie lette da Fatture in Cloud e
 * uscite da classificare. Solo letture: nessuna scrittura su Fatture in Cloud.
 */
@Controller('expenses')
@UseGuards(OwnerSessionGuard)
export class ExpensesController {
  constructor(
    @Inject(ExpensesService) private readonly expenses: ExpensesService,
    @Inject(ExpenseGroupsService) private readonly groupsService: ExpenseGroupsService,
  ) {}

  @Get('categories')
  categories(@CurrentOwner() owner: OwnerContext): Promise<ExpenseCategoriesResponse> {
    return this.expenses.categories(owner);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext, @Query({ schema: expenseSummaryQuerySchema }) query: ExpenseSummaryQuery): Promise<ExpenseSummaryResponse> {
    return this.expenses.summary(owner, query);
  }

  @Get('unclassified')
  unclassified(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: expenseUnclassifiedQuerySchema }) query: ExpenseUnclassifiedQuery,
  ): Promise<UnclassifiedListResponse> {
    return this.expenses.unclassified(owner, query);
  }

  /** Uscite da classificare raccolte per testo, con i segnali e l'ultima decisione (puntata 99). */
  @Get('unclassified/groups')
  groups(@CurrentOwner() owner: OwnerContext, @Query({ schema: expenseGroupQuerySchema }) query: ExpenseGroupQuery): Promise<ExpenseGroupListResponse> {
    return this.groupsService.list(owner, query);
  }

  @Get('unclassified/groups/:key')
  group(
    @CurrentOwner() owner: OwnerContext,
    @Param('key') key: string,
    @Query({ schema: expenseGroupQuerySchema }) query: ExpenseGroupQuery,
  ): Promise<ExpenseGroupDetailResponse> {
    return this.groupsService.get(owner, key, query);
  }

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Query({ schema: expenseListQuerySchema }) query: ExpenseListQuery): Promise<ExpenseListResponse> {
    return this.expenses.list(owner, query);
  }
}

/**
 * Classificazione di un'uscita di banca o PayPal: spesa con la categoria scelta dal proprietario, non spesa con il
 * motivo, annullamento con il motivo. Versioni in fila: `expectedVersion` è l'ultima vista.
 */
@Controller('bank-transactions')
@UseGuards(OwnerSessionGuard)
export class ExpenseClassificationController {
  constructor(@Inject(ExpensesService) private readonly expenses: ExpensesService) {}

  /** In blocco (al più 50 movimenti senza esito): esito per movimento, 200 anche se qualcuno non riesce. */
  @Post('classification/batch')
  @HttpCode(200)
  batch(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<ExpenseClassificationBatchResponse> {
    return this.expenses.classifyBatch(owner, parseBatch(body));
  }

  @Get(':id/classification')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BankTransactionClassificationResponse> {
    return this.expenses.classification(owner, id);
  }

  @Post(':id/classification')
  @HttpCode(200)
  classify(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: expenseClassificationCreateSchema }) body: ExpenseClassificationCreate,
  ): Promise<BankTransactionClassificationResponse> {
    return this.expenses.classify(owner, id, body);
  }

  @Post(':id/classification/cancel')
  @HttpCode(200)
  cancel(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: expenseClassificationCancelSchema }) body: ExpenseClassificationCancel,
  ): Promise<BankTransactionClassificationResponse> {
    return this.expenses.cancelClassification(owner, id, body);
  }
}

/** Spese inserite a mano con il riferimento della ricevuta (il file non si conserva). Sola aggiunta: si annullano. */
@Controller('manual-expenses')
@UseGuards(OwnerSessionGuard)
export class ManualExpensesController {
  constructor(@Inject(ExpensesService) private readonly expenses: ExpensesService) {}

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: manualExpenseCreateSchema }) body: ManualExpenseCreate): Promise<ManualExpenseResponse> {
    return this.expenses.createManual(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ManualExpenseResponse> {
    return this.expenses.getManual(owner, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body({ schema: manualExpenseCancelSchema }) body: ManualExpenseCancel): Promise<ManualExpenseResponse> {
    return this.expenses.cancelManual(owner, id, body);
  }
}

/** Corpo in blocco: 400 `REQUEST_INVALID` con `field` del primo problema (per esempio `transactionIds`). */
function parseBatch(body: unknown): ExpenseClassificationBatch {
  const result = expenseClassificationBatchSchema.safeParse(body);
  if (result.success) return result.data;
  const first = result.error.issues[0];
  const field = first ? first.path.map(String).join('.') : '';
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: result.error.issues.map((issue) => issue.message),
  });
}
