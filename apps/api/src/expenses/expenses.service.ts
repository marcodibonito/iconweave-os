import { Inject, Injectable } from '@nestjs/common';
import {
  type BankTransactionClassificationResponse,
  type ExpenseCategoriesResponse,
  type ExpenseClassificationBatch,
  type ExpenseClassificationBatchItemResult,
  type ExpenseClassificationBatchResponse,
  type ExpenseClassificationBlocker,
  type ExpenseClassificationCancel,
  type ExpenseClassificationCreate,
  type ExpenseClassificationVersion,
  type ExpenseLineResponse,
  type ExpenseListQuery,
  type ExpenseListResponse,
  type ExpenseSummaryQuery,
  type ExpenseSummaryResponse,
  type ExpenseUnclassifiedQuery,
  EXPENSE_CLASSIFICATION_BLOCKERS,
  FIC_EXPENSE_CATEGORIES_OPERATION,
  type ManualExpenseCancel,
  type ManualExpenseCreate,
  type ManualExpenseResponse,
  MANUAL_EXPENSE_PAYMENT_BLOCKERS,
  type UnclassifiedListResponse,
} from '@iconweave/contracts';
import {
  classificationBlockers,
  composeExpenses,
  type ExpenseLine,
  expenseDateAllowed,
  expenseTotals,
  manualExpensePaymentBlockers,
  summarizeExpensesByMonth,
} from '@iconweave/core';
import {
  cancelManualExpense,
  type ClassificationVersionRow,
  type ExpenseExecutor,
  insertClassification,
  insertManualExpense,
  type ManualExpenseRow,
  type MovementClassificationState,
  readBankAccountNames,
  readClassificationHistory,
  readExpenseCategories,
  readExpenseCategory,
  readExpenseSources,
  readManualExpenses,
  readMovementClassificationState,
  readUnclassifiedMovements,
} from '@iconweave/database';
import { CLOCK, type Clock } from '../auth/clock.js';
import type { OwnerContext } from '../auth/auth.service.js';
import { translateDatabaseError } from '../common/database-errors.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

// Spese (puntata 59): un solo elenco calcolato alla lettura (fatture e spese ricevute da Fatture in Cloud, uscite di
// banca o PayPal classificate dal proprietario, spese a mano), la classificazione delle uscite a versioni e le spese a
// mano. La categoria la sceglie sempre il proprietario, dall'elenco letto da Fatture in Cloud; nessuna regola la propone.
// Le scritture bloccano la riga del movimento prima di controllare (come i guardiani della 0058, che ripetono i
// controlli), così due classificazioni, o una classificazione e un giroconto, in corsa sullo stesso movimento non
// passano entrambe. Nessun audit, come giroconti e abbinamenti. Controparti, causali e dettagli sono dati: mai nei log.

const TRANSACTION_NOT_FOUND = 'Movimento non trovato.';
const EXPENSE_NOT_FOUND = 'Spesa non trovata.';
const READ_ONLY = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

const BLOCKER_TEXT: Record<ExpenseClassificationBlocker, string> = {
  MOVEMENT_NOT_OUTGOING: 'è un movimento in entrata',
  MOVEMENT_IN_TRANSFER: 'è in un giroconto confermato',
  MOVEMENT_MATCHED: 'è abbinato a una fattura (la spesa è la fattura)',
  MOVEMENT_PAYS_MANUAL_EXPENSE: 'è il pagamento di una spesa inserita a mano',
};

