import { Inject, Injectable } from '@nestjs/common';
import {
  EXPENSE_GROUP_KEY_PATTERN,
  type ExpenseGroupDetailResponse,
  type ExpenseGroupListResponse,
  type ExpenseGroupMovementResponse,
  type ExpenseGroupQuery,
  type ExpenseGroupReadInfo,
  type ExpenseGroupResponse,
} from '@iconweave/contracts';
import {
  composeExpenseGroups,
  EXPENSE_GROUP_MOVEMENT_LIMIT,
  EXPENSE_SIGNAL_INVOICE_MAX_DAYS,
  EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS,
  EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS,
  type ExpenseGroup,
  expenseGroupKey,
  expenseGroupLabel,
  type ExpenseGroupPrecedent,
  expenseGroupTotals,
  expensePrecedents,
  type ExpenseSignal,
  expenseSignals,
  normalizeGroupText,
} from '@iconweave/core';
import { type ExpenseGroupFacts, type ExpenseGroupMovementRow, readExpenseGroupFacts } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { notFound } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';

// Uscite a gruppi (puntata 99). Solo lettura: gruppi, segnali e precedente si calcolano a ogni richiesta con le regole di
// core e non si salvano. I segnali si calcolano su tutte le uscite da classificare e i filtri vengono dopo, così non
// cambiano con il filtro. La classificazione resta `POST /bank-transactions/classification/batch`.

const GROUP_NOT_FOUND = 'Gruppo di uscite non trovato.';
const READ_ONLY = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

interface Reading {
  facts: ExpenseGroupFacts;
  signals: Map<string, ExpenseSignal>;
  precedents: Map<string, ExpenseGroupPrecedent>;
  info: ExpenseGroupReadInfo;
}

const matches = (movement: ExpenseGroupMovementRow, query: ExpenseGroupQuery, signals: ReadonlyMap<string, ExpenseSignal>): boolean => {
  if (query.accountId !== undefined && movement.accountId !== query.accountId) return false;
  if (query.entryKind !== undefined && movement.entryKind !== query.entryKind) return false;
  return query.signal === undefined || (signals.get(movement.id)?.kind ?? 'none') === query.signal;
};

@Injectable()
export class ExpenseGroupsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  private async read(owner: OwnerContext): Promise<Reading> {
    const facts = await this.database.db.transaction((tx) => readExpenseGroupFacts(tx, owner.organizationId), READ_ONLY);
    return {
      facts,
      signals: expenseSignals({
        movements: facts.movements,
        settled: facts.classified.filter((row) => row.claims),
        transferCandidates: facts.transferCandidates,
        installments: facts.installments,
        invoices: facts.invoices,
        companyName: facts.companyName,
      }),
      precedents: expensePrecedents(facts.classified),
      info: {
        truncated: facts.truncated,
        partialEvidence: facts.classifiedTruncated || facts.transfersTruncated,
        movementLimit: EXPENSE_GROUP_MOVEMENT_LIMIT,
        invoiceMaxDays: EXPENSE_SIGNAL_INVOICE_MAX_DAYS,
        sameAmountMaxDays: EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS,
        supplierMaxDays: EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS,
      },
    };
  }

  async list(owner: OwnerContext, query: ExpenseGroupQuery): Promise<ExpenseGroupListResponse> {
    const { facts, signals, precedents, info } = await this.read(owner);
    const movements = facts.movements.filter((movement) => matches(movement, query, signals));
    const groups = composeExpenseGroups(movements, signals);
    return {
      items: groups.slice(query.offset, query.offset + query.limit).map((group) => groupView(group, precedents)),
      total: groups.length,
      limit: query.limit,
      offset: query.offset,
      totals: expenseGroupTotals(movements, signals),
      ...info,
    };
  }

  /**
   * Il gruppo intero e le sue uscite filtrate a pagine. Un gruppo svuotato (tutto classificato) risponde con zero uscite e
   * il precedente, così la pagina può dirlo; 404 solo per una chiave malformata o che nessun movimento ha.
   */
  async get(owner: OwnerContext, key: string, query: ExpenseGroupQuery): Promise<ExpenseGroupDetailResponse> {
    if (!EXPENSE_GROUP_KEY_PATTERN.test(key)) throw notFound(GROUP_NOT_FOUND);
    const { facts, signals, precedents, info } = await this.read(owner);
    const [group] = composeExpenseGroups(facts.movements.filter((movement) => expenseGroupKey(movement) === key), signals);
    const page = { limit: query.limit, offset: query.offset, ...info };
    if (!group) return { group: emptiedGroup(key, facts, precedents), items: [], total: 0, ...page };
    const items = group.movements.filter((movement) => matches(movement, query, signals));
    return {
      group: groupView(group, precedents),
      items: items.slice(query.offset, query.offset + query.limit).map((movement) => movementView(movement, signals)),
      total: items.length,
      ...page,
    };
  }
}

function groupView(group: ExpenseGroup<ExpenseGroupMovementRow>, precedents: ReadonlyMap<string, ExpenseGroupPrecedent>): ExpenseGroupResponse {
  const { movements: _movements, ...view } = group;
  return { ...view, precedent: precedents.get(group.key) ?? null };
}

/** Gruppo senza più uscite da classificare: nome e tipo dall'ultima classificata; mai vista ⇒ 404. */
function emptiedGroup(key: string, facts: ExpenseGroupFacts, precedents: ReadonlyMap<string, ExpenseGroupPrecedent>): ExpenseGroupResponse {
  const last = facts.classified.find((row) => expenseGroupKey(row) === key);
  if (!last) throw notFound(GROUP_NOT_FOUND);
  return {
    key,
    label: expenseGroupLabel(last),
    entryKind: last.entryKind,
    withoutText: normalizeGroupText(last.counterpartyName) === '' && normalizeGroupText(last.remittance) === '',
    firstDate: null,
    lastDate: null,
    ...expenseGroupTotals([], new Map()),
    precedent: precedents.get(key) ?? null,
  };
}

const movementView = (movement: ExpenseGroupMovementRow, signals: ReadonlyMap<string, ExpenseSignal>): ExpenseGroupMovementResponse => ({
  transactionId: movement.id,
  accountId: movement.accountId,
  accountName: movement.accountName,
  accountKind: movement.accountKind,
  bookingDate: movement.bookingDate,
  amount: movement.amount,
  currency: movement.currency,
  entryKind: movement.entryKind,
  parentTransactionId: movement.parentTransactionId,
  counterpartyName: movement.counterpartyName,
  remittance: movement.remittance,
  details: movement.details,
  version: movement.version,
  signal: signals.get(movement.id) ?? null,
});
