import { type JsonObject, romeDate } from '@iconweave/core';
import { and, asc, type Database, eq, isNull, lte, schema, sql } from '@iconweave/database';
import {
  type ActionRequest,
  type ApprovalSnapshot,
  type ApprovalStatus,
  approvalExpiresAt,
  approvalTimeExpired,
  decidePresentation,
  decisionClassOf,
  type GovernorDecision,
  isApprovalStatus,
} from '@iconweave/governor';
import {
  dailyDecisionCap,
  lockPresentation,
  presentationAtCreation,
  presentedOutsideCapOn,
  presentedWithinCapOn,
} from './approval-presentation.js';
import { GovernanceError } from './errors.js';
import { type AuditInsert, type Executor, isUuid, type Transaction, writeAudit } from './store.js';

// Motore delle approvazioni, parte che tocca il database: richiesta (dal Tool Gateway), decisione e revoca (dal
// proprietario), scadenza (dal worker), ricostruzione dell'azione approvata. Le regole sul consenso stanno nel
// Governor (`checkApproval`); qui si applicano i passaggi di stato con il lock della riga e l'audit nella stessa
// transazione. Nessun percorso da agente, payload o worker porta a APPROVED: solo `decideApproval`, che richiede
// l'utente proprietario dell'azienda.

const { approvals, agents, externalActionLedger: ledger } = schema;

export type ApprovalRow = typeof approvals.$inferSelect;

/** Il consenso con la chiave del suo agente e la riga di ledger che l'ha consumato (se c'è). */
export interface LoadedApproval {
  row: ApprovalRow;
  agentKey: string;
  ledgerId: string | null;
}

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Consenso dell'azienda per identificativo, facoltativamente bloccato (`for update`) fino alla fine della transazione. */
export async function loadApproval(
  db: Executor,
  organizationId: string,
  approvalId: unknown,
  options: { lock?: boolean } = {},
): Promise<LoadedApproval | null> {
  if (!isUuid(organizationId) || !isUuid(approvalId)) return null;
  const where = and(eq(approvals.organizationId, organizationId), eq(approvals.id, approvalId));
  const query = db.select().from(approvals).where(where).limit(1);
  const [row] = options.lock ? await query.for('update') : await query;
  if (!row) return null;
  const [agent] = await db
    .select({ key: agents.key })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.id, row.agentId)))
    .limit(1);
  const [linked] = await db
    .select({ id: ledger.id })
    .from(ledger)
    .where(and(eq(ledger.organizationId, organizationId), eq(ledger.approvalId, row.id)))
    .limit(1);
  return { row, agentKey: agent?.key ?? '', ledgerId: linked?.id ?? null };
}

const statusOf = (value: string): ApprovalStatus => {
  if (!isApprovalStatus(value)) throw new Error(`Stato del consenso sconosciuto: ${value}`);
  return value;
};

/** Il consenso come lo legge il Governor. */
export function toApprovalSnapshot(loaded: LoadedApproval): ApprovalSnapshot {
  const { row } = loaded;
  return {
    id: row.id,
    organizationId: row.organizationId,
    logicalActionId: row.logicalActionId,
    agentKey: loaded.agentKey,
    operationType: row.operationType,
    payloadHash: row.payloadHash,
    riskLevel: row.riskLevel as ApprovalSnapshot['riskLevel'],
    status: statusOf(row.status),
    expiresAt: iso(row.expiresAt),
    consumedLedgerId: row.status === 'CONSUMED' ? loaded.ledgerId : null,
  };
}

/**
 * L'azione approvata ricostruita dalla richiesta salvata (mai da un input esterno), con il consenso indicato.
 * Null se il consenso non esiste nell'azienda.
 */
