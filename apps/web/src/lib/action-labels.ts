// Parole delle azioni logiche (Impostazioni · Azioni): stati, perché la verifica non è disponibile, storia in parole,
// rimandi ai record indicati dall'azione logica, esiti della verifica chiesta dalla scheda. Lo stato lo compone l'API
// (`composeAction` di @iconweave/contracts): qui solo le parole, riusando quelle di registro, audit e riconciliazione.
// Provato in action-labels.test.ts.
import {
  ACTION_STATES,
  type ActionEffect,
  type ActionHistoryItem,
  type ActionPhase,
  type ActionState,
  type ActionSubject,
  type ActionVerificationBlock,
  type LedgerSummaryResponse,
  UNCERTAIN_ACTION_STATES,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { ACTION_RESULT_STATUS, OUTCOME, preconditionText } from './governance-labels';
import { RECONCILIATION_OUTCOMES, type ReconciliationOutcome, reconciliationConflict, reconciliationEventText } from './reconciliation-labels';

export const ACTION_STATE: Record<ActionState, Label & { text: string }> = {
  denied: { label: 'Negata', tone: 'danger', text: 'Il Governor l’ha negata: non è partita e non c’è nulla nel registro.' },
  blocked: {
    label: 'Fermata',
    tone: 'warning',
    text: 'Consentita, ma fermata prima della prenotazione da un controllo del dominio o perché il worker non aveva il collegamento.',
  },
  awaiting_approval: { label: 'In attesa del consenso', tone: 'warning', text: 'Serve il tuo consenso dalla pagina delle approvazioni.' },
  approved_not_executed: {
    label: 'Approvata, non eseguita',
    tone: 'medium',
    text: 'Hai dato il consenso e l’azione non è ancora partita: è in coda per il worker, oppure il Governor o un controllo l’hanno fermata alla rivalutazione.',
  },
  rejected: { label: 'Rifiutata', tone: 'neutral', text: 'Hai rifiutato il consenso: non partirà.' },
  approval_expired: { label: 'Consenso scaduto', tone: 'neutral', text: 'Il consenso è scaduto senza essere usato: non partirà.' },
  approval_revoked: { label: 'Consenso revocato', tone: 'neutral', text: 'Hai revocato il consenso prima dell’uso: non partirà.' },
  queued: { label: 'In coda', tone: 'neutral', text: 'Prenotata nel registro, non ancora partita.' },
  executing: { label: 'In corso', tone: 'medium', text: 'La chiamata al servizio esterno è partita e non ha ancora risposto.' },
  completed: { label: 'Completata', tone: 'success', text: 'Il servizio esterno ha confermato l’esito.' },
  failed: { label: 'Fallita', tone: 'neutral', text: 'Il servizio esterno ha risposto con un errore: l’effetto non c’è stato.' },
  uncertain: {
    label: 'Esito incerto',
    tone: 'danger',
    text: 'La chiamata è partita ma non si sa se l’effetto è avvenuto. I nuovi tentativi automatici sono bloccati: si chiarisce con una verifica presso il fornitore.',
  },
  reconciling: { label: 'In riconciliazione', tone: 'orange', text: 'Il worker sta verificando presso il servizio esterno se l’effetto è avvenuto.' },
  cancelled: { label: 'Annullata', tone: 'neutral', text: 'Prenotazione annullata prima dell’effetto (per esempio dall’arresto di emergenza o da un controllo).' },
  manually_reconciled: {
    label: 'Chiusa a mano',
    tone: 'accent',
    text: 'Chiusa da te con la prova, come avvenuta o non avvenuta: l’esito l’hai dichiarato tu, non il servizio esterno.',
  },
  no_outcome: {
    label: 'Esito non registrato',
    tone: 'neutral',
    text: 'Gli eventi registrati non dicono un esito: la pagina lo dice invece di indovinare. Guarda la storia qui sotto.',
  },
};

/** Gli stati nell'ordine del filtro (prima quelli da guardare). */
export const ACTION_STATE_ORDER: readonly ActionState[] = [
  ...UNCERTAIN_ACTION_STATES,
  ...ACTION_STATES.filter((state) => !UNCERTAIN_ACTION_STATES.includes(state)),
];

export const isUncertainAction = (state: ActionState): boolean => UNCERTAIN_ACTION_STATES.includes(state);

export const ACTION_EFFECT: Record<ActionEffect, string> = { read: 'Lettura', effect: 'Effetto' };

export const effectText = (effect: ActionEffect | null): string => (effect === null ? 'Non indicato' : ACTION_EFFECT[effect]);

export const ACTION_PHASE: Record<ActionPhase, string> = {
  decision: 'Decisione del Governor',
  approval: 'Consenso del proprietario',
  execution: 'Esecuzione',
  reconciliation: 'Riconciliazione',
  other: 'Altro',
};

/** Perché «Verifica presso il fornitore» non è disponibile. */
export const ACTION_VERIFICATION_BLOCK: Record<ActionVerificationBlock, string> = {
  NOT_EXECUTED:
    'Non disponibile: l’azione non è mai arrivata al registro (negata, fermata, in attesa del consenso o una lettura), quindi presso il fornitore non c’è nulla da verificare.',
  NOT_UNCERTAIN: 'Non disponibile: l’esito non è incerto. La verifica serve solo quando non si sa se l’effetto è avvenuto.',
  VERIFICATION_PENDING: 'Verifica già in coda o in corso: la pagina si aggiorna da sola. Se il worker non è avviato, resta in coda.',
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

/** Un evento della storia in parole (il titolo è il tipo d'evento, `AUDIT_KIND`). */
export function actionEventText(event: Pick<ActionHistoryItem, 'kind' | 'outcome' | 'details'>): string {
  const details = event.details ?? {};
  switch (event.kind) {
    case 'governor_decision':
      return event.outcome ? `Esito: ${OUTCOME[event.outcome].label.toLowerCase()}.` : 'Decisione del Governor.';
    case 'action_result': {
      const status = text(details.status);
      if (status === 'UNKNOWN') return reconciliationEventText(event);
      const said = status === null ? 'Esito registrato.' : `${ACTION_RESULT_STATUS[status] ?? `Esito ${status}`}.`;
      if (status === 'PRECONDITION_FAILED') {
        const why = preconditionText(text(details.code));
        return why ? `${said} ${why}` : said;
      }
      return said;
    }
    case 'reconciliation':
    case 'reconciliation_requested':
    case 'reconciliation_manual':
      return reconciliationEventText(event);
    default:
      return '';
  }
}

/** Il rimando al record che l'azione logica indica (confermato dall'API nella stessa azienda). */
export function actionSubjectLink(subject: ActionSubject): { href: string; label: string } {
  switch (subject.kind) {
    case 'outbound_email':
      return { href: `/posta/inviate/${encodeURIComponent(subject.outboundEmailId)}`, label: 'Email in uscita' };
    case 'invoice_payment':
      return { href: `/fatture/${encodeURIComponent(subject.invoiceId)}`, label: 'Rata della fattura (registrazione su Fatture in Cloud)' };
    case 'notification':
      return { href: '/impostazioni/notifiche', label: 'Notifiche Telegram' };
    case 'calendar_deadline':
      return { href: `/calendario/scadenze/${encodeURIComponent(subject.deadlineId)}`, label: 'Scadenza sul calendario' };
    case 'calendar_sync':
      return { href: `/calendario/sincronizzazioni/${encodeURIComponent(subject.runId)}`, label: 'Sincronizzazione del calendario' };
    case 'mail_import':
      return { href: `/posta/letture/${encodeURIComponent(subject.runId)}`, label: 'Lettura della posta' };
    case 'fic_import':
      return { href: `/fatture/importazioni/${encodeURIComponent(subject.runId)}`, label: 'Importazione da Fatture in Cloud' };
  }
}

/** Esiti mostrati dopo «Verifica presso il fornitore» dalla scheda dell'azione (`?esito=`): quelli del registro più uno. */
export const ACTION_OUTCOMES = {
  ...RECONCILIATION_OUTCOMES,
  'non-eseguita': {
    tone: 'info',
    text: 'L’azione non è mai arrivata al registro: non c’è nulla da verificare presso il fornitore. La pagina mostra lo stato attuale.',
  },
} as const satisfies Record<string, { tone: 'success' | 'info' | 'error'; text: string }>;

export type ActionOutcome = keyof typeof ACTION_OUTCOMES;

export function readActionOutcome(value: string | string[] | undefined): ActionOutcome | null {
  const one = Array.isArray(value) ? value[0] : value;
  return one !== undefined && Object.hasOwn(ACTION_OUTCOMES, one) ? (one as ActionOutcome) : null;
}

/** Codice di un 409 della verifica ⇒ esito da mostrare dopo il ricaricamento. */
export function actionReconcileConflict(code: string | undefined): ActionOutcome | null {
  if (code === 'ACTION_NOT_EXECUTED') return 'non-eseguita';
  const outcome: ReconciliationOutcome | null = reconciliationConflict(code);
  return outcome;
}

/** La pagina si aggiorna da sola finché l'esito non è chiaro e qualcosa si muove (in coda, in corso, in verifica). */
export const shouldAutoRefreshAction = (state: ActionState, verificationPending: boolean): boolean =>
  state === 'queued' || state === 'executing' || state === 'reconciling' || (state === 'uncertain' && verificationPending);

/** Riga del riepilogo di Impostazioni: dove si segue ogni azione, e quante hanno un esito incerto (dal registro). */
export function actionsSummaryText(ledger: Pick<LedgerSummaryResponse, 'uncertain'> | null): string {
  if (ledger === null) return 'Ogni azione dalla decisione all’esito (conteggio delle incerte non disponibile)';
  if (ledger.uncertain === 0) return 'Ogni azione dalla decisione all’esito: nessuna con esito incerto';
  return ledger.uncertain === 1
    ? 'Ogni azione dalla decisione all’esito: 1 con esito incerto da verificare'
    : `Ogni azione dalla decisione all’esito: ${ledger.uncertain} con esito incerto da verificare`;
}
