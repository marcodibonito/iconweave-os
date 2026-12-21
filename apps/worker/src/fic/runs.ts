import type { ImportCounts, ImportOutcomeCode, ImportWarning } from '@iconweave/contracts';
import { and, type Database, eq, schema } from '@iconweave/database';

// Registro delle importazioni dal lato del worker: presa in carico, avanzamento, chiusura. Le transizioni ammesse le
// controlla il database (trigger `import_runs_transition`); qui si scrive solo ciò che il worker sa.

const { importRuns } = schema;

export type ImportRunRow = typeof importRuns.$inferSelect;

export const emptyCounts = (): ImportCounts => ({
  documentsRead: 0,
  documentsCreated: 0,
  documentsUpdated: 0,
  documentsUnchanged: 0,
  documentsSkipped: 0,
  documentsMissing: 0,
  paymentsRemoved: 0,
  entitiesCreated: 0,
  deadlinesCreated: 0,
  deadlinesClosed: 0,
  deadlinesCancelled: 0,
  emailsFilled: 0,
});

/** Avvisi tenuti per esteso; oltre, solo contati (`WARNINGS_TRUNCATED`). */
export const MAX_WARNINGS = 200;

export class WarningList {
  readonly items: ImportWarning[] = [];
  private dropped = 0;

  add(...warnings: ImportWarning[]): void {
    for (const warning of warnings) {
      if (this.items.length < MAX_WARNINGS) this.items.push(warning);
      else this.dropped++;
    }
  }

  toJson(): ImportWarning[] {
    if (this.dropped === 0) return this.items;
    return [
      ...this.items,
      { code: 'WARNINGS_TRUNCATED', message: `Altri ${this.dropped} avvisi non riportati.`, documentRef: null },
    ];
  }
}

/** Errore di PostgreSQL, anche dentro l'errore di Drizzle (`cause`). */
export function postgresCode(error: unknown): { code: string; constraint: string | null } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const candidate = current as { code?: unknown; constraint_name?: unknown };
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return { code: candidate.code, constraint: typeof candidate.constraint_name === 'string' ? candidate.constraint_name : null };
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export const ofRun = (organizationId: string, runId: string) =>
  and(eq(importRuns.organizationId, organizationId), eq(importRuns.id, runId));

/** Chiude un'esecuzione ancora accodata (senza lettura): non configurata, finestra non valida, già in corso, … */
export async function closeQueued(
  db: Database,
  organizationId: string,
  runId: string,
  status: 'failed' | 'skipped',
  outcome: ImportOutcomeCode,
  message: string,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(importRuns)
    .set({ status, outcomeCode: outcome, message, finishedAt: now })
    .where(and(ofRun(organizationId, runId), eq(importRuns.status, 'queued')))
    .returning({ id: importRuns.id });
  return rows.length > 0;
}
