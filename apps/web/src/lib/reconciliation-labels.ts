// Parole della riconciliazione di un'azione incerta: esiti della verifica presso il fornitore, esiti della chiusura a
// mano, perché la chiusura a mano non è ancora ammessa, storia in parole, esito di un invio dalla scheda. Lo stato
// (ammesso, in coda, da oltre 24 ore) lo calcola l'API: qui solo le parole. Provato in reconciliation-labels.test.ts.
import {
  type AuditEventResponse,
  type LedgerEntryResponse,
  type LedgerReconciliationResponse,
  type ManualCloseBlockValue,
  type ManualOutcomeValue,
  UNCERTAIN_ESCALATION_HOURS,
  type VerificationOutcomeValue,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import { formatDateTime } from './format';

export const VERIFICATION_OUTCOME: Record<VerificationOutcomeValue, { label: string; tone: PillTone; text: string }> = {
  found: {
    label: 'Confermato',
    tone: 'success',
    text: "Il fornitore ha la prova che l'effetto è avvenuto: l'azione è completata, senza rieseguirla.",
  },
  absent: {
    label: 'Mancata esecuzione verificata',
    tone: 'neutral',
    text: "Il fornitore ha la prova che l'effetto non c'è stato: l'azione è chiusa come fallita, senza rieseguirla.",
  },
  inconclusive: {
    label: 'Non concluso',
    tone: 'orange',
    text: "La verifica non ha trovato né la prova dell'effetto né quella della sua assenza (per esempio il servizio non ha risposto). L'azione resta incerta.",
  },
  unsupported: {
    label: 'Non verificabile',
    tone: 'orange',
    text: "Il fornitore di questa operazione non sa verificare un esito (o nel worker non c'è). L'azione resta incerta.",
  },
};

export const MANUAL_OUTCOME: Record<ManualOutcomeValue, { label: string; status: string }> = {
  occurred: { label: 'Avvenuto', status: 'Completata' },
  not_occurred: { label: 'Non avvenuto', status: 'Fallita' },
};

/** Perché «Chiudi a mano» non è disponibile, in parole. */
export const MANUAL_CLOSE_BLOCK: Record<ManualCloseBlockValue, string> = {
  NOT_UNCERTAIN: "L'azione non ha un esito incerto: non c'è niente da chiudere a mano.",
  VERIFICATION_NEVER_ATTEMPTED:
    "Prima serve la verifica presso il fornitore: la chiusura a mano si apre solo se la verifica non conclude o non è possibile.",
  VERIFICATION_PENDING: "Una verifica presso il fornitore è in coda o in corso: aspettane l'esito, la pagina si aggiorna da sola.",
};

/** Un'azione con esito incerto (o in verifica) da guardare. */
export const isUncertain = (status: string): boolean => status === 'UNKNOWN' || status === 'RECONCILING';

export const OVERDUE_LABEL = `Da oltre ${UNCERTAIN_ESCALATION_HOURS} ore`;

/** Riga di storia in parole (il dettaglio grezzo, se c'è, si mostra a parte come testo). */
export function reconciliationEventText(event: Pick<AuditEventResponse, 'kind' | 'details'>): string {
  const details = event.details ?? {};
  switch (event.kind) {
    case 'action_result':
      return "Esito incerto: la chiamata al servizio è partita e la risposta non è arrivata. Nessun nuovo tentativo automatico.";
    case 'reconciliation_requested':
      return 'Verifica presso il fornitore chiesta dal proprietario: accodata per il worker.';
    case 'reconciliation': {
      const verification = details.verification;
      if (typeof verification === 'string' && Object.hasOwn(VERIFICATION_OUTCOME, verification)) {
        return `Verifica presso il fornitore: ${VERIFICATION_OUTCOME[verification as VerificationOutcomeValue].label.toLowerCase()}.`;
      }
      return details.interrupted === true ? 'Verifica interrotta (il worker si è fermato): l’azione torna incerta.' : 'Verifica presso il fornitore.';
    }
    case 'reconciliation_manual': {
      const outcome = details.outcome;
      return outcome === 'occurred'
        ? 'Chiusa a mano dal proprietario: avvenuto (completata).'
        : outcome === 'not_occurred'
          ? 'Chiusa a mano dal proprietario: non avvenuto (fallita).'
          : 'Chiusa a mano dal proprietario.';
    }
    default:
      return '';
  }
}

/** Esito di un invio dalla scheda, nell'indirizzo (`?esito=`), dopo il ricaricamento. */
export const RECONCILIATION_OUTCOMES = {
  'verifica-accodata': {
    tone: 'success',
    text: "Verifica accodata: il worker chiede al fornitore se l'effetto c'è. La pagina si aggiorna da sola finché non arriva l'esito; se il worker non è avviato resta in coda.",
  },
  'chiusa-avvenuta': {
    tone: 'success',
    text: "Azione chiusa a mano come avvenuta, con la tua prova: risulta completata e non si riesegue.",
  },
  'chiusa-non-avvenuta': {
    tone: 'success',
    text: "Azione chiusa a mano come non avvenuta, con la tua prova: risulta fallita e la stessa azione logica non si riesegue.",
  },
  'gia-in-verifica': {
    tone: 'info',
    text: "Una verifica di questa azione era già in coda o in corso: nessuna nuova richiesta. La pagina mostra lo stato attuale.",
  },
  'non-incerta': {
    tone: 'info',
    text: "L'azione nel frattempo non è più incerta (per esempio la verifica ha trovato l'esito, o è stata chiusa da un'altra scheda): nessuna modifica. La pagina mostra lo stato attuale.",
  },
  'verifica-mancante': {
    tone: 'error',
    text: 'La chiusura a mano non è ancora ammessa: prima serve una verifica presso il fornitore che non concluda o non sia possibile.',
  },
} as const satisfies Record<string, { tone: 'success' | 'info' | 'error'; text: string }>;

export type ReconciliationOutcome = keyof typeof RECONCILIATION_OUTCOMES;

export function readReconciliationOutcome(value: string | string[] | undefined): ReconciliationOutcome | null {
  const one = Array.isArray(value) ? value[0] : value;
  return one !== undefined && Object.hasOwn(RECONCILIATION_OUTCOMES, one) ? (one as ReconciliationOutcome) : null;
}

/** Codice di un 409 dell'API ⇒ esito da mostrare dopo il ricaricamento. */
export function reconciliationConflict(code: string | undefined): ReconciliationOutcome | null {
  switch (code) {
    case 'RECONCILIATION_VERIFICATION_PENDING':
      return 'gia-in-verifica';
    case 'RECONCILIATION_NOT_UNCERTAIN':
      return 'non-incerta';
    case 'RECONCILIATION_VERIFICATION_REQUIRED':
      return 'verifica-mancante';
    default:
      return null;
  }
}

/** La pagina si aggiorna da sola mentre una verifica è in coda o in corso. */
export const shouldAutoRefresh = (status: string, reconciliation: Pick<LedgerReconciliationResponse, 'verificationPending'>): boolean =>
  status === 'RECONCILING' || reconciliation.verificationPending;

/** Giorno della migrazione 0065: da allora il reclamo del Tool Gateway salva l'ora della presa in carico. */
export const CLAIM_TIME_RECORDED_SINCE = '3/12/2026';

/**
 * «Presa in carico» nella scheda di una riga del registro: l'ora salvata dal reclamo, oppure perché non c'è (mai presa
 * in carico; presa in carico prima della 0065, che non ricostruisce l'ora).
 */
export function claimedAtText(entry: Pick<LedgerEntryResponse, 'claimedAt' | 'attemptCount'>): string {
  if (entry.claimedAt !== null) return formatDateTime(entry.claimedAt);
  if (entry.attemptCount === 0) return 'Mai presa in carico';
  return `Non registrata (riga precedente al ${CLAIM_TIME_RECORDED_SINCE})`;
}
