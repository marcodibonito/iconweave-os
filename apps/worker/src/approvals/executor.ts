import { and, type Database, eq, schema } from '@iconweave/database';
import {
  approvedActionRequest,
  expireApprovals,
  GovernanceError,
  type GatewayResult,
  presentQueuedApprovals,
  type ToolGateway,
} from '@iconweave/integrations';
import type { QueueLogger } from '../fic/queue.js';

// Esecuzione di un'azione approvata dal proprietario. Il lavoro `{organizationId, approvalId}` arriva almeno una
// volta: l'azione si ricostruisce dalla richiesta salvata (mai dai dati del lavoro) e passa dal Tool Gateway con il
// consenso; il Governor la rivaluta con policy, capability, arresto e consenso del momento. Consumo del consenso e
// prenotazione nel ledger avvengono insieme nel Gateway: una riconsegna trova la prenotazione e segue il percorso
// del ledger (replay, UNKNOWN bloccato), senza consumare di nuovo né richiamare il fornitore.

/**
 * Esito del lavoro, per il log e per le prove:
 * - `MISSING`: nessun consenso con quell'identificativo nell'azienda;
 * - `NOT_APPROVED`: il consenso non è approvato né consumato (in attesa, rifiutato, revocato, scaduto): nessuna azione;
 * - `PROVIDER_NOT_REGISTERED`: nessun fornitore per l'operazione in questo worker; consenso non consumato, esito
 *   nell'audit del consenso;
 * - altrimenti lo stato restituito dal Gateway.
 */
export type ApprovalRunOutcome =
  | { status: 'MISSING' | 'NOT_APPROVED' | 'PROVIDER_NOT_REGISTERED'; approvalStatus: string | null }
  | { status: GatewayResult['status']; approvalStatus: string; result: GatewayResult };

export interface ApprovalExecutorOptions {
  db: Database;
  /** Lo stesso Gateway (con gli stessi fornitori) che usano gli altri lavori del worker. */
  gateway: ToolGateway;
}

export class ApprovalExecutor {
  private readonly db: Database;
  private readonly gateway: ToolGateway;

  constructor(options: ApprovalExecutorOptions) {
    this.db = options.db;
    this.gateway = options.gateway;
  }

  async run(job: { organizationId: string; approvalId: string }): Promise<ApprovalRunOutcome> {
    const [current] = await this.db
      .select({ status: schema.approvals.status })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.organizationId, job.organizationId), eq(schema.approvals.id, job.approvalId)))
      .limit(1);
    if (!current) return { status: 'MISSING', approvalStatus: null };
    // Solo un consenso dato (o già consumato, per la riconsegna) fa ripartire l'azione: il Governor decide il resto.
    if (current.status !== 'APPROVED' && current.status !== 'CONSUMED') return { status: 'NOT_APPROVED', approvalStatus: current.status };
    const action = await approvedActionRequest(this.db, job.organizationId, job.approvalId);
    if (!action) return { status: 'MISSING', approvalStatus: null };
    try {
      const result = await this.gateway.execute(job.organizationId, action);
      return { status: result.status, approvalStatus: current.status, result };
    } catch (error) {
      if (error instanceof GovernanceError && error.code === 'PROVIDER_NOT_REGISTERED') {
        return { status: 'PROVIDER_NOT_REGISTERED', approvalStatus: current.status };
      }
      throw error;
    }
  }

  /** Segna scaduti i consensi oltre il termine, in tutte le aziende (ripetibile). */
  expire(now: Date): Promise<string[]> {
    return expireApprovals(this.db, { now });
  }

  /**
   * Presenta al proprietario le richieste in coda per il tetto giornaliero, in ordine di arrivo fino al tetto del giorno
   * di Roma, in tutte le aziende (ripetibile: lock per azienda, una richiesta presentata non si tocca). Non decide mai.
   */
  present(now: Date): Promise<string[]> {
    return presentQueuedApprovals(this.db, { now });
  }
}

/** Riga di log senza payload né destinatari: solo identificativi, esito e regola. */
export function describeOutcome(job: { approvalId: string }, outcome: ApprovalRunOutcome, logger: QueueLogger): void {
  const rule = 'result' in outcome ? ` (${outcome.result.decision.ruleCode})` : '';
  const message = `Azione approvata ${job.approvalId}: ${outcome.status}${rule}`;
  if (outcome.status === 'COMPLETED' || outcome.status === 'IN_PROGRESS') logger.log(message);
  else logger.warn(message);
}
