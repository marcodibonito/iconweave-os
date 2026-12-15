import { isTestCleanupCandidate, testDatabaseKind, type TestDatabaseKind } from '@iconweave/core';
import postgres from 'postgres';
import { summarizeDatabaseFailure } from './database-failure.js';

// Lettura e cancellazione dei database usa e getta rimasti sul server (puntata 77, `pnpm db:test-cleanup`). Solo dal
// database di servizio: nessuna scrittura in un database esistente, nessuna migrazione. La regola del nome è quella pura
// di core (`isTestCleanupCandidate`), ricontrollata subito prima di ogni cancellazione. La cancellazione è un
// `drop database` SENZA `force`: un database in uso fallisce e resta.

export interface TestDatabaseInfo {
  name: string;
  kind: TestDatabaseKind;
  /** Byte da `pg_database_size`; null se il server non la dà (permesso mancante o database sparito nel frattempo). */
  sizeBytes: number | null;
  /** Connessioni aperte da `pg_stat_activity`, esclusa quella del comando. */
  connections: number;
}

export interface TestDatabaseListing {
  /** Database a cui il comando è collegato: mai candidato. */
  connectedDatabase: string;
  /** Solo i candidati, in ordine di nome. */
  databases: TestDatabaseInfo[];
}

export type TestDatabaseDropOutcome =
  | { status: 'dropped' }
  /** Il database ha connessioni aperte (controllo prima della cancellazione o SQLSTATE 55006): resta. */
  | { status: 'in_use'; connections: number | null }
  /** Già sparito (SQLSTATE 3D000). */
  | { status: 'missing' }
  /** Il nome non passa la regola: nessuna istruzione inviata. */
  | { status: 'refused' }
  /** Altro errore: solo il codice, mai il messaggio. */
  | { status: 'failed'; code: string };

export interface TestDatabaseServer {
  list(): Promise<TestDatabaseListing>;
  drop(name: string): Promise<TestDatabaseDropOutcome>;
  close(): Promise<void>;
}

/** SQLSTATE dell'errore: quello del driver (`PostgresError.code`) o della catena; mai il messaggio. */
const sqlstateOf = (error: unknown): string | null => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  return summarizeDatabaseFailure(error)?.sqlstate ?? null;
};

/** Collegamento al database di servizio (l'indirizzo lo controlla prima `checkTestCleanupUrl`). Una sola connessione. */
export function openTestDatabaseServer(serviceUrl: string): TestDatabaseServer {
  const sql = postgres(serviceUrl, { max: 1, onnotice: () => undefined, connect_timeout: 5 });

  const currentDatabase = async (): Promise<string> => {
    const [row] = await sql<{ name: string }[]>`select current_database() as name`;
    return row?.name ?? '';
  };

  const connectionsOf = async (name: string): Promise<number | null> => {
    const [row] = await sql<{ connections: number }[]>`
      select count(*)::int as connections
      from pg_stat_activity a
      join pg_database d on d.oid = a.datid
      where d.datname = ${name} and a.pid <> pg_backend_pid()`;
    return row?.connections ?? null;
  };

  return {
    async list() {
      const connectedDatabase = await currentDatabase();
      const rows = await sql<{ name: string; connections: number }[]>`
        select d.datname as name,
               (select count(*)::int from pg_stat_activity a where a.datid = d.oid and a.pid <> pg_backend_pid()) as connections
        from pg_database d
        order by d.datname collate "C"`;
      const databases: TestDatabaseInfo[] = [];
      for (const row of rows) {
        const kind = testDatabaseKind(row.name);
        // I modelli di sistema (`template0`, `template1`) non hanno mai un nome dei nostri; tra i nostri solo il modello
        // delle prove (`iw_tpl_…`, puntata 90) è segnato come modello, e si elenca anche così.
        if (kind === null || !isTestCleanupCandidate(row.name, connectedDatabase)) continue;
        let sizeBytes: number | null = null;
        try {
          const [size] = await sql<{ bytes: string | null }[]>`select pg_database_size(${row.name}::name)::text as bytes`;
          sizeBytes = size?.bytes == null ? null : Number(size.bytes);
        } catch {
          // Permesso mancante o database sparito: la dimensione resta non nota, nessuna decisione dipende da essa.
          sizeBytes = null;
        }
        databases.push({ name: row.name, kind, sizeBytes, connections: row.connections });
      }
      return { connectedDatabase, databases };
    },

    async drop(name) {
      // Doppia guardia: la regola del nome subito prima dell'istruzione, e mai il database del collegamento.
      if (!isTestCleanupCandidate(name, await currentDatabase())) return { status: 'refused' };
      const connections = await connectionsOf(name);
      if (connections !== null && connections > 0) return { status: 'in_use', connections };
      // Un database segnato come modello non si cancella: per il modello delle prove (`iw_tpl_…`, puntata 90) il segno
      // si toglie qui, solo dopo la conferma e il ricontrollo del nome. Se la cancellazione poi non riesce, il segno si
      // rimette; un modello rimasto senza segno non si copia mai (le prove lo rifanno).
      let unmarked = false;
      if (testDatabaseKind(name) === 'test_template') {
        const [row] = await sql<{ template: boolean }[]>`select datistemplate as template from pg_database where datname = ${name}`;
        if (!row) return { status: 'missing' };
        if (row.template) {
          try {
            await sql`alter database ${sql.identifier(name)} with is_template false`;
            unmarked = true;
          } catch (error) {
            const code = sqlstateOf(error);
            if (code === '3D000') return { status: 'missing' };
            return { status: 'failed', code: code ?? (error instanceof Error ? error.name : 'errore') };
          }
        }
      }
      try {
        await sql`drop database ${sql.identifier(name)}`;
        return { status: 'dropped' };
      } catch (error) {
        if (unmarked) await sql`alter database ${sql.identifier(name)} with is_template true`.catch(() => undefined);
        const code = sqlstateOf(error);
        if (code === '55006') return { status: 'in_use', connections: null };
        if (code === '3D000') return { status: 'missing' };
        return { status: 'failed', code: code ?? (error instanceof Error ? error.name : 'errore') };
      }
    },

    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}
