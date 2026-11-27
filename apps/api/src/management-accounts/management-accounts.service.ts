import { Inject, Injectable } from '@nestjs/common';
import {
  type CategoryVatRateResponse,
  type CategoryVatRatesResponse,
  type CategoryVatRateSummary,
  type CategoryVatRateUpdate,
  type CategoryVatRateVersionResponse,
  DEFAULT_PRESUMED_VAT_RATE_VALUE,
  FEE_PRESUMED_VAT_RATE_VALUE,
  type ManagementAccountsQuery,
  type ManagementAccountsResponse,
  MANAGEMENT_ACCOUNTS_DISCLAIMER,
  presumedVatRateOf,
} from '@iconweave/contracts';
import {
  compareYears,
  composeManagementYear,
  composeOpenPositions,
  DEFAULT_PRESUMED_VAT_RATE,
  monthCoverage,
  monthEndBalances,
  overallCoverage,
  romeDate,
  yearTotals,
} from '@iconweave/core';
import {
  type CategoryVatRateVersionRow,
  type ExpenseCategoryRow,
  insertCategoryVatRate,
  MANAGEMENT_READ_TRANSACTION,
  type ManagementFacts,
  readCategoryVatRateHistory,
  readExpenseCategories,
  readExpenseCategory,
  readLatestCategoryVatRates,
  readManagementFacts,
} from '@iconweave/database';
import { CLOCK, type Clock } from '../auth/clock.js';
import type { OwnerContext } from '../auth/auth.service.js';
import { translateDatabaseError } from '../common/database-errors.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

// Bilancio gestionale (puntata 60): tutto calcolato alla lettura, in una sola transazione di sola lettura, dalle regole
// pure di core (competenza, cassa, copertura, saldi, residui, confronto). Nessun importo si salva; l'unica scrittura è
// l'aliquota presunta di una categoria delle spese (versioni in sola aggiunta, nessun audit).

const CATEGORY_NOT_FOUND = 'Categoria non trovata.';
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

export interface ManagementAccountsRead {
  data: ManagementAccountsResponse;
  organizationName: string;
}

/** Compone la risposta dai fatti letti: pura, così la provano anche le prove senza database. */
export function composeManagementAccounts(facts: ManagementFacts, year: number, now: Date): ManagementAccountsResponse {
  const today = romeDate(now);
  const currentYear = Number(today.slice(0, 4));
  const current = composeManagementYear({ year, ...facts });
  const previous = composeManagementYear({ year: year - 1, ...facts });
  const balances = monthEndBalances(
    facts.accounts.map((account) => ({
      accountId: account.id,
      statements: account.statements.map((statement) => ({
        importId: statement.importId,
        periodFrom: statement.from,
        periodTo: statement.to,
        closingBalance: statement.closingBalance,
        uploadedAt: statement.uploadedAt,
      })),
      daily: facts.daily.get(account.id) ?? [],
    })),
    year,
    today,
  );
  const accounts = facts.accounts.map((account) => ({
    id: account.id,
    name: account.name,
    kind: account.kind,
    active: account.active,
    coverage: MONTHS.map((month) => monthCoverage(account.statements, year, month, today)),
    balances: balances.accounts.find((entry) => entry.accountId === account.id)?.months ?? [],
  }));
  return {
    year,
    currentYear,
    today,
    generatedAt: now.toISOString(),
    disclaimer: MANAGEMENT_ACCOUNTS_DISCLAIMER,
    currency: 'EUR',
    presumedRates: { defaultRate: DEFAULT_PRESUMED_VAT_RATE_VALUE, feeRate: FEE_PRESUMED_VAT_RATE_VALUE },
    competence: current.competence,
    cash: current.cash,
    unclassifiedOutflows: current.unclassifiedOutflows,
    accounts,
    coverage: MONTHS.map((_, index) => overallCoverage(accounts.map((account) => account.coverage[index] ?? 'none'))),
    totalBalances: balances.total,
    open: composeOpenPositions(facts.open, today),
    comparison: {
      previousYear: year - 1,
      rows: compareYears(yearTotals(current.competence, current.cash), yearTotals(previous.competence, previous.cash)),
    },
  };
}

