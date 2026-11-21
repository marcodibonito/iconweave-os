import { and, type Database, eq, schema } from '@iconweave/database';
import { presentApprovalEarly } from '../approvals.js';

/**
 * Per le prove che non riguardano il tetto giornaliero delle decisioni e creano più di cinque richieste nello stesso
 * giorno: se la richiesta è in coda, il proprietario (il primo utente dell'azienda) la «guarda adesso», come dalla
 * dashboard. La presentazione non consuma il tetto e non cambia la versione: la decisione si prende come prima. Mai in
 * produzione.
 */
export async function presentIfQueuedForTests(db: Database, approvalId: string, now: Date = new Date()): Promise<void> {
  const [row] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
  if (!row || row.presentedAt !== null || row.status !== 'PENDING') return;
  const [owner] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.organizationId, row.organizationId)))
    .limit(1);
  if (!owner) throw new Error('Nessun utente nell\'azienda della richiesta');
  // mai prima della nascita della richiesta (il database lo vieta): con un orologio finto nel futuro vale la sua ora
  const requestedAt = new Date(row.requestedAt);
  const at = now.getTime() < requestedAt.getTime() ? requestedAt : now;
  await presentApprovalEarly(db, { organizationId: row.organizationId, userId: owner.id, approvalId, expectedVersion: row.version, now: at });
}
