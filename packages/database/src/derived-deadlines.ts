import { and, eq, ne, or, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { deadlines } from './generated/schema.js';

// Scrittura delle scadenze generate dai record, condivisa da API (contratti, abbonamenti, F24) e worker (rate delle
// fatture importate). Si chiama dentro la transazione che scrive il record, con il record già bloccato (`for update`):
// così due scritture sullo stesso record non generano scadenze in parallelo. Le regole (quale scadenza, a che data)
// sono codice puro in `@iconweave/core`; qui c'è solo come allinearle in modo ripetibile.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
export type DeadlineExecutor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

/** Tipi di scadenza generati dai record (gli stessi del vincolo su `deadlines.kind`, tranne `manual`). */
export type DerivedDeadlineKind =
  | 'contract_renewal'
  | 'subscription_renewal'
  | 'invoice_collection'
  | 'supplier_payment'
  | 'commission_payment'
  | 'f24'
  | 'tax';

/** Tabelle da cui oggi nascono scadenze. */
export type DerivedOriginTable = 'contracts' | 'subscriptions' | 'tax_payments' | 'invoice_payments';

export interface DerivedOrigin {
  kind: DerivedDeadlineKind;
  table: DerivedOriginTable;
  id: string;
}

/**
 * Chi scrive: l'azienda e l'utente. Per `syncDerivedDeadline` l'utente è il responsabile delle scadenze create; per
 * `closeDerivedDeadlines` è chi chiude (`null` = chiusura di sistema, per esempio una rata pagata in Fatture in Cloud).
 */
export interface DeadlineActor {
  organizationId: string;
  userId: string | null;
}

/** Scadenza da avere aperta per il record: data, preavviso e titolo. */
export interface DerivedDeadlineTarget {
  dueOn: string;
  noticeDays: number;
  title: string;
}

const ofOrigin = (actor: DeadlineActor, origin: DerivedOrigin) =>
  and(
    eq(deadlines.organizationId, actor.organizationId),
    eq(deadlines.kind, origin.kind),
    eq(deadlines.originTable, origin.table),
    eq(deadlines.originId, origin.id),
  );

/**
 * Allinea le scadenze aperte del record alla regola (`target`), in modo ripetibile:
 * - le aperte con una data diversa si annullano (restano come storico);
 * - quella alla data giusta si crea se manca; se esiste già (aperta o chiusa) non si duplica: lo garantisce
 *   l'indice `deadlines_origin_uq`, che non conta le annullate;
 * - se è aperta, titolo e preavviso seguono il record.
 * `target = null` ⇒ il record, nel suo stato, non ha scadenze aperte: si annullano tutte.
 * Restituisce quante scadenze ha creato e annullato.
 */
export async function syncDerivedDeadline(
  executor: DeadlineExecutor,
  actor: DeadlineActor,
  origin: DerivedOrigin,
  target: DerivedDeadlineTarget | null,
  now: string,
): Promise<{ created: number; cancelled: number }> {
  const cancelled = await executor
    .update(deadlines)
    .set({ status: 'cancelled', updatedAt: now })
    .where(
      and(ofOrigin(actor, origin), eq(deadlines.status, 'open'), target ? ne(deadlines.dueOn, target.dueOn) : undefined),
    )
    .returning({ id: deadlines.id });
  if (!target) return { created: 0, cancelled: cancelled.length };
  const created = await executor
    .insert(deadlines)
    .values({
      organizationId: actor.organizationId,
      kind: origin.kind,
      title: target.title,
      dueOn: target.dueOn,
      originTable: origin.table,
      originId: origin.id,
      ownerUserId: actor.userId,
      noticeDays: target.noticeDays,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: [deadlines.organizationId, deadlines.kind, deadlines.originTable, deadlines.originId, deadlines.dueOn],
      where: sql`origin_id is not null and status <> 'cancelled'`,
    })
    .returning({ id: deadlines.id });
  await executor
    .update(deadlines)
    .set({ title: target.title, noticeDays: target.noticeDays, updatedAt: now })
    .where(
      and(
        ofOrigin(actor, origin),
        eq(deadlines.status, 'open'),
        eq(deadlines.dueOn, target.dueOn),
        or(ne(deadlines.title, target.title), ne(deadlines.noticeDays, target.noticeDays)),
      ),
    );
  return { created: created.length, cancelled: cancelled.length };
}

/**
 * Chiude con l'evidenza le scadenze aperte del record (solo quella alla data `dueOn`, se indicata).
 * Resta scritto chi le ha chiuse (`actor.userId`, null per una chiusura di sistema) e quando. Restituisce quante.
 */
export async function closeDerivedDeadlines(
  executor: DeadlineExecutor,
  actor: DeadlineActor,
  origin: DerivedOrigin,
  evidence: string,
  now: string,
  dueOn?: string,
): Promise<number> {
  const closed = await executor
    .update(deadlines)
    .set({ status: 'closed', closedAt: now, closedBy: actor.userId, closureEvidence: evidence, updatedAt: now })
    .where(and(ofOrigin(actor, origin), eq(deadlines.status, 'open'), dueOn ? eq(deadlines.dueOn, dueOn) : undefined))
    .returning({ id: deadlines.id });
  return closed.length;
}
