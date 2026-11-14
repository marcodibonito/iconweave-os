import type { MailOutcomeCode, MailRunCounts, MailWarning } from '@iconweave/contracts';
import { and, type Database, eq, schema } from '@iconweave/database';

// Registro delle letture della posta dal lato del worker. Le transizioni ammesse le controlla il database
// (trigger `mail_runs_transition`).

const { mailRuns } = schema;

export type MailRunRow = typeof mailRuns.$inferSelect;

export const emptyMailCounts = (): MailRunCounts => ({
  messagesRead: 0,
  messagesIgnored: 0,
  messagesAlreadySeen: 0,
  candidatesCreated: 0,
  attachmentsRead: 0,
  draftsCreated: 0,
  draftsIncomplete: 0,
});

export const MAX_MAIL_WARNINGS = 200;

export class MailWarningList {
  readonly items: MailWarning[] = [];
  private dropped = 0;

  add(...warnings: MailWarning[]): void {
    for (const warning of warnings) {
      if (this.items.length < MAX_MAIL_WARNINGS) this.items.push(warning);
      else this.dropped++;
    }
  }

  /** Avviso riassuntivo (uno per lettura, come i conteggi per motivo): in testa e fuori dal tetto, mai troncato. */
  private summary: MailWarning | null = null;

  setSummary(warning: MailWarning | null): void {
    this.summary = warning;
  }

  toJson(): MailWarning[] {
    const items = this.summary ? [this.summary, ...this.items] : this.items;
    if (this.dropped === 0) return items;
    return [...items, { code: 'WARNINGS_TRUNCATED', message: `Altri ${this.dropped} avvisi non riportati.`, messageRef: null }];
  }
}

export const ofMailRun = (organizationId: string, runId: string) =>
  and(eq(mailRuns.organizationId, organizationId), eq(mailRuns.id, runId));

/** Rimando a un messaggio negli avvisi: identificativo di Gmail, mai indirizzi o testo. */
export const messageRef = (messageId: string) => `gmail:${messageId}`;

/** Chiude una lettura ancora accodata (senza lettura): finestra non valida, già in corso, … */
export async function closeQueuedMailRun(
  db: Database,
  organizationId: string,
  runId: string,
  status: 'failed' | 'skipped',
  outcome: MailOutcomeCode,
  message: string,
  now: string,
): Promise<boolean> {
  const rows = await db
    .update(mailRuns)
    .set({ status, outcomeCode: outcome, message, finishedAt: now })
    .where(and(ofMailRun(organizationId, runId), eq(mailRuns.status, 'queued')))
    .returning({ id: mailRuns.id });
  return rows.length > 0;
}
