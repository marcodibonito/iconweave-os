import type {
  LedgerEntryResponse,
  LedgerReconciliationResponse,
  LedgerStatus,
  ManualReconciliationResponse,
  RiskLevel,
} from '@iconweave/contracts';
import { UNCERTAIN_ESCALATION_HOURS } from '@iconweave/contracts';
import type { schema } from '@iconweave/database';
import { lastVerificationOf, manualCloseBlock, manualEvidenceOf, uncertainSince } from '@iconweave/integrations';
import type { Database } from '@iconweave/database';
import type { QueueService } from '../imports/queue.service.js';

// Righe del registro delle azioni nella forma dell'API, con lo stato della riconciliazione calcolato dal server: che
// cosa è ammesso (verifica, chiusura a mano), da quando l'azione è incerta, se lo è da oltre 24 ore, la prova. Una
// lettura dell'audit per tutta la pagina e, solo per le righe UNKNOWN, la coda delle verifiche.

type LedgerRow = typeof schema.externalActionLedger.$inferSelect;

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

const UNCERTAIN: readonly string[] = ['UNKNOWN', 'RECONCILING'];
const ESCALATION_MS = UNCERTAIN_ESCALATION_HOURS * 3_600_000;

export interface LedgerViewDeps {
  db: Database;
  queue: QueueService;
  now: Date;
}

function manualOf(row: LedgerRow): ManualReconciliationResponse | null {
  const manual = manualEvidenceOf(row);
  if (!manual) return null;
  return {
    outcome: manual.outcome,
    checked: manual.checked,
    remoteReference: manual.remoteReference,
    duplicatePrevention: manual.duplicatePrevention,
    decidedBy: manual.decidedBy,
    decidedAt: new Date(manual.decidedAt).toISOString(),
  };
}

/** Stato della riconciliazione per ogni riga (nessuna lettura per riga, tranne la coda per le sole righe UNKNOWN). */
export async function reconciliationStates(
  deps: LedgerViewDeps,
  organizationId: string,
  rows: readonly LedgerRow[],
): Promise<Map<string, LedgerReconciliationResponse>> {
  const since = await uncertainSince(
    deps.db,
    organizationId,
    rows.filter((row) => UNCERTAIN.includes(row.status) || row.reconciliationEvidence !== null).map((row) => row.id),
  );
  const pending = await deps.queue.pendingVerifications(
    organizationId,
    rows.filter((row) => row.status === 'UNKNOWN').map((row) => row.id),
  );
  const result = new Map<string, LedgerReconciliationResponse>();
  for (const row of rows) {
    const verificationPending = row.status === 'RECONCILING' || pending.has(row.id);
    const block = manualCloseBlock(row, pending.has(row.id));
    const uncertainFrom = since.get(row.id) ?? (UNCERTAIN.includes(row.status) ? iso(row.updatedAt) : null);
    result.set(row.id, {
      uncertainSince: uncertainFrom,
      overdue:
        UNCERTAIN.includes(row.status) && uncertainFrom !== null && deps.now.getTime() - Date.parse(uncertainFrom) > ESCALATION_MS,
      lastVerification: lastVerificationOf(row),
      verificationPending,
      verificationAllowed: row.status === 'UNKNOWN' && !verificationPending,
      manualCloseAllowed: block === null,
      manualCloseBlockedBy: block,
      manual: manualOf(row),
    });
  }
  return result;
}

/** Riga del ledger nella forma dell'API (la usano anche le schede dei consensi). */
export function toLedgerResponse(entry: LedgerRow, agentKey: string, reconciliation: LedgerReconciliationResponse): LedgerEntryResponse {
  return {
    id: entry.id,
    logicalActionId: entry.logicalActionId,
    idempotencyKey: entry.idempotencyKey,
    operationType: entry.operationType,
    provider: entry.provider,
    agentKey,
    taskId: entry.taskId,
    payload: entry.payload as Record<string, unknown>,
    payloadHash: entry.payloadHash,
    riskLevel: entry.riskLevel as RiskLevel,
    policyVersion: entry.policyVersion,
    approvalId: entry.approvalId,
    status: entry.status as LedgerStatus,
    attemptCount: entry.attemptCount,
    leaseExpiresAt: iso(entry.leaseExpiresAt),
    claimedAt: iso(entry.claimedAt),
    remoteOperationId: entry.remoteOperationId,
    result: entry.result,
    costCents: entry.costCents,
    lastError: entry.lastError,
    reconciliationEvidence: entry.reconciliationEvidence as Record<string, unknown> | null,
    createdAt: new Date(entry.createdAt).toISOString(),
    updatedAt: new Date(entry.updatedAt).toISOString(),
    reconciliation,
  };
}

/** Più righe insieme, con lo stato della riconciliazione. */
export async function toLedgerResponses(
  deps: LedgerViewDeps,
  organizationId: string,
  rows: ReadonlyArray<{ entry: LedgerRow; agentKey: string }>,
): Promise<LedgerEntryResponse[]> {
  const states = await reconciliationStates(deps, organizationId, rows.map((row) => row.entry));
  return rows.map(({ entry, agentKey }) => {
    const state = states.get(entry.id);
    if (!state) throw new Error('Stato della riconciliazione mancante');
    return toLedgerResponse(entry, agentKey, state);
  });
}
