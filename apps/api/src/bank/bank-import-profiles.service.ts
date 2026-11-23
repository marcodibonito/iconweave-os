import { Inject, Injectable } from '@nestjs/common';
import {
  BANK_FILE_FORMATS,
  type BankFileFormat,
  type BankImportProfileConfig,
  bankImportProfileConfigSchema,
  type BankImportProfilePut,
  type BankImportProfileResponse,
  type BankImportProfilesResponse,
} from '@iconweave/contracts';
import { and, desc, eq, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, isUuid, iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { bankAccounts, bankImportProfiles } = schema;

const ACCOUNT_NOT_FOUND = 'Conto non trovato.';

export type BankImportProfileRow = typeof bankImportProfiles.$inferSelect;

/** Chiave del lock consultivo dei profili di un conto e formato (la stessa del trigger della migrazione 0050). */
export const bankImportProfileLockKey = (organizationId: string, accountId: string, format: BankFileFormat) =>
  `iconweave:bank-import-profile:${organizationId}:${accountId}:${format}`;

/** Configurazione salvata: già validata alla scrittura; una forma diversa è un difetto (errore, non un dato parziale). */
export function toBankImportProfileResponse(row: BankImportProfileRow): BankImportProfileResponse {
  return {
    id: row.id,
    accountId: row.accountId,
    format: row.format as BankFileFormat,
    version: row.version,
    config: bankImportProfileConfigSchema.parse(row.config),
    createdAt: iso(row.createdAt),
  };
}

/** Ultima versione del profilo del conto per il formato, o null. */
export async function readLatestProfile(
  executor: Executor,
  organizationId: string,
  accountId: string,
  format: BankFileFormat,
): Promise<{ id: string; version: number; config: BankImportProfileConfig } | null> {
  const [row] = await executor
    .select()
    .from(bankImportProfiles)
    .where(and(eq(bankImportProfiles.organizationId, organizationId), eq(bankImportProfiles.accountId, accountId), eq(bankImportProfiles.format, format)))
    .orderBy(desc(bankImportProfiles.version))
    .limit(1);
  if (!row) return null;
  return { id: row.id, version: row.version, config: bankImportProfileConfigSchema.parse(row.config) };
}

/**
 * Profili di lettura degli estratti CSV ed Excel (puntata 56): uno per conto e formato, a versioni in sola aggiunta
 * (anche nel database, migrazione 0050). Una versione nuova si scrive con il compare-and-set sull'ultima vista.
 */
@Injectable()
export class BankImportProfilesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async requireAccount(executor: Executor, organizationId: string, accountId: string): Promise<void> {
    if (!isUuid(accountId)) throw notFound(ACCOUNT_NOT_FOUND);
    const [row] = await executor
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.organizationId, organizationId), eq(bankAccounts.id, accountId)));
    if (!row) throw notFound(ACCOUNT_NOT_FOUND);
  }

  async list(owner: OwnerContext, accountId: string): Promise<BankImportProfilesResponse> {
    await this.requireAccount(this.db, owner.organizationId, accountId);
    const rows = await this.db
      .select()
      .from(bankImportProfiles)
      .where(and(eq(bankImportProfiles.organizationId, owner.organizationId), eq(bankImportProfiles.accountId, accountId)))
      .orderBy(desc(bankImportProfiles.version));
    const profiles = Object.fromEntries(
      BANK_FILE_FORMATS.map((format) => {
        const history = rows.filter((row) => row.format === format).map(toBankImportProfileResponse);
        return [format, { current: history[0] ?? null, version: history[0]?.version ?? 0, history }];
      }),
    ) as BankImportProfilesResponse['profiles'];
    return { accountId, profiles };
  }

  /** Versione nuova: `expectedVersion` è l'ultima vista (0 se non c'era); diversa ⇒ 409. Formato del percorso e della configurazione uguali. */
  async save(owner: OwnerContext, accountId: string, format: BankFileFormat, input: BankImportProfilePut): Promise<BankImportProfileResponse> {
    if (input.config.format !== format) {
      throw new DomainError('DATA_INVALID', `Il profilo è per il formato ${input.config.format}, l'indirizzo per ${format}.`, 'config.format');
    }
    const org = owner.organizationId;
    const row = await this.db.transaction(async (tx) => {
      await this.requireAccount(tx, org, accountId);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bankImportProfileLockKey(org, accountId, format)}, 0))`);
      const latest = await readLatestProfile(tx, org, accountId, format);
      const current = latest?.version ?? 0;
      if (current !== input.expectedVersion) {
        throw new DomainError(
          'BANK_PROFILE_VERSION_CONFLICT',
          `Il profilo è cambiato nel frattempo (versione ${current}, attesa ${input.expectedVersion}): ricarica la pagina.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: current },
        );
      }
      const [inserted] = await tx
        .insert(bankImportProfiles)
        .values({
          organizationId: org,
          accountId,
          format,
          version: current + 1,
          config: input.config,
          createdBy: owner.userId,
          createdAt: this.clock.now().toISOString(),
        })
        .returning();
      if (!inserted) throw new Error('Inserimento del profilo senza risultato');
      return inserted;
    });
    return toBankImportProfileResponse(row);
  }
}