const versionView = (row: CategoryVatRateVersionRow): CategoryVatRateVersionResponse => ({
  version: row.version,
  vatRate: row.vatRate,
  reason: row.reason,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
});

function summaryView(category: ExpenseCategoryRow, latest: CategoryVatRateVersionRow | undefined): CategoryVatRateSummary {
  return {
    categoryId: category.id,
    name: category.name,
    missingSince: category.missingSince,
    version: latest?.version ?? 0,
    vatRate: latest?.vatRate ?? DEFAULT_PRESUMED_VAT_RATE,
    source: latest ? 'owner' : 'default',
    current: latest ? versionView(latest) : null,
  };
}

@Injectable()
export class ManagementAccountsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async read(owner: OwnerContext, query: ManagementAccountsQuery): Promise<ManagementAccountsRead> {
    const now = this.clock.now();
    const year = query.year ?? Number(romeDate(now).slice(0, 4));
    const facts = await this.db.transaction((tx) => readManagementFacts(tx, owner.organizationId, year), MANAGEMENT_READ_TRANSACTION);
    return { data: composeManagementAccounts(facts, year, now), organizationName: facts.organizationName };
  }

  async vatRates(owner: OwnerContext): Promise<CategoryVatRatesResponse> {
    const { categories, latest } = await this.db.transaction(async (tx) => {
      const read = await readExpenseCategories(tx, owner.organizationId);
      return { categories: read.items, latest: await readLatestCategoryVatRates(tx, owner.organizationId) };
    }, MANAGEMENT_READ_TRANSACTION);
    const byCategory = new Map(latest.map((row) => [row.categoryId, row]));
    return {
      items: categories.map((category) => summaryView(category, byCategory.get(category.id))),
      defaultRate: DEFAULT_PRESUMED_VAT_RATE_VALUE,
      feeRate: FEE_PRESUMED_VAT_RATE_VALUE,
    };
  }

  async vatRate(owner: OwnerContext, categoryId: string): Promise<CategoryVatRateResponse> {
    if (!isUuid(categoryId)) throw notFound(CATEGORY_NOT_FOUND);
    return this.db.transaction(async (tx) => {
      const category = await readExpenseCategory(tx, owner.organizationId, categoryId);
      if (!category) throw notFound(CATEGORY_NOT_FOUND);
      const history = await readCategoryVatRateHistory(tx, owner.organizationId, categoryId);
      return { ...summaryView(category, history[0]), history: history.map(versionView) };
    }, MANAGEMENT_READ_TRANSACTION);
  }

  /** Nuova versione dell'aliquota presunta: `expectedVersion` deve essere l'ultima (0 se nessuna). */
  async updateVatRate(owner: OwnerContext, categoryId: string, body: CategoryVatRateUpdate): Promise<CategoryVatRateResponse> {
    if (!isUuid(categoryId)) throw notFound(CATEGORY_NOT_FOUND);
    const rate = presumedVatRateOf(body.vatRate);
    if (rate === null) throw new DomainError('EXPENSE_VAT_RATE_INVALID', 'Aliquota non ammessa: 22, 10, 5, 4 o 0.', 'vatRate');
    try {
      await this.db.transaction(async (tx) => {
        const category = await readExpenseCategory(tx, owner.organizationId, categoryId);
        if (!category) throw notFound(CATEGORY_NOT_FOUND);
        const history = await readCategoryVatRateHistory(tx, owner.organizationId, categoryId);
        const latest = history[0]?.version ?? 0;
        if (latest !== body.expectedVersion) {
          throw new DomainError('EXPENSE_VAT_RATE_VERSION_CONFLICT', 'L’aliquota è appena cambiata: ricarica e riprova.', 'expectedVersion');
        }
        await insertCategoryVatRate(tx, {
          organizationId: owner.organizationId,
          categoryId,
          version: latest + 1,
          vatRate: rate,
          reason: body.reason,
          createdBy: owner.userId,
        });
      });
    } catch (error) {
      throw translateDatabaseError(error) ?? error;
    }
    return this.vatRate(owner, categoryId);
  }
}
