import { Inject, Injectable } from '@nestjs/common';
import type { BankAccountCreate, BankAccountListQuery, BankAccountResponse, BankAccountUpdate, BankCoverageResponse, ListResponse } from '@iconweave/contracts';
import { BANK_STATEMENT_STALE_DAYS, checkIban, romeDate } from '@iconweave/core';
import { and, asc, count, eq, readBankCoverage, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { readAccountStats, toBankAccountResponse } from './bank-records.js';

const { bankAccounts, bankStatementImports } = schema;

const ACCOUNT_NOT_FOUND = 'Conto non trovato.';

/** IBAN normalizzato o 422 sul campo `iban` con il motivo in parole (lunghezza del paese, struttura, modulo 97). */
export function requireValidIban(value: string): string {
  const check = checkIban(value);
  if (!check.ok) throw new DomainError('BANK_ACCOUNT_IBAN_INVALID', check.message, 'iban', undefined, undefined, { reason: check.code });
  return check.iban;
}

/**
 * Conti bancari dell'azienda, inseriti a mano dal proprietario. Mai cancellati (si disattivano); IBAN fisso dopo il
 * primo estratto caricato (anche nel database, migrazione 0049).
 */
@Injectable()
export class BankAccountsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext, query: BankAccountListQuery): Promise<ListResponse<BankAccountResponse>> {
    const where = and(
      eq(bankAccounts.organizationId, owner.organizationId),
      query.active === undefined ? undefined : eq(bankAccounts.active, query.active),
      query.kind === undefined ? undefined : eq(bankAccounts.kind, query.kind),
      textSearch(query.q, [bankAccounts.name, bankAccounts.iban, bankAccounts.providerAccountRef]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(bankAccounts).where(where);
    const rows = await this.db
      .select()
      .from(bankAccounts)
      .where(where)
      .orderBy(asc(bankAccounts.kind), asc(bankAccounts.name), asc(bankAccounts.id))
      .limit(query.limit)
      .offset(query.offset);
    const stats = await readAccountStats(this.db, owner.organizationId, rows.map((row) => row.id));
    return {
      items: rows.map((row) => toBankAccountResponse(row, stats.get(row.id))),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Conti attivi con l'ultimo giorno coperto dagli estratti caricati. */
  async coverage(owner: OwnerContext): Promise<BankCoverageResponse> {
    const today = romeDate(this.clock.now());
    const accounts = await readBankCoverage(this.db, owner.organizationId, today);
    return { today, staleDays: BANK_STATEMENT_STALE_DAYS, accounts: accounts.map(({ periods: _periods, ...account }) => account) };
  }

  async get(owner: OwnerContext, id: string): Promise<BankAccountResponse> {
    if (!isUuid(id)) throw notFound(ACCOUNT_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(bankAccounts)
      .where(and(eq(bankAccounts.id, id), eq(bankAccounts.organizationId, owner.organizationId)));
    if (!row) throw notFound(ACCOUNT_NOT_FOUND);
    const stats = await readAccountStats(this.db, owner.organizationId, [row.id]);
    return toBankAccountResponse(row, stats.get(row.id));
  }

  /**
   * Conto bancario: IBAN obbligatorio e controllato, nessun identificativo PayPal. Conto PayPal: nessun IBAN, il nome fa
   * da etichetta (unico tra i conti PayPal, 409 `BANK_ACCOUNT_DUPLICATE`), identificativo del conto commerciante
   * facoltativo. Le combinazioni sbagliate ⇒ 422 `BANK_ACCOUNT_KIND_MISMATCH` sul campo.
   */
  async create(owner: OwnerContext, input: BankAccountCreate): Promise<BankAccountResponse> {
    let iban: string | null = null;
    if (input.kind === 'bank') {
      if (input.iban === undefined) throw new DomainError('BANK_ACCOUNT_KIND_MISMATCH', 'Un conto bancario ha l’IBAN: scrivilo.', 'iban');
      if (input.providerAccountRef !== null) {
        throw new DomainError('BANK_ACCOUNT_KIND_MISMATCH', 'L’identificativo del conto commerciante vale solo per un conto PayPal.', 'providerAccountRef');
      }
      iban = requireValidIban(input.iban);
    } else if (input.iban !== undefined) {
      throw new DomainError('BANK_ACCOUNT_KIND_MISMATCH', 'Un conto PayPal non ha l’IBAN: lascia vuoto il campo.', 'iban');
    }
    const now = this.clock.now().toISOString();
    const [row] = await this.db
      .insert(bankAccounts)
      .values({
        organizationId: owner.organizationId,
        kind: input.kind,
        name: input.name,
        iban,
        providerAccountRef: input.providerAccountRef,
        currency: input.currency,
        active: input.active,
        createdBy: owner.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento del conto senza risultato');
    return toBankAccountResponse(row, undefined);
  }

  /**
   * Nome e stato sempre; IBAN solo finché il conto non ha estratti (409 `BANK_ACCOUNT_IBAN_LOCKED`). La riga del conto è
   * bloccata: un caricamento in corsa (che legge il conto `for share`) aspetta e poi trova l'IBAN e lo stato nuovi.
   */
  async update(owner: OwnerContext, id: string, patch: BankAccountUpdate): Promise<BankAccountResponse> {
    if (!isUuid(id)) throw notFound(ACCOUNT_NOT_FOUND);
    await this.db.transaction(async (tx) => {
      const scope = and(eq(bankAccounts.id, id), eq(bankAccounts.organizationId, owner.organizationId));
      const [current] = await tx
        .select({ iban: bankAccounts.iban, kind: bankAccounts.kind, providerAccountRef: bankAccounts.providerAccountRef })
        .from(bankAccounts)
        .where(scope)
        .for('update');
      if (!current) throw notFound(ACCOUNT_NOT_FOUND);
      if (current.kind === 'paypal' && patch.iban !== undefined) {
        throw new DomainError('BANK_ACCOUNT_KIND_MISMATCH', 'Un conto PayPal non ha l’IBAN.', 'iban');
      }
      if (current.kind === 'bank' && patch.providerAccountRef !== undefined && patch.providerAccountRef !== null) {
        throw new DomainError('BANK_ACCOUNT_KIND_MISMATCH', 'L’identificativo del conto commerciante vale solo per un conto PayPal.', 'providerAccountRef');
      }
      const iban = patch.iban === undefined ? undefined : requireValidIban(patch.iban);
      const ibanChanges = iban !== undefined && iban !== current.iban;
      const refChanges = current.kind === 'paypal' && patch.providerAccountRef !== undefined && patch.providerAccountRef !== current.providerAccountRef;
      if (ibanChanges || refChanges) {
        const [used] = await tx
          .select({ id: bankStatementImports.id })
          .from(bankStatementImports)
          .where(and(eq(bankStatementImports.organizationId, owner.organizationId), eq(bankStatementImports.accountId, id)))
          .limit(1);
        if (used) {
          throw new DomainError(
            'BANK_ACCOUNT_IBAN_LOCKED',
            ibanChanges
              ? 'Il conto ha già estratti caricati: l\'IBAN non si cambia più. Se il conto è un altro, registralo come conto nuovo.'
              : 'Il conto ha già caricamenti: l’identificativo del conto commerciante non si cambia più.',
            ibanChanges ? 'iban' : 'providerAccountRef',
          );
        }
      }
      await tx
        .update(bankAccounts)
        .set({
          ...(patch.name === undefined ? {} : { name: patch.name }),
          ...(patch.active === undefined ? {} : { active: patch.active }),
          ...(ibanChanges ? { iban } : {}),
          ...(refChanges ? { providerAccountRef: patch.providerAccountRef ?? null } : {}),
          updatedAt: this.clock.now().toISOString(),
        })
        .where(scope);
    });
    return this.get(owner, id);
  }
}
