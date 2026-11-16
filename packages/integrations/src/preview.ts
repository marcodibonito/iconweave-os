import { evaluate, type GovernorDecision } from '@iconweave/governor';
import { type Executor, loadContext } from './store.js';

/**
 * Anteprima della decisione del Governor su un'azione, con policy, arresto e agente letti adesso: sola lettura, nessun
 * audit, nessuna prenotazione. Serve a non chiamare il Tool Gateway (che registra ogni decisione) quando si sa già che
 * l'azione sarebbe negata, per esempio a ogni giro del controllo periodico delle notifiche. Non autorizza nulla: chi
 * agisce passa comunque dal Gateway, che rivaluta.
 */
export async function previewDecision(db: Executor, organizationId: string, action: { agentKey: string } & Record<string, unknown>, now: Date): Promise<GovernorDecision> {
  const context = await loadContext(db, organizationId, action.agentKey);
  return evaluate({ action, organizationId, ...context, now });
}
