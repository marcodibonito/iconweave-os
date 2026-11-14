import type { JsonObject } from '@iconweave/core';
import { and, type Database, eq, schema, sql } from '@iconweave/database';
import { GovernanceError } from './errors.js';
import { type Executor, isUuid, type Transaction, writeAudit } from './store.js';
import type { LedgerRow, VerificationOutcome } from './tool-gateway.js';

// Riconciliazione del proprietario per le azioni con esito incerto (baseline v3.2, sezione 14; regola 4).
// Prima la verifica automatica presso il fornitore: il proprietario la chiede (`requestVerification`, audit e lavoro
// accodato nella stessa transazione), il worker la esegue con `ToolGateway.reconcile`. Se la verifica non conclude o
// il fornitore non sa verificare, il proprietario può chiudere a mano (`closeManually`) dichiarando «avvenuto»
// (COMPLETED) o «non avvenuto» (FAILED), con la prova scritta. Le transizioni sono quelle del database
// (UNKNOWN → RECONCILING → COMPLETED | FAILED), con compare-and-set sullo stato. La stessa azione logica non si
// riesegue mai: una riga chiusa resta finale e il Gateway la rilegge senza richiamare il fornitore.
// Nessun percorso da agente: entrambe le funzioni richiedono l'utente dell'azienda (il vincolo lo impone il database).

const { externalActionLedger: ledger, auditEvents } = schema;

/** Esiti dichiarabili a mano: l'effetto è avvenuto (COMPLETED) o non è avvenuto (FAILED). */
export type ManualOutcome = 'occurred' | 'not_occurred';

/** Tetti di lunghezza dei testi della prova (gli stessi dello schema dei contratti). */
export const MANUAL_EVIDENCE_LIMITS = { checked: 2000, remoteReference: 500, duplicatePrevention: 2000 } as const;

/**
 * Perché la chiusura a mano non è ammessa su una riga:
 * - `NOT_UNCERTAIN`: la riga non è UNKNOWN (già chiarita, in corso o in riconciliazione);
 * - `VERIFICATION_NEVER_ATTEMPTED`: dall'ingresso nello stato incerto nessuna verifica ha registrato un esito;
 * - `VERIFICATION_PENDING`: una verifica è in coda o in corso.
 */
export type ManualCloseBlock = 'NOT_UNCERTAIN' | 'VERIFICATION_NEVER_ATTEMPTED' | 'VERIFICATION_PENDING';

/** Prova scritta della chiusura a mano, salvata in `reconciliation_evidence` (con `manual: true`). */
export interface ManualEvidence {
  manual: true;
  outcome: ManualOutcome;
  /** Che cosa è stato controllato e dove. */
  checked: string;
  /** «avvenuto»: riferimento dell'effetto presso il servizio (diventa `remote_operation_id`). */
  remoteReference: string | null;
  /** «non avvenuto»: come si evita un secondo effetto. */
  duplicatePrevention: string | null;
  decidedBy: string;
  decidedAt: string;
  /** La prova dell'ultima verifica automatica, che ha aperto la chiusura a mano. */
  previousVerification: JsonObject | null;
}

const evidenceOf = (row: Pick<LedgerRow, 'reconciliationEvidence'>): Record<string, unknown> | null =>
  row.reconciliationEvidence !== null && typeof row.reconciliationEvidence === 'object' && !Array.isArray(row.reconciliationEvidence)
    ? (row.reconciliationEvidence as Record<string, unknown>)
    : null;

const VERIFICATIONS: readonly VerificationOutcome[] = ['found', 'absent', 'inconclusive', 'unsupported'];

/** Prova manuale della riga, se è stata chiusa a mano. */
export function manualEvidenceOf(row: Pick<LedgerRow, 'reconciliationEvidence' | 'reconciledBy'>): ManualEvidence | null {
  const evidence = evidenceOf(row);
  if (row.reconciledBy === null || evidence?.manual !== true) return null;
  return evidence as unknown as ManualEvidence;
}

/**
 * Ultima verifica automatica registrata nella riga (esito e ora); per una riga chiusa a mano, quella che ha aperto la
 * chiusura. Null se nessuna verifica ha mai registrato un esito.
 */
export function lastVerificationOf(
  row: Pick<LedgerRow, 'reconciliationEvidence' | 'reconciledBy'>,
): { outcome: VerificationOutcome; at: string | null } | null {
  const manual = manualEvidenceOf(row);
  const evidence = manual ? manual.previousVerification : evidenceOf(row);
  const outcome = evidence?.verification;
  if (typeof outcome !== 'string' || !VERIFICATIONS.includes(outcome as VerificationOutcome)) return null;
  return { outcome: outcome as VerificationOutcome, at: typeof evidence?.checkedAt === 'string' ? evidence.checkedAt : null };
}

/**
 * Ciò che impedisce la chiusura a mano, letto dalla sola riga (più l'informazione della coda, che ha l'API): null se
 * è ammessa. Una riga UNKNOWN porta nella prova l'esito dell'ultima verifica fatta dopo l'ingresso nello stato incerto
 * (UNKNOWN nasce solo da EXECUTING, una volta; ogni verifica successiva sovrascrive la prova): `found` e `absent`
 * l'avrebbero chiusa, quindi resta solo da distinguere «mai verificata» da «non conclusa» o «non verificabile».
 */
