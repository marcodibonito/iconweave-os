import { and, count, type Database, eq, inArray, schema } from '@iconweave/database';
import { GovernanceError } from './errors.js';
import { type Executor, lockGovernance, writeAudit } from './store.js';

const { externalActionLedger, organizationControls } = schema;

export interface EmergencyStopState {
  active: boolean;
  lastChangeReason: string | null;
  changedBy: string | null;
  changedAt: string | null;
  /**
   * Azioni con esito da chiarire (EXECUTING, UNKNOWN, RECONCILING): l'arresto non le annulla, vanno riconciliate.
   * È l'inventario da guardare prima della ripresa.
   */
  uncertainActions: number;
}

const UNCERTAIN = ['EXECUTING', 'UNKNOWN', 'RECONCILING'];

export async function emergencyStopState(db: Executor, organizationId: string): Promise<EmergencyStopState> {
  const [row] = await db
    .select()
    .from(organizationControls)
    .where(eq(organizationControls.organizationId, organizationId))
    .limit(1);
  const [uncertain] = await db
    .select({ n: count() })
    .from(externalActionLedger)
    .where(and(eq(externalActionLedger.organizationId, organizationId), inArray(externalActionLedger.status, UNCERTAIN)));
  return {
    active: row?.emergencyStopActive ?? false,
    lastChangeReason: row?.lastChangeReason ?? null,
    changedBy: row?.changedBy ?? null,
    changedAt: row ? new Date(row.changedAt).toISOString() : null,
    uncertainActions: uncertain?.n ?? 0,
  };
}

/**
 * Attiva (`active: true`) o toglie l'arresto di emergenza. Solo il proprietario, con motivo; registrato nell'audit
 * nella stessa transazione. Il lock esclusivo per azienda attende le prenotazioni in corso: dopo il commit nessuna
 * nuova azione parte (tranne la notifica). Le chiamate già in volo restano nel ledger e vanno riconciliate.
 */
export async function setEmergencyStop(
  db: Database,
  input: { organizationId: string; userId: string; active: boolean; reason: string; now: Date },
): Promise<EmergencyStopState> {
  const reason = input.reason.trim();
  if (reason === '') throw new GovernanceError('EMERGENCY_STOP_REASON_REQUIRED', "Serve il motivo dell'arresto o della ripresa.");
  await db.transaction(async (tx) => {
    await lockGovernance(tx, input.organizationId, 'exclusive');
    const [row] = await tx
      .select({ active: organizationControls.emergencyStopActive })
      .from(organizationControls)
      .where(eq(organizationControls.organizationId, input.organizationId))
      .for('update')
      .limit(1);
    const active = row?.active ?? false;
    if (input.active && active) {
      throw new GovernanceError('EMERGENCY_STOP_ALREADY_ACTIVE', "L'arresto di emergenza è già attivo.");
    }
    if (!input.active && !active) {
      throw new GovernanceError('EMERGENCY_STOP_NOT_ACTIVE', "L'arresto di emergenza non è attivo.");
    }
    const values = {
      organizationId: input.organizationId,
      emergencyStopActive: input.active,
      lastChangeReason: reason,
      changedBy: input.userId,
      changedAt: input.now.toISOString(),
    };
    await tx
      .insert(organizationControls)
      .values(values)
      .onConflictDoUpdate({ target: organizationControls.organizationId, set: values });
    const state = await emergencyStopState(tx, input.organizationId);
    await writeAudit(tx, {
      organizationId: input.organizationId,
      kind: input.active ? 'emergency_stop_activated' : 'emergency_stop_released',
      actorKind: 'owner',
      actorUserId: input.userId,
      reason,
      details: { uncertainActions: state.uncertainActions },
    });
  });
  return emergencyStopState(db, input.organizationId);
}
