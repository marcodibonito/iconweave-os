import { and, type Database, eq, schema } from '@iconweave/database';
import type { ReconcileResult, ToolGateway } from '@iconweave/integrations';
import type { QueueLogger } from '../fic/queue.js';

// Verifica presso il fornitore di un'azione rimasta incerta, chiesta dal proprietario. Il lavoro
// `{organizationId, ledgerId}` arriva almeno una volta: la verifica passa dal Tool Gateway (`reconcile`), che non
// riesegue mai l'effetto, chiama il fornitore senza transazioni aperte e registra sempre l'esito nella riga e
// nell'audit (confermato, mancata esecuzione verificata, non concluso, non verificabile). Una riconsegna dopo un esito
// trova la riga già chiusa (o di nuovo incerta, e allora verifica ancora: è una lettura).
// Il fornitore è quello registrato per l'operazione nel Gateway del worker, lo stesso degli altri lavori: se manca, o
// non sa verificare, l'esito è «non verificabile» e da lì il proprietario può chiudere a mano.

/**
 * Esito del lavoro, per il log e per le prove:
 * - `MISSING`: nessuna riga con quell'identificativo nell'azienda;
 * - altrimenti l'esito di `ToolGateway.reconcile` (`NOT_RECONCILABLE` se la riga non è incerta).
 */
export type VerificationRunOutcome = { status: 'MISSING' } | ReconcileResult;

export class LedgerVerifier {
  constructor(private readonly options: { db: Database; gateway: ToolGateway }) {}

  async run(job: { organizationId: string; ledgerId: string }): Promise<VerificationRunOutcome> {
    const [row] = await this.options.db
      .select({ id: schema.externalActionLedger.id })
      .from(schema.externalActionLedger)
      .where(and(eq(schema.externalActionLedger.organizationId, job.organizationId), eq(schema.externalActionLedger.id, job.ledgerId)))
      .limit(1);
    if (!row) return { status: 'MISSING' };
    return this.options.gateway.reconcile(job.organizationId, job.ledgerId);
  }
}

/** Riga di log senza payload né prova: solo identificativi ed esito. */
export function describeVerification(job: { ledgerId: string }, outcome: VerificationRunOutcome, logger: QueueLogger): void {
  const current = outcome.status === 'NOT_RECONCILABLE' ? ` (stato ${outcome.current})` : '';
  const message = `Verifica dell'azione ${job.ledgerId}: ${outcome.status}${current}`;
  if (outcome.status === 'COMPLETED' || outcome.status === 'FAILED') logger.log(message);
  else logger.warn(message);
}