export async function approvedActionRequest(db: Executor, organizationId: string, approvalId: string): Promise<ActionRequest | null> {
  const loaded = await loadApproval(db, organizationId, approvalId);
  if (!loaded) return null;
  const { row } = loaded;
  return {
    organizationId: row.organizationId,
    agentKey: loaded.agentKey,
    logicalActionId: row.logicalActionId,
    operationType: row.operationType,
    payload: row.payload as JsonObject,
    maxCostCents: row.maxCostCents,
    taskId: row.taskId,
    approvalId: row.id,
  };
}

/** Riga d'audit di un passaggio del consenso. */
export function approvalAudit(
  row: ApprovalRow,
  kind:
    | 'approval_requested'
    | 'approval_approved'
    | 'approval_rejected'
    | 'approval_revoked'
    | 'approval_consumed'
    | 'approval_expired'
    | 'approval_requeued'
    | 'approval_presented',
  actor: { kind: 'owner'; userId: string } | { kind: 'agent'; agentKey: string } | { kind: 'system' },
  reason: string,
  details: JsonObject = {},
  ledgerId: string | null = null,
): AuditInsert {
  return {
    organizationId: row.organizationId,
    kind,
    actorKind: actor.kind,
    actorUserId: actor.kind === 'owner' ? actor.userId : null,
    agentKey: actor.kind === 'agent' ? actor.agentKey : null,
    operationType: row.operationType,
    riskLevel: row.riskLevel,
    payloadHash: row.payloadHash,
    policyVersion: row.policyVersion,
    logicalActionId: row.logicalActionId,
    ledgerId,
    approvalId: row.id,
    reason,
    details: { status: row.status, version: row.version, ...details },
  };
}

export type ApprovalRequestOutcome =
  | { kind: 'created' | 'found'; row: ApprovalRow }
  /** Stessa azione logica con un contenuto diverso (o già nel ledger): nessuna richiesta nuova né aggiornata. */
  | { kind: 'conflict'; row: ApprovalRow | null; ledgerId: string | null };

/**
 * Crea (o ritrova) la richiesta di consenso di un'azione per cui il Governor ha risposto REQUIRE_APPROVAL, nella
 * transazione del Gateway. Una richiesta per azione logica: stessa azione con lo stesso contenuto (chiave di
 * idempotenza e agente) ⇒ la stessa richiesta, in qualunque stato; contenuto diverso ⇒ conflitto, mai un aggiornamento.
 */
export async function requestApproval(
  tx: Transaction,
  input: { organizationId: string; action: ActionRequest; decision: GovernorDecision; agentId: string; now: Date },
): Promise<ApprovalRequestOutcome> {
  const { organizationId, action, decision } = input;
  if (decision.outcome !== 'REQUIRE_APPROVAL' || decision.level !== 'L2') throw new Error('Richiesta di consenso senza REQUIRE_APPROVAL L2');
  if (!decision.idempotencyKey || !decision.payloadHash || !decision.provider || !decision.operationType) {
    throw new Error('Richiesta di consenso senza chiave, hash o fornitore');
  }
  const same = (row: ApprovalRow) => row.idempotencyKey === decision.idempotencyKey && row.agentId === input.agentId;
  const byLogicalAction = async () =>
    (
      await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.organizationId, organizationId), eq(approvals.logicalActionId, action.logicalActionId)))
        .limit(1)
    )[0] ?? null;
  const existing = await byLogicalAction();
  if (existing) return same(existing) ? { kind: 'found', row: existing } : { kind: 'conflict', row: existing, ledgerId: null };
  // L'azione logica è già stata prenotata nel ledger (per esempio come L1): un'altra azione, non una nuova richiesta.
  const [booked] = await tx
    .select({ id: ledger.id })
    .from(ledger)
    .where(and(eq(ledger.organizationId, organizationId), eq(ledger.logicalActionId, action.logicalActionId)))
    .limit(1);
  if (booked) return { kind: 'conflict', row: null, ledgerId: booked.id };
  // Tetto giornaliero (regola 6): presentata subito se c'è posto oggi (o se urgente), altrimenti in coda. In coda resta
  // PENDING: non è approvata, non scade e non si decide finché non è presentata.
  const presented = await presentationAtCreation(tx, organizationId, decision.operationType, input.now);
  const [created] = await tx
    .insert(approvals)
    .values({
      organizationId,
      logicalActionId: action.logicalActionId,
      idempotencyKey: decision.idempotencyKey,
      operationType: decision.operationType,
      provider: decision.provider,
      agentId: input.agentId,
      taskId: action.taskId ?? null,
      payload: action.payload,
      payloadHash: decision.payloadHash,
      riskLevel: decision.level,
      policyVersion: decision.policyVersion,
      maxCostCents: action.maxCostCents,
      resource: decision.resource,
      recipients: decision.recipients,
      requestedAt: input.now.toISOString(),
      updatedAt: input.now.toISOString(),
      presentedAt: presented.presentedAt,
      presentation: presented.presentation,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return { kind: 'created', row: created };
  // Richiesta concorrente della stessa azione logica (o della stessa chiave): si rilegge.
  const raced =
    (await byLogicalAction()) ??
    (
      await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.organizationId, organizationId), eq(approvals.idempotencyKey, decision.idempotencyKey)))
        .limit(1)
    )[0];
  if (!raced) throw new Error('Richiesta di consenso non creata e non trovata');
  return same(raced) && raced.logicalActionId === action.logicalActionId
    ? { kind: 'found', row: raced }
    : { kind: 'conflict', row: raced, ledgerId: null };
}