/** Periodo dell'indirizzo in giorni compresi; senza anno, tutto. */
function period(year: number | undefined, month: number | undefined): { from?: string; to?: string } {
  if (year === undefined) return {};
  if (month === undefined) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const mm = String(month).padStart(2, '0');
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(last).padStart(2, '0')}` };
}

interface LineFilter {
  q?: string | undefined;
  category?: string | undefined;
  uncategorized?: 'true' | undefined;
  origin?: ExpenseLine['origin'] | undefined;
}

/** Filtri dell'elenco sulle righe composte: ricerca su controparte, numero, descrizione e categoria; categoria esatta. */
function filterLines(lines: readonly ExpenseLine[], filter: LineFilter): ExpenseLine[] {
  const q = filter.q?.toLocaleLowerCase('it');
  return lines.filter((line) => {
    if (filter.origin !== undefined && line.origin !== filter.origin) return false;
    if (filter.uncategorized === 'true' && line.category !== null) return false;
    if (filter.category !== undefined && line.category !== filter.category) return false;
    if (q) {
      const haystack = [line.counterpartyName, line.number, line.description, line.category]
        .filter((value): value is string => value !== null)
        .join('\n')
        .toLocaleLowerCase('it');
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

const versionView = (row: ClassificationVersionRow): ExpenseClassificationVersion => ({
  id: row.id,
  version: row.version,
  kind: row.kind,
  categoryId: row.categoryId,
  categoryName: row.categoryName,
  note: row.note,
  reason: row.reason,
  createdAt: row.createdAt,
});

const manualView = (row: ManualExpenseRow): ManualExpenseResponse => ({
  id: row.id,
  status: row.status,
  spentOn: row.spentOn,
  amount: row.amount,
  currency: 'EUR',
  counterparty: row.counterparty,
  categoryId: row.categoryId,
  categoryName: row.categoryName,
  description: row.description,
  receiptNumber: row.receiptNumber,
  receiptDate: row.receiptDate,
  receiptIssuer: row.receiptIssuer,
  bankTransaction: row.bankTransaction,
  createdAt: row.createdAt,
  cancelledAt: row.cancelledAt,
  cancelReason: row.cancelReason,
});

const blockersOf = (state: MovementClassificationState) =>
  classificationBlockers({
    amount: state.amount,
    entryKind: state.entryKind,
    currency: state.currency,
    inConfirmedTransfer: state.inConfirmedTransfer,
    matchedToInvoice: state.matchedToInvoice,
    paysManualExpense: state.manualExpense !== null,
  });

const hasOutcome = (state: MovementClassificationState) => state.latestKind === 'expense' || state.latestKind === 'not_expense';

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Categorie ed elenco
  // -------------------------------------------------------------------------------------------------------------

  async categories(owner: OwnerContext): Promise<ExpenseCategoriesResponse> {
    const read = await readExpenseCategories(this.db, owner.organizationId);
    return {
      items: read.items.map((item) => ({ ...item, selectable: item.missingSince === null })),
      documentOnly: read.documentOnly,
      lastReadAt: read.lastReadAt,
      operation: FIC_EXPENSE_CATEGORIES_OPERATION,
      agentKey: 'cfo',
      resource: 'fic:azienda-configurata',
    };
  }

  /** Legge le fonti e i nomi dei conti nella stessa transazione di sola lettura. */
  private async sources(organizationId: string, range: { from?: string; to?: string }) {
    return this.db.transaction(async (tx) => {
      const sources = await readExpenseSources(tx, organizationId, range);
      const accounts = await readBankAccountNames(tx, organizationId);
      return { sources, accounts };
    }, READ_ONLY);
  }

  async list(owner: OwnerContext, query: ExpenseListQuery): Promise<ExpenseListResponse> {
    const { sources, accounts } = await this.sources(owner.organizationId, period(query.year, query.month));
    const { lines, exclusions } = composeExpenses(sources);
    const filtered = filterLines(lines, query);
    const items: ExpenseLineResponse[] = filtered.slice(query.offset, query.offset + query.limit).map((line) => ({
      ...line,
      accountName: line.accountId !== null ? (accounts.get(line.accountId) ?? null) : null,
    }));
    return { items, total: filtered.length, limit: query.limit, offset: query.offset, totals: expenseTotals(filtered), exclusions };
  }

  /** Dodici mesi dell'anno con i totali per categoria, più il totale dell'anno prima e dopo (link veri della fascia). */
  async summary(owner: OwnerContext, query: ExpenseSummaryQuery): Promise<ExpenseSummaryResponse> {
    const { sources } = await this.sources(owner.organizationId, { from: `${query.year - 1}-01-01`, to: `${query.year + 1}-12-31` });
    const { lines } = composeExpenses(sources);
    const filtered = filterLines(lines, query);
    const { months, year } = summarizeExpensesByMonth(filtered, query.year);
    const aside = (y: number) => {
      const totals = expenseTotals(filtered.filter((line) => line.date.startsWith(`${y}-`)));
      return { year: y, count: totals.count, total: totals.total };
    };
    // documenti e movimenti lasciati fuori: solo quelli dell'anno chiesto
    const inYear = (date: string) => date.startsWith(`${query.year}-`);
    const { exclusions } = composeExpenses({
      invoices: sources.invoices.filter((row) => inYear(row.issueDate)),
      movements: sources.movements.filter((row) => inYear(row.bookingDate)),
      manual: sources.manual.filter((row) => inYear(row.spentOn)),
    });
    return { year: query.year, months, totals: year, previousYear: aside(query.year - 1), nextYear: aside(query.year + 1), exclusions };
  }

  async unclassified(owner: OwnerContext, query: ExpenseUnclassifiedQuery): Promise<UnclassifiedListResponse> {
    const empty = { items: [], total: 0, limit: query.limit, offset: query.offset, totals: { count: 0, amount: '0.00', otherCurrencies: [] } };
    if (query.accountId !== undefined && !isUuid(query.accountId)) return empty;
    const read = await readUnclassifiedMovements(
      this.db,
      owner.organizationId,
      {
        ...(query.accountId ? { accountId: query.accountId } : {}),
        ...period(query.year, query.month),
        ...(query.amount ? { amount: query.amount } : {}),
        ...(query.entryKind ? { entryKind: query.entryKind } : {}),
        ...(query.q ? { q: query.q } : {}),
      },
      { limit: query.limit, offset: query.offset },
    );
    const eur = read.byCurrency.find((row) => row.currency === 'EUR');
    return {
      items: read.rows.map((row) => ({
        transactionId: row.id,
        accountId: row.accountId,
        accountName: row.accountName,
        accountKind: row.accountKind,
        bookingDate: row.bookingDate,
        amount: row.amount,
        currency: row.currency,
        entryKind: row.entryKind,
        parentTransactionId: row.parentTransactionId,
        counterpartyName: row.counterpartyName,
        remittance: row.remittance,
        details: row.details,
        version: row.version,
      })),
      total: read.total,
      limit: query.limit,
      offset: query.offset,
      totals: {
        count: eur?.count ?? 0,
        amount: read.amount,
        otherCurrencies: read.byCurrency
          .filter((row) => row.currency !== 'EUR')
          .map((row) => ({ currency: row.currency, count: row.count, total: row.amount })),
      },
    };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Classificazione di un movimento
  // -------------------------------------------------------------------------------------------------------------

  async classification(owner: OwnerContext, transactionId: string): Promise<BankTransactionClassificationResponse> {
    if (!isUuid(transactionId)) throw notFound(TRANSACTION_NOT_FOUND);
    const org = owner.organizationId;
    const { state, history } = await this.db.transaction(async (tx) => {
      const state = await readMovementClassificationState(tx, org, transactionId);
      const history = state ? await readClassificationHistory(tx, org, transactionId) : [];
      return { state, history };
    }, READ_ONLY);
    if (!state) throw notFound(TRANSACTION_NOT_FOUND);
    const blockers = blockersOf(state);
    const current = history[0] ? versionView(history[0]) : null;
    return {
      transactionId,
      state: hasOutcome(state) ? (state.latestKind as 'expense' | 'not_expense') : blockers.length > 0 ? 'not_classifiable' : 'unclassified',
      version: state.latestVersion,
      current,
      blockers,
      manualExpense: state.manualExpense,
      history: history.map(versionView),
    };
  }

  /** Categoria sceglibile: dell'azienda e ancora nell'elenco di Fatture in Cloud. */
  private async requireCategory(executor: ExpenseExecutor, organizationId: string, categoryId: string): Promise<void> {
    const category = await readExpenseCategory(executor, organizationId, categoryId);
    if (!category) throw new DomainError('EXPENSE_CATEGORY_INVALID', 'Categoria non trovata: scegline una dall’elenco.', 'categoryId');
    if (category.missingSince !== null) {
      throw new DomainError('EXPENSE_CATEGORY_INVALID', 'La categoria non è più in Fatture in Cloud: scegline un’altra.', 'categoryId');
    }
  }

  private notClassifiable(blockers: readonly ExpenseClassificationBlocker[]): DomainError {
    return new DomainError(
      'EXPENSE_NOT_CLASSIFIABLE',
      `Il movimento non si classifica: ${blockers.map((code) => BLOCKER_TEXT[code]).join('; ')}.`,
      undefined,
      undefined,
      undefined,
      { blockers },
    );
  }

  /** Scrive l'esito (o il suo cambio) con la riga del movimento bloccata; `expectedVersion` è l'ultima versione vista. */
  private async writeOutcome(
    owner: OwnerContext,
    transactionId: string,
    outcome: { outcome: 'expense'; categoryId: string; note: string | null } | { outcome: 'not_expense'; reason: string },
    guard: { expectedVersion: number } | { onlyUnclassified: true },
  ): Promise<number> {
    const org = owner.organizationId;
    try {
      return await this.db.transaction(async (tx) => {
        const state = await readMovementClassificationState(tx, org, transactionId, { lock: true });
        if (!state) throw notFound(TRANSACTION_NOT_FOUND);
        if ('expectedVersion' in guard && state.latestVersion !== guard.expectedVersion) {
          throw new DomainError('EXPENSE_CLASSIFICATION_VERSION_CONFLICT', 'La classificazione è appena cambiata: ricarica e riprova.', 'expectedVersion');
        }
        if ('onlyUnclassified' in guard && hasOutcome(state)) {
          throw new DomainError('EXPENSE_ALREADY_CLASSIFIED', 'Il movimento ha già un esito: aprilo per cambiarlo.');
        }
        const blockers = blockersOf(state);
        if (blockers.length > 0) throw this.notClassifiable(blockers);
        if (outcome.outcome === 'expense') await this.requireCategory(tx, org, outcome.categoryId);
        const version = state.latestVersion + 1;
        await insertClassification(tx, {
          organizationId: org,
          transactionId,
          version,
          kind: outcome.outcome,
          categoryId: outcome.outcome === 'expense' ? outcome.categoryId : null,
          note: outcome.outcome === 'expense' ? outcome.note : null,
          reason: outcome.outcome === 'not_expense' ? outcome.reason : null,
          createdBy: owner.userId,
        });
        return version;
      });
    } catch (error) {
      throw translateDatabaseError(error) ?? error;
    }
  }

  async classify(owner: OwnerContext, transactionId: string, input: ExpenseClassificationCreate): Promise<BankTransactionClassificationResponse> {
    if (!isUuid(transactionId)) throw notFound(TRANSACTION_NOT_FOUND);
    await this.writeOutcome(
      owner,
      transactionId,
      input.outcome === 'expense' ? { outcome: 'expense', categoryId: input.categoryId, note: input.note } : { outcome: 'not_expense', reason: input.reason },
      { expectedVersion: input.expectedVersion },
    );
    return this.classification(owner, transactionId);
  }

  /** Annulla l'esito con il motivo: il movimento torna «da classificare». */
  async cancelClassification(owner: OwnerContext, transactionId: string, input: ExpenseClassificationCancel): Promise<BankTransactionClassificationResponse> {
    if (!isUuid(transactionId)) throw notFound(TRANSACTION_NOT_FOUND);
    const org = owner.organizationId;
    try {
      await this.db.transaction(async (tx) => {
        const state = await readMovementClassificationState(tx, org, transactionId, { lock: true });
        if (!state) throw notFound(TRANSACTION_NOT_FOUND);
        if (state.latestVersion !== input.expectedVersion) {
          throw new DomainError('EXPENSE_CLASSIFICATION_VERSION_CONFLICT', 'La classificazione è appena cambiata: ricarica e riprova.', 'expectedVersion');
        }
        if (!hasOutcome(state)) throw new DomainError('EXPENSE_NOT_CLASSIFIED', 'Il movimento non ha un esito da annullare.');
        await insertClassification(tx, {
          organizationId: org,
          transactionId,
          version: state.latestVersion + 1,
          kind: 'cancelled',
          categoryId: null,
          note: null,
          reason: input.reason,
          createdBy: owner.userId,
        });
      });
    } catch (error) {
      throw translateDatabaseError(error) ?? error;
    }
    return this.classification(owner, transactionId);
  }

  /**
   * In blocco: da 1 a 50 movimenti senza esito, ognuno nella sua transazione con le regole della classificazione
   * singola; uno che non riesce non ferma gli altri. Esito per movimento, 200 anche se non riesce nessuno.
   */
  async classifyBatch(owner: OwnerContext, input: ExpenseClassificationBatch): Promise<ExpenseClassificationBatchResponse> {
    const outcome =
      input.outcome === 'expense'
        ? ({ outcome: 'expense', categoryId: input.categoryId, note: input.note } as const)
        : ({ outcome: 'not_expense', reason: input.reason } as const);
    const results: ExpenseClassificationBatchItemResult[] = [];
    for (const [index, transactionId] of input.transactionIds.entries()) {
      const base = { index, transactionId, ok: false, version: null, code: null, message: null, field: null, blockers: [] };
      try {
        const version = await this.writeOutcome(owner, transactionId, outcome, { onlyUnclassified: true });
        results.push({ ...base, ok: true, version });
      } catch (error) {
        const domain = error instanceof DomainError ? error : translateDatabaseError(error);
        if (!domain) throw error;
        const raw = (domain.extra as { blockers?: unknown } | undefined)?.blockers;
        const known = new Set<string>(EXPENSE_CLASSIFICATION_BLOCKERS);
        results.push({
          ...base,
          code: domain.code,
          message: domain.message,
          field: domain.field ?? null,
          blockers: Array.isArray(raw) ? raw.filter((code): code is ExpenseClassificationBlocker => typeof code === 'string' && known.has(code)) : [],
        });
      }
    }
    return { results, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Spese a mano
  // -------------------------------------------------------------------------------------------------------------

  async createManual(owner: OwnerContext, input: ManualExpenseCreate): Promise<ManualExpenseResponse> {
    if (!expenseDateAllowed(input.spentOn, this.clock.now())) {
      throw new DomainError('EXPENSE_DATE_INVALID', 'Il giorno della spesa è nel futuro.', 'spentOn');
    }
    const org = owner.organizationId;
    let id: string;
    try {
      id = await this.db.transaction(async (tx) => {
        await this.requireCategory(tx, org, input.categoryId);
        if (input.bankTransactionId !== null) {
          const state = await readMovementClassificationState(tx, org, input.bankTransactionId, { lock: true });
          if (!state) throw invalidReference('bankTransactionId', TRANSACTION_NOT_FOUND);
          const blockers = manualExpensePaymentBlockers(
            {
              amount: state.amount,
              entryKind: state.entryKind,
              currency: state.currency,
              inConfirmedTransfer: state.inConfirmedTransfer,
              matchedToInvoice: state.matchedToInvoice,
              paysManualExpense: state.manualExpense !== null,
              classified: hasOutcome(state),
            },
            input.amount,
          );
          if (blockers.length > 0) {
            const known = new Set<string>(MANUAL_EXPENSE_PAYMENT_BLOCKERS);
            throw new DomainError(
              'EXPENSE_PAYMENT_NOT_ALLOWED',
              'Il movimento non può essere il pagamento di questa spesa: serve un’uscita in euro dello stesso importo, senza esito, non abbinata e fuori dai giroconti.',
              'bankTransactionId',
              undefined,
              undefined,
              { blockers: blockers.filter((code) => known.has(code)) },
            );
          }
        }
        return insertManualExpense(tx, {
          organizationId: org,
          spentOn: input.spentOn,
          amount: input.amount,
          counterparty: input.counterparty,
          categoryId: input.categoryId,
          description: input.description,
          receiptNumber: input.receiptNumber,
          receiptDate: input.receiptDate,
          receiptIssuer: input.receiptIssuer,
          bankTransactionId: input.bankTransactionId,
          createdBy: owner.userId,
        });
      });
    } catch (error) {
      throw translateDatabaseError(error) ?? error;
    }
    return this.getManual(owner, id);
  }

  async getManual(owner: OwnerContext, id: string): Promise<ManualExpenseResponse> {
    if (!isUuid(id)) throw notFound(EXPENSE_NOT_FOUND);
    const { rows } = await readManualExpenses(this.db, owner.organizationId, { ids: [id] }, { limit: 1, offset: 0 });
    const row = rows[0];
    if (!row) throw notFound(EXPENSE_NOT_FOUND);
    return manualView(row);
  }

  async cancelManual(owner: OwnerContext, id: string, input: ManualExpenseCancel): Promise<ManualExpenseResponse> {
    if (!isUuid(id)) throw notFound(EXPENSE_NOT_FOUND);
    const before = await this.db.transaction((tx) =>
      cancelManualExpense(tx, { organizationId: owner.organizationId, id, cancelledBy: owner.userId, reason: input.reason }),
    );
    if (before === null) throw notFound(EXPENSE_NOT_FOUND);
    if (before === 'cancelled') throw new DomainError('EXPENSE_ALREADY_CANCELLED', 'La spesa è già annullata.');
    return this.getManual(owner, id);
  }
}
