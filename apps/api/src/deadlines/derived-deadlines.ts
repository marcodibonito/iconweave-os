import type { DeadlineKind } from '@iconweave/contracts';
import { and, eq, ne, or, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import type { Executor } from '../common/persistence.js';
import type { DeadlineTarget } from './rules.js';

const { deadlines } = schema;

// Scrittura delle scadenze generate dai record. Si chiama dentro la transazione che scrive il record, con il record
// già bloccato (`for update`): così due richieste sullo stesso record non generano scadenze in parallelo.

/** Tabelle da cui oggi l'API genera scadenze. */
export type DerivedOriginTable = 'contracts' | 'subscriptions' | 'tax_payments';

export interface DerivedOrigin {
  kind: DeadlineKind;
  table: DerivedOriginTable;
  id: string;
}

const ofOrigin = (owner: OwnerContext, origin: DerivedOrigin) =>
  and(
    eq(deadlines.organizationId, owner.organizationId),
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
 */
export async function syncDerivedDeadline(
  executor: Executor,
  owner: OwnerContext,
  origin: DerivedOrigin,
  target: DeadlineTarget | null,
  now: string,
): Promise<void> {
  await executor
    .update(deadlines)
    .set({ status: 'cancelled', updatedAt: now })
    .where(
      and(ofOrigin(owner, origin), eq(deadlines.status, 'open'), target ? ne(deadlines.dueOn, target.dueOn) : undefined),
    );
  if (!target) return;
  await executor
    .insert(deadlines)
    .values({
      organizationId: owner.organizationId,
      kind: origin.kind,
      title: target.title,
      dueOn: target.dueOn,
      originTable: origin.table,
      originId: origin.id,
      ownerUserId: owner.userId,
      noticeDays: target.noticeDays,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: [deadlines.organizationId, deadlines.kind, deadlines.originTable, deadlines.originId, deadlines.dueOn],
      where: sql`origin_id is not null and status <> 'cancelled'`,
    });
  await executor
    .update(deadlines)
    .set({ title: target.title, noticeDays: target.noticeDays, updatedAt: now })
    .where(
      and(
        ofOrigin(owner, origin),
        eq(deadlines.status, 'open'),
        eq(deadlines.dueOn, target.dueOn),
        or(ne(deadlines.title, target.title), ne(deadlines.noticeDays, target.noticeDays)),
      ),
    );
}

/**
 * Chiude con l'evidenza le scadenze aperte del record (solo quella alla data `dueOn`, se indicata).
 * Resta scritto chi le ha chiuse e quando.
 */
export async function closeDerivedDeadlines(
  executor: Executor,
  owner: OwnerContext,
  origin: DerivedOrigin,
  evidence: string,
  now: string,
  dueOn?: string,
): Promise<void> {
  await executor
    .update(deadlines)
    .set({ status: 'closed', closedAt: now, closedBy: owner.userId, closureEvidence: evidence, updatedAt: now })
    .where(and(ofOrigin(owner, origin), eq(deadlines.status, 'open'), dueOn ? eq(deadlines.dueOn, dueOn) : undefined));
}