/**
 * Consumo del consenso nella transazione della prenotazione (la riga di ledger con `approval_id` è già inserita):
 * APPROVED → CONSUMED, con l'audit. Errore se il consenso non è più APPROVED (il chiamante tiene il lock della riga).
 */
export async function consumeApproval(tx: Transaction, row: ApprovalRow, ledgerId: string, now: Date): Promise<ApprovalRow> {
  const [consumed] = await tx
    .update(approvals)
    .set({ status: 'CONSUMED', version: row.version + 1, consumedAt: now.toISOString() })
    .where(
      and(
        eq(approvals.organizationId, row.organizationId),
        eq(approvals.id, row.id),
        eq(approvals.status, 'APPROVED'),
        eq(approvals.version, row.version),
      ),
    )
    .returning();
  if (!consumed) throw new Error('Consumo del consenso non riuscito: non è più APPROVED');
  await writeAudit(tx, approvalAudit(consumed, 'approval_consumed', { kind: 'system' }, 'Consenso consumato dalla prenotazione', {}, ledgerId));
  return consumed;
}

// ---------------------------------------------------------------------------------------------------------------
// Decisione, revoca e scadenza
// ---------------------------------------------------------------------------------------------------------------

export interface DecideApprovalInput {
  organizationId: string;
  /** Utente proprietario dell'azienda, dalla sessione della dashboard. */
  userId: string;
  approvalId: string;
  decision: 'approve' | 'reject';
  /** Impronta del payload che il proprietario ha letto. */
  expectedPayloadHash: string;
  /** Versione della richiesta che il proprietario ha letto (compare-and-set). */
  expectedVersion: number;
  reason: string | null;
  now: Date;
}

/** Accodamento del lavoro che fa ripartire l'azione approvata, nella transazione della decisione. */
export type EnqueueApproved = (tx: Transaction, job: { organizationId: string; approvalId: string }) => Promise<void>;

const blank = (value: string | null | undefined) => value === null || value === undefined || value.trim() === '';

async function lockedForOwner(tx: Transaction, organizationId: string, approvalId: string, expectedVersion: number) {
  const loaded = await loadApproval(tx, organizationId, approvalId, { lock: true });
  if (!loaded) throw new GovernanceError('APPROVAL_NOT_FOUND', 'Richiesta di consenso non trovata.');
  if (loaded.row.version !== expectedVersion) {
    throw new GovernanceError(
      'APPROVAL_VERSION_CONFLICT',
      `La richiesta è alla versione ${loaded.row.version}, non ${expectedVersion}: rileggila prima di decidere.`,
    );
  }
  return loaded;
}