export function manualCloseBlock(row: Pick<LedgerRow, 'status' | 'reconciliationEvidence' | 'reconciledBy'>, verificationPending: boolean): ManualCloseBlock | null {
  if (row.status === 'RECONCILING') return 'VERIFICATION_PENDING';
  if (row.status !== 'UNKNOWN') return 'NOT_UNCERTAIN';
  if (verificationPending) return 'VERIFICATION_PENDING';
  const last = lastVerificationOf(row);
  if (last === null || (last.outcome !== 'inconclusive' && last.outcome !== 'unsupported')) return 'VERIFICATION_NEVER_ATTEMPTED';
  return null;
}

/**
 * Da quando ogni riga è in stato incerto: il primo esito UNKNOWN registrato nell'audit (EXECUTING → UNKNOWN, per una
 * risposta mancata o un lease scaduto). Una sola lettura per tutte le righe indicate (nessuna lettura per riga).
 */
export async function uncertainSince(db: Executor, organizationId: string, ledgerIds: readonly string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const ids = ledgerIds.filter(isUuid);
  if (!isUuid(organizationId) || ids.length === 0) return result;
  const rows = await db
    .select({ ledgerId: auditEvents.ledgerId, since: sql<string>`min(${auditEvents.createdAt})` })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        sql`${auditEvents.ledgerId} in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`,
        eq(auditEvents.kind, 'action_result'),
        sql`${auditEvents.details} ->> 'status' = 'UNKNOWN'`,
      ),
    )
    .groupBy(auditEvents.ledgerId);
  for (const row of rows) if (row.ledgerId) result.set(row.ledgerId, new Date(row.since).toISOString());
  return result;
}

/** Riga del ledger dell'azienda, bloccata fino alla fine della transazione. */
async function lockedRow(tx: Transaction, organizationId: string, ledgerId: string): Promise<LedgerRow> {
  if (!isUuid(organizationId) || !isUuid(ledgerId)) throw new GovernanceError('LEDGER_NOT_FOUND', 'Azione non trovata.');
  const [row] = await tx
    .select()
    .from(ledger)
    .where(and(eq(ledger.organizationId, organizationId), eq(ledger.id, ledgerId)))
    .limit(1)
    .for('update');
  if (!row) throw new GovernanceError('LEDGER_NOT_FOUND', 'Azione non trovata.');
  return row;
}

const auditBase = (row: LedgerRow, userId: string) => ({
  organizationId: row.organizationId,
  actorKind: 'owner' as const,
  actorUserId: userId,
  operationType: row.operationType,
  riskLevel: row.riskLevel,
  payloadHash: row.payloadHash,
  policyVersion: row.policyVersion,
  logicalActionId: row.logicalActionId,
  ledgerId: row.id,
  approvalId: row.approvalId,
});

/**
 * Accoda il lavoro (nella transazione data). Restituisce false se una verifica della stessa riga è già in coda o in
 * corso (la coda ne ammette una sola per riga).
 */
export type EnqueueVerification = (tx: Transaction, job: { organizationId: string; ledgerId: string }) => Promise<boolean>;

/**
 * Richiesta del proprietario di verificare presso il fornitore un'azione UNKNOWN: audit e lavoro per il worker nella
 * stessa transazione, con la riga bloccata. Non riesegue nulla e non cambia la riga: lo fa la verifica. Rifiutata se
 * la riga non è incerta o se una verifica è già in coda o in corso.
 */
export async function requestVerification(
  db: Database,
  input: { organizationId: string; userId: string; ledgerId: string },
  enqueue: EnqueueVerification,
): Promise<LedgerRow> {
  return db.transaction(async (tx) => {
    const row = await lockedRow(tx, input.organizationId, input.ledgerId);
    if (row.status === 'RECONCILING') {
      throw new GovernanceError('RECONCILIATION_VERIFICATION_PENDING', 'Una verifica di questa azione è già in corso.');
    }
    if (row.status !== 'UNKNOWN') {
      throw new GovernanceError('RECONCILIATION_NOT_UNCERTAIN', `L'azione è ${row.status}: si verifica solo un'azione con esito incerto.`);
    }
    await writeAudit(tx, {
      ...auditBase(row, input.userId),
      kind: 'reconciliation_requested',
      reason: 'Verifica presso il fornitore chiesta dal proprietario',
      details: { previousVerification: lastVerificationOf(row)?.outcome ?? null },
    });
    if (!(await enqueue(tx, { organizationId: row.organizationId, ledgerId: row.id }))) {
      // La transazione si annulla con l'audit: nessuna richiesta doppia resta scritta.
      throw new GovernanceError('RECONCILIATION_VERIFICATION_PENDING', 'Una verifica di questa azione è già in coda o in corso.');
    }
    return row;
  });
}

export interface ManualCloseInput {
  organizationId: string;
  userId: string;
  ledgerId: string;
  outcome: ManualOutcome;
  checked: string;
  remoteReference?: string | null;
  duplicatePrevention?: string | null;
  now: Date;
}

