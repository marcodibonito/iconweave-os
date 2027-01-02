import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './generated/schema.js';

export { schema };
// Operatori di Drizzle riesportati: API e worker usano la stessa versione del pacchetto database.
export { and, asc, count, countDistinct, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, max, ne, or, sql, type SQL } from 'drizzle-orm';
export type { AnyPgColumn } from 'drizzle-orm/pg-core';
export * from './agent-cost.js';
export * from './agent-report-schedules.js';
export * from './agent-reports.js';
export * from './agent-report-spending.js';
export * from './report-schedule-notices.js';
export * from './connection-health.js';
export * from './scheduled-reads.js';
export * from './approval-queue.js';
export * from './briefing-facts.js';
export * from './evening-report-facts.js';
export * from './cfo-commentary-facts.js';
export * from './calendar-runs.js';
export * from './ceo-claims.js';
export * from './commission-summary.js';
export * from './commissions.js';
export * from './database-failure.js';
export * from './delegations.js';
export * from './derived-deadlines.js';
export * from './domain-events.js';
export * from './finance-composition.js';
export * from './finance-dashboard.js';
export * from './gate-decisions.js';
export * from './gate-facts.js';
export * from './go-no-go.js';
export * from './import-runs.js';
export * from './initiative-journal.js';
export * from './initiatives.js';
export * from './internal-cost.js';
export * from './lead-qualification-facts.js';
export * from './mail-runs.js';
export * from './mail-triage.js';
export * from './migrations.js';
export * from './model-budget.js';
export * from './agent-budget.js';
export * from './agent-overview.js';
export * from './model-calls.js';
export * from './model-comparisons.js';
export * from './notifications.js';
export * from './offer-draft-facts.js';
export * from './offer-estimate-facts.js';
export * from './offer-review-facts.js';
export * from './offer-assessment-facts.js';
export * from './opportunity-margin.js';
export * from './opportunity-outcome.js';
export * from './outbound-emails.js';
export * from './outbound-recipients.js';
export * from './payment-matches.js';
export * from './payment-match-proposals.js';
export * from './bank-coverage.js';
export * from './fic-payments.js';
export * from './fic-contacts.js';
export * from './expenses.js';
export * from './expense-groups.js';
export * from './internal-transfers.js';
export * from './management-accounts.js';
export * from './system-report-facts.js';
export * from './weekly-review-facts.js';
export * from './initiative-dossier-facts.js';
export * from './agent-tasks.js';
export * from './agent-subtasks.js';
export * from './agent-task-actions.js';
export * from './agent-task-closure.js';
export * from './agent-task-conversation.js';
export * from './agent-task-facts.js';
export * from './agent-task-failures.js';
export * from './agent-task-heartbeat.js';
export * from './agent-task-notices.js';
export * from './agent-task-questions.js';
export * from './initiative-review-facts.js';
export * from './logical-actions.js';
export * from './task-planning.js';
export * from './backups.js';
export * from './retention.js';
export * from './test-databases.js';
export * from './worker-instances.js';
export * from './interrupted-work.js';
export * from './worker-status.js';
export { seedOwner, SYSTEM_AGENTS, type OwnerSeed, type OwnerSeedResult } from './seed.js';

export interface DatabaseOptions {
  max?: number;
  /** Secondi massimi per aprire una connessione (predefinito del driver: 30). */
  connectTimeoutSeconds?: number;
  /**
   * Attesa (secondi) prima del tentativo di connessione numero `retries` dopo un errore; nel frattempo il driver
   * respinge subito le query. Predefinito del driver: cresce fino a 20 s.
   */
  backoff?: (retries: number) => number;
}

/** Apre una connessione al database con lo schema tipizzato. Chi la apre la chiude con `close()`. */
export function createDatabase(url: string, options: DatabaseOptions = {}) {
  const client = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => undefined,
    ...(options.connectTimeoutSeconds === undefined ? {} : { connect_timeout: options.connectTimeoutSeconds }),
    ...(options.backoff === undefined ? {} : { backoff: options.backoff }),
  });
  return {
    db: drizzle(client, { schema }),
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>['db'];
export * from './proposal-versions.js';
export * from './commercial-chains.js';