/**
 * Decisione del proprietario: PENDING → APPROVED (consenso valido `APPROVAL_TTL_HOURS` ore) oppure PENDING → REJECTED
 * (con motivo). Compare-and-set su impronta e versione; audit nella stessa transazione. Approvare non esegue: accoda
 * il lavoro (`enqueue`) nella stessa transazione, e il worker rifà valutare l'azione al Governor.
 */
export async function decideApproval(db: Database, input: DecideApprovalInput, enqueue: EnqueueApproved): Promise<ApprovalRow> {
  const reason = input.reason?.trim() ?? '';
  if (input.decision === 'reject' && blank(reason)) {
    throw new GovernanceError('APPROVAL_REASON_REQUIRED', 'Il rifiuto richiede un motivo.');
  }
  return db.transaction(async (tx) => {
    const loaded = await lockedForOwner(tx, input.organizationId, input.approvalId, input.expectedVersion);
    const { row } = loaded;
    if (row.payloadHash !== input.expectedPayloadHash.trim().toLowerCase()) {
      throw new GovernanceError('APPROVAL_HASH_MISMATCH', "L'impronta del payload non è quella della richiesta: nessuna decisione.");
    }
    if (row.status === 'PENDING' && row.presentedAt === null) {
      throw new GovernanceError(
        'APPROVAL_NOT_PRESENTED',
        'La richiesta è ancora in coda per il tetto giornaliero: guardala prima («Guarda adesso»), poi decidi.',
      );
    }
    if (row.status !== 'PENDING') {
      throw new GovernanceError('APPROVAL_STATE_CONFLICT', `La richiesta è ${row.status}: si decide solo una richiesta in attesa.`);
    }
    const now = input.now.toISOString();
    const approve = input.decision === 'approve';
    const [updated] = await tx
      .update(approvals)
      .set({
        status: approve ? 'APPROVED' : 'REJECTED',
        version: row.version + 1,
        decidedBy: input.userId,
        decidedAt: now,
        decisionReason: blank(reason) ? null : reason,
        expiresAt: approve ? approvalExpiresAt(input.now).toISOString() : null,
      })
      .where(and(eq(approvals.organizationId, row.organizationId), eq(approvals.id, row.id), eq(approvals.version, row.version)))
      .returning();
    if (!updated) throw new GovernanceError('APPROVAL_VERSION_CONFLICT', 'La richiesta è cambiata nel frattempo: rileggila.');
    await writeAudit(
      tx,
      approvalAudit(
        updated,
        approve ? 'approval_approved' : 'approval_rejected',
        { kind: 'owner', userId: input.userId },
        approve ? (blank(reason) ? 'Consenso dato dal proprietario' : reason) : reason,
        { expiresAt: iso(updated.expiresAt) },
      ),
    );
    if (approve) await enqueue(tx, { organizationId: row.organizationId, approvalId: row.id });
    return updated;
  });
}

/**
 * Revoca di un consenso dato e non ancora usato (APPROVED → REVOKED), con motivo, sulla versione letta. Un consenso
 * già consumato, rifiutato, scaduto (anche solo per il tempo) o in attesa non si revoca.
 */