const clean = (value: string | null | undefined): string => (typeof value === 'string' ? value.trim() : '');

function requireText(value: string, max: number, what: string): string {
  if (value === '') throw new GovernanceError('RECONCILIATION_EVIDENCE_INVALID', `Manca ${what}.`);
  if (value.length > max) throw new GovernanceError('RECONCILIATION_EVIDENCE_INVALID', `${what[0]?.toUpperCase()}${what.slice(1)}: al massimo ${max} caratteri.`);
  return value;
}

/**
 * Chiusura a mano del proprietario: solo su una riga UNKNOWN la cui ultima verifica non ha concluso o ha stabilito che
 * il fornitore non sa verificare, e senza una verifica in coda o in corso (`verificationPending`, dalla coda). Nella
 * stessa transazione, con la riga bloccata: UNKNOWN → RECONCILING → COMPLETED («avvenuto», con il riferimento remoto e
 * nessun risultato del fornitore) o FAILED («non avvenuto»), con la prova e l'audit. Richieste concorrenti: la seconda
 * trova la riga già chiusa (409). L'azione logica non si riesegue: una riga FAILED resta finale.
 */
export async function closeManually(
  db: Database,
  input: ManualCloseInput,
  options: { verificationPending?: (tx: Transaction, ledgerId: string) => Promise<boolean> } = {},
): Promise<LedgerRow> {
  const checked = requireText(clean(input.checked), MANUAL_EVIDENCE_LIMITS.checked, 'la descrizione di cosa è stato controllato e dove');
  const occurred = input.outcome === 'occurred';
  if (!occurred && input.outcome !== 'not_occurred') {
    throw new GovernanceError('RECONCILIATION_EVIDENCE_INVALID', 'Esito non valido: avvenuto o non avvenuto.');
  }
  const remoteReference = occurred
    ? requireText(clean(input.remoteReference), MANUAL_EVIDENCE_LIMITS.remoteReference, "il riferimento dell'effetto presso il servizio")
    : null;
  const duplicatePrevention = occurred
    ? null
    : requireText(clean(input.duplicatePrevention), MANUAL_EVIDENCE_LIMITS.duplicatePrevention, 'come si evita un secondo effetto');
  return db.transaction(async (tx) => {
    const row = await lockedRow(tx, input.organizationId, input.ledgerId);
    const pending = row.status === 'UNKNOWN' && options.verificationPending ? await options.verificationPending(tx, row.id) : false;
    const block = manualCloseBlock(row, pending);
    if (block === 'NOT_UNCERTAIN') {
      throw new GovernanceError('RECONCILIATION_NOT_UNCERTAIN', `L'azione è ${row.status}: si chiude a mano solo un'azione con esito incerto.`);
    }
    if (block === 'VERIFICATION_PENDING') {
      throw new GovernanceError('RECONCILIATION_VERIFICATION_PENDING', "Una verifica presso il fornitore è in coda o in corso: aspettane l'esito.");
    }
    if (block === 'VERIFICATION_NEVER_ATTEMPTED') {
      throw new GovernanceError(
        'RECONCILIATION_VERIFICATION_REQUIRED',
        'Prima serve la verifica presso il fornitore: la chiusura a mano si apre solo se non conclude o non è possibile.',
      );
    }
    const evidence: ManualEvidence = {
      manual: true,
      outcome: input.outcome,
      checked,
      remoteReference,
      duplicatePrevention,
      decidedBy: input.userId,
      decidedAt: input.now.toISOString(),
      previousVerification: (row.reconciliationEvidence as JsonObject | null) ?? null,
    };
    const where = (status: string) => and(eq(ledger.organizationId, row.organizationId), eq(ledger.id, row.id), eq(ledger.status, status));
    const [reconciling] = await tx.update(ledger).set({ status: 'RECONCILING' }).where(where('UNKNOWN')).returning();
    if (!reconciling) throw new GovernanceError('RECONCILIATION_NOT_UNCERTAIN', "L'azione non è più incerta.");
    const [closed] = await tx
      .update(ledger)
      .set(
        occurred
          ? { status: 'COMPLETED', remoteOperationId: remoteReference, reconciliationEvidence: evidence as unknown as JsonObject, reconciledBy: input.userId }
          : {
              status: 'FAILED',
              lastError: 'MANUAL_RECONCILIATION: dichiarata non avvenuta dal proprietario',
              reconciliationEvidence: evidence as unknown as JsonObject,
              reconciledBy: input.userId,
            },
      )
      .where(where('RECONCILING'))
      .returning();
    if (!closed) throw new GovernanceError('RECONCILIATION_NOT_UNCERTAIN', "L'azione non è più incerta.");
    await writeAudit(tx, {
      ...auditBase(closed, input.userId),
      kind: 'reconciliation_manual',
      reason: occurred ? 'Chiusa a mano dal proprietario: effetto avvenuto' : 'Chiusa a mano dal proprietario: effetto non avvenuto',
      details: { status: closed.status, outcome: input.outcome, evidence: evidence as unknown as JsonObject },
    });
    return closed;
  });
}
