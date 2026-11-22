import { Inject, Injectable } from '@nestjs/common';
import type {
  EvidenceCertainty,
  InitiativeJournalCreateRequest,
  InitiativeJournalEntryResponse,
  InitiativeJournalKind,
  InitiativeJournalListQuery,
  InitiativeJournalListResponse,
  InitiativeJournalReversalRequest,
  InitiativeJournalWriteResponse,
  InitiativeSpendingResponse,
  InitiativeStatus,
} from '@iconweave/contracts';
import { isInitiativeJournalOpen, romeDate, spendingFromTotals } from '@iconweave/core';
import {
  and,
  EMPTY_SPENDING_SUMS,
  eq,
  type InitiativeJournalEntryRow,
  type InitiativeJournalInsert,
  insertInitiativeJournalEntry,
  listInitiativeJournal,
  readInitiativeJournalEntry,
  readInitiativeSpendingSums,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { initiatives, initiativeJournalEntries } = schema;

const INITIATIVE_NOT_FOUND = 'Iniziativa non trovata.';

/** Stato dell'iniziativa in parole, per il messaggio del diario chiuso. */
const INITIATIVE_STATUS_TEXT: Readonly<Record<InitiativeStatus, string>> = {
  DRAFT: 'bozza',
  PROPOSED: 'proposta',
  EVALUATING: 'in valutazione',
  AUTHORIZED: 'autorizzata',
  IN_PROGRESS: 'in corso',
  UNDER_REVIEW: 'in revisione',
  BLOCKED: 'bloccata',
  COMPLETED: 'conclusa',
  REJECTED: 'rifiutata',
  CANCELLED: 'annullata',
};
const ENTRY_NOT_FOUND = 'Voce del diario non trovata.';

/** Il diario non si scrive in questo stato: 409 con lo stato nel corpo. */
export const journalClosed = (status: string) =>
  new DomainError(
    'INITIATIVE_JOURNAL_CLOSED',
    `Il diario si scrive solo con l’iniziativa autorizzata, in corso, bloccata o in revisione: adesso è «${Object.hasOwn(INITIATIVE_STATUS_TEXT, status) ? INITIATIVE_STATUS_TEXT[status as InitiativeStatus] : status}».`,
    undefined,
    undefined,
    undefined,
    { status },
  );

export const futureSpendDate = () =>
  new DomainError('INITIATIVE_JOURNAL_INVALID', 'Il giorno della spesa è nel futuro: si registra una spesa già sostenuta.', 'spentOn');

export const notReversible = () =>
  new DomainError('INITIATIVE_JOURNAL_NOT_REVERSIBLE', 'Si storna solo una spesa: una nota, un risultato o uno storno restano come sono.');

export const alreadyReversed = () =>
  new DomainError('INITIATIVE_JOURNAL_ALREADY_REVERSED', 'La spesa è già stornata: ogni spesa si storna una volta sola.');

/** Totali del diario in risposta, dal costo massimo dell'iniziativa e dalle somme lette dal database. */
export function spendingResponse(maxCostEur: string | null, sums: typeof EMPTY_SPENDING_SUMS = EMPTY_SPENDING_SUMS): InitiativeSpendingResponse {
  return spendingFromTotals({ maxCostEur, ...sums });
}

function toEntry(
  row: InitiativeJournalEntryRow,
  links: { reversedBy?: InitiativeJournalEntryRow | undefined; reverses?: InitiativeJournalEntryRow | undefined } = {},
): InitiativeJournalEntryResponse {
  const { reversedBy, reverses } = links;
  return {
    id: row.id,
    initiativeId: row.initiativeId,
    kind: row.kind as InitiativeJournalKind,
    text: row.text,
    source: row.source,
    certainty: (row.certainty as EvidenceCertainty | null) ?? null,
    amountEur: row.amountEur,
    spentOn: row.spentOn,
    reversesId: row.reversesId,
    reverses:
      reverses && reverses.amountEur !== null && reverses.spentOn !== null
        ? { id: reverses.id, text: reverses.text, amountEur: reverses.amountEur, spentOn: reverses.spentOn }
        : null,
    reversedBy:
      reversedBy && reversedBy.spentOn !== null
        ? { id: reversedBy.id, text: reversedBy.text, spentOn: reversedBy.spentOn, createdAt: iso(reversedBy.createdAt) }
        : null,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

/**
 * Diario delle iniziative dell'azienda della sessione (migrazione 0044): note, risultati, spese e storni in sola aggiunta.
 * Ordine dei controlli di una scrittura: iniziativa (404), stato (409 `INITIATIVE_JOURNAL_CLOSED`), giorno della spesa
 * (422 `INITIATIVE_JOURNAL_INVALID`); per lo storno voce (404), tipo (422), storno già fatto (409). L'iniziativa si legge
 * `for share` e la spesa da stornare `for update` nella transazione della scrittura: un cambio di stato o un secondo
 * storno in corsa aspettano. Il database ricontrolla tutto.
 */
@Injectable()
export class InitiativeJournalService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async initiative(executor: Executor, organizationId: string, id: string, share = false) {
    if (!isUuid(id)) throw notFound(INITIATIVE_NOT_FOUND);
    const query = executor
      .select({ id: initiatives.id, status: initiatives.status, maxCostEur: initiatives.maxCostEur })
      .from(initiatives)
      .where(and(eq(initiatives.organizationId, organizationId), eq(initiatives.id, id)));
    const [row] = share ? await query.for('share') : await query;
    if (!row) throw notFound(INITIATIVE_NOT_FOUND);
    return row;
  }

  private async spending(executor: Executor, organizationId: string, id: string, maxCostEur: string | null) {
    const sums = await readInitiativeSpendingSums(executor, organizationId, [id]);
    return spendingResponse(maxCostEur, sums.get(id));
  }

  async list(owner: OwnerContext, id: string, query: InitiativeJournalListQuery): Promise<InitiativeJournalListResponse> {
    const initiative = await this.initiative(this.db, owner.organizationId, id);
    const page = await listInitiativeJournal(this.db, {
      organizationId: owner.organizationId,
      initiativeId: initiative.id,
      kind: query.kind,
      limit: query.limit,
      offset: query.offset,
    });
    const status = initiative.status as InitiativeStatus;
    return {
      items: page.items.map((row) => toEntry(row, { reversedBy: page.reversals.get(row.id), reverses: page.reversed.get(row.id) })),
      total: page.total,
      limit: query.limit,
      offset: query.offset,
      spending: await this.spending(this.db, owner.organizationId, initiative.id, initiative.maxCostEur),
      open: isInitiativeJournalOpen(status),
      status,
    };
  }

  /** Nota, risultato o spesa già sostenuta. Una spesa oltre il costo massimo si registra lo stesso: la risposta lo dice. */
  async create(owner: OwnerContext, id: string, body: InitiativeJournalCreateRequest): Promise<InitiativeJournalWriteResponse> {
    return this.db.transaction(async (tx) => {
      const initiative = await this.initiative(tx, owner.organizationId, id, true);
      if (!isInitiativeJournalOpen(initiative.status as InitiativeStatus)) throw journalClosed(initiative.status);
      if (body.kind === 'expense' && body.spentOn > romeDate(this.clock.now())) throw futureSpendDate();
      const input: InitiativeJournalInsert = {
        organizationId: owner.organizationId,
        initiativeId: initiative.id,
        kind: body.kind,
        text: body.text,
        source: body.kind === 'finding' ? body.source : null,
        certainty: body.kind === 'finding' ? body.certainty : null,
        amountEur: body.kind === 'expense' ? body.amountEur : null,
        spentOn: body.kind === 'expense' ? body.spentOn : null,
        reversesId: null,
        createdBy: owner.userId,
        now: this.clock.now(),
      };
      const row = await insertInitiativeJournalEntry(tx, input);
      return {
        entry: toEntry(row),
        spending: await this.spending(tx, owner.organizationId, initiative.id, initiative.maxCostEur),
      };
    });
  }

  /** Storno di una spesa: stesso importo, giorno di oggi (fuso Europe/Rome), il motivo come testo. */
  async reverse(
    owner: OwnerContext,
    id: string,
    entryId: string,
    body: InitiativeJournalReversalRequest,
  ): Promise<InitiativeJournalWriteResponse> {
    return this.db.transaction(async (tx) => {
      const initiative = await this.initiative(tx, owner.organizationId, id, true);
      if (!isUuid(entryId)) throw notFound(ENTRY_NOT_FOUND);
      const target = await readInitiativeJournalEntry(tx, {
        organizationId: owner.organizationId,
        initiativeId: initiative.id,
        id: entryId,
        forUpdate: true,
      });
      if (!target) throw notFound(ENTRY_NOT_FOUND);
      if (!isInitiativeJournalOpen(initiative.status as InitiativeStatus)) throw journalClosed(initiative.status);
      if (target.kind !== 'expense' || target.amountEur === null) throw notReversible();
      const [existing] = await tx
        .select({ id: initiativeJournalEntries.id })
        .from(initiativeJournalEntries)
        .where(and(eq(initiativeJournalEntries.organizationId, owner.organizationId), eq(initiativeJournalEntries.reversesId, target.id)));
      if (existing) throw alreadyReversed();
      const row = await insertInitiativeJournalEntry(tx, {
        organizationId: owner.organizationId,
        initiativeId: initiative.id,
        kind: 'expense_reversal',
        text: body.reason,
        source: null,
        certainty: null,
        amountEur: target.amountEur,
        spentOn: romeDate(this.clock.now()),
        reversesId: target.id,
        createdBy: owner.userId,
        now: this.clock.now(),
      });
      return {
        entry: toEntry(row, { reverses: target }),
        spending: await this.spending(tx, owner.organizationId, initiative.id, initiative.maxCostEur),
      };
    });
  }
}