export async function revokeApproval(
  db: Database,
  input: { organizationId: string; userId: string; approvalId: string; expectedVersion: number; reason: string; now: Date },
): Promise<ApprovalRow> {
  const reason = input.reason.trim();
  if (reason === '') throw new GovernanceError('APPROVAL_REASON_REQUIRED', 'La revoca richiede un motivo.');
  return db.transaction(async (tx) => {
    const { row } = await lockedForOwner(tx, input.organizationId, input.approvalId, input.expectedVersion);
    if (row.status !== 'APPROVED') {
      throw new GovernanceError('APPROVAL_STATE_CONFLICT', `Il consenso è ${row.status}: si revoca solo un consenso dato e non ancora usato.`);
    }
    if (approvalTimeExpired({ expiresAt: iso(row.expiresAt) }, input.now)) {
      throw new GovernanceError('APPROVAL_STATE_CONFLICT', 'Il consenso è già oltre la scadenza: non autorizza più nulla.');
    }
    const [updated] = await tx
      .update(approvals)
      .set({ status: 'REVOKED', version: row.version + 1, revokedBy: input.userId, revokedAt: input.now.toISOString(), revocationReason: reason })
      .where(and(eq(approvals.organizationId, row.organizationId), eq(approvals.id, row.id), eq(approvals.version, row.version)))
      .returning();
    if (!updated) throw new GovernanceError('APPROVAL_VERSION_CONFLICT', 'Il consenso è cambiato nel frattempo: rileggilo.');
    await writeAudit(tx, approvalAudit(updated, 'approval_revoked', { kind: 'owner', userId: input.userId }, reason));
    return updated;
  });
}

const REQUEUE_STATE_TEXT: Record<string, string> = {
  PENDING: 'La richiesta è ancora in attesa della tua decisione: si rilancia solo un consenso dato.',
  REJECTED: 'La richiesta è stata rifiutata: non si rilancia.',
  REVOKED: 'Il consenso è stato revocato: non autorizza più nulla e non si rilancia.',
  EXPIRED: 'Il consenso è scaduto: non autorizza più nulla e non si rilancia.',
  CONSUMED: "Il consenso è già stato usato: l'esito dell'azione è nel registro e non si rilancia.",
};

/**
 * Rilancio dell'esecuzione di un consenso dato, chiesto dal proprietario sulla versione letta: ammesso solo se il
 * consenso è APPROVED, non oltre la scadenza e senza prenotazione nel ledger. Non è una nuova approvazione e il
 * consenso non cambia (stato, versione, scadenza, decisione): nella stessa transazione, con il lock della riga, si
 * scrive l'evento `approval_requeued` con l'utente e si accoda lo stesso lavoro dell'approvazione (`enqueue`). Il
 * worker ricostruisce l'azione dalla richiesta salvata e il Governor la rivaluta come sempre: se la causa del blocco
 * c'è ancora l'azione è di nuovo negata e nulla si consuma. Rilanci ripetuti o concorrenti accodano più lavori, ma il
 * Gateway prenota e consuma una volta sola (consenso bloccato e indice unico del ledger).
 */
export async function requeueApproval(
  db: Database,
  input: { organizationId: string; userId: string; approvalId: string; expectedVersion: number; now: Date },
  enqueue: EnqueueApproved,
): Promise<ApprovalRow> {
  return db.transaction(async (tx) => {
    const { row, ledgerId } = await lockedForOwner(tx, input.organizationId, input.approvalId, input.expectedVersion);
    if (row.status !== 'APPROVED') {
      throw new GovernanceError('APPROVAL_NOT_REQUEUEABLE', REQUEUE_STATE_TEXT[row.status] ?? `Il consenso è ${row.status}: non si rilancia.`);
    }
    if (approvalTimeExpired({ expiresAt: iso(row.expiresAt) }, input.now)) {
      throw new GovernanceError('APPROVAL_NOT_REQUEUEABLE', 'Il consenso è oltre la scadenza: non autorizza più nulla e non si rilancia.');
    }
    if (ledgerId !== null) {
      // Non dovrebbe accadere (la prenotazione consuma il consenso nella stessa transazione): si rifiuta comunque.
      throw new GovernanceError('APPROVAL_NOT_REQUEUEABLE', "Il consenso ha già una prenotazione nel registro: l'azione è partita.");
    }
    await writeAudit(
      tx,
      approvalAudit(row, 'approval_requeued', { kind: 'owner', userId: input.userId }, 'Esecuzione rilanciata dal proprietario', {
        expiresAt: iso(row.expiresAt),
      }),
    );
    await enqueue(tx, { organizationId: row.organizationId, approvalId: row.id });
    return row;
  });
}

