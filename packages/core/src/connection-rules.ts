// Collegamenti da rinnovare (puntata 97): quando un servizio rifiuta le credenziali salvate nel worker, il collegamento
// resta fermo finché il proprietario non rifà il consenso o cambia il token. Regola pura, unica per avvisi, API e
// interfaccia: dagli esiti già registrati (esecuzioni e azioni) allo stato di adesso. Nulla si salva e nessuna chiamata di
// prova parte: si guarda solo ciò che è già successo. Quale codice vale «rifiutato» lo dicono i contratti, dove stanno gli
// elenchi dei codici (`CONNECTION_*_EFFECT`); qui arrivano esiti già classificati.

/** Collegamenti esterni con credenziali proprie nel worker, nell'ordine in cui si mostrano. */
export const CONNECTION_KEYS = ['calendar', 'mail', 'fatture_in_cloud', 'mail_send', 'fic_write'] as const;
export type ConnectionKey = (typeof CONNECTION_KEYS)[number];

/**
 * Che cosa dice un esito sulle credenziali: rifiutate, accettate, oppure niente (rete, limiti, errori del servizio,
 * interruzioni del worker, permessi del Governor, configurazione mancante).
 */
export const CONNECTION_OUTCOME_EFFECTS = ['refused', 'worked', 'neutral'] as const;
export type ConnectionOutcomeEffect = (typeof CONNECTION_OUTCOME_EFFECTS)[number];

/** Un esito registrato: una esecuzione finita o un'azione del registro. */
export interface ConnectionOutcome {
  id: string;
  at: Date;
  effect: ConnectionOutcomeEffect;
  /** Codice d'esito, se c'è. */
  code: string | null;
}

/** Una serie di rifiuti senza nessun esito riuscito in mezzo. */
export interface ConnectionRefusals {
  /** Primo rifiuto della serie: dà l'identità all'avviso. */
  firstId: string;
  since: Date;
  lastAt: Date;
  lastCode: string | null;
  attempts: number;
}

export type ConnectionHealth =
  /** L'ultimo esito utile è un rifiuto: serve il proprietario. */
  | { state: 'to_renew'; refusals: ConnectionRefusals; lastWorkedAt: Date | null }
  /** L'ultimo esito utile è riuscito. `restored`: l'ultima serie di rifiuti che quel ritorno ha chiuso, se c'è stata. */
  | { state: 'working'; lastWorkedAt: Date; restored: { refusals: ConnectionRefusals; at: Date } | null }
  /** Nessun esito dice qualcosa delle credenziali. */
  | { state: 'unknown' };

/**
 * Stato di un collegamento dai suoi esiti, in qualunque ordine arrivino: si ordinano per istante e, a parità, per
 * identificativo. Gli esiti neutri non contano e non interrompono una serie.
 */
export function connectionHealth(outcomes: readonly ConnectionOutcome[]): ConnectionHealth {
  const ordered = outcomes
    .filter((outcome) => outcome.effect !== 'neutral')
    .sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let refusals = null as ConnectionRefusals | null;
  let restored: { refusals: ConnectionRefusals; at: Date } | null = null;
  let lastWorkedAt: Date | null = null;
  for (const outcome of ordered) {
    if (outcome.effect === 'worked') {
      if (refusals) restored = { refusals, at: outcome.at };
      refusals = null;
      lastWorkedAt = outcome.at;
    } else {
      refusals = {
        firstId: refusals?.firstId ?? outcome.id,
        since: refusals?.since ?? outcome.at,
        lastAt: outcome.at,
        lastCode: outcome.code,
        attempts: (refusals?.attempts ?? 0) + 1,
      };
    }
  }
  if (refusals) return { state: 'to_renew', refusals, lastWorkedAt };
  return lastWorkedAt ? { state: 'working', lastWorkedAt, restored } : { state: 'unknown' };
}

/** Parte variabile della chiave di un avviso: `<collegamento>:<primo rifiuto della serie>`. */
export const connectionSeriesSubject = (fact: { connection: ConnectionKey; firstRefusedId: string }): string => `${fact.connection}:${fact.firstRefusedId}`;