/**
 * Segna scaduti (APPROVED → EXPIRED) i consensi oltre il termine, con l'audit; ripetibile (la seconda chiamata non
 * trova nulla). Le richieste in attesa non scadono. Senza azienda, per tutte. Restituisce gli identificativi.
 * Non serve alla sicurezza (il Governor nega comunque un consenso oltre la scadenza): tiene onesto lo stato.
 */
export async function expireApprovals(db: Database, input: { now: Date; organizationId?: string }): Promise<string[]> {
  return db.transaction(async (tx) => {
    const now = input.now.toISOString();
    const expired = await tx
      .update(approvals)
      .set({ status: 'EXPIRED', version: sql`${approvals.version} + 1`, expiredAt: now })
      .where(
        and(
          eq(approvals.status, 'APPROVED'),
          lte(approvals.expiresAt, now),
          input.organizationId ? eq(approvals.organizationId, input.organizationId) : undefined,
        ),
      )
      .returning();
    for (const row of expired) {
      await writeAudit(tx, approvalAudit(row, 'approval_expired', { kind: 'system' }, 'Consenso non usato entro la scadenza'));
    }
    return expired.map((row) => row.id);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Tetto giornaliero: coda e presentazione
// ---------------------------------------------------------------------------------------------------------------

/** Quante richieste in coda guarda al più un giro di presentazione per azienda. */
const PRESENT_BATCH = 200;

/**
 * Presenta le richieste in coda in ordine di arrivo fino al tetto del giorno di Roma di `now` (le urgenti sempre), con
 * l'audit `approval_presented` del sistema, una transazione per azienda sotto il lock della presentazione. Ripetibile
 * (lavoro at-least-once): una richiesta già presentata non si tocca e il conteggio si rilegge sotto il lock.
 * Senza azienda, per tutte quelle con richieste in coda. Restituisce gli identificativi presentati.
 */
export async function presentQueuedApprovals(db: Database, input: { now: Date; organizationId?: string }): Promise<string[]> {
  const organizations = input.organizationId
    ? [input.organizationId]
    : (
        await db
          .selectDistinct({ id: approvals.organizationId })
          .from(approvals)
          .where(and(eq(approvals.status, 'PENDING'), isNull(approvals.presentedAt)))
      ).map((row) => row.id);
  const presented: string[] = [];
  for (const organizationId of organizations) {
    const ids = await db.transaction(async (tx) => {
      await lockPresentation(tx, organizationId);
      const { cap } = await dailyDecisionCap(tx, organizationId);
      let used = await presentedWithinCapOn(tx, organizationId, input.now);
      const queue = await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.organizationId, organizationId), eq(approvals.status, 'PENDING'), isNull(approvals.presentedAt)))
        .orderBy(asc(approvals.requestedAt), asc(approvals.id))
        .limit(PRESENT_BATCH)
        .for('update');
      const done: string[] = [];
      for (const row of queue) {
        const decision = decidePresentation({ decisionClass: decisionClassOf(row.operationType), presentedToday: used, cap });
        if (decision.kind === 'queue') continue;
        // mai prima della richiesta (orologi di API e worker diversi)
        const at = new Date(Math.max(input.now.getTime(), Date.parse(row.requestedAt))).toISOString();
        const [updated] = await tx
          .update(approvals)
          .set({ presentedAt: at, presentation: decision.presentation })
          .where(
            and(
              eq(approvals.organizationId, organizationId),
              eq(approvals.id, row.id),
              eq(approvals.version, row.version),
              eq(approvals.status, 'PENDING'),
              isNull(approvals.presentedAt),
            ),
          )
          .returning();
        if (!updated) continue;
        if (decision.presentation === 'cap') used += 1;
        await writeAudit(
          tx,
          approvalAudit(
            updated,
            'approval_presented',
            { kind: 'system' },
            decision.presentation === 'cap' ? 'Presentata dalla coda entro il tetto del giorno' : 'Presentata subito: urgente',
            { presentation: decision.presentation, dailyDecisionCap: cap },
          ),
        );
        done.push(updated.id);
      }
      return done;
    });
    presented.push(...ids);
  }
  return presented;
}

/**
 * «Guarda adesso»: il proprietario presenta subito una richiesta in coda, oltre il tetto e senza consumarlo
 * (`owner_early`: è una sua scelta esplicita, contata a parte). Sulla versione letta; già presentata ⇒
 * `APPROVAL_ALREADY_PRESENTED`. Audit del proprietario nella stessa transazione. Non decide nulla e, come la
 * presentazione dalla coda, non cambia la versione: impronta e versione lette restano quelle su cui si decide.
 */
export async function presentApprovalEarly(
  db: Database,
  input: { organizationId: string; userId: string; approvalId: string; expectedVersion: number; now: Date },
): Promise<ApprovalRow> {
  return db.transaction(async (tx) => {
    const loaded = await loadApproval(tx, input.organizationId, input.approvalId, { lock: true });
    if (!loaded) throw new GovernanceError('APPROVAL_NOT_FOUND', 'Richiesta di consenso non trovata.');
    const { row } = loaded;
    if (row.presentedAt !== null || row.status !== 'PENDING') {
      throw new GovernanceError('APPROVAL_ALREADY_PRESENTED', 'La richiesta è già davanti a te: non è più in coda.');
    }
    if (row.version !== input.expectedVersion) {
      throw new GovernanceError(
        'APPROVAL_VERSION_CONFLICT',
        `La richiesta è alla versione ${row.version}, non ${input.expectedVersion}: rileggila.`,
      );
    }
    const at = new Date(Math.max(input.now.getTime(), Date.parse(row.requestedAt))).toISOString();
    const [updated] = await tx
      .update(approvals)
      .set({ presentedAt: at, presentation: 'owner_early' })
      .where(and(eq(approvals.organizationId, row.organizationId), eq(approvals.id, row.id), eq(approvals.version, row.version)))
      .returning();
    if (!updated) throw new GovernanceError('APPROVAL_VERSION_CONFLICT', 'La richiesta è cambiata nel frattempo: rileggila.');
    await writeAudit(
      tx,
      approvalAudit(updated, 'approval_presented', { kind: 'owner', userId: input.userId }, 'Guardata prima del suo turno dal proprietario', {
        presentation: 'owner_early',
      }),
    );
    return updated;
  });
}

/** Stato della coda di un'azienda: tetto in uso, conteggi del giorno di Roma e posizione di ogni richiesta in coda. */
export interface ApprovalQueueState {
  /** Oggi nel fuso Europe/Rome. */
  today: string;
  dailyCap: number;
  /** Vero se la policy non indica il tetto: vale il valore proposto. */
  capIsProposed: boolean;
  /** Presentate oggi entro il tetto. */
  presentedToday: number;
  /** Presentate oggi fuori dal tetto (urgenti o guardate prima dal proprietario). */
  presentedTodayOutsideCap: number;
  /** Richieste in coda (PENDING non presentate). */
  queued: number;
  /** Posizione (da 1, in ordine di arrivo) di ogni richiesta in coda. */
  positions: ReadonlyMap<string, number>;
}

export async function approvalQueueState(db: Executor, organizationId: string, now: Date): Promise<ApprovalQueueState> {
  const { cap, proposed } = await dailyDecisionCap(db, organizationId);
  const presentedToday = await presentedWithinCapOn(db, organizationId, now);
  const presentedTodayOutsideCap = await presentedOutsideCapOn(db, organizationId, now);
  const queue = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.organizationId, organizationId), eq(approvals.status, 'PENDING'), isNull(approvals.presentedAt)))
    .orderBy(asc(approvals.requestedAt), asc(approvals.id));
  return {
    today: romeDate(now),
    dailyCap: cap,
    capIsProposed: proposed,
    presentedToday,
    presentedTodayOutsideCap,
    queued: queue.length,
    positions: new Map(queue.map((row, index) => [row.id, index + 1])),
  };
}
